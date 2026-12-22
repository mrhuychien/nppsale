import { test, expect, type Page } from "@playwright/test"
import { dangNhap, FAKE } from "./helpers"

/**
 * Chủ nhà 22/12/2026: "nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng % thì thể hiện %. VD giảm giá 5% thì trên
 * phiếu phần chiết khấu hiện 5% chứ ko hiện số tiền. Chiết khấu từng dòng thì hiện ở cột Chiết khấu còn chiết khấu tổng đơn thì
 * hiển thị ở dòng chiết khấu hóa đơn."
 *
 * Sổ ghi như thật: đơn giá SAU giảm + khoản giảm dòng, `subtotal` sau giảm giá cả đơn; gõ theo % thì thêm `discount_pct` (dòng có
 * thêm `gross_unit_price` = giá trước giảm) — mig 268. Hai bộ, mỗi bộ một hoá đơn + một đơn:
 *   · % : Sữa 2 thùng × 450.000 − 5% = 855.000; Mì 10 × 5.000 = 50.000 → 905.000; giảm cả đơn 10% (90.500) → 814.500.
 *   · tiền: Sữa 2 thùng × 450.000 − 40.000 = 860.000; Mì 50.000 → 910.000; giảm cả đơn 20.000 → 890.000.
 */
const ORG = "00000000-0000-4000-8000-0000000000a1"
const KHACH = "00000000-0000-4000-8000-0000000000c1"
const SUA = "00000000-0000-4000-8000-0000000000d1"
const MI = "00000000-0000-4000-8000-0000000000d2"
const HD = (so: number) => `00000000-0000-4000-8000-0000000c4f0${so}`
const DON = (so: number) => `00000000-0000-4000-8000-0000000c4e0${so}`
const chen = (bang: string, rows: unknown[]) =>
  fetch(`${FAKE}/rest/v1/${bang}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(rows) })
const xoa = (duong: string) => fetch(`${FAKE}/rest/v1/${duong}`, { method: "DELETE" })
const dong = (page: Page, chu: string) => page.locator("tr", { hasText: chu })
/** Ô cuối (cột Thành tiền) của dòng tổng. */
const soCuoi = (page: Page, chu: string) => dong(page, chu).locator("td").last()

const KHACH_NHUNG = { store_name: "Tạp hoá Cô Ba", phone: "0911111111", address: "1 Lê Lợi" }
type Bo = { so: number; sua: Record<string, unknown>; subtotal: number; pct?: number | null }
const PCT: Bo = { so: 1, sua: { unit_price: 427500, line_discount: 45000, line_total: 855000, discount_pct: 5, gross_unit_price: 450000 }, subtotal: 814500, pct: 10 }
const TIEN: Bo = { so: 2, sua: { unit_price: 430000, line_discount: 40000, line_total: 860000 }, subtotal: 890000 }
const CHI_DONG: Bo = { so: 3, sua: PCT.sua, subtotal: 905000 }
/** Cùng số tiền với bộ %, sổ KHÔNG có cột % (sổ giả trả mọi cột bất kể `select`, nên phải bỏ ngay từ dữ liệu). */
const CHUA_268: Bo = { so: 4, sua: { unit_price: 427500, line_discount: 45000, line_total: 855000 }, subtotal: 814500 }
const BO = [PCT, TIEN, CHI_DONG, CHUA_268]

const dongSo = (khoa: "invoice_id" | "order_id", id: string, sua: Record<string, unknown>) => [
  {
    id: `${id}-1`, [khoa]: id, product_id: SUA, unit_name: "thùng", quantity: 2, ...sua, note: null, conversion_factor: 24, vat_rate: 0,
    product: { name: "Sữa hộp", sku: "SUA1" }, ...(khoa === "invoice_id" ? { is_exchange: false, sort_order: 0, order_line_id: null } : {}),
  },
  {
    id: `${id}-2`, [khoa]: id, product_id: MI, unit_name: "gói", quantity: 10, unit_price: 5000, line_discount: 0, line_total: 50000,
    note: null, conversion_factor: 1, vat_rate: 0, product: { name: "Mì tôm", sku: "MI1" },
    ...(khoa === "invoice_id" ? { is_exchange: false, sort_order: 1, order_line_id: null } : {}),
  },
]
async function ghi({ so, sua, subtotal, pct = null }: Bo) {
  await chen("sales_invoices", [{
    id: HD(so), org_id: ORG, invoice_code: `HD-E2E-CK${so}`, order_id: DON(so), customer_id: KHACH, status: "posted",
    subtotal, vat: 0, total: subtotal, discount_pct: pct, payment_terms: "COD", due_date: "2026-09-30", notes: null,
    invoice_date: "2026-09-23", created_at: "2026-09-23T08:00:00Z", stock_entry_id: null,
    customer: KHACH_NHUNG, order: { order_code: `DH-E2E-CK${so}`, notes: null }, sales_user: { full_name: "Chủ NPP" },
  }])
  await chen("sales_invoice_lines", dongSo("invoice_id", HD(so), sua))
  await chen("sales_orders", [{
    id: DON(so), org_id: ORG, order_code: `DH-E2E-CK${so}`, order_date: "2026-09-23", status: "completed", customer_id: KHACH,
    subtotal, vat: 0, total: subtotal, discount_pct: pct, created_at: "2026-09-23T07:00:00Z", notes: null,
    customer: KHACH_NHUNG, sales_user: { full_name: "Chủ NPP" },
  }])
  await chen("sales_order_lines", dongSo("order_id", DON(so), sua))
}

/** Một tờ: ô Đ.giá · CK · Thành tiền của dòng Sữa, rồi ba dòng tổng. */
async function kiem(page: Page, to: { gia: string; ck: string; tt: string; hang: string; ckHd: string; tong: string; chu: string }) {
  const sua = dong(page, "Sữa hộp").locator("td")
  await expect(sua.nth(4)).toHaveText(to.gia)
  await expect(sua.nth(5), "cột CK").toHaveText(to.ck)
  await expect(sua.nth(6)).toHaveText(to.tt)
  await expect(dong(page, "Mì tôm").locator("td").nth(5), "dòng không giảm giá").toHaveText("0đ")
  await expect(soCuoi(page, "Tổng tiền hàng"), "Tổng tiền hàng = cột Thành tiền cộng lại").toHaveText(to.hang)
  await expect(soCuoi(page, "Chiết khấu hóa đơn"), "dòng Chiết khấu hóa đơn CHỈ là giảm giá cả đơn").toHaveText(to.ckHd)
  await expect(soCuoi(page, "Tổng cộng")).toHaveText(to.tong)
  await expect(dong(page, "Bằng chữ")).toContainText(to.chu)
}
const TO_PCT = { gia: "450.000đ", ck: "5%", tt: "855.000đ", hang: "905.000đ", ckHd: "10%", tong: "814.500đ", chu: "Tám trăm mười bốn nghìn năm trăm đồng" }
const TO_TIEN = { gia: "450.000đ", ck: "40.000đ", tt: "860.000đ", hang: "910.000đ", ckHd: "−20.000đ", tong: "890.000đ", chu: "Tám trăm chín mươi nghìn đồng" }

test.describe("tờ in có chiết khấu", () => {
  test.beforeAll(async () => {
    for (const b of BO) await ghi(b)
  })
  test.afterAll(async () => {
    for (const { so } of BO) {
      await xoa(`sales_invoice_lines?invoice_id=eq.${HD(so)}`)
      await xoa(`sales_invoices?id=eq.${HD(so)}`)
      await xoa(`sales_order_lines?order_id=eq.${DON(so)}`)
      await xoa(`sales_orders?id=eq.${DON(so)}`)
    }
  })

  const MAN = [
    ["POS", (so: number) => `/in/hoa-don/${HD(so)}`],
    ["quản lý", (so: number) => `/sales-invoices/${HD(so)}/print`],
    ["đơn đặt hàng", (so: number) => `/orders/${DON(so)}/print`],
  ] as const
  for (const [ten, duong] of MAN) {
    test(`${ten}: giảm theo % thì in %, giảm bằng tiền thì in tiền`, async ({ page }) => {
      await dangNhap(page)
      await page.goto(duong(PCT.so))
      await kiem(page, TO_PCT)
      await page.goto(duong(TIEN.so))
      await kiem(page, TO_TIEN)
    })
  }

  test("chỉ giảm giá DÒNG: cột CK 5%, dòng Chiết khấu hóa đơn 0đ (không cộng CK dòng vào)", async ({ page }) => {
    await dangNhap(page)
    await page.goto(`/in/hoa-don/${HD(CHI_DONG.so)}`)
    await kiem(page, { ...TO_PCT, ckHd: "0đ", tong: "905.000đ", chu: "Chín trăm lẻ năm nghìn đồng" })
  })

  test("sổ CHƯA chạy mig 268 (cột % chưa có): tờ vẫn in được, hiện số tiền", async ({ page }) => {
    const hoiCotMoi = new Set<string>()
    await page.route(/:54321\/rest\/v1\/(sales_invoices|sales_invoice_lines|sales_orders|sales_order_lines)\?/, (route) => {
      const url = new URL(route.request().url())
      if (!(url.searchParams.get("select") ?? "").includes("discount_pct")) return route.fallback()
      hoiCotMoi.add(url.pathname.split("/").at(-1)!)
      return route.fulfill({
        status: 400, contentType: "application/json",
        body: JSON.stringify({ code: "42703", message: "column discount_pct does not exist", details: null, hint: null }),
      })
    })
    await dangNhap(page)
    await page.goto(`/in/hoa-don/${HD(CHUA_268.so)}`)
    await kiem(page, { ...TO_PCT, ck: "45.000đ", ckHd: "−90.500đ" })
    await page.goto(`/orders/${DON(CHUA_268.so)}/print`)
    await kiem(page, { ...TO_PCT, ck: "45.000đ", ckHd: "−90.500đ" })
    expect(Array.from(hoiCotMoi).sort(), "bốn câu đọc đều phải thật sự đi qua đường lùi")
      .toEqual(["sales_invoice_lines", "sales_invoices", "sales_order_lines", "sales_orders"])
  })
})
