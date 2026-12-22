/**
 * Chiết khấu gõ theo % — sổ nhớ "5%" để tờ in hiện lại đúng cách nhập (mig 268).
 *
 * Chủ nhà 22/12/2026: "nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng % thì thể hiện %… Chiết khấu từng dòng thì
 * hiện ở cột Chiết khấu còn chiết khấu tổng đơn thì hiển thị ở dòng chiết khấu hóa đơn." Tiền vẫn tính như cũ; % chỉ để hiện và
 * luôn soát với tiền. Tờ in: tests/in-hoa-don-chiet-khau.test.ts. Máy chủ: scripts/sql/thu-268-chiet-khau-phan-tram.sql.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import type { SupabaseClient } from "@supabase/supabase-js"
import {
  chuPct, ckPctCuaDong, ckPctDung, ckPctTuSo, oGiamDonTuSo, pctDonDung, pctDonGhiSo, pctDonTuSo, pctGhiSo, pctHopLe, vaDongCkPct,
  type CkPctDong,
} from "@/lib/pos/giam-pct"
import { discountAmount, lineGross, switchUnit, type DiscountInput } from "@/lib/pos/discount"
import { posTotals } from "@/lib/pos/totals"
import { posLinesToCart } from "@/lib/pos/save"
import type { PosLine } from "@/lib/pos/types"
import { cartTotals, giaTruocGiamTuSo, netPriceOf, patchLine, type CartLine } from "@/lib/sell/cart"
import { buildOrderPayload, toOrderLine } from "@/lib/sell/create-order"
import { applyOrderEdit, orderLinesToCart } from "@/lib/sell/order-edit"
import type { SellProduct } from "@/lib/sell/ref-data"
import { tachTaiTrongRpc, type OfflineOrderPayload } from "@/lib/orders/create"
import {
  dongGuiLen, giamGiaDonPayload, postInvoice, reissueInvoice, type InvoiceableLine, type InvoiceDraftLine,
} from "@/lib/orders/post-invoice"
import {
  doiGiaDong, moGiamPct, patchRowFromCart, seedForNew, seedForReissue, toDraft, toDraftCoGiam, type EditorRow, type ReissueSeedLine,
} from "@/lib/orders/invoice-editor"
import {
  COT_PCT_DON, docDonGiamGia, ganCkPct, giamCaDon, giamCaTo, giamDonGui, giamDonMang, KHONG_GIAM_DON,
} from "@/lib/orders/giam-gia-don"
import { kepGiamGia, tranGiamGia, userDiscountRulesFrom, vuotTranGiam } from "@/lib/pricing"
import { docKemCotMoi } from "@/lib/supabase/resilient"
import { gioTuBanLuu } from "@/hooks/use-sell-cart"

const PCT = (value: number): DiscountInput => ({ value, unit: "pct" })
const VND = (value: number): DiscountInput => ({ value, unit: "vnd" })
const CHU = userDiscountRulesFrom({ role: "owner" })
const nv = (q: Partial<{ allow_discount: boolean; discount_max_type: string; discount_max_value: number }>) =>
  userDiscountRulesFrom({ role: "sales", ...q })
const KHONG_QUYEN = nv({ allow_discount: false })

/** Bộ sinh số lặp lại được. */
function boSo(hat: number) {
  return (n: number) => {
    hat = (hat * 48_271) % 2_147_483_647
    return hat % n
  }
}

describe("% ghi được xuống sổ", () => {
  it.each([[5, 5], ["7.5", 7.5], [12.25, 12.25], [100, 100], [0.01, 0.01]])("%s → %s", (vao, ra) => expect(pctHopLe(vao)).toBe(ra))
  it.each([[0], [-5], [100.01], [5.0001], [4.9984], [Number.NaN], [null], [undefined], [""], ["abc"]])("%s → không ghi", (vao) =>
    expect(pctHopLe(vao)).toBeNull())
  it("ô gõ bằng tiền → null; bấm nút ₫ → % mà không tròn thì cũng là bằng tiền", () => {
    expect(pctGhiSo(PCT(5))).toBe(5)
    expect(pctGhiSo(VND(5))).toBeNull()
    // 33.501đ trên 670.000đ: nút đổi ra 5,0001% — số do máy quy đổi, không ai gõ.
    const doi = switchUnit(VND(33_501), 670_000)
    expect(doi.unit).toBe("pct")
    expect(pctGhiSo(doi)).toBeNull()
  })
  it("chữ trên tờ in", () => {
    expect([5, 7.5, 12.25, 100].map(chuPct)).toEqual(["5%", "7,5%", "12,25%", "100%"])
  })
})

