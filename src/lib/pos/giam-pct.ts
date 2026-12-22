/**
 * CHIẾT KHẤU GÕ THEO % — PHẦN NHỚ ĐỂ HIỆN LẠI ĐÚNG CÁCH NHẬP (mig 268).
 *
 * ⚠ CHỦ NHÀ 22/12/2026 (mẫu in hoá đơn): "nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng % thì thể hiện %. VD
 *   giảm giá 5% thì trên phiếu phần chiết khấu hiện 5% chứ ko hiện số tiền."
 *
 * Sổ vẫn tính TIỀN như cũ (đơn giá sau giảm, `subtotal` sau giảm). Hai cột mới chỉ để HIỆN:
 *   · dòng: CẶP `discount_pct` (% đã gõ) + `gross_unit_price` (đơn giá TRƯỚC khoản giảm ấy — có thể khác giá bảng);
 *   · cả đơn / hoá đơn: `discount_pct`.
 *
 * ⚠ LUÔN SOÁT VỚI TIỀN TRƯỚC KHI DÙNG. Preview và production chung một sổ: bản app cũ sửa giá mà không biết hai cột này, nên %
 *   nằm trong sổ có thể đã cũ. Lệch tiền thì coi như không có % (hiện số tiền) — in "5%" cho một khoản không phải 5% là sai tiền
 *   trên giấy.
 * ⚠ KHÔNG ĐOÁN NGƯỢC % từ số tiền: giảm 50.000đ trên 1.000.000đ cũng ra đúng 5%, mà người bán gõ bằng tiền.
 */

import { discountAmount, type DiscountInput } from "@/lib/pos/discount"
import { giamCuaChungTu } from "@/lib/pos/invoice-discount"

/** Khoản giảm theo % của một dòng: % đã gõ + đơn giá TRƯỚC khoản giảm ấy. */
export interface CkPctDong {
  pct: number
  gia: number
}

/** % ghi được xuống sổ: 0 < x ≤ 100, tối đa 2 số lẻ (`numeric(5,2)`). Khác thế → `null`. */
export function pctHopLe(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0 || n > 100) return null
  const tron = Math.round(n * 100) / 100
  return Math.abs(tron - n) < 1e-9 ? tron : null
}

/**
 * % của một ô giảm giá đang gõ — `null` khi gõ bằng tiền.
 *
 * ⚠ BẤM NÚT ₫ → % CŨNG RA `null` khi không tròn: `switchUnit` giữ 4 số lẻ để khỏi đổi số tiền (33.501đ → "5,0001%"). Con số ấy
 *   do máy quy đổi, không phải người bán gõ — in số tiền.
 */
export function pctGhiSo(d: DiscountInput | null | undefined): number | null {
  return d && d.unit === "pct" ? pctHopLe(d.value) : null
}

/**
 * Cặp % của một dòng còn KHỚP đơn giá sau giảm không — không khớp thì `null`.
 *
 * Dung sai: đơn giá sau giảm = (tiền hàng làm tròn − khoản giảm làm tròn) / SL rồi lại làm tròn, nên lệch tối đa 0,5 + 1/SL đồng.
 */
export function ckPctDung(o: { pct: unknown; gia: unknown; net: unknown; qty: unknown }): CkPctDong | null {
  const pct = pctHopLe(o.pct)
  const gia = Number(o.gia)
  const net = Number(o.net)
  const sl = Number(o.qty)
  if (pct === null || o.gia === null || o.gia === undefined || !(gia > 0) || !Number.isFinite(net) || !(sl > 0)) return null
  return Math.abs(net - gia * (1 - pct / 100)) <= Math.max(1, 0.5 + 1 / sl) ? { pct, gia } : null
}

/** Cặp % của dòng VỪA GÕ: `price` = giá đang gõ (trước giảm), `net` = đơn giá sẽ ghi. */
export function ckPctCuaDong(o: { price: number; qty: number; net: number; discount?: DiscountInput | null }): CkPctDong | null {
  return ckPctDung({ pct: pctGhiSo(o.discount), gia: o.price, net: o.net, qty: o.qty })
}

/**
 * Sửa một dòng đang soạn. Gõ lại giá / đơn vị / giảm giá là % của sổ (`ckPct`) hết nghĩa — kể cả khi ra đúng số tiền cũ: đổi 5%
 * sang 50.000đ thì tờ in phải hiện 50.000đ. Đổi số lượng, ghi chú… thì giữ (đơn giá lệch đi thì lúc ghi `ckPctDung` tự bỏ).
 */
export function vaDongCkPct<T extends { ckPct?: CkPctDong }>(dong: T, p: Partial<T>): T {
  const moi: T = { ...dong, ...p }
  if (("price" in p || "unit" in p || "discount" in p) && !("ckPct" in p)) delete moi.ckPct
  return moi
}

/** Dòng chứng từ như đọc từ `sales_order_lines` / `sales_invoice_lines` (hai cột mig 268 có thể vắng). */
export interface DongPctDoc {
  quantity: number | string | null
  unit_price: number | string | null
  line_discount?: number | string | null
  is_exchange?: boolean | null
  discount_pct?: number | string | null
  gross_unit_price?: number | string | null
}

