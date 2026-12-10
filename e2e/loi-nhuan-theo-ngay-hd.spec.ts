import { test, expect, type Page } from "@playwright/test"
import { dangNhap, FAKE, nhatKy } from "./helpers"

/**
 * ⚠ CHỦ NHÀ 10/12/2026 (gửi Excel Báo cáo › Bán hàng › Lợi nhuận tháng 11): "Kiểm tra lại Báo cáo > Bán hàng> Mối quan tâm:
 *   Lợi nhuận, cảm giác tính sai bét, hôm lại rất nhiều, hôm lỗ."
 *   Dữ liệu RIÊNG, 14–15/09 (trong "Tháng này" của đồng hồ e2e 30/09):
 *   · HD-LN-1 ngày 14/09: 100 gói Bánh 1.000.000 — phiếu xuất ghi sổ 15/09 (Sửa HĐ giữ ngày tờ cũ / HĐ lùi ngày), lô 6.000.
 *   · HD-LN-2 ngày 15/09: 50 gói Bánh 500.000 — BÁN VƯỢT TỒN, phiếu xuất không lấy được lô (lô null, giá 0).
 *   · HD-LN-3 ngày 15/09: 5 gói Kẹo 100.000 — bán vượt tồn, Kẹo chưa từng có giá.
 *   · Phiếu xuất trả NCC 15/09: 40 gói Bánh × 6.000 (không phải hàng bán).
 *   Bản cũ (giá vốn = phiếu xuất theo ngày ghi sổ): 14/09 lãi 100%, 15/09 LỖ −240.000. Bình quân cũ (cộng 50 gói giá 0 vào mẫu):
 *   840.000 / 190 ≈ 4.421 → 14/09 giá vốn 442.105. Nay: giá vốn = dòng HĐ × bình quân trên phần CÓ giá (6.000), theo ngày HĐ —
 *   14/09 lãi 400.000 (40%), 15/09 lãi 300.000 (50%); Kẹo hiện ở dải "chưa có giá vốn". Hai đường (hàm một lượt / đọc từng bảng)
 *   ra cùng số.
 */
const ORG = "00000000-0000-4000-8000-0000000000a1"
const OWNER = "00000000-0000-4000-8000-0000000000b1"
const KH = "00000000-0000-4000-8000-0000000000c8"
const BANH = "00000000-0000-4000-8000-0000000000e1"
const KEO = "00000000-0000-4000-8000-0000000000e2"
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
// Mọi phiếu ghi sổ 15/09 giờ VN.
const phieu = (id: string, gio: string, notes: string) => ({
  id, org_id: ORG, entry_code: id.toUpperCase(), type: "export", status: "posted", posted_at: `2026-09-15T${gio}:00Z`, notes,
})
const dongKho = (id: string, entry: string, sp: string, sl: number, gia: number, lo: string | null) => ({
  id, entry_id: entry, product_id: sp, batch_id: lo, unit_name: "gói", quantity: sl, qty_in_base_uom: sl,
  conversion_factor_snapshot: 1, unit_cost: gia,
})

test.beforeAll(async () => {
  await them("products", [
    { id: BANH, org_id: ORG, sku: "LN-BANH", name: "Bánh lợi nhuận", base_unit: "gói", sell_price: 10000, status: "active", primary_supplier_id: null, units: [] },
    { id: KEO, org_id: ORG, sku: "LN-KEO", name: "Kẹo lợi nhuận", base_unit: "gói", sell_price: 20000, status: "active", primary_supplier_id: null, units: [] },
  ])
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
  await them("stock_entries", [
    phieu("se-ln-1", "03:00", "Xuất bán HD-LN-1"),
    phieu("se-ln-2", "04:00", "Xuất bán HD-LN-2"),
    phieu("se-ln-3", "04:30", "Xuất bán HD-LN-3"),
    phieu("se-ln-ncc", "05:00", "Xuất kho trả NCC — phiếu PTNCC-LN"),
  ])
  await them("stock_entry_lines", [
    dongKho("sel-ln-1", "se-ln-1", BANH, 100, 6000, "lo-ln-banh"),
    dongKho("sel-ln-2", "se-ln-2", BANH, 50, 0, null),
    dongKho("sel-ln-3", "se-ln-3", KEO, 5, 0, null),
    dongKho("sel-ln-ncc", "se-ln-ncc", BANH, 40, 6000, "lo-ln-banh"),
  ])
})
test.afterEach(async () => {
  await tatRpc([])
})
test.afterAll(async () => {
  for (const id of IDS.phieu) await xoa("stock_entry_lines", "entry_id", id)
  for (const id of IDS.phieu) await xoa("stock_entries", "id", id)
  for (const id of IDS.hd) await xoa("sales_invoice_lines", "invoice_id", id)
  for (const id of IDS.hd) await xoa("sales_invoices", "id", id)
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
  test(`Lợi nhuận theo NGÀY HĐ, bình quân trên phần có giá — ${duong}`, async ({ page }) => {
    test.setTimeout(120_000)
    await dangNhap(page)
    await tatRpc([...tat])
    const truoc = (await nhatKy()).length
    await moLoiNhuan(page)

    const d14 = page.locator("tr", { hasText: "14/09/2026" })
    const d15 = page.locator("tr", { hasText: "15/09/2026" })
    await expect(d14).toContainText("1.000.000", { timeout: 30_000 })
    // 14/09: giá vốn của chính HD-LN-1 (100 × 6.000) — không phải 0 (phiếu ghi sổ hôm sau), không phải 442.105 (bình quân cũ).
    await expect(d14).toContainText("600.000")
    await expect(d14).toContainText("400.000")
    await expect(d14).toContainText("40.0%")
    // 15/09: 50 gói × 6.000; Kẹo chưa có giá = 0; phiếu xuất trả NCC KHÔNG là giá vốn bán hàng → lãi 300.000, không lỗ −240.000.
    await expect(d15).toContainText("600.000")
    await expect(d15).toContainText("300.000")
    await expect(d15).toContainText("50.0%")
    await expect(d15).not.toContainText("840.000")
    await expect(d15).not.toContainText("240.000")

    const bao = page.getByTestId("ln-thieu-gia-von")
    await expect(bao).toContainText("chưa có giá vốn trong kỳ")
    await expect(bao).toContainText("LN-KEO · Kẹo lợi nhuận · bán 5 gói")
    await expect(bao.locator("li", { hasText: "Kẹo lợi nhuận" })).toContainText("100.000")
    await expect(bao).not.toContainText("Bánh lợi nhuận")

    const cau = (await nhatKy()).slice(truoc)
    if (tat.length === 0) {
      // Một lượt: hàm GET, không đọc phiếu xuất.
      expect(cau.filter((c) => c.path === "/rest/v1/rpc/bao_cao_so_ban").length).toBeGreaterThan(0)
      expect(cau.filter((c) => c.path === "/rest/v1/stock_entry_lines")).toEqual([])
    } else {
      // Đọc từng bảng: dòng phiếu xuất đọc kèm batch_id (luật bình quân trên phần có giá cần cột ấy).
      const dong = cau.filter((c) => c.path === "/rest/v1/stock_entry_lines")
      expect(dong.length).toBeGreaterThan(0)
      for (const c of dong) expect(decodeURIComponent(c.query ?? "")).toContain("batch_id")
    }
  })
}