describe("soát % của DÒNG với đơn giá", () => {
  it("mọi giá × SL × % gõ thật đều khớp (đơn giá sau giảm làm tròn tới đồng), kể cả SL lẻ", () => {
    const ngau = boSo(11)
    for (let i = 0; i < 3_000; i++) {
      const price = 10 * (1 + ngau(60_000))
      const qty = (1 + ngau(80)) / (ngau(4) === 0 ? 2 : 1)
      const discount = PCT((1 + ngau(9_999)) / 100)
      const net = netPriceOf({ qty, price, discount })
      expect(ckPctCuaDong({ price, qty, net, discount }), `${price} × ${qty} − ${discount.value}%`).toEqual({ pct: discount.value, gia: price })
    }
  })
  it("đơn giá đã đổi (bản app cũ sửa mà không biết cột %) → bỏ %", () => {
    expect(ckPctDung({ pct: 5, gia: 450_000, net: 427_500, qty: 2 })).toEqual({ pct: 5, gia: 450_000 })
    expect(ckPctDung({ pct: 5, gia: 450_000, net: 430_000, qty: 2 })).toBeNull()
    expect(ckPctDung({ pct: 5, gia: 450_000, net: 427_510, qty: 2 })).toBeNull()
  })
  it("không đoán ngược: giảm 45.000đ trên 900.000đ cũng ra 5% nhưng người bán gõ bằng tiền", () => {
    expect(ckPctCuaDong({ price: 450_000, qty: 2, net: 427_500, discount: VND(45_000) })).toBeNull()
    expect(ckPctTuSo({ quantity: 2, unit_price: 427_500, line_discount: 45_000 })).toBeNull()
  })
  it("thiếu nửa cặp / SL 0 / giá 0 → không có %", () => {
    expect(ckPctTuSo({ quantity: 2, unit_price: 427_500, discount_pct: 5 })).toBeNull()
    expect(ckPctTuSo({ quantity: 2, unit_price: 427_500, discount_pct: 5, gross_unit_price: null })).toBeNull()
    expect(ckPctTuSo({ quantity: 0, unit_price: 427_500, discount_pct: 5, gross_unit_price: 450_000 })).toBeNull()
    expect(ckPctTuSo({ quantity: 2, unit_price: 0, discount_pct: 5, gross_unit_price: 0 })).toBeNull()
  })
  it("số từ PostgREST về dạng chuỗi vẫn đọc được", () => {
    expect(ckPctTuSo({ quantity: "2.000", unit_price: "427500.00", discount_pct: "5.00", gross_unit_price: "450000" })).toEqual({ pct: 5, gia: 450_000 })
  })
  it("gõ lại giá / đơn vị / giảm giá thì bỏ % cũ; đổi SL, ghi chú thì giữ", () => {
    const d = { price: 427_500, unit: "thùng", discount: VND(0), qty: 2, note: "", ckPct: { pct: 5, gia: 450_000 } as CkPctDong | undefined }
    type D = Omit<typeof d, "ckPct"> & { ckPct?: CkPctDong }
    expect(vaDongCkPct<D>(d, { price: 400_000 })).not.toHaveProperty("ckPct")
    expect(vaDongCkPct<D>(d, { unit: "hộp" })).not.toHaveProperty("ckPct")
    expect(vaDongCkPct<D>(d, { discount: VND(45_000) })).not.toHaveProperty("ckPct")
    expect(vaDongCkPct<D>(d, { qty: 3, note: "x" }).ckPct).toEqual({ pct: 5, gia: 450_000 })
  })
})

describe("soát % của CẢ ĐƠN với số tiền", () => {
  const dong = [
    { quantity: 2, unit_price: 427_500, line_discount: 45_000, discount_pct: 5, gross_unit_price: 450_000 },
    { quantity: 10, unit_price: 5_000, line_discount: 0 },
  ]
  it("nền trước giảm dòng (màn đơn: 950.000) lẫn nền sau giảm dòng (màn hoá đơn: 905.000) đều nhận", () => {
    expect(pctDonDung({ pct: 10, giam: 95_000, dong })).toBe(10)
    expect(pctDonDung({ pct: 10, giam: 90_500, dong })).toBe(10)
    expect(pctDonDung({ pct: 10, giam: 90_400, dong })).toBeNull()
    expect(pctDonDung({ pct: 10, giam: 95_100, dong })).toBeNull()
  })
  it("không giảm đồng nào / không có % → null; dòng hàng đổi không tính vào nền", () => {
    expect(pctDonDung({ pct: 10, giam: 0, dong })).toBeNull()
    expect(pctDonDung({ pct: null, giam: 90_500, dong })).toBeNull()
    expect(pctDonDung({ pct: 10, giam: 90_500, dong: [...dong, { quantity: 1, unit_price: 900_000, is_exchange: true }] })).toBe(10)
  })
  it("pctDonTuSo suy khoản giảm từ `subtotal`; chưa có `subtotal` thì không nói gì", () => {
    expect(pctDonTuSo({ discount_pct: "10.00", subtotal: "814500" }, dong)).toBe(10)
    expect(pctDonTuSo({ discount_pct: 10, subtotal: 905_000 }, dong)).toBeNull()
    expect(pctDonTuSo({ discount_pct: 10, subtotal: null }, dong)).toBeNull()
    expect(pctDonTuSo({ subtotal: 814_500 }, dong)).toBeNull()
  })
  it("ô Giảm giá đơn mở lại: 5% khi ra ĐÚNG số tiền đã ghi và người mở được giảm; không thì số tiền, % giữ hộ", () => {
    const chung = { giam: 45_500, nen: 910_000, tran: 910_000 }
    expect(oGiamDonTuSo({ ...chung, pct: 5 })).toEqual({ o: PCT(5), giu: null })
    expect(oGiamDonTuSo({ ...chung, pct: 5, nen: 910_100 })).toEqual({ o: VND(45_500), giu: 5 })
    expect(oGiamDonTuSo({ ...chung, pct: 5, duocGo: false })).toEqual({ o: VND(45_500), giu: 5 })
    expect(oGiamDonTuSo({ ...chung, pct: null })).toEqual({ o: VND(45_500), giu: null })
    expect(oGiamDonTuSo({ ...chung, giam: 0, pct: 5 })).toEqual({ o: VND(0), giu: null })
  })
  it("% đem ghi: đang gõ % → %; để tiền và chưa đổi → % giữ hộ; đổi số tiền / bỏ giảm → không còn %", () => {
    const goc = { tien: 45_500, pct: 5 }
    expect(pctDonGhiSo(PCT(7), 63_700, goc)).toBe(7)
    expect(pctDonGhiSo(VND(45_500), 45_500, goc)).toBe(5)
    expect(pctDonGhiSo(VND(50_000), 50_000, goc)).toBeNull()
    expect(pctDonGhiSo(VND(45_500), 45_500, { tien: 45_500, pct: null })).toBeNull()
    expect(pctDonGhiSo(PCT(5), 0, goc)).toBeNull()
  })
})

/* ================================================================== ĐƠN HÀNG: POS và /sell */

const posDong = (p: Partial<PosLine> = {}): PosLine => ({
  key: "k", productId: "p1", sku: "SUA1", name: "Sữa", unit: "thùng", units: [{ unit_name: "thùng", conversion: 24 }], qty: 2,
  price: 450_000, listPrice: 450_000, vatRate: 0, discount: VND(0), ...p,
})
const taiTrong = (cart: CartLine[], docDiscount?: DiscountInput, docDiscountPct?: number | null): OfflineOrderPayload =>
  buildOrderPayload({
    clientRequestId: "r", orderCode: "DH", customerId: "c", customerName: "KH", paymentTerms: "COD", expectedDelivery: null,
    notes: "", cart, totals: cartTotals(cart, 0, docDiscount), createdAt: "2026-12-22T00:00:00Z", returnReason: "damaged",
    returnLines: [], docDiscountPct,
  })

