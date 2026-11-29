import { test, expect, type Page } from "@playwright/test"
import { dangNhap, nhatKy, FAKE } from "./helpers"
import { ORG } from "./fixture.mjs"

/**
 * CHỦ NHÀ 29/11/2026: "Phiếu nhập hàng NCC , danh sách phiếu tao muốn sắp xếp theo thứ tự ngày nhập chứ ko phải ngày hoàn
 * thành". Danh sách hiện cột "Ngày" = ngày nhập (`invoice_date`) nhưng xếp theo lúc tạo phiếu — phiếu ghi lùi ngày / nháp để vài
 * hôm mới hoàn thành nhảy lên đầu. Nay: ngày nhập mới trước; cùng ngày nhập thì phiếu tạo sau đứng trên.
 * Bốn phiếu mẫu: DS1 nhập 25/09 · DS2 nhập 10/09 nhưng TẠO 28/09 · DS3 nhập 20/09 tạo 20/09 · DS4 nhập 20/09 tạo 27/09.
 * Theo ngày nhập: DS1, DS4, DS3, DS2. (Theo lúc tạo — cách cũ: DS2, DS4, DS1, DS3.)
 */
const api = (p: string, method: string, body?: unknown) =>
  fetch(`${FAKE}/rest/v1/${p}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })

const NCC = { id: "00000000-0000-4000-8000-0000000005d1", org_id: ORG, code: "NCC-DS", name: "NCC Thứ tự ngày nhập", is_active: true }
const pn = (so: number, ngay: string, tao: string) => ({
  id: `pi-ds${so}`, org_id: ORG, supplier_id: NCC.id, receipt_code: `PN-DS${so}`, invoice_number: null, invoice_date: ngay,
  status: "completed", total: 100000 * so, warehouse_zone: "sale", created_at: tao, completed_at: tao,
  supplier: { name: NCC.name, code: NCC.code },
})
const PHIEU = [
  pn(1, "2026-09-25", "2026-09-25T02:00:00Z"),
  pn(2, "2026-09-10", "2026-09-28T02:00:00Z"),
  pn(3, "2026-09-20", "2026-09-20T02:00:00Z"),
  pn(4, "2026-09-20", "2026-09-27T02:00:00Z"),
]
const DUNG = ["PN-DS1", "PN-DS4", "PN-DS3", "PN-DS2"]

test.beforeAll(async () => {
  await api("suppliers", "POST", [NCC])
  await api("purchase_invoices", "POST", PHIEU)
})
test.afterAll(async () => {
  await api("purchase_invoices?id=in.(pi-ds1,pi-ds2,pi-ds3,pi-ds4)", "DELETE")
  await api(`suppliers?id=eq.${NCC.id}`, "DELETE")
})

/** Mã phiếu PN-DS* theo đúng thứ tự xuất hiện trên màn (không lặp). */
async function thuTu(page: Page): Promise<string[]> {
  const chu = await page.locator("main").innerText()
  return Array.from(new Set(chu.match(/PN-DS\d/g) ?? []))
}

test("máy tính: danh sách phiếu nhập xếp theo NGÀY NHẬP (mới trước), cùng ngày thì phiếu tạo sau đứng trên; máy chủ xếp đúng thế", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await dangNhap(page)
  const t = (await nhatKy()).length
  await page.goto("/purchasing/receipts")
  await page.getByPlaceholder("Mã phiếu, số hoá đơn, tên NCC…").first().fill("PN-DS")
  await expect(page.getByRole("link", { name: /^PN-DS\d$/ })).toHaveCount(4)
  await expect.poll(() => thuTu(page)).toEqual(DUNG)
  // Cột Ngày vẫn là ngày nhập.
  await expect(page.getByRole("row").filter({ hasText: "PN-DS2" })).toContainText("10/09/2026")

  const cau = (await nhatKy()).slice(t)
    .filter((x) => x.path === "/rest/v1/purchase_invoices" && decodeURIComponent(x.query ?? "").includes("org_id=eq."))
    .map((x) => decodeURIComponent(x.query ?? ""))
  expect(cau.length).toBeGreaterThan(0)
  expect(cau.every((q) => q.includes("order=invoice_date.desc.nullslast,created_at.desc,id.asc")), JSON.stringify(cau)).toBe(true)
})

test("điện thoại: thẻ phiếu nhập cùng thứ tự ngày nhập", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await dangNhap(page)
  await page.goto("/purchasing/receipts")
  await page.getByPlaceholder("Mã phiếu, số hoá đơn, tên NCC…").first().fill("PN-DS")
  await expect.poll(() => thuTu(page)).toEqual(DUNG)
  await expect(page.getByText("10/09/2026 · PN-DS2")).toBeVisible()
})
