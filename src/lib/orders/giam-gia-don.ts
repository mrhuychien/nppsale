/**
 * GIẢM GIÁ CỦA ĐƠN ĐI SANG HOÁ ĐƠN — một chỗ cho POS (Sửa đơn, Xuất hàng), màn Xuất hàng điện thoại và nút "Xuất đủ".
 *
 * ⚠ CHỦ NHÀ 22/12/2026: "nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng % thì thể hiện %… Chiết khấu từng dòng thì
 *   hiện ở cột Chiết khấu còn chiết khấu tổng đơn thì hiển thị ở dòng chiết khấu hóa đơn." Muốn tờ in nói đúng thì hoá đơn phải
 *   MANG THEO cả khoản giảm lẫn cách nhập.
 * ⚠ KHOẢN GIẢM CẢ ĐƠN TỪNG RƠI: "Xuất đủ" ở danh sách đơn và màn Xuất hàng điện thoại không gửi `discount`, hàm máy chủ hiểu là
 *   0 — khách bị ghi nợ cao hơn đơn đã chốt. Mọi đường xuất hàng nay gửi khoản giảm; đọc hỏng thì BÁO, không xuất mà bỏ khoản
 *   giảm.
 */

import type { SupabaseClient } from "@supabase/supabase-js"
import type { InvoiceableLine, InvoiceDraftLine } from "@/lib/orders/post-invoice"
import {
  ckPctDung, ckPctTuSo, dongPctTuNhap, oGiamDonTuSo, pctDonDung, pctDonGhiSo, type CkPctDong, type DongPctDoc,
} from "@/lib/pos/giam-pct"
import { discountAmount, type DiscountInput } from "@/lib/pos/discount"
import { giamCuaChungTu } from "@/lib/pos/invoice-discount"
import { docKemCotMoi } from "@/lib/supabase/resilient"

/**
 * Phần chọn THÊM để biết chiết khấu gõ theo % (mig 268) — luôn đi qua `docKemCotMoi` (sổ chưa có cột thì đọc lại không có nó).
 * Đầu chứng từ · dòng chứng từ · đầu đơn kèm cặp % của các dòng (đường đọc dòng qua `get_invoiceable_lines`).
 */
export const COT_PCT_DAU = ", discount_pct"
export const COT_PCT_DONG = ", discount_pct, gross_unit_price"
export const COT_PCT_DON = `${COT_PCT_DAU}, pct_dong:sales_order_lines(id${COT_PCT_DONG})`

/** Đầu đơn đọc kèm `COT_PCT_DON`. Sổ chưa chạy mig 268 thì hai trường % vắng — coi như giảm bằng tiền. */
export interface DonGiamGia {
  subtotal?: number | string | null
  discount_pct?: number | string | null
  pct_dong?: Array<{ id: string; discount_pct: number | string | null; gross_unit_price: number | string | null }> | null
}

/** Gắn cặp % (đã soát với đơn giá) vào các dòng của `get_invoiceable_lines` — hàm máy chủ ấy không trả hai cột %. */
export function ganCkPct(ds: readonly InvoiceableLine[], don: DonGiamGia | null | undefined): InvoiceableLine[] {
  const theoId = new Map((don?.pct_dong ?? []).map((d) => [d.id, d]))
  if (theoId.size === 0) return [...ds]
  return ds.map((l) => {
    const d = l.orderLineId && !l.isExchange ? theoId.get(l.orderLineId) : undefined
    const ck = d ? ckPctDung({ pct: d.discount_pct, gia: d.gross_unit_price, net: l.unitPrice, qty: l.orderedQty }) : null
    return ck ? { ...l, ckPct: ck } : l
  })
}