describe("đơn lập ở POS", () => {
  it("dòng gõ 5%: tiền ghi như cũ (đơn giá sau giảm + line_discount), thêm cặp % + giá trước giảm", () => {
    const l = taiTrong(posLinesToCart([posDong({ discount: PCT(5) })])).lines[0]
    expect(l).toMatchObject({ unit_price: 427_500, line_discount: 45_000, line_total: 855_000, discount_pct: 5, gross_unit_price: 450_000 })
  })
  it("gõ giá 460.000 (trên giá bảng) giảm 5%: giá trước giảm là giá ĐÃ GÕ, không phải giá bảng", () => {
    const l = taiTrong(posLinesToCart([posDong({ price: 460_000, discount: PCT(5) })])).lines[0]
    expect(l).toMatchObject({ unit_price: 437_000, discount_pct: 5, gross_unit_price: 460_000 })
  })
  it("gõ 45.000đ (đúng bằng 5%): KHÔNG ghi %", () => {
    const l = taiTrong(posLinesToCart([posDong({ discount: VND(45_000) })])).lines[0]
    expect(l).toMatchObject({ unit_price: 427_500, line_discount: 45_000 })
    expect(l).not.toHaveProperty("discount_pct")
    expect(l).not.toHaveProperty("gross_unit_price")
  })
  it("đơn 5% mở lại phải để ô ở số tiền (`ckPct` giữ hộ): lưu lại vẫn ghi 5%; đơn giá khác đi thì thôi", () => {
    const giu = { discount: VND(45_000), ckPct: { pct: 5, gia: 450_000 } }
    expect(taiTrong(posLinesToCart([posDong(giu)])).lines[0]).toMatchObject({ unit_price: 427_500, discount_pct: 5, gross_unit_price: 450_000 })
    expect(taiTrong(posLinesToCart([posDong({ ...giu, qty: 4 })])).lines[0]).not.toHaveProperty("discount_pct")
  })
  it("giảm cả đơn 10%: nền của POS là tiền hàng TRƯỚC giảm dòng — tải trọng mang 10", () => {
    const lines = [posDong({ discount: PCT(5) }), posDong({ key: "k2", productId: "p2", unit: "gói", qty: 10, price: 5_000, listPrice: 5_000 })]
    const cart = posLinesToCart(lines)
    const t = posTotals({ lines, docDiscount: PCT(10) })
    expect(t.docDiscount).toBe(95_000)
    const p = buildOrderPayload({
      clientRequestId: "r", orderCode: "DH", customerId: "c", customerName: "KH", paymentTerms: "COD", expectedDelivery: null, notes: "",
      cart, totals: { ...cartTotals(cart), subtotal: t.gross - t.lineDiscount - t.docDiscount }, createdAt: "x", returnReason: "damaged",
      returnLines: [], docDiscountPct: pctDonGhiSo(PCT(10), t.docDiscount, null),
    })
    expect(p.order).toMatchObject({ subtotal: 810_000, discount_pct: 10 })
    expect(tachTaiTrongRpc(p)).toMatchObject({ order: { discount_pct: 10 }, lines: [{ discount_pct: 5, gross_unit_price: 450_000 }, {}] })
  })
  it("% không khớp số tiền thì không ghi — tờ in thà hiện tiền còn hơn hiện sai %", () => {
    expect(taiTrong(posLinesToCart([posDong()]), VND(20_000), 10).order).not.toHaveProperty("discount_pct")
    expect(taiTrong(posLinesToCart([posDong()]), VND(90_000), 10).order).toMatchObject({ discount_pct: 10 })
  })
})

/** Giá bảng thùng = 18.750 × 24 = 450.000. */
const SP = [{ id: "p1", name: "Sữa", base_unit: "hộp", sell_price: 18_750, vat_rate: 0, units: [{ unit_name: "thùng", conversion: 24 }], prices: [] }] as unknown as SellProduct[]
const dongDb = (p: Partial<Parameters<typeof orderLinesToCart>[0][number]> = {}) => ({
  id: "l1", product_id: "p1", unit_name: "thùng", quantity: 2, unit_price: 427_500, line_discount: 45_000, line_total: 855_000,
  conversion_factor: 24, note: null, vat_rate: 0, discount_pct: 5, gross_unit_price: 450_000, ...p,
}) as Parameters<typeof orderLinesToCart>[0][number]

