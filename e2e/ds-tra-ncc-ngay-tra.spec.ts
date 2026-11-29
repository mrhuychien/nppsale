import { test, expect, type Page } from "@playwright/test"
import { dangNhap, nhatKy, FAKE } from "./helpers"
import { ORG } from "./fixture.mjs"

/**
 * CHỦ NHÀ 29/11/2026: "sửa luôn danh sách trả" — danh sách Trả NCC cùng luật danh sách Phiếu nhập ("sắp xếp theo thứ tự ngày
 * nhập chứ ko phải ngày hoàn thành"). Cột "Ngày" + đầu nhóm ngày của thẻ điện thoại là ngày trả (`return_date`) nhưng máy chủ
 * xếp theo lúc tạo phiếu — phiếu ghi lùi ngày nhảy lên đầu, trên điện thoại cả NHÓM ngày cũ đứng trên ngày mới.
 * Bốn phiếu mẫu: DS1 trả 25/09 · DS2 trả 10/09 nhưng TẠO 28/09 · DS3 trả 20/09 tạo 20/09 · DS4 trả 20/09 tạo 27/09.
 * Theo ngày trả: DS1, DS4, DS3, DS2. (Cách cũ: DS2, DS4, DS1, DS3 — điện thoại: nhóm 10/09 trên cùng.)
 */
const api = (p: string, method: string, body?: unknown) =>
  fetch(`${FAKE}/rest/v1/${p}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })

const NCC = { id: "00000000-0000-4000-8000-0000000005d2", org_id: ORG, code: "NCC-TRDS", name: "NCC Thứ tự ngày trả", is_active: true }
const pt = (so: number, ngay: string, tao: string) => ({
  id: `sr-ds${so}`, org_id: ORG, supplier_id: NCC.id, return_code: `PTNCC-DS${so}`, return_date: ngay, warehouse_zone: "date",
  subtotal: 50000 * so, vat: 0, discount: 0, total: 50000 * so, status: "completed", reason: null, notes: null, created_by: null,
  created_at: tao, completed_at: tao, supplier: { id: NCC.id, name: NCC.name, code: NCC.code },
})
const PHIEU = [
  pt(1, "2026-09-25", "2026-09-25T02:00:00Z"),
  pt(2, "2026-09-10", "2026-09-28T02:00:00Z"),
  pt(3, "2026-09-20", "2026-09-20T02:00:00Z"),
  pt(4, "2026-09-20", "2026-09-27T02:00:00Z"),
]
const DUNG = ["PTNCC-DS1", "PTNCC-DS4", "PTNCC-DS3", "PTNCC-DS2"]

test.beforeAll(async () => {
  await api("suppliers", "POST", [NCC])
  await api("supplier_returns", "POST", PHIEU)
})
test.afterAll(async () => {
  await api("supplier_returns?id=in.(sr-ds1,sr-ds2,sr-ds3,sr-ds4)", "DELETE")
  await api(`suppliers?id=eq.${NCC.id}`, "DELETE")
})

/** Mã phiếu PTNCC-DS* theo đúng thứ tự xuất hiện trên màn (không lặp). */
async function thuTu(page: Page): Promise<string[]> {
  const chu = await page.locator("main").innerText()
  return Array.from(new Set(chu.match(/PTNCC-DS\d/g) ?? []))
}

test("máy tính: danh sách Trả NCC xếp theo NGÀY TRẢ (mới trước), cùng ngày thì phiếu tạo sau đứng trên; máy chủ xếp đúng thế", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await dangNhap(page)
  const t = (await nhatKy()).length
  await page.goto("/purchase-returns")
  await page.getByPlaceholder("Mã phiếu, tên NCC…").first().fill("PTNCC-DS")
  await expect.poll(() => thuTu(page)).toEqual(DUNG)
  await expect(page.getByRole("row").filter({ hasText: "PTNCC-DS2" })).toContainText("10/09/2026")

  const cau = (await nhatKy()).slice(t)
    .filter((x) => x.path === "/rest/v1/supplier_returns" && decodeURIComponent(x.query ?? "").includes("org_id=eq."))
    .map((x) => decodeURIComponent(x.query ?? ""))
  expect(cau.length).toBeGreaterThan(0)
  expect(cau.every((q) => q.includes("order=return_date.desc.nullslast,created_at.desc,id.asc")), JSON.stringify(cau)).toBe(true)
})

test("điện thoại: nhóm ngày đi từ ngày trả mới tới cũ (phiếu ghi lùi ngày không kéo nhóm cũ lên đầu)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await dangNhap(page)
  await page.goto("/purchase-returns")
  await page.getByPlaceholder("Mã phiếu, tên NCC…").first().fill("PTNCC-DS")
  await expect.poll(() => thuTu(page)).toEqual(DUNG)
  const chu = await page.locator("main").innerText()
  const ngay = ["25/09", "20/09", "10/09"].map((d) => chu.indexOf(d))
  expect(ngay.every((i) => i >= 0), chu).toBe(true)
  expect(ngay[0] < ngay[1] && ngay[1] < ngay[2], `đầu nhóm theo ngày trả giảm dần: ${ngay.join(", ")}`).toBe(true)
})
