"use client"

/**
 * MÀN 2 — BÁN HÀNG (`/bao-cao/ban-hang`). Spec mục 4, thiết kế 26/09/2026.
 * "Bán được gì, cho ai, ai bán, đơn đặt ra sao?"
 * - Nguồn [Hoá đơn] (doanh thu thật) · [Đơn đặt] (số hoạt động — băng hổ phách).
 * - Xem theo: Thời gian · Mặt hàng · Nhà cung cấp · Khách · Kênh · Nhân viên (chủ nhà 27/09/2026 bỏ
 *   Thương hiệu, Nhóm khách, Tỉnh). Bấm dòng / cột / thanh = đào sâu; điểm cuối là chứng từ.
 * - ⚠ Không còn "Nhóm hàng" (`products.category`): chủ nhà 03/10/2026 "gộp Nhóm hàng vào NCC" →
 *   "Bỏ luôn trường nhóm hàng". Chỗ của nó là "Nhà cung cấp" (NCC chính của mặt hàng).
 * - NVBH: lọc nhân viên khoá vào chính mình, không có cột lãi, và CHỈ doanh số theo Ngày / Tuần / Tháng (chủ nhà 13/11/2026:
 *   "Sửa Nvbh chỉ được xem doanh số tổng bán (ngày,tuần,tháng)") — `chiDoanhSoTong`: chỉ chế độ Thời gian, nguồn Hoá đơn, thẻ
 *   Doanh thu thuần + Hàng trả, cột Doanh thu / Hàng trả / DT thuần; không chiều khác, không Đơn đặt, không lọc, không bấm đào
 *   sâu / xem chứng từ, không khối hàng trả / giảm giá, không xuất Excel.
 */
import { useMemo, useRef, useState } from "react"
import { useBaoCao } from "@/hooks/use-bao-cao"
import { KhungBaoCao, type MatDao } from "./khung"
import { ThanhLoc } from "./thanh-loc"
import { HangKpi, HangChon, CongTacDoan, BangHoPhach, KhoiGap, KhungCho, KhongCoSo, LoiDocSo, ChuaDu, type TheKpi } from "./khoi"
import { BieuDoCot, BieuDoNgang, type CotBD } from "./bieu-do"
import { BangBaoCao, type CotBang, type DongBang } from "./bang"
import { XemNhanhChungTu, type ChungTuMo } from "./xem-nhanh"
import { useNap, nhoTam, layDanhMuc, luaChonLoc, tenGiaTri, xuatExcel } from "./dung-chung"
import { chiTietBan, chiTietDat } from "@/lib/bao-cao/xuat-chi-tiet"
import { createClient } from "@/lib/supabase/client"
import { hienSLTheoDonVi } from "@/lib/analytics/sl-theo-don-vi"
import { chenhThuan, chenhTra, thueLamTronNv, tongChenhLech } from "@/lib/analytics/chenh-lech"
import { kyTheoMa, chiTieuKy, congNgay, soNgay, doHat, hatTrongBo, chiaThoiGian, khoaThoiGian, nhanKhoang, tenKy, cuaSoNap, DS_DO_HAT, type Ky } from "@/lib/bao-cao/ky"
import { chiDoanhSoTong, hieuLuc, MAC_DINH_MAN, type BuocDao } from "@/lib/bao-cao/trang-thai"
import { congBan, gomBan, congDat, gomDat, quaLoc, maChuaCoGiaVon, hienSoLuong, chuaXuatDong, CHUA_CO, type DanhMucBC, type DongBan, type DongDat, type LoaiLoc, type NhomBan, type NhomDat } from "@/lib/bao-cao/cong"
import { soGon, phanTram, soSanh, duongXuHuong, soDu } from "@/lib/bao-cao/so"
import { napSoBan } from "@/lib/bao-cao/nap-ban-hang"
import { napDonDat } from "@/lib/bao-cao/nap-don-dat"
import { loadDebtByCustomer } from "@/lib/sell/debt"
import { GIAI_THICH } from "@/lib/bao-cao/giai-thich"

type Xem = "time" | "prod" | "ncc" | "cust" | "channel" | "staff" | "docs"

const CHIEU: Record<Exclude<Xem, "docs">, { label: string; loc?: LoaiLoc; tiep: Xem }> = {
  time: { label: "Thời gian", tiep: "cust" },
  prod: { label: "Mặt hàng", loc: "prod", tiep: "cust" },
  ncc: { label: "Nhà cung cấp", loc: "ncc", tiep: "prod" },
  cust: { label: "Khách", loc: "cust", tiep: "prod" },
  channel: { label: "Kênh", loc: "channel", tiep: "cust" },
  staff: { label: "Nhân viên", loc: "staff", tiep: "cust" },
}
const DS_XEM = Object.keys(CHIEU) as Exclude<Xem, "docs">[]
/** Thẻ số NVBH còn thấy — chỉ doanh số (chủ nhà 13/11/2026). */
const THE_NVBH = ["net", "ret"]

function khoaChieu(xem: Exclude<Xem, "docs" | "time">, dm: DanhMucBC) {
  return (l: { kh: string; nv: string; sp: string }) => {
    switch (xem) {
      case "prod": return l.sp
      case "cust": return l.kh
      case "staff": return l.nv
      /* NCC chính của mặt hàng (id) — mặt hàng chưa gán NCC gộp về "(Chưa có)", như ô lọc NCC. */
      case "ncc": return dm.sp.get(l.sp)?.ncc || CHUA_CO
      case "channel": return dm.khach.get(l.kh)?.kenh || CHUA_CO
    }
  }
}

function tenDong(xem: Exclude<Xem, "docs" | "time">, k: string, dm: DanhMucBC): { n: string; s: string } {
  if (xem === "prod") {
    const p = dm.sp.get(k)
    return { n: p?.ten || "Không rõ mặt hàng", s: [p?.sku, p?.ncc ? dm.ncc.get(p.ncc) : ""].filter(Boolean).join(" · ") }
  }
  if (xem === "cust") {
    const c = dm.khach.get(k)
    return { n: c?.ten || "Khách đã xoá", s: c?.kenh || "" }
  }
  if (xem === "staff") return { n: dm.nv.get(k) || "Chưa gán nhân viên", s: "" }
  if (xem === "ncc") return { n: tenGiaTri(dm, "ncc", k), s: "" }
  return { n: k || CHUA_CO, s: "" }
}

