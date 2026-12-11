import { test, expect, type Page } from "@playwright/test"
import { dangNhap, FAKE, nhatKy } from "./helpers"

/**
 * ⚠ CHỦ NHÀ 10/12/2026 (gửi Excel Báo cáo › Bán hàng › Lợi nhuận tháng 11): "Kiểm tra lại Báo cáo > Bán hàng> Mối quan tâm:
 *   Lợi nhuận, cảm giác tính sai bét, hôm lại rất nhiều, hôm lỗ." — rồi chốt: "Lợi nhuận ko cần phức tạp vậy, lấy luôn giá bán -
 *   giá nhập (trường giá nhập trong sản phẩm hoặc giá trong phiếu nhập gần nhất (nếu có))".
 *   Giá vốn = SL × giá nhập của ĐÚNG đơn vị dòng (bảng giá nhập trước, rồi ô "Giá vốn" của sản phẩm), bán theo NGÀY HĐ, trả theo
 *   ngày trừ doanh số. Không đọc phiếu xuất kho nữa.
 *   Dữ liệu RIÊNG, 14–16/09 (trong "Tháng này" của đồng hồ e2e 30/09). Bánh: bảng giá nhập gói 6.000, ô Giá vốn 5.000, lô 5.500.
 *   · HD-LN-1 ngày 14/09: 100 gói Bánh 1.000.000 — phiếu xuất ghi sổ 15/09 (Sửa HĐ giữ ngày tờ cũ / HĐ lùi ngày).
 *   · HD-LN-2 ngày 15/09: 50 gói Bánh 500.000 — bán vượt tồn, phiếu xuất không lấy được lô (lô null, giá 0).
 *   · HD-LN-3 ngày 15/09: 5 gói Kẹo 100.000 — Kẹo chưa có giá nhập lẫn "Giá vốn".
 *   · Phiếu xuất trả NCC 15/09: 40 gói Bánh × 5.500 (không phải hàng bán).
 *   · TH-LN-1 (tự lập, hoàn thành 16/09): khách trả 1 thùng Bánh (12 gói) 120.000.
 *   Đúng: 14/09 giá vốn 100 × 6.000 = 600.000, lãi 400.000 (40%); 15/09 50 × 6.000 = 300.000 (Kẹo 0), lãi 300.000 (50%);
 *   16/09 giá vốn trả 12 × 6.000 = 72.000 → lãi −48.000. Sai cũ: theo phiếu xuất (14/09 lãi 100%, 15/09 lỗ), bình quân lô 5.500,
 *   hay ô Giá vốn 5.000 khi đã có giá nhập. Kẹo hiện ở dải "chưa có giá nhập". Hai đường (hàm một lượt / đọc từng bảng) ra cùng số.
 */
const ORG = "00000000-0000-4000-8000-0000000000a1"
const OWNER = "00000000-0000-4000-8000-0000000000b1"
const KH = "00000000-0000-4000-8000-0000000000c8"
const BANH = "00000000-0000-4000-8000-0000000000e1"
const KEO = "00000000-0000-4000-8000-0000000000e2"
const TRA = "rt-ln-1"
const IDS = {
  hd: ["hd-ln-1", "hd-ln-2", "hd-ln-3"],
  phieu: ["se-ln-1", "se-ln-2", "se-ln-3", "se-ln-ncc"],
}

const them = (bang: string, rows: unknown[]) =>
  fetch(`${FAKE}/rest/v1/${bang}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(rows) })
const xoa = (bang: string, cot: string, v: string) => fetch(`${FAKE}/rest/v1/${bang}?${cot}=eq.${v}`, { method: "DELETE" })
const tatRpc = (fn: string[]) =>
  fetch(`${FAKE}/__tat_rpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fn }) })

