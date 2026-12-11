"use client"

/**
 * MÀN MUA HÀNG (`/bao-cao/mua-hang`) — chủ nhà 11/12/2026: "Viết thêm cho tao tab Mua hàng trong Báo cáo tổng quan · Doanh số
 * nhập hàng NCC (ngày, tuần, tháng, năm ) · Doanh số hàng trả NCC · Đã thanh toán · Thưởng, hỗ trợ · Công nợ còn lại";
 * "Thưởng, hỗ trợ" là "chính là khoản chiết khấu trên đơn nhập của NCC".
 * Xem theo: Ngày · Tuần · Tháng · Năm (→ NCC của khoảng ấy) · Nhà cung cấp (→ chứng từ của NCC) · Chứng từ (→ mở phiếu).
 * Luật số: `nap-mua-hang.ts` — sổ bút toán dựng từ công nợ NCC: Cuối kỳ = Đầu kỳ + Nhập − Thưởng − Trả − Đã thanh toán + Nợ khác.
 */
import { useMemo, useRef } from "react"
import { useRouter } from "next/navigation"
import { useBaoCao } from "@/hooks/use-bao-cao"
import { KhungBaoCao, type MatDao } from "./khung"
import { ThanhLoc } from "./thanh-loc"
import { HangKpi, HangChon, KhungCho, KhongCoSo, LoiDocSo, ChuaDu, type TheKpi } from "./khoi"
import { BieuDoCot, BieuDoNgang, type CotBD } from "./bieu-do"
import { BangBaoCao, type CotBang, type DongBang } from "./bang"
import { useNap, nhoTam, layDanhMuc, luaChonLoc, xuatExcel } from "./dung-chung"
import { createClient } from "@/lib/supabase/client"
import { kyTheoMa, congNgay, soNgay, chiaThoiGian, hatTrongBo, cuaSoNap, nhanKhoang, ngayDu, tenKy, DS_DO_HAT_NAM, TEN_HAT, type Ky } from "@/lib/bao-cao/ky"
import { hieuLuc, MAC_DINH_MAN, type BuocDao } from "@/lib/bao-cao/trang-thai"
import { CHUA_CO, type DanhMucBC } from "@/lib/bao-cao/cong"
import { soGon, soDu, soSanh, phanTram, duongXuHuong, type SoSanh } from "@/lib/bao-cao/so"
import { GIAI_THICH } from "@/lib/bao-cao/giai-thich"
import {
  napSoMua,
  napCkDong,
  phieuNhapTrongKy,
  dungButToan,
  lechSoNo,
  congKyMua,
  theoThoiGianMua,
  theoNccMua,
  chungTuKyMua,
  locNccMua,
  phatSinh,
  NHAN_CHUNG_TU_MUA,
  type ButToanMua,
  type NoMuaTho,
  type ChungTuMuaKy,
  type DongThoiGianMua,
  type SoKyMua,
} from "@/lib/bao-cao/nap-mua-hang"

const XEM = { time: "Thời gian", ncc: "Nhà cung cấp", docs: "Chứng từ" } as const
type Xem = keyof typeof XEM

/** Bấm thẻ số → danh sách chứng từ đúng loại (`co.loai`). */
const LOAI_CT: Record<string, { l: string; qua: (c: ChungTuMuaKy) => boolean }> = {
  nhap: { l: "Phiếu nhập", qua: (c) => c.nhap !== 0 },
  ck: { l: "Phiếu nhập có thưởng, hỗ trợ", qua: (c) => c.ck !== 0 },
  tra: { l: "Trả hàng NCC", qua: (c) => c.tra !== 0 },
  tt: { l: "Thanh toán NCC", qua: (c) => c.tt !== 0 },
}

interface DuLieu {
  dm: DanhMucBC
  bt: ButToanMua[]
  /** Khoản nợ NCC thô — đối chiếu với sổ bút toán (`lechSoNo`) theo đúng các NCC đang lọc. */
  no: NoMuaTho[]
  thieu: boolean
}