describe("mở lại đơn", () => {
  it("dòng 5% mở lại là giá 450.000 + ô giảm 5% (trước đây thành 45.000đ, lưu một cái là mất %)", () => {
    const [l] = orderLinesToCart([dongDb()], SP, null, CHU)
    expect(l).toMatchObject({ price: 450_000, discount: PCT(5), giamGoc: 45_000 })
    expect(toOrderLine(l)).toMatchObject({ unit_price: 427_500, line_discount: 45_000, discount_pct: 5, gross_unit_price: 450_000 })
  })
  it("dòng giảm bằng tiền mở lại vẫn là tiền", () => {
    const [l] = orderLinesToCart([dongDb({ discount_pct: null, gross_unit_price: null })], SP, null, CHU)
    expect(l.discount).toEqual(VND(45_000))
    expect(toOrderLine(l)).not.toHaveProperty("discount_pct")
  })
  it("NVBH không được giảm: ô để số tiền (tăng SL khoản giảm không tự tăng), lưu lại không đổi giá thì tờ in vẫn 5%", () => {
    const [l] = orderLinesToCart([dongDb()], SP, null, KHONG_QUYEN)
    expect(l).toMatchObject({ price: 450_000, discount: VND(45_000), ckPct: { pct: 5, gia: 450_000 } })
    expect(toOrderLine(l)).toMatchObject({ unit_price: 427_500, discount_pct: 5, gross_unit_price: 450_000 })
    // Bỏ khoản giảm → về giá bảng, không còn %.
    const [bo] = patchLine([l], 0, { discount: VND(0) })
    expect(toOrderLine(bo)).toMatchObject({ unit_price: 450_000 })
    expect(toOrderLine(bo)).not.toHaveProperty("discount_pct")
    // Gõ lại đúng 45.000đ: người mở gõ bằng TIỀN → tờ in hiện tiền.
    expect(toOrderLine(patchLine([l], 0, { discount: VND(45_000) })[0])).not.toHaveProperty("discount_pct")
    // Tăng SL: khoản giảm đứng yên 45.000 → đơn giá đổi → không còn là 5%.
    expect(toOrderLine(patchLine([l], 0, { qty: 4 })[0])).not.toHaveProperty("discount_pct")
  })
  it("% trong sổ không dựng ra đúng đơn giá thì để số tiền — mở xem rồi lưu không được đổi tiền", () => {
    const g = giaTruocGiamTuSo({ unitPrice: 427_501, lineDiscount: 44_998, qty: 2, listPrice: 450_000, ck: { pct: 5, gia: 450_000 }, quyen: CHU })
    expect(g.discount).toEqual(VND(44_998))
    expect(g.ckPct).toEqual({ pct: 5, gia: 450_000 })
  })
  it("mở rồi lưu 2.000 dòng ngẫu nhiên: đơn giá, line_discount, % không đổi một đồng", () => {
    const ngau = boSo(23)
    for (let i = 0; i < 2_000; i++) {
      const gia = 500 * (1 + ngau(1_200))
      const d: CartLine = {
        productId: "p1", unit: "thùng", qty: 1 + ngau(40), price: gia, listPrice: 450_000, conversion: 24, vatRate: 0, note: "",
        discount: PCT((1 + ngau(2_000)) / 100),
      } as CartLine
      const ghi = toOrderLine(d)
      const [mo] = orderLinesToCart([dongDb({
        quantity: ghi.quantity, unit_price: ghi.unit_price, line_discount: ghi.line_discount,
        discount_pct: ghi.discount_pct ?? null, gross_unit_price: ghi.gross_unit_price ?? null,
      })], SP, null, CHU)
      const lai = toOrderLine(mo)
      expect([lai.unit_price, lai.discount_pct, lai.gross_unit_price], `${gia} × ${d.qty} − ${d.discount!.value}%`)
        .toEqual([ghi.unit_price, ghi.discount_pct, ghi.gross_unit_price])
    }
  })
})

/** Supabase giả của `applyOrderEdit`: ghi lại dòng / đầu đơn; `thieu` = các cột sổ chưa có (PGRST204, mỗi lần nêu MỘT cột). */
function soSua(thieu: string[] = [], coSan = [{ id: "l1", product_id: "p1", unit_name: "thùng" }]) {
  const ghi: Array<{ bang: string; kieu: "insert" | "update"; row: Record<string, unknown> }> = []
  const thu = (bang: string, kieu: "insert" | "update", rows: Array<Record<string, unknown>>) => {
    const la = thieu.find((c) => rows.some((r) => c in r))
    if (la) return { data: null, error: { code: "PGRST204", message: `Could not find the '${la}' column of '${bang}' in the schema cache` } }
    rows.forEach((row) => ghi.push({ bang, kieu, row }))
    return { data: [{ id: "x" }], error: null }
  }
  const from = (bang: string) => {
    let kq: unknown = { data: coSan, error: null }
    const q = {
      select: () => q, eq: () => q, in: () => q,
      insert: (r: unknown) => { kq = thu(bang, "insert", (Array.isArray(r) ? r : [r]) as Array<Record<string, unknown>>); return q },
      update: (r: Record<string, unknown>) => { kq = thu(bang, "update", [r]); return q },
      delete: () => q,
      then: (ok: (v: unknown) => unknown) => Promise.resolve(kq).then(ok),
    }
    return q
  }
  return { sb: { from } as unknown as SupabaseClient, ghi }
}
const suaDon = (sb: SupabaseClient, cart: CartLine[], docDiscount?: DiscountInput, pct?: number | null) =>
  applyOrderEdit(sb as never, {
    orderId: "o1", payload: taiTrong(cart, docDiscount, pct), cart, status: "submitted", reason: "", userId: "u1", orgId: "org1",
  })

describe("lưu lại đơn đã có", () => {
  const cart5 = posLinesToCart([posDong({ discount: PCT(5), vatRate: 0.08 })])
  const cartTien = posLinesToCart([posDong({ discount: VND(45_000), vatRate: 0.08 })])
  it("gõ % → ghi % ở dòng và ở đầu đơn", async () => {
    const { sb, ghi } = soSua()
    await suaDon(sb, cart5, VND(85_500), 10)
    expect(ghi.map((g) => `${g.bang}:${g.kieu}`)).toEqual(["sales_order_lines:update", "sales_orders:update"])
    expect(ghi[0].row).toMatchObject({ discount_pct: 5, gross_unit_price: 450_000 })
    expect(ghi[1].row).toMatchObject({ discount_pct: 10, subtotal: 769_500 })
  })
  it("đổi từ % sang tiền → XOÁ % cũ trong sổ (gửi null), không để tờ in còn 5%", async () => {
    const { sb, ghi } = soSua()
    await suaDon(sb, cartTien, VND(20_000))
    expect(ghi[0].row).toMatchObject({ discount_pct: null, gross_unit_price: null })
    expect(ghi[1].row).toMatchObject({ discount_pct: null })
  })
  it("sổ CHƯA chạy mig 268: bỏ riêng hai cột % rồi ghi lại — thuế dòng, ghi chú vẫn xuống sổ", async () => {
    const { sb, ghi } = soSua(["discount_pct", "gross_unit_price"], [])
    await suaDon(sb, cart5, VND(85_500), 10)
    expect(ghi.map((g) => `${g.bang}:${g.kieu}`)).toEqual(["sales_order_lines:insert", "sales_orders:update"])
    expect(ghi[0].row).toMatchObject({ unit_price: 427_500, vat_rate: 0.08 })
    expect(ghi[0].row).not.toHaveProperty("discount_pct")
    expect(ghi[1].row).toMatchObject({ subtotal: 769_500 })
    expect(ghi[1].row).not.toHaveProperty("discount_pct")
  })
  it("sổ chưa có cả mig 183: bỏ lần lượt từng nhóm cột, vẫn lưu được đơn", async () => {
    const { sb, ghi } = soSua(["discount_pct", "gross_unit_price", "vat_rate"], [])
    await suaDon(sb, cart5)
    expect(ghi[0].row).not.toHaveProperty("vat_rate")
    expect(ghi[0].row).toMatchObject({ unit_price: 427_500 })
  })
  it("lỗi KHÁC nhắc tên cột % (vd. CHECK) thì ném ra, không lặng lẽ bỏ % rồi báo đã lưu", async () => {
    const lanGhi: unknown[] = []
    const from = (bang: string) => {
      const kq = (e: unknown) => ({ then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: e ? null : [], error: e }).then(ok) })
      return {
        select: () => ({ eq: () => kq(null) }),
        insert: (rows: Array<Record<string, unknown>>) => {
          lanGhi.push(rows)
          return kq("discount_pct" in rows[0]
            ? { code: "23514", message: `new row for relation "${bang}" violates check constraint "sales_order_lines_discount_pct_check"` } : null)
        },
      }
    }
    await expect(suaDon({ from } as unknown as SupabaseClient, cart5)).rejects.toMatchObject({ code: "23514" })
    expect(lanGhi).toHaveLength(1)
  })
})