/** Khoản giảm CẢ TỜ của một hoá đơn đang sửa — cùng luật, dòng là dòng của chính tờ (`ReissueSeedLine`). */
export function giamCaTo(
  dong: ReadonlyArray<{ quantity: number; unitPrice: number; lineDiscount?: number; isExchange?: boolean; ckPct?: CkPctDong }>,
  dau: { subtotal?: number | string | null; discount_pct?: number | string | null }
): { tien: number; pct: number | null } {
  if (dau.subtotal === null || dau.subtotal === undefined) return { tien: 0, pct: null }
  const ban = dong.filter((l) => !l.isExchange)
  const tien = giamCuaChungTu(ban, Number(dau.subtotal))
  return { tien, pct: pctDonDung({ pct: dau.discount_pct, giam: tien, dong: dongPctTuNhap(ban) }) }
}

/** Khoản giảm CẢ ĐƠN của một đơn: số tiền (Σ SL ĐẶT × giá − `subtotal`) + % đã gõ nếu còn khớp số tiền ấy. */
export function giamCaDon(ds: readonly InvoiceableLine[], don: DonGiamGia | null | undefined): { tien: number; pct: number | null } {
  return giamCaTo(ds.map((l) => ({ ...l, quantity: l.orderedQty })), don ?? {})
}

/**
 * Ô giảm giá cả đơn của tờ đang soạn mà màn KHÔNG cho sửa (điện thoại, "Xuất đủ"): gõ theo % thì tính lại theo hàng đang xuất,
 * gõ bằng tiền thì giữ nguyên số tiền — cùng luật ô "Giảm giá đơn" của POS (`@/lib/pos/discount`). `lines` = các dòng lúc mở.
 */
export interface GiamDonMang {
  o: DiscountInput
  /** Khoản giảm lúc mở (đồng) và % phải để bằng tiền (`oGiamDonTuSo().giu`). */
  goc: { tien: number; pct: number | null }
}

export const KHONG_GIAM_DON: GiamDonMang = { o: { value: 0, unit: "vnd" }, goc: { tien: 0, pct: null } }

export function giamDonMang(giam: { tien: number; pct: number | null }, lines: readonly InvoiceDraftLine[]): GiamDonMang {
  const hang = tienHangCua(lines)
  const { o, giu } = oGiamDonTuSo({ giam: giam.tien, pct: giam.pct, nen: hang, tran: hang })
  return { o, goc: { tien: giam.tien, pct: giu } }
}

/** Tiền hàng của các dòng đang soạn (sau giảm giá dòng, trước giảm giá đơn, trước thuế). */
const tienHangCua = (lines: readonly InvoiceDraftLine[]) =>
  Math.round(lines.reduce((s, l) => s + Math.max(0, Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0))

/** Khoản giảm + % của tờ theo các dòng ĐANG soạn — số hiện trên màn, số gửi lên và số in ra là một. */
export function giamDonGui(g: GiamDonMang, lines: readonly InvoiceDraftLine[]): { discount: number; discountPct: number | null } {
  const discount = discountAmount(g.o, tienHangCua(lines))
  return {
    discount,
    discountPct: pctDonDung({ pct: pctDonGhiSo(g.o, discount, g.goc), giam: discount, dong: dongPctTuNhap(lines) }),
  }
}

/** Đọc phần giảm giá của một đơn cho đường xuất hàng không có màn soạn. Đọc hỏng thì NÉM. */
export async function docDonGiamGia(sb: SupabaseClient, orderId: string): Promise<DonGiamGia> {
  const { data, error } = await docKemCotMoi((moi) =>
    sb.from("sales_orders").select(`subtotal${moi ? COT_PCT_DON : ""}`).eq("id", orderId).maybeSingle()
  )
  if (error) throw new Error(`Chưa đọc được giảm giá của đơn: ${error.message}`)
  if (!data) throw new Error("Không tìm thấy đơn hàng, hoặc bạn không có quyền xem nó.")
  return data as unknown as DonGiamGia
}

/** Cặp % của các dòng HOÁ ĐƠN / ĐƠN đọc thẳng từ sổ, soát với đơn giá — vắng thì `undefined` để trải vào dòng. */
export function ckPctCuaDongSo(l: DongPctDoc): { ckPct?: CkPctDong } {
  const ck = ckPctTuSo(l)
  return ck ? { ckPct: ck } : {}
}