const hd = (id: string, ma: string, ngay: string, total: number, entry: string) => ({
  id, org_id: ORG, invoice_code: ma, order_id: null, customer_id: KH, status: "posted", subtotal: total, vat: 0, total,
  payment_terms: "COD", due_date: ngay, invoice_date: ngay, created_at: `${ngay}T03:00:00Z`, sales_user_id: OWNER, posted_by: OWNER,
  stock_entry_id: entry,
})
const dongHd = (id: string, hoaDon: string, sp: string, sl: number, gia: number) => ({
  id, invoice_id: hoaDon, product_id: sp, quantity: sl, unit_name: "gói", conversion_factor: 1, unit_price: gia, line_discount: 0,
  vat_rate: 0, line_total: sl * gia, is_exchange: false, sort_order: 0, order_line_id: null,
})
// Mọi phiếu ghi sổ 15/09 giờ VN — báo cáo KHÔNG được đọc chúng nữa (giá vốn = giá nhập).
const phieu = (id: string, gio: string, notes: string) => ({
  id, org_id: ORG, entry_code: id.toUpperCase(), type: "export", status: "posted", posted_at: `2026-09-15T${gio}:00Z`, notes,
})
const dongKho = (id: string, entry: string, sp: string, sl: number, gia: number, lo: string | null) => ({
  id, entry_id: entry, product_id: sp, batch_id: lo, unit_name: "gói", quantity: sl, qty_in_base_uom: sl,
  conversion_factor_snapshot: 1, unit_cost: gia,
})

test.beforeAll(async () => {
  await them("products", [
    {
      id: BANH, org_id: ORG, sku: "LN-BANH", name: "Bánh lợi nhuận", base_unit: "gói", sell_price: 10000, cost_price: 5000, status: "active",
      primary_supplier_id: null, units: [{ unit_name: "thùng", conversion: 12 }],
    },
    { id: KEO, org_id: ORG, sku: "LN-KEO", name: "Kẹo lợi nhuận", base_unit: "gói", sell_price: 20000, cost_price: 0, status: "active", primary_supplier_id: null, units: [] },
  ])
  await them("product_units", [{ id: "pu-ln-thung", product_id: BANH, unit_name: "thùng", conversion: 12 }])
  // Giá phiếu nhập gần nhất (bảng giá nhập, mig 234) — đứng TRƯỚC ô "Giá vốn" 5.000 của sản phẩm.
  await them("purchase_price_lists", [{ id: "gn-ln-banh", org_id: ORG, product_id: BANH, unit_name: "gói", price: 6000 }])
  await them("customers", [{ id: KH, org_id: ORG, store_name: "Khách Lợi Nhuận", group_id: null, channel: null, payment_terms: "COD", credit_limit: 0, status: "active" }])
  await them("sales_invoices", [
    hd("hd-ln-1", "HD-LN-1", "2026-09-14", 1000000, "se-ln-1"),
    hd("hd-ln-2", "HD-LN-2", "2026-09-15", 500000, "se-ln-2"),
    hd("hd-ln-3", "HD-LN-3", "2026-09-15", 100000, "se-ln-3"),
  ])
  await them("sales_invoice_lines", [
    dongHd("sil-ln-1", "hd-ln-1", BANH, 100, 10000),
    dongHd("sil-ln-2", "hd-ln-2", BANH, 50, 10000),
    dongHd("sil-ln-3", "hd-ln-3", KEO, 5, 20000),
  ])
  await them("returns", [{
    id: TRA, org_id: ORG, return_code: "TH-LN-1", customer_id: KH, invoice_id: null, status: "completed", reason: "damaged",
    credit_note_amount: 120000, credit_with_invoice: false, revenue_date: "2026-09-16", created_at: "2026-09-16T03:00:00Z",
    sales_user_id: OWNER,
  }])
  await them("return_lines", [{
    id: "rl-ln-1", return_id: TRA, product_id: BANH, unit_name: "thùng", quantity: 1, unit_price: 120000, vat_rate: 0,
    line_total: 120000, is_exchange: false,
  }])
  await them("stock_entries", [
    phieu("se-ln-1", "03:00", "Xuất bán HD-LN-1"),
    phieu("se-ln-2", "04:00", "Xuất bán HD-LN-2"),
    phieu("se-ln-3", "04:30", "Xuất bán HD-LN-3"),
    phieu("se-ln-ncc", "05:00", "Xuất kho trả NCC — phiếu PTNCC-LN"),
  ])
  await them("stock_entry_lines", [
    dongKho("sel-ln-1", "se-ln-1", BANH, 100, 5500, "lo-ln-banh"),
    dongKho("sel-ln-2", "se-ln-2", BANH, 50, 0, null),
    dongKho("sel-ln-3", "se-ln-3", KEO, 5, 0, null),
    dongKho("sel-ln-ncc", "se-ln-ncc", BANH, 40, 5500, "lo-ln-banh"),
  ])
})
test.afterEach(async () => {
  await tatRpc([])
})
test.afterAll(async () => {
  for (const id of IDS.phieu) await xoa("stock_entry_lines", "entry_id", id)
  for (const id of IDS.phieu) await xoa("stock_entries", "id", id)
  await xoa("return_lines", "return_id", TRA)
  await xoa("returns", "id", TRA)
  for (const id of IDS.hd) await xoa("sales_invoice_lines", "invoice_id", id)
  for (const id of IDS.hd) await xoa("sales_invoices", "id", id)
  await xoa("purchase_price_lists", "id", "gn-ln-banh")
  await xoa("product_units", "id", "pu-ln-thung")
  await xoa("customers", "id", KH)
  for (const id of [BANH, KEO]) await xoa("products", "id", id)
})