/* ================================================================== HOÁ ĐƠN */

const dongXuat = (p: Partial<InvoiceableLine> = {}): InvoiceableLine => ({
  orderLineId: "l1", returnLineId: null, productId: "p1", productName: "Sữa", sku: "SUA1", unitName: "thùng", conversionFactor: 24,
  orderedQty: 2, invoicedQty: 0, remainingQty: 2, unitPrice: 427_500, listPrice: 450_000, lineDiscount: 45_000, vatRate: 0,
  availableBase: 1_000, isExchange: false, note: null, ...p,
})
const MI = dongXuat({ orderLineId: "l2", productId: "p2", productName: "Mì", unitName: "gói", conversionFactor: 1, orderedQty: 10, remainingQty: 10, unitPrice: 5_000, listPrice: 5_000, lineDiscount: 0 })
/** Đơn: Sữa 2 × 450.000 − 5% = 855.000; Mì 50.000; giảm cả đơn 10% của 905.000 = 90.500 → subtotal 814.500. */
const DON = {
  subtotal: 814_500, discount_pct: "10.00",
  pct_dong: [{ id: "l1", discount_pct: "5.00", gross_unit_price: "450000" }, { id: "l2", discount_pct: null, gross_unit_price: null }],
}
const DS = ganCkPct([dongXuat(), MI], DON)

describe("giảm giá của đơn đi sang hoá đơn", () => {
  it("ganCkPct gắn cặp % vào đúng dòng, soát với đơn giá; dòng hàng đổi thì thôi", () => {
    expect(DS[0].ckPct).toEqual({ pct: 5, gia: 450_000 })
    expect(DS[1]).not.toHaveProperty("ckPct")
    expect(ganCkPct([dongXuat({ unitPrice: 430_000 })], DON)[0]).not.toHaveProperty("ckPct")
    expect(ganCkPct([dongXuat({ isExchange: true })], DON)[0]).not.toHaveProperty("ckPct")
    expect(ganCkPct([dongXuat()], { subtotal: 1 })[0]).not.toHaveProperty("ckPct")
  })
  it("giamCaDon: số tiền theo SL ĐẶT + %; sổ chưa có cột % thì chỉ có tiền; đơn chưa có subtotal thì 0", () => {
    expect(giamCaDon(DS, DON)).toEqual({ tien: 90_500, pct: 10 })
    expect(giamCaDon([dongXuat(), MI], { subtotal: 814_500 })).toEqual({ tien: 90_500, pct: null })
    expect(giamCaDon(DS, { subtotal: null })).toEqual({ tien: 0, pct: null })
    // Hàng đổi (không có dòng đơn) không tính vào tiền hàng của đơn.
    expect(giamCaDon([...DS, dongXuat({ orderLineId: null, isExchange: true, unitPrice: 900_000 })], DON).tien).toBe(90_500)
  })
  it("Xuất đủ / Xuất hàng điện thoại: xuất đủ hàng thì mang ĐÚNG khoản giảm của đơn (trước đây rơi về 0)", () => {
    const lines = toDraft(seedForNew(DS))
    expect(giamDonGui(giamDonMang(giamCaDon(DS, DON), lines), lines)).toEqual({ discount: 90_500, discountPct: 10 })
    expect(dongGuiLen(lines[0])).toMatchObject({ unit_price: 427_500, line_discount: 45_000, discount_pct: 5, gross_unit_price: 450_000 })
  })
  it("xuất ÍT hơn: gõ theo % thì tính lại trên hàng đang xuất; gõ bằng tiền thì giữ số tiền", () => {
    const lines = toDraft(seedForNew(DS)).map((l) => (l.productId === "p2" ? { ...l, quantity: 0 } : l))
    const mo = giamDonMang(giamCaDon(DS, DON), toDraft(seedForNew(DS)))
    expect(giamDonGui(mo, lines)).toEqual({ discount: 85_500, discountPct: 10 })
    const tien = giamDonMang({ tien: 90_500, pct: null }, toDraft(seedForNew(DS)))
    expect(giamDonGui(tien, lines)).toEqual({ discount: 90_500, discountPct: null })
  })
  it("% của POS tính trên nền TRƯỚC giảm dòng (95.000): để số tiền, tờ xuất đủ vẫn mang 10%", () => {
    const don = { ...DON, subtotal: 810_000 }
    const lines = toDraft(seedForNew(DS))
    const mo = giamDonMang(giamCaDon(DS, don), lines)
    expect(mo).toEqual({ o: VND(95_000), goc: { tien: 95_000, pct: 10 } })
    expect(giamDonGui(mo, lines)).toEqual({ discount: 95_000, discountPct: 10 })
    // Xuất ít hơn thì 95.000 không còn là 10% của tờ → tờ in hiện tiền.
    expect(giamDonGui(mo, lines.slice(0, 1))).toEqual({ discount: 95_000, discountPct: null })
  })
  it("giảm bằng tiền nhiều hơn hàng đang xuất thì kẹp ở tiền hàng; không giảm thì 0", () => {
    const lines = toDraft(seedForNew([MI]))
    expect(giamDonGui({ o: VND(90_500), goc: { tien: 90_500, pct: null } }, lines).discount).toBe(50_000)
    expect(giamDonGui(KHONG_GIAM_DON, lines)).toEqual({ discount: 0, discountPct: null })
  })
  it("Sửa HĐ: giamCaTo đọc khoản giảm + % của chính tờ, bỏ dòng hàng đổi", () => {
    const seed = [
      { quantity: 2, unitPrice: 427_500, lineDiscount: 45_000, ckPct: { pct: 5, gia: 450_000 } },
      { quantity: 10, unitPrice: 5_000 }, { quantity: 1, unitPrice: 0, isExchange: true },
    ]
    expect(giamCaTo(seed, { subtotal: 814_500, discount_pct: 10 })).toEqual({ tien: 90_500, pct: 10 })
    expect(giamCaTo(seed, { subtotal: 814_500 })).toEqual({ tien: 90_500, pct: null })
    expect(giamCaTo(seed, { subtotal: null, discount_pct: 10 })).toEqual({ tien: 0, pct: null })
  })
})

