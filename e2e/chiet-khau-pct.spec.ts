import { test, expect, type Page } from "@playwright/test"
import { chonDonVi, chonKhach, dangNhap, nhatKy, tatTacVuDon, tiepTucDonDo, FAKE } from "./helpers"

/**
 * Chủ nhà 22/12/2026: "nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng % thì thể hiện %" — con số % gõ ở màn bán phải
 * đi trọn đường: đơn → hoá đơn → tờ in (tờ in: in-hoa-don-chiet-khau.spec.ts). Kèm lỗi lộ ra lúc làm: "Xuất hàng" hàng loạt ở danh
 * sách đơn và màn Xuất hàng điện thoại KHÔNG gửi giảm giá cả đơn → hoá đơn ghi nợ cao hơn đơn; giỏ /sell tải lại trang là mất
 * giảm giá cả đơn.
 *
 * Đơn mẫu: Sữa 2 thùng × 450.000 − 5% = 855.000; Mì 10 gói × 5.000 → 905.000; giảm cả đơn 10% = 90.500 → 814.500.
 */
const ORG = "00000000-0000-4000-8000-0000000000a1"
const KHACH = "00000000-0000-4000-8000-0000000000c1"
const OWNER = "00000000-0000-4000-8000-0000000000b1"
const SUA = "00000000-0000-4000-8000-0000000000d1"
const MI = "00000000-0000-4000-8000-0000000000d2"
const DON = "00000000-0000-4000-8000-0000000c4d01"
const chen = (bang: string, rows: unknown[]) =>
  fetch(`${FAKE}/rest/v1/${bang}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(rows) })
const xoa = (duong: string) => fetch(`${FAKE}/rest/v1/${duong}`, { method: "DELETE" })
const sua = (duong: string, doi: Record<string, unknown>) =>
  fetch(`${FAKE}/rest/v1/${duong}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(doi) })

async function donCoPct() {
  await chen("sales_orders", [{
    id: DON, org_id: ORG, order_code: "DH-CKPCT", customer_id: KHACH, sales_user_id: OWNER, status: "submitted", payment_terms: "COD",
    subtotal: 814500, vat: 0, total: 814500, discount_pct: 10, order_date: "2026-09-29", created_at: "2026-09-29T08:00:00Z", notes: null,
    customer: { store_name: "Tạp hoá Cô Ba", phone: "0911111111", address: "1 Lê Lợi" }, sales_user: { full_name: "Chủ NPP" },
  }])
  await chen("sales_order_lines", [
    {
      id: "sol-ckpct-1", order_id: DON, product_id: SUA, unit_name: "thùng", quantity: 2, conversion_factor: 24, invoiced_qty: 0, vat_rate: 0,
      unit_price: 427500, line_discount: 45000, line_total: 855000, discount_pct: 5, gross_unit_price: 450000, product: { name: "Sữa hộp" },
    },
    {
      id: "sol-ckpct-2", order_id: DON, product_id: MI, unit_name: "gói", quantity: 10, conversion_factor: 1, invoiced_qty: 0, vat_rate: 0,
      unit_price: 5000, line_discount: 0, line_total: 50000, product: { name: "Mì tôm" },
    },
  ])
}
async function donDep() {
  await xoa(`sales_order_lines?order_id=eq.${DON}`)
  await xoa(`sales_orders?id=eq.${DON}`)
}

type Dong = Record<string, unknown>
type TaiTrong = { order_id?: string; discount?: number; discount_pct?: number | null; lines: Dong[]; order?: Record<string, unknown> }
/** Tải trọng `post_invoice` của ĐÚNG đơn này. */
const daGui = async () =>
  (await nhatKy()).filter((r) => r.path.endsWith("/rpc/post_invoice")).map((r) => (r.body as { p: TaiTrong }).p).filter((p) => p.order_id === DON)
const cua = (p: TaiTrong, sp: string) => p.lines.find((l) => l.product_id === sp)!
const DONG_5 = { quantity: 2, unit_price: 427500, line_discount: 45000, discount_pct: 5, gross_unit_price: 450000 }

