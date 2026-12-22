import { test, expect, type Page } from "@playwright/test"
import { dangNhap, FAKE } from "./helpers"

/**
 * Chủ nhà 22/12/2026: "Kiểm tra mẫu in hóa đơn bán hàng. Tổng tiền hàng tính luôn tiền sau chiết khấu, tiền chiết khấu
 * tính = 0".
 *
 * Sổ ghi như thật: đơn giá SAU giảm (`unit_price`) + khoản giảm dòng (`line_discount`), `subtotal` sau giảm giá cả đơn.
 * Sữa 2 thùng giá bảng 450.000 bán 430.000 (CK dòng 40.000) + Mì 10 gói 5.000; giảm giá đơn 20.000 → tổng 890.000.
 * Tờ in phải ra: Tổng tiền hàng 950.000 (TRƯỚC chiết khấu) · Chiết khấu −60.000 (dòng + đơn) · Tổng cộng 890.000.
 * Bản cũ: Tổng tiền hàng 910.000 (đã trừ CK dòng) · Chiết khấu −20.000 (chỉ giảm đơn); hoá đơn chỉ có CK dòng thì 0.
 */
const ORG = "00000000-0000-4000-8000-0000000000a1"
const KHACH = "00000000-0000-4000-8000-0000000000c1"
const SUA = "00000000-0000-4000-8000-0000000000d1"
const HD = "00000000-0000-4000-8000-0000000c4f01"
const DON = "00000000-0000-4000-8000-0000000c4f02"
const chen = (bang: string, rows: unknown[]) =>
  fetch(`${FAKE}/rest/v1/${bang}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(rows) })
const xoa = (duong: string) => fetch(`${FAKE}/rest/v1/${duong}`, { method: "DELETE" })
const dong = (page: Page, chu: string) => page.locator("tr", { hasText: chu })
/** Ô cuối (cột Thành tiền) của dòng tổng. */
const soCuoi = (page: Page, chu: string) => dong(page, chu).locator("td").last()

const KHACH_NHUNG = { store_name: "Tạp hoá Cô Ba", phone: "0911111111", address: "1 Lê Lợi" }
const dongSo = (khoa: "invoice_id" | "order_id", id: string, kemHd: boolean) => [
  {
    id: `${id}-1`, [khoa]: id, product_id: SUA, unit_name: "thùng", quantity: 2, unit_price: 430000, line_discount: 40000,
    line_total: 860000, note: null, product: { name: "Sữa hộp", sku: "SUA1" },
    ...(kemHd ? { conversion_factor: 24, vat_rate: 0, is_exchange: false, sort_order: 0, order_line_id: null } : {}),
  },
  {
    id: `${id}-2`, [khoa]: id, product_id: "00000000-0000-4000-8000-0000000000d2", unit_name: "gói", quantity: 10,
    unit_price: 5000, line_discount: 0, line_total: 50000, note: null, product: { name: "Mì tôm", sku: "MI1" },
    ...(kemHd ? { conversion_factor: 1, vat_rate: 0, is_exchange: false, sort_order: 1, order_line_id: null } : {}),
  },
]

async function kiemBaDong(page: Page) {
  // Dòng Sữa: Đ.giá 450.000 × 2 − CK 40.000 = 860.000.
  const sua = dong(page, "Sữa hộp")
  await expect(sua).toContainText("450.000")
  await expect(sua).toContainText("40.000")
  await expect(sua.locator("td").last()).toHaveText("860.000đ")
  await expect(soCuoi(page, "Tổng tiền hàng"), "Tổng tiền hàng phải là tiền TRƯỚC chiết khấu").toHaveText("950.000đ")
  await expect(soCuoi(page, "Chiết khấu hóa đơn"), "chiết khấu = CK dòng 40.000 + giảm đơn 20.000").toHaveText("−60.000đ")
  await expect(soCuoi(page, "Tổng cộng")).toHaveText("890.000đ")
  await expect(dong(page, "Bằng chữ")).toContainText("Tám trăm chín mươi nghìn đồng")
}

test.describe("tờ in hoá đơn có chiết khấu", () => {
  test.beforeAll(async () => {
    await chen("sales_invoices", [{
      id: HD, org_id: ORG, invoice_code: "HD-E2E-CK", order_id: DON, customer_id: KHACH, status: "posted",
      subtotal: 890000, vat: 0, total: 890000, payment_terms: "COD", due_date: "2026-09-30", notes: null,
      invoice_date: "2026-09-23", created_at: "2026-09-23T08:00:00Z", stock_entry_id: null,
      customer: KHACH_NHUNG, order: { order_code: "DH-E2E-CK", notes: null }, sales_user: { full_name: "Chủ NPP" },
    }])
    await chen("sales_invoice_lines", dongSo("invoice_id", HD, true))
    await chen("sales_orders", [{
      id: DON, org_id: ORG, order_code: "DH-E2E-CK", order_date: "2026-09-23", status: "completed", customer_id: KHACH,
      subtotal: 890000, vat: 0, total: 890000, created_at: "2026-09-23T07:00:00Z", notes: null,
      customer: KHACH_NHUNG, sales_user: { full_name: "Chủ NPP" },
    }])
    await chen("sales_order_lines", dongSo("order_id", DON, false))
  })
  test.afterAll(async () => {
    await xoa(`sales_invoice_lines?invoice_id=eq.${HD}`)
    await xoa(`sales_invoices?id=eq.${HD}`)
    await xoa(`sales_order_lines?order_id=eq.${DON}`)
    await xoa(`sales_orders?id=eq.${DON}`)
  })

  for (const [ten, duong] of [["POS", `/in/hoa-don/${HD}`], ["quản lý", `/sales-invoices/${HD}/print`], ["đơn đặt hàng", `/orders/${DON}/print`]] as const) {
    test(`${ten}: Tổng tiền hàng trước chiết khấu, chiết khấu = CK dòng + giảm đơn`, async ({ page }) => {
      await dangNhap(page)
      await page.goto(duong)
      await kiemBaDong(page)
    })
  }

  test("hoá đơn chỉ có chiết khấu DÒNG (ca chủ nhà kêu): chiết khấu không còn 0", async ({ page }) => {
    const id = "00000000-0000-4000-8000-0000000c4f03"
    await chen("sales_invoices", [{
      id, org_id: ORG, invoice_code: "HD-E2E-CK2", order_id: null, customer_id: KHACH, status: "posted",
      subtotal: 910000, vat: 0, total: 910000, payment_terms: "COD", due_date: "2026-09-30", notes: null,
      invoice_date: "2026-09-23", created_at: "2026-09-23T08:00:00Z", stock_entry_id: null,
      customer: KHACH_NHUNG, order: null, sales_user: { full_name: "Chủ NPP" },
    }])
    await chen("sales_invoice_lines", dongSo("invoice_id", id, true))
    try {
      await dangNhap(page)
      await page.goto(`/in/hoa-don/${id}`)
      await expect(soCuoi(page, "Tổng tiền hàng")).toHaveText("950.000đ")
      await expect(soCuoi(page, "Chiết khấu hóa đơn")).toHaveText("−40.000đ")
      await expect(soCuoi(page, "Tổng cộng")).toHaveText("910.000đ")
    } finally {
      await xoa(`sales_invoice_lines?invoice_id=eq.${id}`)
      await xoa(`sales_invoices?id=eq.${id}`)
    }
  })
})