/** Dư nợ âm = NCC còn nợ lại mình — tô xanh như cột Dư nợ hiện tại của Công nợ NCC (không đỏ). */
const oDu = (v: number) => (v < 0 ? { t: soDu(v), tone: "success" as const } : { t: soDu(v) })
/** Nhập / trả / chi nhiều hơn kỳ trước không tốt cũng không xấu. */
const trung = (d: SoSanh | null): SoSanh | null => (d ? { ...d, tone: "trung" } : null)
const tenNcc = (dm: DanhMucBC, id: string) => dm.ncc.get(id) || "NCC đã xoá"
const coPhatSinh = (x: SoKyMua) => x.nhap !== 0 || x.ck !== 0 || x.tra !== 0 || x.tt !== 0 || x.khac !== 0
const TEN_PHAT_SINH = [
  ["nhap", "Nhập hàng"],
  ["ck", "Thưởng, hỗ trợ"],
  ["tra", "Trả NCC"],
  ["tt", "Đã thanh toán"],
  ["khac", "Nợ khác"],
] as const
/**
 * Thẻ điện thoại không có tiêu đề cột: số phát sinh KHÁC 0 kèm tên (`bo` = cột đã là số chính của thẻ). Cách chung của
 * bảng lấy 3 cột đầu kể cả ô 0 → ngày chỉ có thanh toán hiện "Đầu kỳ … · Thưởng 0 · Trả NCC 0", mất tiền đã trả.
 */
const phatSinhDt = (x: Pick<SoKyMua, "nhap" | "ck" | "tra" | "tt" | "khac">, bo?: "nhap") =>
  TEN_PHAT_SINH.filter(([k]) => k !== bo && x[k] !== 0).map(([k, l]) => `${l} ${soDu(x[k])}`)

function cotSo<G extends DongBang & SoKyMua>(coKhac: boolean): CotBang<G>[] {
  return [
    { k: "dau", label: "Đầu kỳ", f: "money", v: (x) => x.dau, render: (x) => oDu(x.dau) },
    { k: "nhap", label: "Nhập hàng", f: "money", v: (x) => x.nhap, bold: true },
    { k: "ck", label: "Thưởng, hỗ trợ", f: "money", v: (x) => x.ck },
    { k: "sauCk", label: "Nhập sau CK", f: "money", v: (x) => x.nhap - x.ck, opt: true },
    { k: "tra", label: "Trả NCC", f: "money", v: (x) => x.tra },
    { k: "tt", label: "Đã thanh toán", f: "money", v: (x) => x.tt },
    ...(coKhac ? [{ k: "khac", label: "Nợ khác", f: "money", v: (x: G) => x.khac } as CotBang<G>] : []),
    { k: "cuoi", label: "Công nợ còn lại", f: "money", v: (x) => x.cuoi, bold: true, render: (x) => oDu(x.cuoi) },
    { k: "nNhap", label: "Số phiếu nhập", f: "int", v: (x) => x.nNhap, opt: true },
  ]
}

