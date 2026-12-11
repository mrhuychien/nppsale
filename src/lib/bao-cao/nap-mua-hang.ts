/**
 * MUA HÀNG cho Báo cáo tổng hợp (`/bao-cao/mua-hang`) — chủ nhà 11/12/2026: "Viết thêm cho tao tab Mua hàng trong Báo cáo
 * tổng quan · Doanh số nhập hàng NCC (ngày, tuần, tháng, năm ) · Doanh số hàng trả NCC · Đã thanh toán · Thưởng, hỗ trợ ·
 * Công nợ còn lại"; hỏi lại "Thưởng, hỗ trợ" lấy từ đâu → "chính là khoản chiết khấu trên đơn nhập của NCC".
 *
 * MỘT SỔ CHUYỂN ĐỘNG dựng từ `payables` (nguồn sự thật của công nợ NCC): mỗi khoản nợ một bút toán theo NGÀY CHỨNG TỪ, mỗi
 * lần trả tiền một bút toán theo NGÀY TRẢ.
 *   · Phiếu nhập hoàn thành (`purchase_invoices.payable_id`) — ngày nhập `invoice_date`. Nhập hàng = tiền phiếu + chiết
 *     khấu (TRƯỚC chiết khấu); Thưởng, hỗ trợ = Σ giảm giá dòng + giảm giá phiếu (`complete_purchase_invoice`, mig 145: tiền
 *     phiếu = Σ(SL × giá − giảm giá dòng) + VAT − giảm giá phiếu); nợ tăng đúng tiền phiếu = Nhập − Thưởng.
 *   · Phiếu nhập kho có công nợ NCC (`post_stock_import`, mig 219 — không có phiếu nhập) — ngày ghi sổ phiếu kho; Nhập hàng
 *     = tiền nợ, không có chiết khấu.
 *   · Phiếu trả NCC (`supplier_returns.payable_credit_id`, dòng nợ ÂM) — ngày trả `return_date`.
 *   · Tiền trả (`payable_payments`) — ngày trả `paid_at` (giờ VN); các phần của CÙNG một phiếu chi (mig 242) là một chứng
 *     từ. `paid` lớn hơn tổng các lần trả (nợ đầu kỳ nhập sẵn tiền đã trả, dữ liệu cũ) → "Đã thanh toán — không có phiếu
 *     chi" theo ngày của khoản (như sổ chi tiết NCC, `soChiTietNoNcc`).
 *   · Nợ đầu kỳ đứng ĐẦU SỔ (`ngay` = "" — trước mọi kỳ, như sổ chi tiết NCC); công nợ lập tay / chứng từ khác → Nợ khác.
 * Dư nợ tại X = Σ bút toán có ngày ≤ X, nên mỗi dòng (ngày / tuần / tháng / năm / NCC) đều đúng
 *   Cuối kỳ = Đầu kỳ + Nhập hàng − Thưởng, hỗ trợ − Trả NCC − Đã thanh toán + Nợ khác.
 * Tới hôm nay = Σ(amount − paid) — cùng số `tongNoNcc` của màn Công nợ NCC khi dữ liệu sạch; lệch thì màn báo (`lechSoNo`).
 * ⚠ KHÔNG tính lùi theo TỪNG KHOẢN như công nợ khách (`noTaiNgay`): phiếu chi trả trước dời phần tiền sang khoản nợ sinh SAU
 *   (`_don_tra_truoc_ncc`, mig 242 — giữ `paid_at`); tính theo khoản là mất tiền trả trước ở mọi ngày trước khoản mới.
 * ⚠ Đọc PHẲNG từng bảng rồi ghép trên máy (không nhúng bảng): sổ giả e2e không nối bảng nhúng, và một câu nhúng hỏng là hỏng
 *   cả màn.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { docDuHoacNem, docTheoLoId } from "@/lib/supabase/aggregate"
import { vnDateOf } from "@/lib/analytics/sales"
import { tongNoNcc } from "@/lib/payables/so-no-ncc"
import { khoaThoiGian, laNgay, type CotThoiGian, type DoHat } from "./ky"

type Trang = PromiseLike<{ data: unknown; error: { message: string } | null; count?: number | null }>

// ---------------------------------------------------------------- dữ liệu thô

/** Một khoản nợ NCC (`payables`). */
export interface NoMuaTho {
  id: string
  supplier_id: string
  amount: number | string | null
  paid: number | string | null
  status: string | null
  created_at: string
  invoice_number: string | null
  opening_balance: boolean | null
  stock_entry_id: string | null
}