test.describe("đơn có 5% ở dòng + 10% cả đơn", () => {
  let truoc = 0
  test.beforeEach(async () => {
    await donCoPct()
    truoc = (await daGui()).length
  })
  test.afterEach(donDep)
  const guiMoi = async () => (await daGui()).slice(truoc)

  test("POS Xuất hàng: mở ra giá 450.000 + 5%, ô Giảm giá đơn 10%; tờ ghi đủ tiền lẫn %", async ({ page }) => {
    await tatTacVuDon(page)
    await dangNhap(page)
    await page.goto(`/pos/hoa-don/moi?order=${DON}`)
    await expect(page.getByTestId("dong-hoa-don")).toHaveCount(2)
    const dongSua = page.getByTestId("dong-hoa-don").filter({ hasText: "Sữa hộp" })
    await expect(dongSua.getByLabel(/^Đơn giá dòng/)).toHaveValue("450.000")
    await expect(dongSua).toContainText("Giảm 5%")
    await expect(dongSua).toContainText("855.000")
    const giamDon = page.getByLabel("Giảm giá đơn", { exact: true })
    await expect(giamDon).toHaveValue("10")
    await expect(page.getByRole("button", { name: "Giảm giá đơn — đơn vị phần trăm" })).toHaveAttribute("aria-pressed", "true")

    await page.getByRole("button", { name: /Xuất hàng & lập HĐ/ }).click()
    await expect.poll(async () => (await guiMoi()).length).toBe(1)
    const [p] = await guiMoi()
    expect(p).toMatchObject({ discount: 90500, discount_pct: 10 })
    expect(cua(p, SUA)).toMatchObject(DONG_5)
    expect(cua(p, MI)).toMatchObject({ unit_price: 5000, line_discount: 0, discount_pct: null, gross_unit_price: null })
  })

  test("POS Xuất hàng: gõ lại bằng tiền → tờ ghi tiền, không còn %", async ({ page }) => {
    await tatTacVuDon(page)
    await dangNhap(page)
    await page.goto(`/pos/hoa-don/moi?order=${DON}`)
    await expect(page.getByTestId("dong-hoa-don")).toHaveCount(2)
    await page.getByRole("button", { name: "Giảm giá đơn — đơn vị đồng" }).click()
    const giamDon = page.getByLabel("Giảm giá đơn", { exact: true })
    await expect(giamDon, "đổi đơn vị giữ nguyên số tiền").toHaveValue("90.500")
    await giamDon.fill("20.000")
    await page.getByRole("button", { name: /Xuất hàng & lập HĐ/ }).click()
    await expect.poll(async () => (await guiMoi()).length).toBe(1)
    expect((await guiMoi())[0]).toMatchObject({ discount: 20000, discount_pct: null })
  })

  test("danh sách đơn: tích đơn → Xuất hàng gửi ĐỦ giảm giá cả đơn (lỗi cũ: rơi về 0, khách bị ghi nợ thêm 90.500)", async ({ page }) => {
    await dangNhap(page)
    await page.goto("/orders")
    await page.getByRole("checkbox", { name: "Chọn DH-CKPCT" }).click()
    await expect(page.getByText(/Đã chọn 1 đơn/)).toBeVisible()
    await page.getByRole("button", { name: "Xuất hàng", exact: true }).first().click()
    await expect.poll(async () => (await guiMoi()).length).toBe(1)
    const [p] = await guiMoi()
    expect(p).toMatchObject({ discount: 90500, discount_pct: 10 })
    expect(cua(p, SUA)).toMatchObject(DONG_5)
    await expect(page.getByText("Đã xuất hàng 1 đơn").first()).toBeVisible()
  })

  test("danh sách đơn, sổ CHƯA chạy mig 268: khoản giảm vẫn đi theo (bằng tiền)", async ({ page }) => {
    // Sổ giả trả mọi cột bất kể `select` → bỏ % ngay trong dữ liệu, câu hỏi có cột mới thì trả 42703 như sổ thật.
    await sua(`sales_orders?id=eq.${DON}`, { discount_pct: null })
    await sua(`sales_order_lines?order_id=eq.${DON}`, { discount_pct: null, gross_unit_price: null })
    let lui = 0
    await page.route(/:54321\/rest\/v1\/sales_orders\?/, (route) => {
      if (!decodeURIComponent(route.request().url()).includes("pct_dong")) return route.fallback()
      lui++
      return route.fulfill({
        status: 400, contentType: "application/json",
        body: JSON.stringify({ code: "42703", message: "column sales_orders.discount_pct does not exist", details: null, hint: null }),
      })
    })
    await dangNhap(page)
    await page.goto("/orders")
    await page.getByRole("checkbox", { name: "Chọn DH-CKPCT" }).click()
    await page.getByRole("button", { name: "Xuất hàng", exact: true }).first().click()
    await expect.poll(async () => (await guiMoi()).length).toBe(1)
    const [p] = await guiMoi()
    expect(p).toMatchObject({ discount: 90500, discount_pct: null })
    expect(cua(p, SUA)).toMatchObject({ unit_price: 427500, line_discount: 45000, discount_pct: null })
    expect(lui).toBe(1)
  })

  test("danh sách đơn, đọc giảm giá HỎNG: báo hỏng, KHÔNG xuất hoá đơn mất khoản giảm", async ({ page }) => {
    await page.route(/:54321\/rest\/v1\/sales_orders\?/, (route) =>
      decodeURIComponent(route.request().url()).includes("pct_dong")
        ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ code: "42501", message: "permission denied for table sales_orders" }) })
        : route.fallback())
    await dangNhap(page)
    await page.goto("/orders")
    await page.getByRole("checkbox", { name: "Chọn DH-CKPCT" }).click()
    await page.getByRole("button", { name: "Xuất hàng", exact: true }).first().click()
    await expect(page.getByText(/Chưa đọc được giảm giá của đơn/).first()).toBeVisible()
    expect(await guiMoi()).toEqual([])
  })

  test("điện thoại Xuất hàng: hiện dòng Giảm giá đơn (10%), bớt hàng thì tính lại, gửi đúng số trên màn", async ({ page, baseURL }) => {
    await dangNhap(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.context().addCookies([{ name: "npp_kho", value: "hep", url: baseURL! }])
    await page.goto(`/sales-invoices/new?order=${DON}`)
    const giam = page.getByTestId("giam-gia-don")
    await expect(giam).toContainText("Giảm giá đơn (10%)")
    await expect(giam).toContainText("−90.500")
    const nut = page.getByRole("button", { name: "Xuất hàng", exact: true })
    const thanh = page.locator("div.fixed", { has: nut })
    await expect(thanh, "số khách phải trả đã trừ giảm giá cả đơn").toContainText("814.500")

    // Không giao Mì: 10% của 855.000.
    await page.getByRole("button", { name: "Bỏ Mì tôm" }).click()
    await expect(giam).toContainText("−85.500")
    await expect(thanh).toContainText("769.500")
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "tràn ngang").toBe(true)

    await nut.click()
    await expect.poll(async () => (await guiMoi()).length).toBe(1)
    const [p] = await guiMoi()
    expect(p).toMatchObject({ discount: 85500, discount_pct: 10 })
    expect(p.lines).toHaveLength(1)
    expect(p.lines[0]).toMatchObject(DONG_5)
  })
})