/**
 * Theo thời gian: ngày / tuần / tháng KHÔNG có doanh số thì bỏ khỏi BẢNG (chủ nhà 27/09/2026:
 * "các ngày có doanh số bằng 0 thì bỏ khỏi bảng"). Biểu đồ vẫn đủ trục ngày để thấy nhịp bán.
 * ⚠ Ngày có trả hàng mà không bán vẫn giữ — doanh thu thuần của ngày đó âm, bỏ đi là lệch tổng.
 */
export const coBan = (x: { rev?: number; ret?: number }) => (x.rev || 0) !== 0 || (x.ret || 0) !== 0
export const coDat = (x: { val?: number }) => (x.val || 0) !== 0

interface DuLieu {
  dm: DanhMucBC
  /** Dòng bán của cửa sổ KỲ NÀY (`cuaSoNap().nay`). */
  ban: DongBan[]
  /** Dòng bán của phần kỳ trước nằm ngoài cửa sổ kỳ này — nạp riêng, giá vốn bình quân của riêng nó. */
  banTruoc: DongBan[]
  dat: DongDat[]
  hoaDon: Awaited<ReturnType<typeof napSoBan>>["hoaDon"]
  phieuTra: Awaited<ReturnType<typeof napSoBan>>["phieuTra"]
  don: Awaited<ReturnType<typeof napDonDat>>["don"]
  /** Mức doanh số chung A / tháng (cài đặt lương), 0 = chưa đặt. */
  chiTieuThang: number
  thieu: boolean
}

type NhomBC = DongBang & Partial<NhomBan> & Partial<NhomDat> & { k?: string; r?: [string, string] }