/** Một lần trả tiền vào một khoản (`payable_payments`). `supplier_payment_id` = phần của phiếu chi NCC (mig 242). */
export interface TraTienMuaTho {
  id: string
  payable_id: string
  amount: number | string | null
  paid_at: string | null
  method?: string | null
  supplier_payment_id?: string | null
}

/** Phiếu nhập đã hoàn thành (có khoản nợ). `discount` = giảm giá phiếu. */
export interface PhieuNhapMuaTho {
  id: string
  payable_id: string | null
  receipt_code: string | null
  invoice_number: string | null
  invoice_date: string | null
  discount: number | string | null
}

export interface PhieuTraMuaTho {
  id: string
  payable_credit_id: string | null
  return_code: string | null
  return_date: string | null
}

/** Phiếu chi trả NCC (mig 242) — mã của nhóm phần tiền, và dòng trả trước của nó. */
export interface PhieuChiMuaTho {
  id: string
  code: string
  prepay_payable_id?: string | null
}

/** Phiếu kho của khoản nợ không có phiếu nhập — phiếu nhập kho (`post_stock_import`). */
export interface PhieuKhoMuaTho {
  id: string
  entry_code: string | null
  type: string | null
  posted_at: string | null
}

export interface SoMuaTho {
  no: readonly NoMuaTho[]
  traTien: readonly TraTienMuaTho[]
  phieuNhap: readonly PhieuNhapMuaTho[]
  phieuTra: readonly PhieuTraMuaTho[]
  phieuChi: readonly PhieuChiMuaTho[]
  phieuKho: readonly PhieuKhoMuaTho[]
  /** Σ giảm giá dòng theo phiếu nhập — chỉ các phiếu có ngày nhập trong cửa sổ đã đọc (`napCkDong`). */
  ckDong: ReadonlyMap<string, number>
}

// ---------------------------------------------------------------- sổ bút toán

/** nhap: phiếu nhập / nhập kho · tra: trả NCC · tt: tiền đã trả · khac: nợ đầu kỳ, công nợ lập tay, chứng từ khác. */
export type LoaiButToan = "nhap" | "tra" | "tt" | "khac"

export type KieuChungTuMua = "pn" | "nk" | "ptncc" | "pc" | "tt" | "san" | "dau-ky" | "lap-tay" | "tra-truoc"

export const NHAN_CHUNG_TU_MUA: Record<KieuChungTuMua, string> = {
  pn: "Phiếu nhập",
  nk: "Phiếu nhập kho",
  ptncc: "Trả hàng NCC",
  pc: "Phiếu chi trả NCC",
  tt: "Trả tiền NCC",
  san: "Đã thanh toán — không có phiếu chi",
  "dau-ky": "Nợ đầu kỳ",
  "lap-tay": "Công nợ lập tay",
  "tra-truoc": "Trả trước NCC",
}

export interface ButToanMua {
  ncc: string
  /** Ngày VN "YYYY-MM-DD"; "" = đầu sổ (nợ đầu kỳ — trước mọi kỳ). */
  ngay: string
  loai: LoaiButToan
  /** Đổi dư nợ phải trả NCC: + tăng, − giảm. */
  no: number
  /** Nhập hàng TRƯỚC chiết khấu (chỉ loại nhap). */
  nhap: number
  /** Chiết khấu trên phiếu nhập — thưởng, hỗ trợ (chỉ loại nhap). */
  ck: number
  /** Khoá chứng từ — các phần của một phiếu chi chung một khoá. */
  ct: string
  kieu: KieuChungTuMua
  ma: string
  href: string
  /** Số hoá đơn của NCC gõ trên phiếu nhập (khi khác mã phiếu). */
  soHdNcc?: string | null
}