async function moLoiNhuan(page: Page) {
  await page.goto("/reports/sales")
  await page.getByRole("combobox", { name: "Mối quan tâm" }).click()
  await page.getByRole("option", { name: "Lợi nhuận", exact: true }).click()
  await expect(page.locator("main [class*='animate-pulse']")).toHaveCount(0, { timeout: 30_000 })
}

for (const [duong, tat] of [["hàm một lượt", []], ["đọc từng bảng (sổ chưa có hàm)", ["bao_cao_so_ban"]]] as const) {
  test(`Lợi nhuận theo NGÀY HĐ, giá vốn = giá nhập — ${duong}`, async ({ page }) => {
    test.setTimeout(120_000)
    await dangNhap(page)
    await tatRpc([...tat])
    const truoc = (await nhatKy()).length
    await moLoiNhuan(page)

    const d14 = page.locator("tr", { hasText: "14/09/2026" })
    const d15 = page.locator("tr", { hasText: "15/09/2026" })
    const d16 = page.locator("tr", { hasText: "16/09/2026" })
    await expect(d14).toContainText("1.000.000", { timeout: 30_000 })
    // 14/09: 100 gói × 6.000 (giá phiếu nhập gần nhất) — không phải 0 (phiếu xuất ghi sổ hôm sau), 550.000 (lô 5.500) hay
    // 500.000 (ô Giá vốn, đã có giá nhập thì không dùng).
    await expect(d14).toContainText("600.000")
    await expect(d14).toContainText("400.000")
    await expect(d14).toContainText("40.0%")
    await expect(d14).not.toContainText("550.000")
    await expect(d14).not.toContainText("500.000")
    // 15/09: 50 gói × 6.000; Kẹo chưa có giá = 0; phiếu xuất trả NCC KHÔNG là giá vốn bán hàng → lãi 300.000.
    await expect(d15).toContainText("600.000")
    await expect(d15).toContainText("300.000")
    await expect(d15).toContainText("50.0%")
    await expect(d15).not.toContainText("220.000")
    // 16/09: trả 1 thùng = 12 gói × 6.000 = 72.000 giá vốn trả, theo ngày trừ doanh số → lãi −48.000.
    await expect(d16).toContainText("120.000")
    await expect(d16).toContainText("72.000")
    await expect(d16).toContainText("48.000")

    const bao = page.getByTestId("ln-thieu-gia-von")
    await expect(bao).toContainText("1 mã hàng chưa có giá nhập — lợi nhuận đang tính giá vốn 0")
    await expect(bao).toContainText("LN-KEO · Kẹo lợi nhuận · bán 5 gói")
    await expect(bao.locator("li", { hasText: "Kẹo lợi nhuận" })).toContainText("100.000")
    await expect(bao).not.toContainText("Bánh lợi nhuận")
    // Khung VÀNG thật: token `warning-container` / `on-warning-container` (chủ nhà 11/12/2026) — trước đó chưa khai, Tailwind
    // không sinh CSS, khung chỉ có viền mờ trên nền trong suốt.
    await expect(bao).toHaveCSS("background-color", "rgb(255, 251, 235)")
    await expect(bao).toHaveCSS("color", "rgb(120, 53, 15)")

    const cau = (await nhatKy()).slice(truoc)
    // Cả hai đường: đọc bảng giá nhập, KHÔNG đọc phiếu kho.
    expect(cau.filter((c) => c.path === "/rest/v1/purchase_price_lists").length).toBeGreaterThan(0)
    expect(cau.filter((c) => c.path === "/rest/v1/stock_entry_lines" || c.path === "/rest/v1/stock_entries")).toEqual([])
    if (tat.length === 0) expect(cau.filter((c) => c.path === "/rest/v1/rpc/bao_cao_so_ban").length).toBeGreaterThan(0)
    else expect(cau.filter((c) => c.path === "/rest/v1/sales_invoice_lines").length).toBeGreaterThan(0)
  })
}