const taoDon = async () => (await nhatKy()).filter((r) => r.path.endsWith("/rpc/create_order_with_lines")).map((r) => (r.body as { p: TaiTrong }).p)
const oTim = (page: Page) => page.getByPlaceholder(/Tên hàng, mã SKU|KHÁCH TRẢ LẠI/i)

test("POS lập đơn: gõ 5% ở dòng, 10% cả đơn → sổ nhận tiền như cũ kèm hai con số %", async ({ page }) => {
  await dangNhap(page)
  await page.goto("/pos/don-hang/moi")
  await chonKhach(page, "Tạp hoá Cô Ba")
  await oTim(page).fill("Sữa")
  await oTim(page).press("Enter")
  await expect(page.getByTestId("dong-don")).toHaveCount(1)
  await chonDonVi(page, "dòng 1", "thùng")
  await expect(page.getByLabel("Đơn giá dòng 1")).toHaveValue("450.000")
  await page.getByRole("button", { name: "Chi tiết dòng 1" }).click()
  await page.getByRole("button", { name: /^Đơn vị giảm dòng 1 — đang là đồng/ }).click()
  await page.getByLabel("Giảm giá dòng 1", { exact: true }).fill("5")
  await expect(page.getByTestId("dong-don").first()).toContainText("427.500")
  await page.getByRole("button", { name: "Giảm giá đơn — đơn vị phần trăm" }).click()
  await page.getByLabel("Giảm giá đơn", { exact: true }).fill("10")

  const truoc = (await taoDon()).length
  await page.getByRole("button", { name: /Lưu nháp/ }).click()
  await expect.poll(async () => (await taoDon()).length).toBe(truoc + 1)
  const p = (await taoDon()).at(-1)!
  // 450.000 − 5% = 427.500; giảm cả đơn 10% của tiền hàng TRƯỚC giảm dòng (luật POS) = 45.000 → 382.500.
  expect(p.lines[0]).toMatchObject({ unit_name: "thùng", quantity: 1, unit_price: 427500, line_discount: 22500, discount_pct: 5, gross_unit_price: 450000 })
  expect(p.order).toMatchObject({ subtotal: 382500, discount_pct: 10 })
})

test("/sell: giảm giá cả đơn 5% còn nguyên sau khi tải lại trang và đi xuống sổ là 5%", async ({ page, baseURL }) => {
  await dangNhap(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.context().addCookies([{ name: "npp_kho", value: "hep", url: baseURL! }])
  await page.goto(`/sell?customerId=${KHACH}`)
  await expect(page.getByText("Tạp hoá Cô Ba").first()).toBeVisible()
  await page.getByRole("button", { name: "Thêm Sữa hộp", exact: true }).click()
  await page.getByRole("button", { name: "Xem đơn" }).click()
  await expect(page).toHaveURL(/\/sell\/cart/)
  await page.getByRole("button", { name: "Giảm đơn theo %" }).click()
  await page.getByLabel("Giảm giá đơn", { exact: true }).fill("5")
  const tong = page.getByRole("button", { name: /Tổng tiền/ })
  await expect(tong).toContainText("19.000")

  await page.reload()
  await tiepTucDonDo(page)
  await expect(page.getByLabel("Giảm giá đơn", { exact: true }), "tải lại trang mất giảm giá cả đơn").toHaveValue("5")
  await expect(tong).toContainText("19.000")

  const truoc = (await taoDon()).length
  await page.getByRole("button", { name: "Gửi đơn", exact: true }).click()
  await expect.poll(async () => (await taoDon()).length).toBe(truoc + 1)
  expect((await taoDon()).at(-1)!.order).toMatchObject({ subtotal: 19000, discount_pct: 5 })
})