const so = (v: unknown) => Number(v) || 0
/** Tiền về đồng — ⚠ `numeric` của Postgres có phần lẻ; cộng số thực nhiều lần lệch nhị phân. */
const tron2 = (v: number) => Math.round(v * 100) / 100
const ngayCua = (s: string | null | undefined): string => {
  const d = (s ?? "").slice(0, 10)
  return laNgay(d) ? d : ""
}
const ngayGhi = (iso: string | null | undefined) => (iso ? ngayCua(vnDateOf(iso)) : "")

/** Dựng sổ bút toán. Khoản nợ / lần trả của khoản không đọc được (thiếu quyền, chạm trần) thì bỏ — màn đã báo thiếu. */
export function dungButToan(t: SoMuaTho): ButToanMua[] {
  const pn = new Map<string, PhieuNhapMuaTho>()
  for (const p of t.phieuNhap) if (p.payable_id) pn.set(p.payable_id, p)
  const pt = new Map<string, PhieuTraMuaTho>()
  for (const p of t.phieuTra) if (p.payable_credit_id) pt.set(p.payable_credit_id, p)
  const truoc = new Map<string, PhieuChiMuaTho>()
  for (const p of t.phieuChi) if (p.prepay_payable_id) truoc.set(p.prepay_payable_id, p)
  const tenPc = new Map(t.phieuChi.map((p) => [p.id, p]))
  const kho = new Map(t.phieuKho.map((p) => [p.id, p]))
  const daTra = new Map<string, number>()
  for (const x of t.traTien) daTra.set(x.payable_id, (daTra.get(x.payable_id) || 0) + so(x.amount))

  const out: ButToanMua[] = []
  const khoan = new Map<string, { r: NoMuaTho; ma: string; ngay: string }>()
  for (const r of t.no) {
    const amt = so(r.amount)
    const ghi = ngayGhi(r.created_at)
    const hd = r.invoice_number?.trim() || null
    let b: Omit<ButToanMua, "ncc" | "no" | "ct">
    const n = pn.get(r.id)
    const tr = pt.get(r.id)
    const c = truoc.get(r.id)
    const k = r.stock_entry_id ? kho.get(r.stock_entry_id) : undefined
    if (n) {
      const ck = tron2((t.ckDong.get(n.id) || 0) + so(n.discount))
      const ma = n.receipt_code || hd || "Phiếu nhập"
      b = { ngay: ngayCua(n.invoice_date) || ghi, loai: "nhap", nhap: tron2(amt + ck), ck, kieu: "pn", ma, href: `/purchasing/receipts/${n.id}`, soHdNcc: hd && hd !== ma ? hd : null }
    } else if (tr) {
      b = { ngay: ngayCua(tr.return_date) || ghi, loai: "tra", nhap: 0, ck: 0, kieu: "ptncc", ma: tr.return_code || hd || "Trả NCC", href: `/purchase-returns/${tr.id}` }
    } else if (c) {
      b = { ngay: ghi, loai: "khac", nhap: 0, ck: 0, kieu: "tra-truoc", ma: c.code || "Trả trước NCC", href: `/finance/phieu-chi-ncc/${c.id}` }
    } else if (r.opening_balance) {
      b = { ngay: "", loai: "khac", nhap: 0, ck: 0, kieu: "dau-ky", ma: hd || "Nợ đầu kỳ", href: `/payables/${r.id}` }
    } else if (k && k.type === "import") {
      b = { ngay: ngayGhi(k.posted_at) || ghi, loai: "nhap", nhap: amt, ck: 0, kieu: "nk", ma: k.entry_code || hd || "Phiếu nhập kho", href: `/inventory/entries/${k.id}`, soHdNcc: hd }
    } else {
      b = { ngay: ghi, loai: "khac", nhap: 0, ck: 0, kieu: "lap-tay", ma: hd || "Công nợ", href: `/payables/${r.id}` }
    }
    khoan.set(r.id, { r, ma: b.ma, ngay: b.ngay })
    // Phiếu nhập 0đ (giảm giá hết — hàng tặng) vẫn có khoản nợ 0đ: giữ phần Nhập / Thưởng của nó.
    if (amt !== 0 || b.nhap || b.ck) out.push({ ...b, ncc: r.supplier_id, no: amt, ct: `no-${r.id}` })
    // Đã trả mà không có lần trả nào ghi lại (nợ đầu kỳ nhập sẵn `paid`, dữ liệu cũ) — theo ngày của khoản.
    const san = tron2(so(r.paid) - (daTra.get(r.id) || 0))
    if (Math.abs(san) >= 0.5) {
      out.push({ ncc: r.supplier_id, ngay: b.ngay, loai: "tt", no: -san, nhap: 0, ck: 0, ct: `san-${r.id}`, kieu: "san", ma: b.ma, href: `/payables/${r.id}` })
    }
  }
  for (const x of t.traTien) {
    const kh = khoan.get(x.payable_id)
    const tien = so(x.amount)
    if (!kh || !tien) continue
    const sp = x.supplier_payment_id || null
    out.push({
      ncc: kh.r.supplier_id,
      ngay: ngayGhi(x.paid_at) || kh.ngay,
      loai: "tt",
      no: -tien,
      nhap: 0,
      ck: 0,
      ct: sp ? `pc-${sp}` : `tt-${x.id}`,
      kieu: sp ? "pc" : "tt",
      ma: sp ? tenPc.get(sp)?.code || "Phiếu chi trả NCC" : kh.ma,
      href: sp ? `/finance/phieu-chi-ncc/${sp}` : `/payables/${x.payable_id}`,
    })
  }
  return out
}