export function ManBanHang() {
  const bc = useBaoCao("reports", MAC_DINH_MAN["/bao-cao/ban-hang"])
  const { dat, daoThem, veBuoc, doiXem, homNay, khoaNV, xemGiaVon, orgId } = bc
  /** NVBH: chỉ doanh số tổng theo Ngày / Tuần / Tháng (chủ nhà 13/11/2026) — trạng thái ép ở `chiDoanhSoTong`. */
  const chiTong = !!khoaNV
  const st = chiTong ? chiDoanhSoTong(bc.st) : bc.st
  const nguon = st.nguon
  // Đường dẫn cũ `xem=brand|cgroup|province` (đã bỏ) → về Thời gian.
  const xemGoc = st.xem in CHIEU ? st.xem : "time"
  const E = hieuLuc(st, xemGoc, khoaNV)
  const ky: Ky = kyTheoMa(st.ky, homNay, st.ca, st.cb)
  const [a, b] = E.khoang || [ky.a, ky.b]
  const len = soNgay(a, b) + 1
  const cmp = E.khoang ? ([congNgay(a, -len), congNgay(a, -1)] as const) : ky.cmp
  // Kỳ này nạp nguyên kỳ đang chọn, kỳ trước nạp riêng — giá vốn bình quân không trộn hai kỳ (`cuaSoNap`).
  const cs = cuaSoNap(ky, E.khoang, cmp && st.soSanh ? cmp : null)
  const [n0, n1] = cs.nay
  const kt = cs.truoc
  /** Gom thời gian: theo độ dài kỳ; NVBH tự chọn Ngày / Tuần / Tháng (`hat` — "year" gõ tay không tính). */
  const g = chiTong ? hatTrongBo(st.hat, DS_DO_HAT, a, b) : doHat(a, b)

  const nap = useNap<DuLieu>(
    orgId
      ? async () => {
          const sb = createClient()
          // Danh mục và số đọc SONG SONG — `napSoBan` chỉ đợi danh mục lúc tính.
          const dmP = layDanhMuc(orgId)
          const dmV = dmP.then((x) => x.dm)
          const [sb1, sb2, sd, chiTieuThang] = await Promise.all([
            nguon === "inv" ? nhoTam(`ban|${orgId}|${n0}|${n1}`, () => napSoBan(sb, orgId, n0, n1, dmV)) : null,
            nguon === "inv" && kt ? nhoTam(`ban|${orgId}|${kt[0]}|${kt[1]}`, () => napSoBan(sb, orgId, kt[0], kt[1], dmV)) : null,
            nguon === "ord" ? napDonDat(sb, orgId, kt ? kt[0] : n0, n1) : null,
            // Mức doanh số chung A (hr_salary_config) — qua RPC một số (mig 196); lỗi thì ẩn cột chỉ tiêu.
            nguon === "inv"
              ? Promise.resolve(sb.rpc("my_sales_target")).then(
                  (r) => (r.error ? 0 : Number(r.data) || 0),
                  () => 0
                )
              : 0,
          ])
          const { dm, thieu } = await dmP
          return {
            dm,
            ban: sb1?.dong || [],
            banTruoc: sb2?.dong || [],
            hoaDon: sb1?.hoaDon || new Map(),
            phieuTra: sb1?.phieuTra || [],
            dat: sd?.dong || [],
            don: sd?.don || new Map(),
            chiTieuThang,
            thieu: thieu || !!sb1?.thieu || !!sb2?.thieu || !!sd?.thieu,
          }
        }
      : null,
    `${orgId}|${nguon}|${n0}|${n1}|${kt ? kt.join() : ""}`
  )
  const dm = nap.data?.dm || null
  // ⚠ Bước đào sâu của đường dẫn cũ (`pgroup`, `brand`… đã bỏ) → về Thời gian, không vỡ trang (`CHIEU[view]` rỗng).
  const view: Xem = E.xem === "docs" || E.xem in CHIEU ? (E.xem as Xem) : "time"
  // Công nợ hiện tại chỉ là cột phụ của chế độ Khách — đọc riêng khi mở chế độ đó, không bắt mọi
  // lượt mở Bán hàng đọc cả sổ công nợ.
  const noKhach = useNap<Record<string, number> | null>(
    orgId && nguon === "inv" && view === "cust" ? () => loadDebtByCustomer().catch(() => null) : null,
    `${orgId}|no|${nguon === "inv" && view === "cust"}`
  )
  const [ct, setCt] = useState<ChungTuMo | null>(null)
  const [batThem, setBatThem] = useState<string[]>([])
  const xuatRef = useRef<(() => (string | number)[][]) | null>(null)

  const coChieu = (x: string): x is Exclude<Xem, "docs"> => x in CHIEU
  const cacXem = DS_XEM.filter((v) => !(khoaNV && v === "staff"))

  const vm = useMemo(() => {
    if (!nap.data || !dm) return null
    const d = nap.data
    const trong = <T extends { ngay: string }>(x: T, p: string, q: string) => x.ngay >= p && x.ngay <= q
    const loc = E.loc
    const qua = (x: { kh: string; nv: string; sp: string; trangThai?: string; nguoiTao?: string }) => quaLoc(x, loc, dm)
    const dsThoiGian = chiaThoiGian(a, b, g)
    /* NVBH chỉ xem tổng — dòng / cột không bấm đào sâu được (`undefined` = bảng, biểu đồ vẽ không bấm). */
    const onDong = chiTong ? undefined : (x: NhomBC) => () => {
      if (view === "time") daoThem({ l: x._n, v: CHIEU.time.tiep, f: { range: x.r! } })
      else if (coChieu(view)) {
        const c = CHIEU[view]
        const locTiep = c.tiep !== "time" && c.tiep !== "docs" ? CHIEU[c.tiep].loc : undefined
        const tiep = locTiep && loc[locTiep]?.length === 1 ? "docs" : c.tiep
        daoThem({ l: x._n, v: tiep, f: { [c.loc!]: x.k! } })
      }
    }
    if (nguon === "inv") {
      const cur = d.ban.filter((l) => trong(l, a, b) && qua(l))
      // Kỳ trước: phần trong cửa sổ kỳ này lấy từ lượt nạp kỳ này, phần ngoài từ lượt nạp riêng (hai cửa sổ không chồng).
      const prev = cmp && st.soSanh ? [...d.ban, ...d.banTruoc].filter((l) => trong(l, cmp[0], cmp[1]) && qua(l)) : null
      const T = congBan(cur)
      const TP = prev ? congBan(prev) : null
      const thieuGV = xemGiaVon ? maChuaCoGiaVon(cur, dm) : []
      const theoNgay = (f: (l: DongBan) => number) => {
        const v = new Array(len).fill(0)
        for (const l of cur) v[soNgay(a, l.ngay)] += f(l)
        return duongXuHuong(v)
      }
      const kpisDu: TheKpi[] = [
        { id: "net", label: "Doanh thu thuần", value: soGon(T.net), info: GIAI_THICH.net, delta: soSanh(T.net, TP?.net, true), spark: theoNgay((l) => (l.loai > 0 ? l.tien : -l.tien)), onClick: () => doiXem("time") },
        { id: "ret", label: "Hàng trả", value: soGon(T.ret), info: GIAI_THICH.ret, delta: soSanh(T.ret, TP?.ret, false), spark: theoNgay((l) => (l.loai < 0 ? l.tien : 0)), onClick: () => doiXem("time") },
        ...(xemGiaVon
          ? [{ id: "gp", label: "Lãi gộp", value: soGon(T.gp), info: GIAI_THICH.gp, sub: `Biên ${phanTram(T.net ? T.gp / T.net : 0)}${thieuGV.length ? ` · ${thieuGV.length} mã chưa có giá nhập` : ""}`, tone: thieuGV.length ? "warning" : undefined, delta: soSanh(T.gp, TP?.gp, true), spark: theoNgay((l) => l.loai * (l.tien - l.giaVon)), onClick: () => (setBatThem(["gp", "margin"]), doiXem("time")) } satisfies TheKpi]
          : []),
        { id: "nInv", label: "Số hoá đơn", value: soDu(T.nInv), info: GIAI_THICH.nInv, delta: soSanh(T.nInv, TP?.nInv, true), onClick: () => daoThem({ l: "Hoá đơn", v: "docs" }) },
        { id: "avg", label: "TB / hoá đơn", value: soGon(T.avg), info: GIAI_THICH.avg, delta: soSanh(T.avg, TP?.avg, true), onClick: () => (setBatThem(["avg"]), doiXem("time")) },
      ]
      // NVBH: chỉ thẻ doanh số (thuần + hàng trả), thẻ không bấm (Số hoá đơn bấm là mở danh sách chứng từ).
      const kpis = chiTong ? kpisDu.filter((k) => THE_NVBH.includes(k.id)).map((k) => ({ ...k, onClick: undefined })) : kpisDu
      let bang: React.ReactNode = null
      let bieuDo: React.ReactNode = null
      let tenXuat = ""
      if (view === "docs") {
        /* ⚠ DT THUẦN CỦA TỪNG CHỨNG TỪ (CLAUDE.md: "Tiền của một hóa đơn trong danh sách là số còn lại sau hàng trả"):
           hoá đơn trừ phiếu trả gắn vào nó (dòng trả trong kỳ, đã qua lọc); phiếu trả không gắn hoá đơn nào trong danh
           sách là một dòng riêng (số âm). Σ danh sách = DT thuần của dòng vừa bấm. Bản cũ chỉ cộng dòng bán mà ghi
           "DT thuần" (rà báo cáo 09/10/2026). */
        const traTheoId = new Map(d.phieuTra.map((r) => [r.id, r]))
        const theoHd = new Map<string, { ban: number; tra: number }>()
        for (const l of cur) {
          if (l.loai < 0) continue
          const e = theoHd.get(l.hd) || { ban: 0, tra: 0 }
          e.ban += l.tien
          theoHd.set(l.hd, e)
        }
        const traRieng = new Map<string, number>()
        for (const l of cur) {
          if (l.loai > 0) continue
          const hd = traTheoId.get(l.ct)?.hd
          const e = hd ? theoHd.get(hd) : undefined
          if (e) e.tra += l.tien
          else traRieng.set(l.ct, (traRieng.get(l.ct) || 0) + l.tien)
        }
        const ds = [
          ...Array.from(theoHd.entries()).map(([id, x]) => {
            const h = d.hoaDon.get(id)!
            return { _n: h.ma, _sub: tenGiaTri(dm, "cust", h.kh), id, loai: "hd" as const, ngay: h.ngay, nv: tenGiaTri(dm, "staff", h.nv), ban: x.ban, tra: x.tra, tien: x.ban - x.tra, _s: h.ngay }
          }),
          ...Array.from(traRieng.entries()).map(([id, tra]) => {
            const r = traTheoId.get(id)
            return { _n: r?.ma || "Phiếu trả", _sub: tenGiaTri(dm, "cust", r?.kh || ""), id, loai: "tra" as const, ngay: r?.ngay || "", nv: tenGiaTri(dm, "staff", r?.nv || ""), ban: 0, tra, tien: -tra, _s: r?.ngay || "" }
          }),
        ]
        type D = (typeof ds)[number]
        const cot: CotBang<D>[] = [
          { k: "ngay", label: "Ngày", f: "date", v: (x) => x.ngay },
          { k: "nv", label: "Nhân viên", f: "text", v: (x) => x.nv },
          { k: "ban", label: "Doanh thu", f: "money", v: (x) => x.ban },
          { k: "tra", label: "Hàng trả", f: "money", v: (x) => x.tra },
          { k: "tien", label: "DT thuần", f: "money", v: (x) => x.tien, bold: true },
        ]
        const nTra = traRieng.size
        tenXuat = "Hoá đơn"
        bang = (
          <BangBaoCao<D>
            khoa={`ban:docs:inv`}
            tieuDe="Hoá đơn"
            phu={`${theoHd.size} hoá đơn${nTra ? ` · ${nTra} phiếu trả không gắn hoá đơn trong danh sách` : ""}`}
            cotDau="Chứng từ"
            cot={cot}
            dong={ds}
            tong={{ _n: "Tổng", ban: ds.reduce((s, x) => s + x.ban, 0), tra: ds.reduce((s, x) => s + x.tra, 0), tien: ds.reduce((s, x) => s + x.tien, 0) } as D}
            sapMacDinh={{ k: "ngay", dir: -1 }}
            chinh="tien"
            onDong={(x) => () => setCt({ loai: x.loai, id: x.id })}
            xemGiaVon={xemGiaVon}
            xuatRef={xuatRef}
          />
        )
      } else {
        const kf = view === "time" ? (l: DongBan) => khoaThoiGian(g, l.ngay) : khoaChieu(view as Exclude<Xem, "docs" | "time">, dm)
        const m = gomBan(cur, kf, dm)
        const rong = (): NhomBan => ({ k: "", rev: 0, ret: 0, net: 0, cost: 0, gp: 0, nInv: 0, nCust: 0, avg: 0, nProd: 0, qty: 0, rqty: 0, last: "", qtyDv: {}, rqtyDv: {}, listed: 0, revTT: 0, rlisted: 0, retTT: 0, giamDon: 0 })
        const nhom: NhomBC[] =
          view === "time"
            ? dsThoiGian.map((t, i) => ({ ...(m.get(t.k) || rong()), k: t.k, _n: t.label, _sub: t.sub, _s: i, r: t.r }))
            : Array.from(m.values()).map((x) => {
                const n = tenDong(view as Exclude<Xem, "docs" | "time">, x.k, dm)
                return { ...x, _n: n.n, _sub: n.s }
              })
        const tatCa = gomBan(cur, () => "", dm).get("")
        const tong: NhomBC = { _n: "Tổng", ...T, nProd: new Set(cur.filter((l) => l.loai > 0 && l.sp).map((l) => l.sp)).size, qty: 0, rqty: 0, last: "", qtyDv: tatCa?.qtyDv || {}, rqtyDv: tatCa?.rqtyDv || {}, listed: tatCa?.listed || 0, revTT: tatCa?.revTT || 0, rlisted: tatCa?.rlisted || 0, retTT: tatCa?.retTT || 0, giamDon: tatCa?.giamDon || 0 }
        // Chỉ tiêu mỗi nhân viên = mức doanh số chung A (cài đặt lương) quy theo số ngày của kỳ.
        const chiTieu = d.chiTieuThang ? chiTieuKy(d.chiTieuThang, a, b) : 0
        const M = {
          rev: { k: "rev", label: "Doanh thu", f: "money", v: (x: NhomBC) => x.rev } as CotBang<NhomBC>,
          ret: { k: "ret", label: "Hàng trả", f: "money", v: (x: NhomBC) => x.ret } as CotBang<NhomBC>,
          net: { k: "net", label: "DT thuần", f: "money", v: (x: NhomBC) => x.net, bold: true } as CotBang<NhomBC>,
          nInv: { k: "nInv", label: "Số HĐ", f: "int", v: (x: NhomBC) => x.nInv } as CotBang<NhomBC>,
          gp: { k: "gp", label: "Lãi gộp", f: "money", v: (x: NhomBC) => x.gp, cost: true, opt: true } as CotBang<NhomBC>,
          margin: { k: "margin", label: "Biên %", f: "pct", v: (x: NhomBC) => (x.net ? (x.gp || 0) / x.net : null), cost: true, opt: true } as CotBang<NhomBC>,
          nCust: { k: "nCust", label: "Khách mua", f: "int", v: (x: NhomBC) => x.nCust } as CotBang<NhomBC>,
          avg: { k: "avg", label: "TB / HĐ", f: "money", v: (x: NhomBC) => (x.nInv ? (x.net || 0) / x.nInv : 0) } as CotBang<NhomBC>,
          share: { k: "share", label: "% tổng", f: "share", v: (x: NhomBC) => x.net } as CotBang<NhomBC>,
          nProd: { k: "nProd", label: "Số mặt hàng", f: "int", v: (x: NhomBC) => x.nProd } as CotBang<NhomBC>,
          last: { k: "last", label: "Lần mua cuối", f: "date", v: (x: NhomBC) => x.last || null } as CotBang<NhomBC>,
          perCust: { k: "perCust", label: "TB / khách", f: "money", v: (x: NhomBC) => (x.nCust ? (x.net || 0) / x.nCust : 0) } as CotBang<NhomBC>,
        }
        const phu = (c: CotBang<NhomBC>) => ({ ...c, opt: true })
        let cot: CotBang<NhomBC>[]
        switch (view) {
          case "time":
            cot = chiTong ? [M.rev, M.ret, M.net] : [M.rev, M.ret, M.net, M.nInv, M.gp, M.margin, phu(M.nCust), phu(M.avg)]
            break
          case "prod":
            cot = [
              { k: "qty", label: "Số lượng", f: "qty", v: (x) => hienSoLuong(dm.sp.get(x.k || ""), x.qty || 0), noTot: true },
              M.net,
              M.share,
              phu(M.ret),
              { k: "rqty", label: "SL trả", f: "qty", v: (x) => hienSoLuong(dm.sp.get(x.k || ""), x.rqty || 0), noTot: true, opt: true },
              M.gp,
              M.margin,
              { k: "ap", label: "Giá bán TB", f: "money", v: (x) => (x.qty ? (x.rev || 0) / x.qty : 0), noTot: true, opt: true },
              phu(M.nCust),
            ]
            break
          case "ncc":
            cot = [M.net, M.share, M.nProd, M.gp, M.margin]
            break
          case "cust": {
            // Dòng Tổng = Σ nợ của ĐÚNG các khách đang có trong bảng (bản cũ cộng nợ của mọi khách, kể cả khi đang lọc).
            const noTong = nhom.reduce((s, x) => s + (x.k ? noKhach.data?.[x.k] ?? 0 : 0), 0)
            cot = [
              M.net,
              M.nInv,
              M.last,
              phu(M.share),
              phu(M.ret),
              M.gp,
              { k: "debt", label: "Công nợ hiện tại", f: "money", v: (x) => (x.k ? noKhach.data?.[x.k] ?? null : noKhach.data ? noTong : null), opt: true },
              { k: "owner", label: "NV phụ trách", f: "text", v: (x) => (x.k ? tenGiaTri(dm, "staff", dm.khach.get(x.k)?.nv || "") : ""), opt: true },
            ]
            break
          }
          case "staff":
            // Như báo cáo cũ "Hàng bán theo nhân viên" (chủ nhà 27/09/2026) + chỉ tiêu từ cài đặt lương.
            cot = [
              { k: "slBan", label: "SL bán", f: "qty", v: (x) => ({ t: hienSLTheoDonVi(x.qtyDv), sub: "" }), coTong: true, wrap: true },
              /* ⚠ CHÊNH (chủ nhà 30/09/2026): "Nhân viên sửa giá loại nào -> tính phần chênh số lượng X (giá
                 sửa - giá gốc)", cả hàng đi lẫn hàng trả; "Phần giảm giá cả đơn tính riêng (tính theo đơn)". */
              { k: "listed", label: "Theo bảng giá", f: "money", v: (x) => x.listed },
              { k: "revTT", label: "Tiền theo giá HĐ", f: "money", v: (x) => x.revTT, opt: true },
              M.rev,
              { k: "diff", label: "Chênh lệch bán", f: "money", v: (x) => (x.revTT || 0) - (x.listed || 0) },
              /* Chủ nhà 29/10/2026: Doanh thu là tiền hoá đơn (gồm VAT, sau giảm giá đơn), chênh tính trước thuế → cột cho đủ vế:
                 Doanh thu − Theo bảng giá = Chênh lệch bán − Giảm giá đơn + Thuế + làm tròn (`thueLamTronNv`, một luật với
                 Báo cáo › Nhân viên). */
              { k: "thueLamTron", label: "Thuế + làm tròn", f: "money", v: (x) => thueLamTronNv(x.rev || 0, x.revTT || 0, x.giamDon) },
              { k: "giamDon", label: "Giảm giá đơn", f: "money", v: (x) => (x.giamDon ? -x.giamDon : 0) },
              { k: "slTra", label: "SL trả", f: "qty", v: (x) => ({ t: hienSLTheoDonVi(x.rqtyDv), sub: "" }), coTong: true, wrap: true },
              { ...M.ret, label: "Giá trị trả", v: (x: NhomBC) => (x.ret ? -x.ret : 0) },
              /* Chủ nhà 03/11/2026: "phần chênh lệch trả tính sai: phải là giá trị âm" — hàng trả tính ÂM (`chenhTra`): trả lại
                 đúng giá đã bán trên bảng giá → âm (thu hồi). Một luật với Báo cáo › Nhân viên. */
              { k: "diffTra", label: "Chênh lệch trả", f: "money", v: (x) => chenhTra(x.retTT || 0, x.rlisted || 0) },
              M.net,
              /* Chủ nhà 12/10/2026: chênh thuần = chênh bán + chênh trả (`chenhThuan`) — chênh trả âm là phần thu hồi. */
              { k: "diffNet", label: "Chênh lệch thuần", f: "money", v: (x) => chenhThuan((x.revTT || 0) - (x.listed || 0), chenhTra(x.retTT || 0, x.rlisted || 0)) },
              /* Chủ nhà 12/10/2026: "Thêm cột tổng chênh lệch = chênh lệch thuần - giảm giá đơn" — một luật với Báo cáo › Nhân viên. */
              { k: "tongChenh", label: "Tổng chênh lệch", f: "money", v: (x) => tongChenhLech(chenhThuan((x.revTT || 0) - (x.listed || 0), chenhTra(x.retTT || 0, x.rlisted || 0)), x.giamDon) },
              ...(chiTieu
                ? [
                    { k: "target", label: "Chỉ tiêu", f: "money", v: (x: NhomBC) => (x.k ? chiTieu : null), noTot: true } as CotBang<NhomBC>,
                    { k: "dat", label: "% đạt", f: "pct", v: (x: NhomBC) => (x.k ? (x.net || 0) / chiTieu : null), noTot: true, tone: (x: NhomBC) => ((x.net || 0) >= chiTieu ? "success" : (x.net || 0) < chiTieu * 0.7 ? "danger" : "warning") } as CotBang<NhomBC>,
                  ]
                : []),
              phu(M.nInv),
              phu(M.nCust),
              phu(M.share),
              M.gp,
              M.margin,
            ]
            break
          default:
            cot = [M.net, M.nCust, M.perCust, phu(M.share), M.gp]
        }
        const c = CHIEU[view as Exclude<Xem, "docs">]
        tenXuat = "Theo " + c.label.toLowerCase()
        bang = (
          <BangBaoCao<NhomBC>
            khoa={`ban:${view}:inv`}
            tieuDe={"Theo " + c.label.toLowerCase()}
            cotDau={view === "time" ? (g === "day" ? "Ngày" : g === "week" ? "Tuần" : "Tháng") : c.label}
            cot={cot}
            dong={view === "time" ? nhom.filter(coBan) : nhom}
            tong={tong}
            coSo={T.net}
            sapMacDinh={view === "time" ? { k: "_n", dir: 1 } : { k: "net", dir: -1 }}
            chinh="net"
            onDong={onDong}
            xemGiaVon={xemGiaVon}
            batThem={view === "time" && !chiTong ? batThem : undefined}
            xuatRef={xuatRef}
          />
        )
        if (view === "time") {
          let cv: number[] | null = null
          if (prev && cmp) {
            const mc = gomBan(prev, (l) => khoaThoiGian(g, l.ngay))
            cv = chiaThoiGian(cmp[0], cmp[1], g).map((t) => mc.get(t.k)?.net || 0)
          }
          const cotBD: CotBD[] = nhom.map((x) => ({ label: x._n.replace("Tuần ", "").replace("Tháng ", "Th"), v: x.net || 0, title: `${x._n}: ${soDu(x.net || 0)}`, onClick: onDong?.(x) }))
          bieuDo = (
            <BieuDoCot
              tieuDe={`Doanh thu thuần theo ${g === "day" ? "ngày" : g === "week" ? "tuần" : "tháng"}`}
              chuGiai={[{ label: "Kỳ này", kieu: "cot" }, ...(cv ? [{ label: "Kỳ trước", kieu: "duong" as const }] : [])]}
              cot={cotBD}
              soSanh={cv}
            />
          )
        } else {
          const xep = nhom.slice().sort((x, y) => (y.net || 0) - (x.net || 0))
          const khac = xep.slice(10).reduce((s, x) => s + (x.net || 0), 0)
          bieuDo = (
            <BieuDoNgang
              tieuDe={`Top 10 ${c.label.toLowerCase()} theo doanh thu thuần`}
              ds={[...xep.slice(0, 10).map((x) => ({ label: x._n, v: x.net || 0, onClick: onDong?.(x) })), ...(khac > 0 ? [{ label: `Khác (${xep.length - 10})`, v: khac, khac: true }] : [])]}
            />
          )
        }
      }
      /* Khối phụ: hàng trả + giảm giá trên hoá đơn — cộng từ ĐÚNG các dòng của kỳ đã qua lọc (`cur`), cùng bộ với thẻ
         KPI. ⚠ Bản cũ: khối hàng trả bỏ qua lọc Mặt hàng / NCC (liệt kê mọi phiếu, nguyên tiền ghi có), khối giảm giá
         cộng nguyên giảm giá của mọi HĐ có một dòng qua lọc — hai số khác thẻ (rà báo cáo 09/10/2026). */
      const tienTra = new Map<string, number>()
      for (const l of cur) if (l.loai < 0) tienTra.set(l.ct, (tienTra.get(l.ct) || 0) + l.tien)
      const tra = d.phieuTra
        .filter((r) => tienTra.has(r.id))
        .map((r) => ({ ...r, tien: tienTra.get(r.id) || 0 }))
        .sort((x, y) => y.ngay.localeCompare(x.ngay))
      const giam = new Map<string, { hd: Set<string>; v: number }>()
      let tongGiam = 0
      for (const l of cur) {
        if (l.loai < 0 || !l.giamDon) continue
        tongGiam += l.giamDon
        const e = giam.get(l.nv) || { hd: new Set<string>(), v: 0 }
        e.hd.add(l.hd)
        e.v += l.giamDon
        giam.set(l.nv, e)
      }
      return {
        kpis,
        bang,
        bieuDo: view === "docs" ? null : bieuDo,
        tenXuat,
        // Sheet "Chi tiết dòng" của file Excel — mọi dòng hàng đã qua bộ lọc (chủ nhà 02/10/2026).
        chiTiet: () => chiTietBan({ dong: cur, dm, hoaDon: d.hoaDon, phieuTra: d.phieuTra, giaVon: xemGiaVon }),
        rong: !cur.some((l) => l.loai > 0),
        thieuGV: thieuGV.length ? (
          <KhoiGap
            tieuDe={`${thieuGV.length} mã hàng chưa có giá nhập — lãi gộp đang tính giá vốn 0`}
            phai={`DT ${soGon(thieuGV.reduce((s, x) => s + x.tien, 0))}`}
            testId="bc-thieu-gia-von"
            dong={thieuGV.map((x) => ({
              label: x.sku ? `${x.sku} · ${x.ten}` : x.ten,
              sub: `Bán ${hienSoLuong(dm.sp.get(x.sp), x.sl).t} · bấm để xem khách mua`,
              value: soDu(x.tien),
              onClick: () => daoThem({ l: x.ten, v: "cust", f: { prod: x.sp } }),
            }))}
          />
        ) : null,
        // NVBH: không khối hàng trả (từng phiếu, từng khách) / giảm giá (theo nhân viên) — chỉ doanh số tổng.
        phu:
          view === "docs" || chiTong ? null : (
            <>
              <KhoiGap
                tieuDe="Hàng trả trong kỳ"
                phai={`${tra.length} phiếu · ${soGon(tra.reduce((s, r) => s + r.tien, 0))}`}
                testId="bc-khoi-tra"
                dong={tra.map((r) => ({ label: `${r.ma} · ${tenGiaTri(dm, "cust", r.kh)}`, sub: [nhanKhoang(r.ngay, r.ngay), r.lyDo, r.loai].filter(Boolean).join(" · "), value: soDu(r.tien), onClick: () => setCt({ loai: "tra", id: r.id }) }))}
              />
              <KhoiGap
                tieuDe="Giảm giá trên hoá đơn"
                phai={soGon(tongGiam)}
                testId="bc-khoi-giam"
                dong={Array.from(giam.entries())
                  .sort((x, y) => y[1].v - x[1].v)
                  .map(([nv, x]) => ({ label: tenGiaTri(dm, "staff", nv), sub: `${x.hd.size} hoá đơn có giảm giá`, value: soDu(x.v) }))}
              />
            </>
          ),
      }
    }
    // ---------------- Đơn đặt
    const cur = d.dat.filter((l) => trong(l, a, b) && qua(l))
    const prev = cmp && st.soSanh ? d.dat.filter((l) => trong(l, cmp[0], cmp[1]) && qua(l)) : null
    const T = congDat(cur)
    const TP = prev ? congDat(prev) : null
    const v = new Array(len).fill(0)
    for (const l of cur) v[soNgay(a, l.ngay)] += l.tien
    const kpis: TheKpi[] = [
      { id: "on", label: "Số đơn", value: soDu(T.n), info: GIAI_THICH.order, delta: soSanh(T.n, TP?.n, true), onClick: () => daoThem({ l: "Đơn đặt", v: "docs" }) },
      { id: "ov", label: "Giá trị đặt", value: soGon(T.val), info: GIAI_THICH.order, delta: soSanh(T.val, TP?.val, true), spark: duongXuHuong(v), onClick: () => doiXem("time") },
      { id: "od", label: "Đã xuất hoá đơn", value: soGon(T.done), info: GIAI_THICH.order, onClick: () => daoThem({ l: "Đã xuất HĐ", v: "docs", f: { daXuat: true } }) },
      { id: "onx", label: "Chưa xuất", value: soGon(T.not), info: GIAI_THICH.order, tone: T.not > 0 ? "warning" : undefined, onClick: () => daoThem({ l: "Chưa xuất HĐ", v: "docs", f: { chuaXuat: true } }) },
      { id: "or", label: "Tỷ lệ xuất", value: phanTram(T.rate), info: GIAI_THICH.order },
    ]
    let bang: React.ReactNode
    let bieuDo: React.ReactNode = null
    let tenXuat = ""
    let donHien: Set<string> | null = null
    if (view === "docs") {
      const m = new Map<string, { tien: number; xuat: number; chua: number }>()
      for (const l of cur) {
        const e = m.get(l.don) || { tien: 0, xuat: 0, chua: 0 }
        e.tien += l.tien
        e.xuat += l.daXuat
        // ⚠ Chưa xuất chỉ của đơn CÒN CHỜ XUẤT — đơn Hoàn thành giao thiếu là xong (mig 217), không treo ở đây.
        e.chua += chuaXuatDong(l)
        m.set(l.don, e)
      }
      const ds = Array.from(m.entries())
        .filter(([, e]) => (E.co.chuaXuat ? e.chua > 0 : E.co.daXuat ? e.xuat > 0 : true))
        .map(([id, e]) => {
          const o = d.don.get(id)!
          return { _n: o.ma, _sub: tenGiaTri(dm, "cust", o.kh), id, ngay: o.ngay, tt: o.trangThai, tien: e.tien, xuat: e.xuat, chua: e.chua, _s: o.ngay }
        })
      donHien = new Set(ds.map((x) => x.id))
      type D = (typeof ds)[number]
      tenXuat = "Đơn đặt"
      bang = (
        <BangBaoCao<D>
          khoa="ban:docs:ord"
          tieuDe="Đơn đặt"
          phu={`${ds.length} chứng từ`}
          cotDau="Chứng từ"
          cot={[
            { k: "ngay", label: "Ngày", f: "date", v: (x) => x.ngay },
            { k: "tt", label: "Trạng thái", f: "text", v: (x) => x.tt },
            { k: "tien", label: "Giá trị đặt", f: "money", v: (x) => x.tien, bold: true },
            { k: "xuat", label: "Đã xuất", f: "money", v: (x) => x.xuat },
            { k: "chua", label: "Chưa xuất", f: "money", v: (x) => x.chua, tone: (x) => (x.chua > 0 ? "warning" : undefined) },
          ]}
          dong={ds}
          tong={{ _n: "Tổng", tien: ds.reduce((s, x) => s + x.tien, 0), xuat: ds.reduce((s, x) => s + x.xuat, 0), chua: ds.reduce((s, x) => s + x.chua, 0) } as D}
          sapMacDinh={{ k: "ngay", dir: -1 }}
          chinh="tien"
          onDong={(x) => () => setCt({ loai: "don", id: x.id })}
          xemGiaVon={xemGiaVon}
          xuatRef={xuatRef}
        />
      )
    } else {
      const kf = view === "time" ? (l: DongDat) => khoaThoiGian(g, l.ngay) : khoaChieu(view as Exclude<Xem, "docs" | "time">, dm)
      const m = gomDat(cur, kf)
      const rong = (): NhomDat => ({ k: "", n: 0, val: 0, done: 0, not: 0, rate: 0, nCust: 0 })
      const nhom: NhomBC[] =
        view === "time"
          ? dsThoiGian.map((t, i) => ({ ...(m.get(t.k) || rong()), k: t.k, _n: t.label, _sub: t.sub, _s: i, r: t.r }))
          : Array.from(m.values()).map((x) => {
              const n = tenDong(view as Exclude<Xem, "docs" | "time">, x.k, dm)
              return { ...x, _n: n.n, _sub: n.s }
            })
      const c = CHIEU[view as Exclude<Xem, "docs">]
      tenXuat = "Theo " + c.label.toLowerCase()
      bang = (
        <BangBaoCao<NhomBC>
          khoa={`ban:${view}:ord`}
          tieuDe={"Theo " + c.label.toLowerCase()}
          cotDau={view === "time" ? (g === "day" ? "Ngày" : g === "week" ? "Tuần" : "Tháng") : c.label}
          cot={[
            { k: "n", label: "Số đơn", f: "int", v: (x) => x.n },
            { k: "val", label: "Giá trị đặt", f: "money", v: (x) => x.val, bold: true },
            { k: "done", label: "Đã xuất", f: "money", v: (x) => x.done },
            { k: "not", label: "Chưa xuất", f: "money", v: (x) => x.not, tone: (x) => ((x.not || 0) > 0 ? "warning" : undefined) },
            { k: "share", label: "% tổng", f: "share", v: (x) => x.val, opt: true },
          ]}
          dong={view === "time" ? nhom.filter(coDat) : nhom}
          tong={{ _n: "Tổng", ...T }}
          coSo={T.val}
          sapMacDinh={view === "time" ? { k: "_n", dir: 1 } : { k: "val", dir: -1 }}
          chinh="val"
          onDong={onDong}
          xemGiaVon={xemGiaVon}
          xuatRef={xuatRef}
        />
      )
      if (view === "time") {
        let cv: number[] | null = null
        if (prev && cmp) {
          const mc = gomDat(prev, (l) => khoaThoiGian(g, l.ngay))
          cv = chiaThoiGian(cmp[0], cmp[1], g).map((t) => mc.get(t.k)?.val || 0)
        }
        bieuDo = (
          <BieuDoCot
            tieuDe={`Giá trị đặt theo ${g === "day" ? "ngày" : g === "week" ? "tuần" : "tháng"}`}
            chuGiai={[{ label: "Kỳ này", kieu: "cot" }, ...(cv ? [{ label: "Kỳ trước", kieu: "duong" as const }] : [])]}
            cot={nhom.map((x) => ({ label: x._n.replace("Tuần ", "").replace("Tháng ", "Th"), v: x.val || 0, title: `${x._n}: ${soDu(x.val || 0)}`, onClick: onDong?.(x) }))}
            soSanh={cv}
          />
        )
      } else {
        const xep = nhom.slice().sort((x, y) => (y.val || 0) - (x.val || 0))
        const khac = xep.slice(10).reduce((s, x) => s + (x.val || 0), 0)
        bieuDo = (
          <BieuDoNgang
            tieuDe={`Top 10 ${c.label.toLowerCase()} theo giá trị đặt`}
            ds={[...xep.slice(0, 10).map((x) => ({ label: x._n, v: x.val || 0, onClick: onDong?.(x) })), ...(khac > 0 ? [{ label: `Khác (${xep.length - 10})`, v: khac, khac: true }] : [])]}
          />
        )
      }
    }
    return {
      kpis, bang, bieuDo: view === "docs" ? null : bieuDo, tenXuat, rong: cur.length === 0, phu: null, thieuGV: null,
      // Đang xem danh sách đơn (Chưa xuất / Đã xuất) → sheet chi tiết chỉ các đơn ấy.
      chiTiet: () => chiTietDat({ dong: donHien ? cur.filter((l) => donHien!.has(l.don)) : cur, dm, don: d.don }),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nap.data, noKhach.data, dm, a, b, g, chiTong, cmp?.[0], cmp?.[1], st.soSanh, JSON.stringify(E), view, nguon, xemGiaVon, batThem])

  // Đường đào sâu
  const tenGoc = `Bán hàng · Theo ${CHIEU[xemGoc as Exclude<Xem, "docs">].label.toLowerCase()}`
  const dao: MatDao[] = [{ label: tenGoc, onClick: () => veBuoc(0) }, ...st.dao.map((s: BuocDao, i: number) => ({ label: s.l, onClick: () => veBuoc(i + 1) }))]
  // NVBH: không ô lọc nào (lọc theo khách / hàng / NCC / kênh là xem chi tiết) — còn kỳ + so với kỳ trước + thẻ "Nhân viên: tôi".
  const loai: LoaiLoc[] = chiTong ? [] : ["cust", "channel", ...(khoaNV ? [] : (["staff"] as LoaiLoc[])), "prod", "ncc", ...(nguon === "ord" ? (["ostatus"] as LoaiLoc[]) : [])]
  const nhanKy = `${tenKy(st.ky)} · ${nhanKhoang(ky.a, ky.b)}`
  const dangDao = st.dao.length > 0
  const xemTheo = chiTong ? (
    <HangChon nhan="Xem theo" ds={DS_DO_HAT.map(([k, label]) => ({ k, label, on: k === g, onClick: () => dat({ hat: k }) }))} />
  ) : (
    <HangChon nhan="Xem theo" ds={cacXem.map((v) => ({ k: v, label: CHIEU[v].label, on: v === xemGoc && !st.dao.length, onClick: () => doiXem(v) }))} />
  )
  const nhanView = view === "docs" ? (nguon === "inv" ? "Hoá đơn" : "Đơn đặt") : "Theo " + (CHIEU[view as Exclude<Xem, "docs">]?.label || "thời gian").toLowerCase()

  return (
    <KhungBaoCao
      href="/bao-cao/ban-hang"
      role={bc.user?.role}
      dao={dao}
      onBoDao={() => veBuoc(0)}
      onXuat={bc.xuatFile && !chiTong ? () => xuatExcel(`Bán hàng · ${nguon === "inv" ? "Hoá đơn" : "Đơn đặt"} · ${vm?.tenXuat || ""} · ${nhanKy}`, xuatRef.current?.(), vm ? [{ ten: "Chi tiết dòng", rows: vm.chiTiet() }] : []) : null}
      thanhLoc={
        <ThanhLoc
          che="range"
          homNay={homNay}
          maKy={st.ky}
          ca={st.ca}
          cb={st.cb}
          onKy={(ky, ca, cb) => dat({ ky, ca: ca ?? null, cb: cb ?? null, dao: [] })}
          soSanh={{ bat: st.soSanh, nhan: "So với kỳ trước", onDoi: () => dat({ soSanh: !st.soSanh }) }}
          loai={loai}
          loc={st.loc}
          luaChon={(k) => luaChonLoc(dm, k)}
          onLoc={bc.datLoc}
          onBoHet={() => dat({ loc: {} })}
          khoaNV={khoaNV ? bc.user?.full_name || "Tôi" : null}
          capNhat={nap.capNhat}
          onTaiLai={nap.taiLai}
        />
      }
    >
      {/* Đang đào sâu → bảng chi tiết ngay dưới đường đào sâu, không phải cuộn (chủ nhà 27/09/2026). */}
      {dangDao && vm && !nap.loi && !bc.loading && vm.bang}
      {/* NVBH chỉ xem doanh số (hoá đơn) — không có nút Đơn đặt. */}
      {!chiTong && (
        <div className="flex flex-wrap items-center gap-2.5">
          <CongTacDoan
            className="w-full lg:w-[220px]"
            ds={[
              { value: "inv", label: "Hoá đơn" },
              { value: "ord", label: "Đơn đặt" },
            ]}
            value={nguon}
            onChange={(v) => dat({ nguon: v as "inv" | "ord", dao: [] })}
          />
        </div>
      )}
      {nguon === "ord" && <BangHoPhach>Đây là số đơn đặt — không phải doanh thu</BangHoPhach>}
      {bc.loading || (nap.dangTai && !vm) ? (
        <KhungCho
          the={chiTong ? ["Doanh thu thuần", "Hàng trả"] : nguon === "inv" ? ["Doanh thu thuần", "Hàng trả", ...(xemGiaVon ? ["Lãi gộp"] : []), "Số hoá đơn", "TB / hoá đơn"] : ["Số đơn", "Giá trị đặt", "Đã xuất hoá đơn", "Chưa xuất", "Tỷ lệ xuất"]}
          chon={xemTheo}
          bang={nhanView}
          bieuDo={view === "docs" ? null : view === "time" ? (nguon === "inv" ? "Doanh thu thuần theo thời gian" : "Giá trị đặt theo thời gian") : `Top 10 ${(CHIEU[view as Exclude<Xem, "docs">]?.label || "").toLowerCase()}`}
        />
      ) : nap.loi ? (
        <LoiDocSo text={`Đọc số bán hàng hỏng: ${nap.loi}. Màn này không hiện số 0 thay cho phần lỗi.`} onThuLai={nap.taiLai} />
      ) : vm ? (
        <>
          {nap.data?.thieu && <ChuaDu text="Số liệu quá lớn, đang hiện 20.000 dòng đầu — thu hẹp kỳ hoặc thêm lọc." />}
          <HangKpi kpis={vm.kpis} />
          {vm.thieuGV}
          {vm.rong && !st.dao.length ? (
            <KhongCoSo
              text={`${tenKy(st.ky)} chưa có ${nguon === "inv" ? "hoá đơn" : "đơn đặt"} nào${Object.keys(st.loc).length ? " khớp lọc" : ""} — đổi kỳ sang Tháng trước?`}
              nut={{ label: "Xem tháng trước", onClick: () => dat({ ky: "lastmonth", dao: [] }) }}
            />
          ) : (
            <>
              {xemTheo}
              {!dangDao && vm.bang}
              {vm.bieuDo}
              {vm.phu}
            </>
          )}
        </>
      ) : null}
      <XemNhanhChungTu ct={ct} onDong={() => setCt(null)} />
    </KhungBaoCao>
  )
}