describe("docDonGiamGia — đọc hỏng thì NÉM, không xuất mà bỏ khoản giảm", () => {
  const so = (tra: (chon: string) => { data: unknown; error: unknown }) => {
    const chon: string[] = []
    const sb = { from: () => ({ select: (s: string) => { chon.push(s); return { eq: () => ({ maybeSingle: async () => tra(s) }) } } }) }
    return { sb: sb as unknown as SupabaseClient, chon }
  }
  it("một câu, kèm % của đơn và của các dòng", async () => {
    const { sb, chon } = so(() => ({ data: DON, error: null }))
    expect(await docDonGiamGia(sb, "o1")).toEqual(DON)
    expect(chon).toEqual([`subtotal${COT_PCT_DON}`])
    expect(COT_PCT_DON).toBe(", discount_pct, pct_dong:sales_order_lines(id, discount_pct, gross_unit_price)")
  })
  it("sổ chưa chạy mig 268 → đọc lại chỉ `subtotal`: khoản giảm vẫn đi theo, chỉ mất %", async () => {
    const { sb, chon } = so((s) => s.includes("discount_pct")
      ? { data: null, error: { code: "42703", message: "column sales_orders.discount_pct does not exist" } } : { data: { subtotal: 814_500 }, error: null })
    expect(giamCaDon([dongXuat(), MI], await docDonGiamGia(sb, "o1"))).toEqual({ tien: 90_500, pct: null })
    expect(chon).toHaveLength(2)
  })
  it("lỗi mạng / không thấy đơn → ném câu tiếng Việt", async () => {
    await expect(docDonGiamGia(so(() => ({ data: null, error: { message: "Failed to fetch" } })).sb, "o1")).rejects.toThrow(/Chưa đọc được giảm giá của đơn: Failed to fetch/)
    await expect(docDonGiamGia(so(() => ({ data: null, error: null })).sb, "o1")).rejects.toThrow(/Không tìm thấy đơn hàng/)
  })
})