/**
 * Công nợ còn phải trả theo sổ Công nợ NCC (`tongNoNcc`, dòng chưa 'paid') trừ dư nợ cuối của sổ bút toán. ≠ 0 khi có
 * khoản đã tất toán mà tiền trả khác tiền nợ (dữ liệu cũ, mig 167) — màn báo, không lặng lẽ hiện một số khác màn Công nợ NCC.
 */
export function lechSoNo(t: Pick<SoMuaTho, "no">, bt: readonly ButToanMua[]): number {
  return tron2(tongNoNcc(t.no.map((r) => ({ amount: so(r.amount), paid: so(r.paid), status: r.status || "" }))) - bt.reduce((s, x) => s + x.no, 0))
}

// ---------------------------------------------------------------- cộng sổ

export interface SoKyMua {
  /** Dư nợ trước kỳ. */
  dau: number
  /** Nhập hàng trước chiết khấu. */
  nhap: number
  /** Thưởng, hỗ trợ (chiết khấu trên phiếu nhập). */
  ck: number
  /** Trả NCC (số dương). */
  tra: number
  /** Đã thanh toán (số dương). */
  tt: number
  /** Nợ khác (công nợ lập tay…), có dấu. */
  khac: number
  /** Dư nợ cuối kỳ = dau + nhap − ck − tra − tt + khac. */
  cuoi: number
  /** Số chứng từ trong kỳ: phiếu nhập (kể cả nhập kho) · phiếu trả · lần chi. */
  nNhap: number
  nTra: number
  nTt: number
}

export const soKyRong = (): SoKyMua => ({ dau: 0, nhap: 0, ck: 0, tra: 0, tt: 0, khac: 0, cuoi: 0, nNhap: 0, nTra: 0, nTt: 0 })

type Gom = SoKyMua & { _ct: { nhap: Set<string>; tra: Set<string>; tt: Set<string> } }
const gomRong = (): Gom => ({ ...soKyRong(), _ct: { nhap: new Set(), tra: new Set(), tt: new Set() } })

function congVao(g: Gom, x: ButToanMua) {
  switch (x.loai) {
    case "nhap":
      g.nhap += x.nhap
      g.ck += x.ck
      g._ct.nhap.add(x.ct)
      break
    case "tra":
      g.tra -= x.no
      g._ct.tra.add(x.ct)
      break
    case "tt":
      g.tt -= x.no
      g._ct.tt.add(x.ct)
      break
    default:
      g.khac += x.no
  }
}