export function ManMuaHang() {
  const bc = useBaoCao("reports", MAC_DINH_MAN["/bao-cao/mua-hang"])
  const { st, dat, daoThem, veBuoc, doiXem, homNay, xemGiaVon, orgId } = bc
  const router = useRouter()
  // ⚠ `xem` lạ trên đường dẫn (gõ tay) → về Thời gian, không vỡ trang.
  const goc: Xem = st.xem in XEM ? (st.xem as Xem) : "time"
  const E = hieuLuc(st, goc, null)
  const view: Xem = E.xem in XEM ? (E.xem as Xem) : "time"
  const ky: Ky = kyTheoMa(st.ky, homNay, st.ca, st.cb)
  const [a, b] = E.khoang || [ky.a, ky.b]
  const len = soNgay(a, b) + 1
  const cmp = E.khoang ? ([congNgay(a, -len), congNgay(a, -1)] as const) : ky.cmp
  const coSoSanh = !!cmp && st.soSanh
  // Giảm giá dòng chỉ đọc cho phiếu nhập trong kỳ đang chọn + khoảng đào sâu + kỳ so sánh (`cuaSoNap`).
  const cs = cuaSoNap(ky, E.khoang, coSoSanh ? cmp : null)
  const w0 = cs.truoc ? cs.truoc[0] : cs.nay[0]
  const w1 = cs.nay[1]
  const g = hatTrongBo(st.hat, DS_DO_HAT_NAM, a, b)
  const xuatRef = useRef<(() => (string | number)[][]) | null>(null)

  const nap = useNap<DuLieu>(
    orgId
      ? async () => {
          const sb = createClient()
          const dmP = layDanhMuc(orgId)
          // Cả sổ nợ NCC (dư nợ chạy cần từ đầu sổ) — nhớ chung mọi kỳ; giảm giá dòng theo cửa sổ kỳ.
          const so = await nhoTam(`mua|${orgId}`, () => napSoMua(sb, orgId))
          const ids = phieuNhapTrongKy(so.phieuNhap, w0, w1)
          const ckDong = await nhoTam(`mua-ck|${orgId}|${w0}|${w1}`, () => napCkDong(sb, ids))
          const { dm, thieu } = await dmP
          return { dm, bt: dungButToan({ ...so, ckDong }), no: [...so.no], thieu: thieu || so.thieu }
        }
      : null,
    `${orgId}|${w0}|${w1}`
  )

  const vm = useMemo(() => {
    const d = nap.data
    if (!d) return null
    const { dm, bt } = d
    const qua = locNccMua(E.loc.ncc)
    const nccLoc = E.loc.ncc?.length ? new Set(E.loc.ncc) : null
    const lech = lechSoNo({ no: nccLoc ? d.no.filter((r) => nccLoc.has(r.supplier_id)) : d.no }, bt.filter(qua))
    const T = congKyMua(bt, a, b, qua)
    const TP = coSoSanh && cmp ? congKyMua(bt, cmp[0], cmp[1], qua) : null
    const ngay = len > 1 ? theoThoiGianMua(bt, chiaThoiGian(a, b, "day"), "day", qua) : []
    const spark = (f: (x: DongThoiGianMua) => number) => duongXuHuong(ngay.map(f))
    const moCt = (loai: keyof typeof LOAI_CT) => () => daoThem({ l: LOAI_CT[loai].l, v: "docs", f: { loai } })
    const kpis: TheKpi[] = [
      { id: "nhap", label: "Nhập hàng", value: soGon(T.nhap), info: GIAI_THICH.muaNhap, sub: `${soDu(T.nNhap)} phiếu nhập`, delta: trung(soSanh(T.nhap, TP?.nhap, true)), spark: spark((x) => x.nhap), onClick: moCt("nhap") },
      { id: "tra", label: "Trả NCC", value: soGon(T.tra), info: GIAI_THICH.muaTra, sub: `${soDu(T.nTra)} phiếu trả`, delta: trung(soSanh(T.tra, TP?.tra, true)), spark: spark((x) => x.tra), onClick: moCt("tra") },
      { id: "tt", label: "Đã thanh toán", value: soGon(T.tt), info: GIAI_THICH.muaTt, sub: `${soDu(T.nTt)} lần trả`, delta: trung(soSanh(T.tt, TP?.tt, true)), spark: spark((x) => x.tt), onClick: moCt("tt") },
      { id: "ck", label: "Thưởng, hỗ trợ", value: soGon(T.ck), info: GIAI_THICH.muaCk, sub: T.nhap ? `${phanTram(T.ck / T.nhap)} giá trị nhập` : undefined, delta: soSanh(T.ck, TP?.ck, true), spark: spark((x) => x.ck), onClick: moCt("ck") },
      {
        id: "no",
        label: "Công nợ còn lại",
        value: soGon(T.cuoi),
        info: GIAI_THICH.muaNo,
        sub: `${T.cuoi < 0 ? "NCC còn nợ lại mình · " : ""}Đầu kỳ ${soGon(T.dau)}`,
        tone: T.cuoi < 0 ? "primary" : undefined,
        onClick: () => doiXem("ncc"),
      },
    ]
    const ct = chungTuKyMua(bt, a, b, qua)
    let bang: React.ReactNode = null
    let bieuDo: React.ReactNode = null
    let tenXuat = ""
    const tong = { _n: "Tổng", ...T }
    if (view === "time") {
      type D = DongBang & DongThoiGianMua
      const cot = chiaThoiGian(a, b, g)
      const ds: D[] = theoThoiGianMua(bt, cot, g, qua).map((x, i) => ({ ...x, _n: cot[i].label, _sub: cot[i].sub, _s: i }))
      const hien = ds.filter(coPhatSinh)
      const motNcc = E.loc.ncc?.length === 1
      tenXuat = `Theo ${TEN_HAT[g].toLowerCase()}`
      bang = (
        <BangBaoCao<D>
          khoa={`mua:time:${g}`}
          tieuDe={tenXuat}
          phu={`${nhanKhoang(a, b)} · ${hien.length} ${TEN_HAT[g].toLowerCase()} có phát sinh`}
          cotDau={TEN_HAT[g]}
          cot={cotSo<D>(ds.some((x) => x.khac !== 0))}
          dong={hien}
          tong={tong as D}
          sapMacDinh={{ k: "_n", dir: 1 }}
          chinh="nhap"
          phuDt={(x) => [...phatSinhDt(x, "nhap"), `Công nợ còn lại ${soDu(x.cuoi)}`].join(" · ")}
          onDong={(x) => () => daoThem({ l: x._n, v: motNcc ? "docs" : "ncc", f: { range: x.r } })}
          xemGiaVon={xemGiaVon}
          xuatRef={xuatRef}
        />
      )
      let cv: number[] | null = null
      if (TP && cmp) cv = theoThoiGianMua(bt, chiaThoiGian(cmp[0], cmp[1], g), g, qua).map((x) => x.nhap)
      const cotBD: CotBD[] = ds.map((x) => ({
        label: x._n.replace("Tuần ", "").replace("Tháng ", "Th").replace("Năm ", ""),
        v: x.nhap,
        v2: x.tt,
        title: `${x._n}: nhập ${soDu(x.nhap)} · đã thanh toán ${soDu(x.tt)}`,
        onClick: () => daoThem({ l: x._n, v: motNcc ? "docs" : "ncc", f: { range: x.r } }),
      }))
      bieuDo = (
        <BieuDoCot
          tieuDe={`Nhập hàng theo ${TEN_HAT[g].toLowerCase()}`}
          chuGiai={[{ label: "Nhập hàng", kieu: "cot" }, { label: "Đã thanh toán", kieu: "cot2" }, ...(cv ? [{ label: "Nhập kỳ trước", kieu: "duong" as const }] : [])]}
          cot={cotBD}
          soSanh={cv}
        />
      )
    } else if (view === "ncc") {
      type D = DongBang & SoKyMua & { k: string }
      const ds: D[] = Array.from(theoNccMua(bt, a, b, qua).entries()).map(([k, s]) => ({ ...s, k, _n: tenNcc(dm, k) }))
      tenXuat = "Theo nhà cung cấp"
      bang = (
        <BangBaoCao<D>
          khoa="mua:ncc"
          tieuDe={tenXuat}
          phu={`${nhanKhoang(a, b)} · ${ds.length} nhà cung cấp`}
          cotDau="Nhà cung cấp"
          cot={cotSo<D>(ds.some((x) => x.khac !== 0))}
          dong={ds}
          tong={tong as D}
          sapMacDinh={{ k: "nhap", dir: -1 }}
          chinh="cuoi"
          phuDt={(x) => [`Đầu kỳ ${soDu(x.dau)}`, ...phatSinhDt(x)].join(" · ")}
          onDong={(x) => () => daoThem({ l: x._n, v: "docs", f: { ncc: x.k } })}
          xemGiaVon={xemGiaVon}
          xuatRef={xuatRef}
        />
      )
      const xep = ds.filter((x) => x.nhap > 0).sort((x, y) => y.nhap - x.nhap)
      const khac = xep.slice(10).reduce((s, x) => s + x.nhap, 0)
      bieuDo = xep.length ? (
        <BieuDoNgang
          tieuDe="Top 10 nhà cung cấp theo giá trị nhập"
          ds={[...xep.slice(0, 10).map((x) => ({ label: x._n, v: x.nhap, onClick: () => daoThem({ l: x._n, v: "docs", f: { ncc: x.k } }) })), ...(khac > 0 ? [{ label: `Khác (${xep.length - 10})`, v: khac, khac: true }] : [])]}
        />
      ) : null
    } else {
      type D = DongBang & ChungTuMuaKy
      const loai = typeof E.co.loai === "string" ? LOAI_CT[E.co.loai] : undefined
      const ds: D[] = ct
        .filter((c) => !loai || loai.qua(c))
        .map((c) => ({ ...c, _n: c.ma, _sub: [NHAN_CHUNG_TU_MUA[c.kieu], c.soHdNcc ? `HĐ NCC ${c.soHdNcc}` : "", tenNcc(dm, c.ncc)].filter(Boolean).join(" · ") }))
      const coKhac = ds.some((x) => x.khac !== 0)
      tenXuat = loai?.l || "Chứng từ"
      bang = (
        <BangBaoCao<D>
          khoa={`mua:docs:${String(E.co.loai ?? "")}`}
          tieuDe={tenXuat}
          phu={`${nhanKhoang(a, b)} · ${ds.length} chứng từ`}
          cotDau="Chứng từ"
          cot={[
            { k: "ngay", label: "Ngày", f: "date", v: (x) => x.ngay },
            { k: "nhap", label: "Nhập hàng", f: "money", v: (x) => x.nhap || null },
            { k: "ck", label: "Thưởng, hỗ trợ", f: "money", v: (x) => x.ck || null },
            { k: "tra", label: "Trả NCC", f: "money", v: (x) => x.tra || null },
            { k: "tt", label: "Đã thanh toán", f: "money", v: (x) => x.tt || null },
            ...(coKhac ? [{ k: "khac", label: "Nợ khác", f: "money", v: (x: D) => x.khac || null } as CotBang<D>] : []),
            { k: "doi", label: "Tăng / giảm nợ", f: "money", v: (x) => phatSinh(x), bold: true, render: (x) => oDu(phatSinh(x)) },
          ]}
          dong={ds}
          tong={{ _n: "Tổng", nhap: ds.reduce((s, x) => s + x.nhap, 0), ck: ds.reduce((s, x) => s + x.ck, 0), tra: ds.reduce((s, x) => s + x.tra, 0), tt: ds.reduce((s, x) => s + x.tt, 0), khac: ds.reduce((s, x) => s + x.khac, 0) } as D}
          sapMacDinh={{ k: "ngay", dir: -1 }}
          chinh="doi"
          phuDt={(x) => [...(x.ngay ? [ngayDu(x.ngay)] : []), ...phatSinhDt(x)].join(" · ")}
          onDong={(x) => () => router.push(x.href)}
          xemGiaVon={xemGiaVon}
          xuatRef={xuatRef}
        />
      )
    }
    return {
      kpis,
      bang,
      bieuDo,
      tenXuat,
      lech,
      rong: ct.length === 0,
      // Sheet chi tiết của file Excel — mọi chứng từ của kỳ đang xem (đã lọc NCC).
      chiTiet: (): (string | number)[][] => [
        ["Ngày", "Chứng từ", "Loại", "Nhà cung cấp", "Số HĐ NCC", "Nhập hàng", "Thưởng, hỗ trợ", "Trả NCC", "Đã thanh toán", "Nợ khác"],
        ...ct.map((c) => [ngayDu(c.ngay), c.ma, NHAN_CHUNG_TU_MUA[c.kieu], tenNcc(dm, c.ncc), c.soHdNcc || "", c.nhap, c.ck, c.tra, c.tt, c.khac]),
      ],
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nap.data, a, b, g, cmp?.[0], cmp?.[1], coSoSanh, JSON.stringify(E), view, xemGiaVon])

  const xemTheo = (
    <HangChon
      nhan="Xem theo"
      ds={[
        ...DS_DO_HAT_NAM.map(([k, label]) => ({ k, label, on: goc === "time" && !st.dao.length && k === g, onClick: () => dat({ xem: "time", hat: k, dao: [] }) })),
        { k: "ncc", label: XEM.ncc, on: goc === "ncc" && !st.dao.length, onClick: () => doiXem("ncc") },
        { k: "docs", label: XEM.docs, on: goc === "docs" && !st.dao.length, onClick: () => doiXem("docs") },
      ]}
    />
  )
  const nhanGoc = goc === "time" ? "Theo thời gian" : goc === "ncc" ? "Theo nhà cung cấp" : "Chứng từ"
  const dao: MatDao[] = [{ label: `Mua hàng · ${nhanGoc}`, onClick: () => veBuoc(0) }, ...st.dao.map((s: BuocDao, i: number) => ({ label: s.l, onClick: () => veBuoc(i + 1) }))]
  const nhanKy = `${tenKy(st.ky)} · ${nhanKhoang(ky.a, ky.b)}`
  const dangDao = st.dao.length > 0
  const dm = nap.data?.dm || null

  return (
    <KhungBaoCao
      href="/bao-cao/mua-hang"
      role={bc.user?.role}
      dao={dao}
      onBoDao={() => veBuoc(0)}
      onXuat={bc.xuatFile ? () => xuatExcel(`Mua hàng · ${vm?.tenXuat || ""} · ${nhanKy}`, xuatRef.current?.(), vm ? [{ ten: "Chi tiết chứng từ", rows: vm.chiTiet() }] : []) : null}
      thanhLoc={
        <ThanhLoc
          che="range"
          homNay={homNay}
          maKy={st.ky}
          ca={st.ca}
          cb={st.cb}
          onKy={(k, ca, cb) => dat({ ky: k, ca: ca ?? null, cb: cb ?? null, dao: [] })}
          soSanh={{ bat: st.soSanh, nhan: "So với kỳ trước", onDoi: () => dat({ soSanh: !st.soSanh }) }}
          loai={["ncc"]}
          loc={st.loc}
          // Khoản nợ NCC luôn có NCC — không có lựa chọn "(Chưa có)".
          luaChon={(k) => luaChonLoc(dm, k).filter(([v]) => v !== CHUA_CO)}
          onLoc={bc.datLoc}
          onBoHet={() => dat({ loc: {} })}
          capNhat={nap.capNhat}
          onTaiLai={nap.taiLai}
        />
      }
    >
      {/* Đang đào sâu → bảng chi tiết ngay dưới đường đào sâu (như các màn khác). */}
      {dangDao && vm && !nap.loi && !bc.loading && vm.bang}
      {bc.loading || (nap.dangTai && !vm) ? (
        <KhungCho
          the={["Nhập hàng", "Trả NCC", "Đã thanh toán", "Thưởng, hỗ trợ", "Công nợ còn lại"]}
          chon={xemTheo}
          bang={dangDao ? st.dao[st.dao.length - 1].l : nhanGoc}
          bieuDo={view === "docs" ? null : view === "time" ? "Nhập hàng theo thời gian" : "Top 10 nhà cung cấp"}
        />
      ) : nap.loi ? (
        <LoiDocSo text={`Đọc số mua hàng hỏng: ${nap.loi}. Màn này không hiện số 0 thay cho phần lỗi.`} onThuLai={nap.taiLai} />
      ) : vm ? (
        <>
          {nap.data?.thieu && <ChuaDu text="Số liệu quá lớn, đang hiện 20.000 dòng đầu — số có thể thiếu." />}
          {Math.abs(vm.lech) >= 1 && (
            <div className="rounded-xl bg-warning-container px-3.5 py-3 text-[13px] font-medium leading-relaxed text-on-warning-container" data-testid="mua-lech-so">
              Công nợ NCC đang mở (màn Công nợ NCC) lệch {soDu(Math.abs(vm.lech))} so với sổ chi tiết của màn này — có khoản đã tất toán mà tiền đã trả khác tiền nợ (dữ liệu cũ). Công nợ còn lại ở đây theo sổ chi tiết.
            </div>
          )}
          <HangKpi kpis={vm.kpis} />
          {vm.rong && !dangDao ? (
            <KhongCoSo
              text={`${tenKy(st.ky)} chưa có phiếu nhập, trả hàng hay thanh toán NCC nào${E.loc.ncc?.length ? " của NCC đang lọc" : ""} — đổi kỳ sang Tháng trước?`}
              nut={{ label: "Xem tháng trước", onClick: () => dat({ ky: "lastmonth", dao: [] }) }}
            />
          ) : (
            <>
              {xemTheo}
              {!dangDao && vm.bang}
              {vm.bieuDo}
            </>
          )}
        </>
      ) : null}
    </KhungBaoCao>
  )
}