describe("màn POS Xuất hàng / Sửa HĐ", () => {
  const rows = seedForNew(DS)
  it("moGiamPct: dòng 5% mở ra giá TRƯỚC giảm + “5%” ở ô Giảm giá; dòng thường để nguyên; lập tờ ra đúng tiền cũ", () => {
    const mo = moGiamPct(rows, CHU)
    expect(mo.giam).toEqual({ l1: PCT(5) })
    expect(mo.rows[0]).toMatchObject({ price: 450_000, lineDiscount: 0 })
    expect(mo.rows[0]).not.toHaveProperty("ckPct")
    expect(mo.rows[1]).toBe(rows[1])
    const [sua] = toDraftCoGiam(mo.rows, mo.giam)
    expect(sua).toMatchObject({ unitPrice: 427_500, lineDiscount: 45_000, ckPct: { pct: 5, gia: 450_000 } })
  })
  it("sửa 5% thành 7% là 7% của giá gốc, không phải 7% chồng lên 5%", () => {
    const mo = moGiamPct(rows, CHU)
    const [sua] = toDraftCoGiam(mo.rows, { ...mo.giam, l1: PCT(7) })
    expect(sua).toMatchObject({ unitPrice: 418_500, lineDiscount: 63_000, ckPct: { pct: 7, gia: 450_000 } })
  })
  it("người mở không được giảm mức ấy → giữ giá đã trừ, % đi theo dòng nên tờ in vẫn 5%", () => {
    const mo = moGiamPct(rows, KHONG_QUYEN)
    expect(mo.giam).toEqual({})
    expect(toDraftCoGiam(mo.rows, mo.giam)[0]).toMatchObject({ unitPrice: 427_500, lineDiscount: 45_000, ckPct: { pct: 5, gia: 450_000 } })
  })
  it("% không dựng ra đúng đơn giá thì không mở thành % (tờ mới lệch tiền tờ cũ)", () => {
    const mo = moGiamPct(rows.map((r) => (r.key === "l1" ? { ...r, price: 427_501 } : r)), CHU)
    expect(mo.giam).toEqual({})
    expect(mo.rows[0].price).toBe(427_501)
  })
  it("giảm bằng tiền ở ô Giảm giá → tờ hiện tiền", () => {
    const [d] = toDraftCoGiam(seedForNew([dongXuat({ unitPrice: 450_000, lineDiscount: 0 })]), { l1: VND(45_000) })
    expect(d).toMatchObject({ unitPrice: 427_500, lineDiscount: 45_000 })
    expect(d).not.toHaveProperty("ckPct")
  })
  it("giảm thêm trên dòng đã giảm bằng tiền ở đơn: không còn là một con số % nào → hiện tiền", () => {
    const [d] = toDraftCoGiam(seedForNew([dongXuat()]), { l1: PCT(2) })
    expect(d.lineDiscount).toBe(45_000 + 17_100)
    expect(d).not.toHaveProperty("ckPct")
  })
  it("gõ lại đơn giá / đổi đơn vị → khoản giảm mang từ đơn hết nghĩa (tờ in: giá mới, CK 0)", () => {
    expect(toDraft([doiGiaDong(rows[0], { price: 400_000 })])[0]).toMatchObject({ unitPrice: 400_000, lineDiscount: 0 })
    expect(toDraft([doiGiaDong(rows[0], { price: 400_000 })])[0]).not.toHaveProperty("ckPct")
    expect(doiGiaDong(rows[0], { unitName: "hộp", price: 17_812 })).toMatchObject({ lineDiscount: 0 })
    // Đổi SL, ghi chú; gõ lại đúng giá cũ: giữ nguyên.
    expect(doiGiaDong(rows[0], { qty: 1, note: "x" })).toMatchObject({ lineDiscount: 45_000, ckPct: { pct: 5, gia: 450_000 } })
    expect(doiGiaDong(rows[0], { price: 427_500 })).toMatchObject({ lineDiscount: 45_000, ckPct: { pct: 5, gia: 450_000 } })
  })
  it("tấm sửa dòng điện thoại (patchRowFromCart) theo cùng luật", () => {
    expect(patchRowFromCart(rows[0], { price: 400_000 })).toMatchObject({ price: 400_000, lineDiscount: 0 })
    expect(patchRowFromCart(rows[0], { unit: "hộp", conversion: 1, price: 17_812 })).toMatchObject({ unitName: "hộp", conversionFactor: 1, lineDiscount: 0 })
    expect(patchRowFromCart(rows[0], { qty: 1 })).toMatchObject({ qty: 1, lineDiscount: 45_000, ckPct: { pct: 5, gia: 450_000 } })
  })
  it("Sửa HĐ: cặp % của tờ cũ đi vào dòng đang sửa", () => {
    const seed: ReissueSeedLine[] = [{
      orderLineId: "l1", productId: "p1", unitName: "thùng", conversionFactor: 24, quantity: 2, unitPrice: 427_500, lineDiscount: 45_000,
      vatRate: 0, isExchange: false, productName: "Sữa", sku: "SUA1", note: null, ckPct: { pct: 5, gia: 450_000 },
    }]
    const [r] = seedForReissue([dongXuat()], seed) as EditorRow[]
    expect(r.ckPct).toEqual({ pct: 5, gia: 450_000 })
    expect(toDraft([r])[0]).toMatchObject({ lineDiscount: 45_000, ckPct: { pct: 5, gia: 450_000 } })
  })
})

describe("tải trọng gửi máy chủ", () => {
  const d = (p: Partial<InvoiceDraftLine> = {}): InvoiceDraftLine => ({
    orderLineId: "l1", productId: "p1", unitName: "thùng", conversionFactor: 24, quantity: 2, unitPrice: 427_500, lineDiscount: 45_000,
    vatRate: 0, isExchange: false, note: null, ...p,
  })
  it("dòng luôn mang hai khoá %, rỗng khi giảm bằng tiền (vắng khoá thì máy chủ lấy % của dòng đơn)", () => {
    expect(dongGuiLen(d())).toMatchObject({ discount_pct: null, gross_unit_price: null })
    expect(dongGuiLen(d({ ckPct: { pct: 5, gia: 450_000 } }))).toMatchObject({ discount_pct: 5, gross_unit_price: 450_000 })
  })
  it("% cả tờ chỉ đi khi còn đúng số tiền trên các dòng đang gửi", () => {
    expect(giamGiaDonPayload(85_500, 10, [d()])).toEqual({ discount: 85_500, discount_pct: 10 })
    expect(giamGiaDonPayload(20_000, 10, [d()])).toEqual({ discount: 20_000, discount_pct: null })
    expect(giamGiaDonPayload(0, 10, [d()])).toEqual({ discount: 0, discount_pct: null })
  })
  it("Xuất hàng và Sửa HĐ gửi cùng một bộ khoá", async () => {
    const goi: Array<{ fn: string; p: Record<string, unknown> }> = []
    const sb = {
      rpc: async (fn: string, a: Record<string, unknown>) => {
        goi.push({ fn, p: a.p as Record<string, unknown> })
        return { data: [{ invoice_id: "i", invoice_code: "HD", order_status: "completed", short_qty: 0, near_expiry_skipped: 0 }], error: null }
      },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    } as unknown as SupabaseClient
    const lines = [d({ ckPct: { pct: 5, gia: 450_000 } })]
    await postInvoice(sb, { orderId: "o1", lines, discount: 85_500, discountPct: 10 })
    await reissueInvoice(sb, "i0", { lines, discount: 85_500, discountPct: 10 } as Parameters<typeof reissueInvoice>[2])
    const rpc = goi.filter((g) => /_invoice$/.test(g.fn))
    expect(rpc.map((g) => g.fn)).toEqual(["post_invoice", "reissue_invoice"])
    for (const g of rpc) {
      expect(g.p).toMatchObject({ discount: 85_500, discount_pct: 10 })
      expect((g.p.lines as unknown[])[0]).toMatchObject({ discount_pct: 5, gross_unit_price: 450_000 })
    }
  })
})

/* ================================================================== GIỎ /sell VÀ QUYỀN GIẢM GIÁ */