/** Phát sinh ròng của kỳ (đổi dư nợ). */
export const phatSinh = (s: Pick<SoKyMua, "nhap" | "ck" | "tra" | "tt" | "khac">) => s.nhap - s.ck - s.tra - s.tt + s.khac

function chot(g: Gom, dau: number): SoKyMua {
  return {
    dau: tron2(dau),
    nhap: tron2(g.nhap),
    ck: tron2(g.ck),
    tra: tron2(g.tra),
    tt: tron2(g.tt),
    khac: tron2(g.khac),
    cuoi: tron2(dau + phatSinh(g)),
    nNhap: g._ct.nhap.size,
    nTra: g._ct.tra.size,
    nTt: g._ct.tt.size,
  }
}

export type LocButToan = (x: ButToanMua) => boolean
const tatCa: LocButToan = () => true

/** Số của kỳ [a, b]. */
export function congKyMua(bt: readonly ButToanMua[], a: string, b: string, qua: LocButToan = tatCa): SoKyMua {
  const g = gomRong()
  let dau = 0
  for (const x of bt) {
    if (!qua(x)) continue
    if (x.ngay < a) dau += x.no
    else if (x.ngay <= b) congVao(g, x)
  }
  return chot(g, dau)
}

export interface DongThoiGianMua extends SoKyMua {
  k: string
  r: [string, string]
}

/**
 * Một dòng cho mỗi cột thời gian (ngày / tuần / tháng / năm — `chiaThoiGian`), dư nợ CHẠY: đầu kỳ dòng sau = cuối kỳ dòng
 * trước. Các cột phải liền nhau và phủ kín kỳ (như `chiaThoiGian` trả).
 */
export function theoThoiGianMua(bt: readonly ButToanMua[], cot: readonly CotThoiGian[], g: DoHat, qua: LocButToan = tatCa): DongThoiGianMua[] {
  if (!cot.length) return []
  const a = cot[0].r[0]
  const b = cot[cot.length - 1].r[1]
  const m = new Map<string, Gom>()
  let dau = 0
  for (const x of bt) {
    if (!qua(x)) continue
    if (x.ngay < a) {
      dau += x.no
      continue
    }
    if (x.ngay > b) continue
    const k = khoaThoiGian(g, x.ngay)
    let e = m.get(k)
    if (!e) m.set(k, (e = gomRong()))
    congVao(e, x)
  }
  return cot.map((c) => {
    const s = chot(m.get(c.k) || gomRong(), dau)
    dau = s.cuoi
    return { ...s, k: c.k, r: c.r }
  })
}

/** Số của kỳ [a, b] theo từng NCC — chỉ NCC có phát sinh hoặc có dư nợ đầu / cuối kỳ. */
export function theoNccMua(bt: readonly ButToanMua[], a: string, b: string, qua: LocButToan = tatCa): Map<string, SoKyMua> {
  const m = new Map<string, { g: Gom; dau: number }>()
  for (const x of bt) {
    if (!qua(x) || x.ngay > b) continue
    let e = m.get(x.ncc)
    if (!e) m.set(x.ncc, (e = { g: gomRong(), dau: 0 }))
    if (x.ngay < a) e.dau += x.no
    else congVao(e.g, x)
  }
  const out = new Map<string, SoKyMua>()
  m.forEach((e, ncc) => {
    const s = chot(e.g, e.dau)
    if (s.dau || s.cuoi || s.nhap || s.ck || s.tra || s.tt || s.khac) out.set(ncc, s)
  })
  return out
}

export interface ChungTuMuaKy {
  ct: string
  kieu: KieuChungTuMua
  ma: string
  href: string
  soHdNcc: string | null
  ncc: string
  ngay: string
  nhap: number
  ck: number
  tra: number
  tt: number
  khac: number
}

