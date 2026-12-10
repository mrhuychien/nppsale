import { test, expect, type Page, type Route } from "@playwright/test"
import { dangNhap } from "./helpers"

/**
 * ĐỘI TEST "BÁO CÁO" — LỖI ĐÃ XÁC MINH (đã sửa; bài giữ để không tái phát).
 *
 * LỖI 4 — /reports/finance (menu "Tài chính" → "Kết quả HĐKD"): "Lợi nhuận gộp" = doanh thu thuần − giá vốn
 *   XUẤT, KHÔNG trừ giá vốn của hàng trả. Doanh thu thuần đã trừ hàng trả nhưng giá vốn của chính hàng đó vẫn tính
 *   → lãi gộp thấp giả, và lệch với /reports/finance/pnl (finance_pnl trừ returns_cogs) cho CÙNG kỳ.
 *   Từ 10/12/2026 giá vốn = SL × GIÁ NHẬP của dòng (chủ nhà: "Lợi nhuận ko cần phức tạp vậy, lấy luôn giá bán - giá
 *   nhập"): giá vốn hàng bán = dòng HĐ × giá nhập − dòng trả × giá nhập (như `finance_pnl`, mig 266).
 *
 * Dữ liệu (tháng 9/2026, chặn bằng page.route — không đụng fixture dùng chung):
 *   HĐ 1.000.000 (100 hộp × 10.000); phiếu trả hoàn thành 20 hộp = 120.000 (revenue_date trong kỳ).
 *   Bảng giá nhập Sữa hộp 5.000 (ô Giá vốn của mẫu 15.000 — bảng giá nhập đứng trước).
 *   → Doanh thu thuần 880.000; giá vốn hàng bán = 100 × 5.000 − 20 × 5.000 = 400.000; lợi nhuận gộp 480.000.
 *   Phiếu kho (7.000 / hộp) và `gv` / `gv_tra` của hàm (giá vốn phiếu xuất — app production cũ còn đọc) mang số KHÁC:
 *   màn đọc lại chúng là ra 560.000 / 320.000.
 */
const SUA = "00000000-0000-4000-8000-0000000000d1"

async function tra(route: Route, rows: unknown[]) {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "content-range": rows.length ? `0-${rows.length - 1}/${rows.length}` : "*/0", "access-control-expose-headers": "content-range" },
    body: JSON.stringify(rows),
  })
}

/**
 * Từ 03/11/2026 màn đọc số bán MỘT LƯỢT qua `bao_cao_so_ban` (chủ nhà: "chuyển nốt các báo cáo cũ đi em"); sổ chưa có hàm
 * thì đọc từng bảng. Cùng một bộ số cho cả hai đường: `motLuot` = hàm trả bộ số ấy; không thì hàm "chưa có" (404 PGRST202
 * như PostgREST) và các câu đọc từng bảng bên dưới trả bộ số ấy.
 */
const DONG_TRA = { return_id: "r-bc-1", product_id: SUA, unit_name: "hộp", quantity: 20, unit_price: 6000, line_total: 120000, is_exchange: false }