describe("giỏ /sell đọc lại từ máy", () => {
  it("giảm giá cả đơn sống qua tải lại trang (trước đây gõ 5% rồi tải lại là về nguyên giá)", () => {
    expect(gioTuBanLuu({ docDiscount: PCT(5) }).docDiscount).toEqual(PCT(5))
    const sua = gioTuBanLuu({ docDiscount: VND(45_500), docDiscountGoc: 45_500, docDiscountPctGoc: 5 })
    expect(sua).toMatchObject({ docDiscount: VND(45_500), docDiscountGoc: 45_500, docDiscountPctGoc: 5 })
  })
  it("đi một vòng qua JSON (đúng cách trang lưu) không đổi gì", () => {
    const gio = gioTuBanLuu({ docDiscount: PCT(7.5), docDiscountGoc: 12, notes: "x" })
    expect(gioTuBanLuu(JSON.parse(JSON.stringify(gio)))).toEqual(gio)
  })
  it.each([[null], ["5%"], [{ value: "5", unit: "pct" }], [{ value: -5, unit: "vnd" }], [{ value: 5, unit: "usd" }], [{ value: null, unit: "pct" }]])(
    "bản lưu méo %j → không giảm", (docDiscount) => {
      expect(gioTuBanLuu({ docDiscount: docDiscount as never }).docDiscount).toBeUndefined()
    })
  it("bản lưu cũ chưa có khoá giảm giá: mở bình thường, không giảm", () => {
    expect(gioTuBanLuu({ cart: [], notes: "a" })).toMatchObject({ docDiscount: undefined, docDiscountGoc: undefined, docDiscountPctGoc: null, notes: "a" })
  })
})

describe("trần giảm giá theo % không làm hỏng con số % đã gõ", () => {
  const TRAN5 = nv({ allow_discount: true, discount_max_type: "pct", discount_max_value: 5 })
  it("gõ đúng 5% khi trần 5% trên mọi tiền hàng: giữ nguyên 5%, không thành 4,9984%", () => {
    for (let g = 10; g <= 2_000_000; g += 1_110) {
      expect(kepGiamGia(PCT(5), g, TRAN5), String(g)).toEqual(PCT(5))
      expect(vuotTranGiam(discountAmount(PCT(5), g), g, TRAN5), String(g)).toBe(false)
    }
    // 33.330đ: khoản giảm 1.667 > trần làm tròn xuống 1.666 — đúng chỗ từng ra 4,9984%.
    expect([discountAmount(PCT(5), 33_330), tranGiamGia(TRAN5, 33_330)]).toEqual([1_667, 1_666])
  })
  it("quá trần thì về đúng 5%; trần bằng tiền / gõ bằng tiền vẫn kẹp như cũ", () => {
    expect(kepGiamGia(PCT(7), 33_330, TRAN5)).toEqual(PCT(5))
    expect(kepGiamGia(VND(5_000), 33_330, TRAN5)).toEqual(VND(1_666))
    const tran10k = nv({ allow_discount: true, discount_max_type: "vnd", discount_max_value: 10_000 })
    expect(discountAmount(kepGiamGia(PCT(50), 100_000, tran10k), 100_000)).toBeLessThanOrEqual(10_000)
    expect(kepGiamGia(PCT(5), 100_000, KHONG_QUYEN)).toEqual(PCT(0))
  })
  it("vượt trần thật thì vẫn chặn: 1 đồng quá mức đã làm tròn, 6%, hoặc không có quyền", () => {
    expect(vuotTranGiam(1_667, 33_330, TRAN5)).toBe(false)
    expect(vuotTranGiam(1_668, 33_330, TRAN5)).toBe(true)
    expect(vuotTranGiam(discountAmount(PCT(6), 33_330), 33_330, TRAN5)).toBe(true)
    expect(vuotTranGiam(1, 33_330, KHONG_QUYEN)).toBe(true)
    expect(vuotTranGiam(1, 33_330, nv({ allow_discount: false, discount_max_type: "pct", discount_max_value: 5 }))).toBe(true)
    expect(vuotTranGiam(30_000, 33_330, CHU)).toBe(false)
  })
  it("nền của dòng: SL × giá trước giảm", () => {
    expect(lineGross(2, 450_000)).toBe(900_000)
  })
})

describe("docKemCotMoi", () => {
  const thu = async (loi: { code?: string; message?: string } | null) => {
    const goi: boolean[] = []
    const r = await docKemCotMoi(async (moi) => {
      goi.push(moi)
      return { data: moi ? "mới" : "cũ", error: moi ? loi : null }
    })
    return { goi, r }
  }
  it("sổ đã có cột: đúng một câu", async () => {
    expect(await thu(null)).toEqual({ goi: [true], r: { data: "mới", error: null } })
  })
  it.each([["42703", "column sales_orders.discount_pct does not exist"], ["PGRST204", "Could not find the 'discount_pct' column"]])(
    "%s → đọc lại không có cột mới", async (code, message) => {
      expect(await thu({ code, message })).toEqual({ goi: [true, false], r: { data: "cũ", error: null } })
    })
  it("lỗi khác (mạng, RLS, hết giờ) trả nguyên cho nơi gọi, không đọc lại", async () => {
    const loi = { code: "57014", message: "canceling statement due to statement timeout" }
    expect(await thu(loi)).toEqual({ goi: [true], r: { data: "mới", error: loi } })
  })
})

describe("màn gắn đúng luật", () => {
  const doc = (t: string) => readFileSync(t, "utf8")
  it("“Xuất đủ” ở danh sách đơn đọc giảm giá cùng lúc với dòng và gửi đi", () => {
    const s = doc("src/app/(dashboard)/orders/page.tsx")
    expect(s).toContain("await Promise.all([loadInvoiceableLines(supabase, id), docDonGiamGia(supabase, id)])")
    expect(s).toContain("...giamDonGui(giamDonMang(giamCaDon(ds, don), lines), lines),")
  })
  it("Xuất hàng / Sửa HĐ điện thoại: cả hai đường gửi giảm giá đang hiện trên màn", () => {
    const s = doc("src/components/orders/invoice-editor.tsx")
    expect(s.match(/lines: draft, notes: notes\.trim\(\) \|\| null, \.\.\.giam,/g)).toHaveLength(2)
    expect(s).toContain("invoiceTotals(draft, giam.discount)")
    expect(doc("src/app/(dashboard)/sales-invoices/[id]/edit/page.tsx")).toContain("giam: giamCaTo(seed, inv)")
  })
  it("/sell gửi % cả đơn", () => {
    expect(doc("src/app/(dashboard)/sell/cart/page.tsx")).toMatch(/docDiscountPct: pctDonGhiSo\(cart\.docDiscount, cart\.totals\.docDiscount, \{/)
  })
})