/** Chứng từ phát sinh trong [a, b] — các phần của một phiếu chi là MỘT dòng; mới trước. */
export function chungTuKyMua(bt: readonly ButToanMua[], a: string, b: string, qua: LocButToan = tatCa): ChungTuMuaKy[] {
  const m = new Map<string, ChungTuMuaKy>()
  for (const x of bt) {
    if (!qua(x) || x.ngay < a || x.ngay > b) continue
    let e = m.get(x.ct)
    if (!e) m.set(x.ct, (e = { ct: x.ct, kieu: x.kieu, ma: x.ma, href: x.href, soHdNcc: x.soHdNcc ?? null, ncc: x.ncc, ngay: x.ngay, nhap: 0, ck: 0, tra: 0, tt: 0, khac: 0 }))
    if (x.ngay < e.ngay) e.ngay = x.ngay
    if (x.loai === "nhap") {
      e.nhap += x.nhap
      e.ck += x.ck
    } else if (x.loai === "tra") e.tra -= x.no
    else if (x.loai === "tt") e.tt -= x.no
    else e.khac += x.no
  }
  return Array.from(m.values())
    .map((e) => ({ ...e, nhap: tron2(e.nhap), ck: tron2(e.ck), tra: tron2(e.tra), tt: tron2(e.tt), khac: tron2(e.khac) }))
    .sort((x, y) => y.ngay.localeCompare(x.ngay) || x.ma.localeCompare(y.ma, "vi"))
}

/** Lọc NCC của thanh lọc — so thẳng mã NCC của bút toán (không đi qua mặt hàng như `quaLoc`). */
export function locNccMua(ncc: readonly string[] | undefined): LocButToan {
  if (!ncc?.length) return tatCa
  const s = new Set(ncc)
  return (x) => s.has(x.ncc)
}

// ---------------------------------------------------------------- đọc sổ

export interface SoMuaDoc extends Omit<SoMuaTho, "ckDong"> {
  thieu: boolean
}

/**
 * Đọc CẢ SỔ nợ NCC (mọi khoản, mọi lần trả — dư nợ chạy cần từ đầu sổ) và chứng từ gốc của từng khoản.
 * ⚠ Bảng phụ đọc riêng và nuốt lỗi: phiếu chi NCC (sổ chưa chạy mig 242 / vai không đọc được) → các lần trả hiện từng lần;
 *   phiếu kho (RLS) → khoản của phiếu nhập kho rơi vào Nợ khác. Tiền và dư nợ không đổi.
 */
