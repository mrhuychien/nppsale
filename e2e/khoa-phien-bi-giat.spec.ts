import { test, expect, type Page, type Route } from "@playwright/test"
import { dangNhap, chonKy } from "./helpers"

/**
 * CHỦ NHÀ 28/11/2026 (ảnh màn Đơn hàng 18:24): "Sao hay bị lỗi này" — "Không tải được danh sách đơn hàng —
 * AbortError: Lock broken by another request with the 'steal' option."
 *
 * Mọi câu hỏi Supabase lấy phiên trong KHOÁ PHIÊN của auth-js (Web Locks, chung mọi tab). Chờ khoá quá 5 giây
 * (`lockAcquireTimeout`) thì thư viện GIẬT khoá (`steal: true`); cả chùm câu của một màn cùng chờ thì cùng hết giờ và giật
 * của NHAU — câu bị giật giữa lúc đang làm mới phiên ném lỗi trên, danh sách báo hỏng dù việc vẫn chạy xong. Khoá bị giữ
 * lâu khi một tab đang làm mới phiên lúc máy chủ chậm (giờ cao điểm). Bài 1 tái hiện đúng thế: phiên hết hạn + làm mới
 * chậm 4 giây + một tab khác giữ khoá 7 giây. Bài 2–3: quay lại tab không tự ép làm mới phiên thêm lần nữa (auth-js đã tự
 * làm khi phiên sắp hết hạn) — mỗi lần ép là thêm một lượt giữ khoá + gọi máy chủ Auth lúc máy chủ đang chậm.
 * Luật: `src/lib/supabase/khoa-phien.ts`, `src/hooks/use-auth.tsx`; tests/khoa-phien.test.ts.
 */

/** Tên khoá phiên: `lock:${storageKey}`; storageKey = `sb-<nhãn đầu của host Supabase>-auth-token` (sổ giả: 127.0.0.1). */
const KHOA = "lock:sb-127-auth-token"
const LAM_MOI = "**/auth/v1/token?grant_type=refresh_token"

/** Giữ khoá phiên trong `ms` — như một tab khác đang làm mới phiên mà máy chủ trả lời chậm. */
async function giuKhoa(page: Page, ms: number) {
  await page.evaluate(
    ({ ten, ms }) => {
      void navigator.locks.request(ten, () => new Promise((r) => setTimeout(r, ms))).catch(() => {})
    },
    { ten: KHOA, ms }
  )
}

/**
 * Đẩy đồng hồ trang tới `gio` (phiên đang có — máy chủ giả cấp hạn 1 giờ theo giờ thật — thành HẾT HẠN) và cho lượt làm
 * mới phiên trả hạn tính từ `gio` (không thì phiên mới cũng "đã hết hạn", thư viện làm mới mãi). `cham`: máy chủ Auth chậm.
 */
async function phienHetHan(page: Page, gio: number, cham = 0): Promise<{ soLan: () => number }> {
  let n = 0
  await page.route(LAM_MOI, async (route: Route) => {
    n++
    if (cham) await new Promise((r) => setTimeout(r, cham))
    const r = await route.fetch()
    const j = (await r.json()) as Record<string, unknown>
    await route.fulfill({ response: r, json: { ...j, expires_at: Math.floor(gio / 1000) + 3600, expires_in: 3600 } })
  })
  await page.clock.setSystemTime(new Date(gio))
  return { soLan: () => n }
}

/** Tab bị che / thu nhỏ rồi hiện lại (Chrome trên Windows báo "hidden" cả khi cửa sổ bị che kín). */
async function datHienThi(page: Page, v: "hidden" | "visible") {
  await page.evaluate((v) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v })
    Object.defineProperty(document, "hidden", { configurable: true, get: () => v === "hidden" })
    document.dispatchEvent(new Event("visibilitychange"))
  }, v)
}

async function moDanhSach(page: Page) {
  await dangNhap(page)
  await chonKy(page, "Tất cả")
  const dong = page.getByRole("link", { name: "DH-0003", exact: true })
  await expect(dong).toBeVisible()
  return dong
}

const loi = (page: Page) => page.getByText("Không tải được danh sách đơn hàng")

test("phiên cần làm mới + máy chủ Auth chậm + tab khác giữ khoá quá 5 giây → danh sách đơn vẫn tải, không báo 'Lock broken…'", async ({ page }) => {
  test.setTimeout(90_000)
  const canhBao: string[] = []
  page.on("console", (m) => { if (/Lock broken|stole/.test(m.text())) canhBao.push(m.text()) })
  const dong = await moDanhSach(page)

  const lamMoi = await phienHetHan(page, Date.now() + 3 * 3600_000, 4000)
  await giuKhoa(page, 7000)
  // Đổi trạng thái → cả chùm câu (danh sách hai nhịp, đếm, tổng…) cùng chờ khoá.
  await page.locator('[data-status-chip="submitted"]').first().click()
  // Qua mốc 5 giây (các câu hết giờ, giật khoá của nhau) + 4 giây làm mới phiên.
  await page.waitForTimeout(11_000)
  expect(lamMoi.soLan(), "phiên phải được làm mới (đúng cảnh trong ảnh)").toBeGreaterThan(0)
  await expect(loi(page)).toHaveCount(0)
  await expect(page.getByText(/Lock broken|another request stole/)).toHaveCount(0)
  await expect(dong).toBeVisible()
  expect(canhBao.filter((x) => !/was not released within/.test(x))).toEqual([])
})

test("quay lại tab khi phiên còn hạn → không ép làm mới phiên (không gọi máy chủ Auth), danh sách tải lại bình thường", async ({ page }) => {
  test.setTimeout(60_000)
  const dong = await moDanhSach(page)
  const goi: string[] = []
  page.on("request", (r) => { if (r.url().includes("grant_type=refresh_token")) goi.push(r.url()) })
  const tai = page.waitForResponse((r) => r.url().includes("/rest/v1/sales_orders") && r.request().method() === "GET", { timeout: 15_000 })

  await datHienThi(page, "hidden")
  await page.waitForTimeout(3500) // ≥ 3 giây: màn tải lại danh sách khi quay về (`useRefreshOnFocus`)
  await datHienThi(page, "visible")
  await tai
  await page.waitForTimeout(2500)
  expect(goi, "phiên còn hạn ~1 giờ: không có lý do gọi làm mới").toEqual([])
  await expect(loi(page)).toHaveCount(0)
  await expect(dong).toBeVisible()
})

test("quay lại tab sau vài giờ (phiên hết hạn) → thư viện tự làm mới ĐÚNG MỘT lần, danh sách tải lại, không lỗi", async ({ page }) => {
  test.setTimeout(60_000)
  const dong = await moDanhSach(page)
  await datHienThi(page, "hidden")
  const lamMoi = await phienHetHan(page, Date.now() + 3 * 3600_000)
  await page.waitForTimeout(3500)
  const tai = page.waitForResponse((r) => r.url().includes("/rest/v1/sales_orders") && r.request().method() === "GET", { timeout: 15_000 })
  await datHienThi(page, "visible")
  await tai
  await page.waitForTimeout(2500)
  expect(lamMoi.soLan(), "một lượt làm mới là đủ — không ép thêm lượt thứ hai").toBe(1)
  await expect(loi(page)).toHaveCount(0)
  await expect(dong).toBeVisible()
})