/** Dòng đang SOẠN (tên trường của app) → dạng dòng để soát % — cùng một phép với dòng đọc từ sổ. */
export function dongPctTuNhap(
  ds: ReadonlyArray<{ quantity: number; unitPrice: number; lineDiscount?: number; isExchange?: boolean; ckPct?: CkPctDong }>
): DongPctDoc[] {
  return ds.map((l) => ({
    quantity: l.quantity,
    unit_price: l.unitPrice,
    line_discount: l.lineDiscount,
    is_exchange: l.isExchange,
    discount_pct: l.ckPct?.pct,
    gross_unit_price: l.ckPct?.gia,
  }))
}

/** Cặp % của một dòng ĐỌC TỪ SỔ, đã soát với đơn giá. */
export function ckPctTuSo(l: DongPctDoc): CkPctDong | null {
  return ckPctDung({ pct: l.discount_pct, gia: l.gross_unit_price, net: l.unit_price, qty: l.quantity })
}

/**
 * % của khoản giảm CẢ ĐƠN / CẢ TỜ còn khớp số tiền đã ghi không — không khớp thì `null` (hiện số tiền).
 *
 * ⚠ NỀN CỦA % KHÁC NHAU THEO MÀN: màn đơn tính trên tiền hàng TRƯỚC giảm giá dòng (`posTotals`, spec 21/09/2026 §6), màn hoá đơn
 *   trên tiền hàng SAU giảm giá dòng. Nên khoản giảm chỉ cần nằm giữa x% của hai nền ấy (cộng sai số làm tròn). Khoản giảm đã
 *   chạm trần (bằng cả tiền hàng sau giảm dòng) cũng nằm trong khoảng này.
 */
export function pctDonDung(o: { pct: unknown; giam: number; dong: readonly DongPctDoc[] }): number | null {
  const pct = pctHopLe(o.pct)
  if (pct === null || !(o.giam > 0)) return null
  let sau = 0
  let truoc = 0
  let sl = 0
  let n = 0
  for (const l of o.dong) {
    const q = Number(l.quantity) || 0
    if (l.is_exchange || q <= 0) continue
    const net = q * (Number(l.unit_price) || 0)
    const ck = ckPctTuSo(l)
    sau += net
    truoc += net + Math.max(Number(l.line_discount) || 0, ck ? q * ck.gia - net : 0)
    sl += q
    n += 1
  }
  const lech = Math.max(2, n) + (pct / 100) * 0.5 * sl
  const x = pct / 100
  return o.giam >= x * sau - lech && o.giam <= x * truoc + lech ? pct : null
}

/** % cả đơn của một chứng từ ĐỌC TỪ SỔ: khoản giảm = Σ(SL × giá) − `subtotal` (`giamCuaChungTu`), rồi soát `discount_pct`. */
export function pctDonTuSo(
  dau: { discount_pct?: number | string | null; subtotal?: number | string | null },
  dong: readonly DongPctDoc[]
): number | null {
  if (dau.subtotal === null || dau.subtotal === undefined) return null
  const giam = giamCuaChungTu(
    dong.filter((l) => !l.is_exchange).map((l) => ({ quantity: Number(l.quantity) || 0, unitPrice: Number(l.unit_price) || 0 })),
    Number(dau.subtotal) || 0
  )
  return pctDonDung({ pct: dau.discount_pct, giam, dong })
}

/**
 * Ô "Giảm giá đơn" khi MỞ LẠI một chứng từ: gõ theo % thì hiện lại %.
 *
 * ⚠ CHỈ khi % ấy trên tiền hàng đang mở ra ĐÚNG khoản giảm đã ghi. Lệch một đồng cũng để số tiền: mở đơn xem rồi lưu mà khoản
 *   giảm tự đổi là sửa chứng từ không ai bấm. Khi ấy `giu` giữ % cũ để lưu lại (không đổi gì) tờ in vẫn là "5%".
 * ⚠ `duocGo` — người đang mở có tự giảm được mức này không. NVBH không có quyền giảm mà để ô ở % thì tăng số lượng là khoản giảm
 *   tự tăng theo → bị chặn lúc lưu; để số tiền thì khoản NPP đã giảm đứng yên như trước.
 */
export function oGiamDonTuSo(o: {
  giam: number
  pct: number | null
  /** Nền tính % của màn đang mở. */
  nen: number
  /** Trần kẹp = tiền hàng sau giảm giá dòng. */
  tran: number
  duocGo?: boolean
}): { o: DiscountInput; giu: number | null } {
  if (o.pct !== null && o.giam > 0) {
    const go: DiscountInput = { value: o.pct, unit: "pct" }
    if (o.duocGo !== false && Math.min(o.tran, discountAmount(go, o.nen)) === o.giam) return { o: go, giu: null }
    return { o: { value: o.giam, unit: "vnd" }, giu: o.pct }
  }
  return { o: { value: o.giam, unit: "vnd" }, giu: null }
}

/**
 * % cả đơn đem ghi xuống sổ: ô đang gõ % → % ấy; ô để số tiền và khoản giảm Y NHƯ lúc mở chứng từ → % đang giữ hộ (`goc.pct`).
 * Đổi số tiền là bỏ %.
 */
export function pctDonGhiSo(
  d: DiscountInput | null | undefined,
  tien: number,
  goc?: { tien: number; pct: number | null } | null
): number | null {
  if (!(tien > 0)) return null
  if (d?.unit === "pct") return pctGhiSo(d)
  return goc && goc.pct !== null && goc.tien === tien ? goc.pct : null
}

/** "5%", "7,5%", "12,25%" — chữ trên tờ in và Excel. */
export function chuPct(pct: number): string {
  return `${String(Math.round(pct * 100) / 100).replace(".", ",")}%`
}