async function chanDuLieu(page: Page, motLuot: boolean) {
  await page.route(/\/rest\/v1\/rpc\/bao_cao_so_ban/, (r) =>
    motLuot
      ? r.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            hd: [{
              id: "hd-bc-1", invoice_code: "HD-BC-1", invoice_date: "2026-09-10", order_id: "o-bc-1", status: "posted", total: 1000000,
              subtotal: 1000000, vat: 0, customer_id: "00000000-0000-4000-8000-0000000000c1", sales_user_id: "00000000-0000-4000-8000-0000000000b1",
              posted_by: null, payment_terms: "COD",
            }],
            dong_hd: [{
              id: "l-bc-1", invoice_id: "hd-bc-1", product_id: SUA, unit_name: "hộp", conversion_factor: 1, quantity: 100,
              unit_price: 10000, line_total: 1000000, is_exchange: false, line_discount: 0, order_line_id: null,
            }],
            tra: [{
              id: "r-bc-1", status: "completed", customer_id: "00000000-0000-4000-8000-0000000000c1", invoice_id: null, credit_note_amount: 120000,
              created_at: "2026-09-15T05:00:00Z", revenue_date: "2026-09-15", sales_user_id: null, reason: null, credit_with_invoice: false, ma: null,
            }],
            dong_tra: [DONG_TRA],
            gv: [{ product_id: SUA, sl: 100, tien: 700000 }],
            gv_tra: [{ return_id: "r-bc-1", product_id: SUA, tien: 140000 }],
          }),
        })
      : r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "PGRST202", message: "Could not find the function public.bao_cao_so_ban" }) })
  )
  const XUAT = { id: "se-xuat-bc", type: "export", status: "posted", posted_at: "2026-09-10T03:00:00Z", entry_code: "XK-BC", supplier_id: null }
  const NHAP = { id: "se-nhap-bc", type: "import", status: "posted", posted_at: "2026-09-15T05:00:00Z", entry_code: "NK-BC", supplier_id: null, notes: "Nhập lại từ phiếu trả r-bc-1" }
  await page.route(/\/rest\/v1\/sales_invoices\?/, (r) => tra(r, [{
    id: "hd-bc-1", invoice_code: "HD-BC-1", invoice_date: "2026-09-10", order_id: "o-bc-1", status: "posted",
    total: 1000000, subtotal: 1000000, vat: 0, customer_id: "00000000-0000-4000-8000-0000000000c1",
    sales_user_id: "00000000-0000-4000-8000-0000000000b1", posted_by: null, payment_terms: "COD",
  }]))
  await page.route(/\/rest\/v1\/sales_invoice_lines\?/, (r) => tra(r, [{
    id: "l-bc-1", invoice_id: "hd-bc-1", product_id: SUA, unit_name: "hộp", conversion_factor: 1, quantity: 100,
    unit_price: 10000, line_total: 1000000, is_exchange: false, line_discount: 0, order_line_id: null,
  }]))
  await page.route(/\/rest\/v1\/returns\?/, (r) => tra(r, [{ id: "r-bc-1", status: "completed", revenue_date: "2026-09-15", credit_note_amount: 120000 }]))
  await page.route(/\/rest\/v1\/return_lines\?/, (r) => tra(r, [DONG_TRA]))
  await page.route(/\/rest\/v1\/purchase_price_lists\?/, (r) => tra(r, [{ product_id: SUA, unit_name: "hộp", price: 5000 }]))
  await page.route(/\/rest\/v1\/expenses\?/, (r) => tra(r, []))
  await page.route(/\/rest\/v1\/stock_entries\?/, (r) => {
    const u = decodeURIComponent(r.request().url())
    if (u.includes("type=eq.export")) return tra(r, [XUAT])
    if (u.includes("type=eq.import")) return tra(r, [NHAP])
    return tra(r, [XUAT, NHAP])
  })
  await page.route(/\/rest\/v1\/stock_entry_lines\?/, (r) => {
    const u = decodeURIComponent(r.request().url())
    const rows = []
    if (u.includes("se-xuat-bc")) rows.push({ entry_id: "se-xuat-bc", product_id: SUA, quantity: 100, qty_in_base_uom: 100, conversion_factor_snapshot: 1, unit_cost: 7000 })
    if (u.includes("se-nhap-bc")) rows.push({ entry_id: "se-nhap-bc", product_id: SUA, quantity: 20, qty_in_base_uom: 20, conversion_factor_snapshot: 1, unit_cost: 7000 })
    return tra(r, rows)
  })
}

const dong = (page: Page, nhan: RegExp) => page.getByRole("row", { name: nhan }).first()

for (const [ten, motLuot] of [["một lượt", true], ["sổ chưa có hàm — đọc từng bảng", false]] as const) {
  test(`LỖI 4 — Kết quả HĐKD: giá vốn = SL × giá nhập, trừ giá vốn hàng trả → lợi nhuận gộp 480.000 (${ten})`, async ({ page }) => {
    await dangNhap(page)
    await chanDuLieu(page, motLuot)
    await page.goto("/reports/finance")
    // Doanh thu thuần đúng luật (đã trừ hàng trả) — phần này ĐÚNG.
    await expect(dong(page, /Doanh thu thuần/)).toContainText("880.000")
    await expect(dong(page, /Giá trị hàng bán bị trả lại/)).toContainText("120.000")
    // Phần từng SAI: giá vốn chưa trừ giá vốn hàng trả (20 × 5.000 = 100.000).
    await expect(dong(page, /Giá vốn hàng bán/)).toContainText("400.000")
    await expect(dong(page, /Lợi nhuận gộp/)).toContainText("480.000")
  })
}