export async function napSoMua(sb: SupabaseClient, orgId: string): Promise<SoMuaDoc> {
  const [no, traTien, phieuNhap, phieuTra, phanPc] = await Promise.all([
    docDuHoacNem<NoMuaTho>(
      (from, to): Trang =>
        sb.from("payables")
          .select("id, supplier_id, amount, paid, status, created_at, invoice_number, opening_balance, stock_entry_id", { count: "exact" })
          .eq("org_id", orgId).order("id").range(from, to) as unknown as Trang,
      "đọc công nợ NCC"
    ),
    docDuHoacNem<TraTienMuaTho>(
      (from, to): Trang =>
        sb.from("payable_payments").select("id, payable_id, amount, paid_at, method", { count: "exact" }).order("id").range(from, to) as unknown as Trang,
      "đọc tiền trả NCC"
    ),
    docDuHoacNem<PhieuNhapMuaTho>(
      (from, to): Trang =>
        sb.from("purchase_invoices")
          .select("id, payable_id, receipt_code, invoice_number, invoice_date, discount", { count: "exact" })
          .eq("org_id", orgId).not("payable_id", "is", null).order("id").range(from, to) as unknown as Trang,
      "đọc phiếu nhập"
    ),
    docDuHoacNem<PhieuTraMuaTho>(
      (from, to): Trang =>
        sb.from("supplier_returns")
          .select("id, payable_credit_id, return_code, return_date", { count: "exact" })
          .eq("org_id", orgId).not("payable_credit_id", "is", null).order("id").range(from, to) as unknown as Trang,
      "đọc phiếu trả NCC"
    ),
    // Cột mới (mig 242) đọc RIÊNG như chi tiết NCC: sổ chưa chạy 242 thì lượt này hỏng → các lần trả hiện từng lần.
    docDuHoacNem<{ id: string; supplier_payment_id: string }>(
      (from, to): Trang =>
        sb.from("payable_payments").select("id, supplier_payment_id", { count: "exact" })
          .not("supplier_payment_id", "is", null).order("id").range(from, to) as unknown as Trang,
      "đọc phần tiền của phiếu chi NCC"
    ).catch(() => ({ rows: [] as { id: string; supplier_payment_id: string }[], truncated: false })),
  ])
  const phan = new Map(phanPc.rows.map((p) => [p.id, p.supplier_payment_id]))
  const tra = traTien.rows.map((x) => ({ ...x, supplier_payment_id: phan.get(x.id) ?? null }))
  const coPhieu = new Set<string>([...phieuNhap.rows.map((p) => p.payable_id as string), ...phieuTra.rows.map((p) => p.payable_credit_id as string)])
  const khoCanDoc = no.rows.filter((r) => r.stock_entry_id && !coPhieu.has(r.id)).map((r) => r.stock_entry_id as string)
  const [phieuChi, phieuKho] = await Promise.all([
    docDuHoacNem<PhieuChiMuaTho>(
      (from, to): Trang =>
        sb.from("supplier_payments").select("id, code, prepay_payable_id", { count: "exact" }).eq("org_id", orgId).order("id").range(from, to) as unknown as Trang,
      "đọc phiếu chi NCC"
    ).then((r) => r.rows, () => [] as PhieuChiMuaTho[]),
    docTheoLoId<PhieuKhoMuaTho>(
      khoCanDoc,
      (lo, from, to) => sb.from("stock_entries").select("id, entry_code, type, posted_at", { count: "exact" }).in("id", lo).order("id").range(from, to),
      "đọc phiếu nhập kho"
    ).catch(() => [] as PhieuKhoMuaTho[]),
  ])
  return {
    no: no.rows,
    traTien: tra,
    phieuNhap: phieuNhap.rows,
    phieuTra: phieuTra.rows,
    phieuChi,
    phieuKho,
    thieu: no.truncated || traTien.truncated || phieuNhap.truncated || phieuTra.truncated || phanPc.truncated,
  }
}

/**
 * Phiếu nhập có ngày nhập trong [tu, den] — các phiếu cần đọc giảm giá dòng. Phiếu KHÔNG có ngày nhập (cột cho trống) đứng
 * theo ngày ghi khoản nợ (`dungButToan`) — luôn đọc, không thì thưởng dòng của nó mất mà phần nhập vẫn hiện.
 */
export function phieuNhapTrongKy(phieuNhap: readonly PhieuNhapMuaTho[], tu: string, den: string): string[] {
  return phieuNhap.filter((p) => {
    const d = ngayCua(p.invoice_date)
    return !d || (d >= tu && d <= den)
  }).map((p) => p.id)
}

/**
 * Σ giảm giá dòng (`purchase_invoice_lines.line_discount`) theo phiếu nhập — chỉ các phiếu `ids` (phiếu của kỳ đang xem),
 * chỉ dòng có giảm giá. ⚠ Đọc hỏng thì NÉM: Thưởng, hỗ trợ thiếu trông y như số thật.
 */
export async function napCkDong(sb: SupabaseClient, ids: readonly string[]): Promise<Map<string, number>> {
  const dong = await docTheoLoId<{ invoice_id: string; line_discount: number | string | null }>(
    ids,
    (lo, from, to) =>
      sb.from("purchase_invoice_lines").select("id, invoice_id, line_discount", { count: "exact" })
        .in("invoice_id", lo).gt("line_discount", 0).order("id").range(from, to),
    "đọc giảm giá dòng phiếu nhập"
  )
  const m = new Map<string, number>()
  for (const l of dong) m.set(l.invoice_id, (m.get(l.invoice_id) || 0) + so(l.line_discount))
  return m
}
