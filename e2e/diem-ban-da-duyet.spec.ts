import { test, expect, type Page } from "@playwright/test"
import { dangNhap, nhatKy, FAKE } from "./helpers"

/**
 * CHỦ NHÀ 18/12/2026: "Thêm chức năng: Trong Bán hàng> Điểm bán cần cập nhật của nhân viên, thêm phần chờ duyệt và đã duyệt".
 * · Chờ duyệt: trước chỉ người duyệt thấy — nay MỌI vai (NVBH: RLS chỉ còn khách mình), nút "Xem điểm bán" (người duyệt
 *   "Mở để duyệt"). Không cần migration (hàm mig 253 / 264).
 * · Đã duyệt (mig 267, `khach_da_duyet_anh`): duyệt mới trước, kèm ngày + người duyệt, thiếu vị trí / yêu cầu đổi đang chờ;
 *   số theo NV ở ô Nhân viên (`khach_da_duyet_theo_nv`); sổ chưa chạy 267 → chỉ ẩn tab Đã duyệt (không lùi về cách cũ).
 * Hàm giả: e2e/fixture.mjs. Luật: tests/diem-ban-da-duyet.test.ts; SQL thật: scripts/sql/thu-267-diem-ban-da-duyet.sql.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

const ORG = "00000000-0000-4000-8000-0000000000a1"
const OWNER = "00000000-0000-4000-8000-0000000000b1"
const SAU = { id: "00000000-0000-4000-8000-000000000267", org_id: ORG, full_name: "Lê Thị Sáu 267", role: "sales", is_active: true }
const BAY = { id: "00000000-0000-4000-8000-000000000268", org_id: ORG, full_name: "Trần Văn Bảy 267", role: "sales", is_active: true }
/** NVBH đang làm, chưa phụ trách điểm nào — trong ô Nhân viên với số 0. */
const MOI = { id: "00000000-0000-4000-8000-000000000269", org_id: ORG, full_name: "Ngô Văn Mới 267", role: "sales", is_active: true }
/** Người duyệt đã bị xoá khỏi sổ người dùng — thẻ chỉ còn ngày duyệt. */
const DA_XOA = "00000000-0000-4000-8000-000000000299"

let soDt = 0
const kh = (id: string, ten: string, gps: boolean, duyet: [string, string] | null) => ({
  id, org_id: ORG, customer_code: id.toUpperCase(), store_name: ten, owner_name: "Thử", phone: `0977267${String(++soDt).padStart(3, "0")}`,
  address: `${ten} — 1 Lê Lợi`, status: "active", group_id: null, debt: 0, credit_limit: 0, payment_terms: "COD",
  gps_lat: gps ? 20.85 : null, gps_lng: gps ? 106.68 : null,
  photo_approved_at: duyet ? duyet[0] : null, photo_approved_by: duyet ? duyet[1] : null,
})
// Đã duyệt (mới trước): A2 25/09 (thiếu vị trí + 1 yêu cầu đổi) · B1 22/09 · A1 20/09 · N1 15/09 (người duyệt đã xoá).
// C1 chưa duyệt mà đã có ảnh → chỉ ở Chờ duyệt.
const KH = [
  kh("dd267-a1", "DD267 Sáu A1", true, ["2026-09-20T03:00:00Z", OWNER]),
  kh("dd267-a2", "DD267 Sáu A2", false, ["2026-09-25T03:00:00Z", OWNER]),
  kh("dd267-b1", "DD267 Bảy B1", true, ["2026-09-22T03:00:00Z", OWNER]),
  kh("dd267-c1", "DD267 Sáu C1", true, null),
  kh("dd267-n1", "DD267 Trống N1", true, ["2026-09-15T03:00:00Z", DA_XOA]),
]
const PC = [["dd267-a1", SAU.id], ["dd267-a2", SAU.id], ["dd267-c1", SAU.id], ["dd267-b1", BAY.id]]
  .map(([customer_id, user_id], i) => ({ id: `pc-dd267-${i}`, org_id: ORG, customer_id, user_id, role: "primary", status: "active" }))
const ANH = ["dd267-a1", "dd267-a1", "dd267-a2", "dd267-b1", "dd267-c1", "dd267-n1"].map((customer_id, i) => ({
  id: `anh-dd267-${i}`, org_id: ORG, customer_id, slot: i === 1 ? 2 : 1, photo_url: `https://x/dd267-${i}.jpg`, taken_at: "2026-09-10T03:00:00Z",
}))
const YC = { id: "yc-dd267-a2", org_id: ORG, customer_id: "dd267-a2", kind: "pin_set", status: "pending", requested_by: SAU.id, lat: 20.86, lng: 106.69 }
/** Thêm cho bài Tải thêm: 52 điểm bán đã duyệt chưa phân công (tổng Đã duyệt 56 > một trang 50). */
const LO = Array.from({ length: 52 }, (_, i) =>
  kh(`dd267-lo-${String(i + 1).padStart(2, "0")}`, `DD267 Lô ${String(i + 1).padStart(2, "0")}`, true,
    [new Date(Date.UTC(2026, 8, 1, 0, i)).toISOString(), OWNER]))
let daGieoLo = false

const api = (p: string, method: string, body?: unknown) =>
  fetch(`${FAKE}/rest/v1/${p}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
const tatRpc = (fn: string[]) =>
  fetch(`${FAKE}/__tat_rpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fn }) })
type Luot = { method: string; path: string; body: unknown; query?: string; client?: string }
const sau = async (t: number) => ((await nhatKy()) as Luot[]).slice(t).filter((x) => (x.client ?? "").includes("createBrowserClient"))
const goi = (ds: Luot[], fn: string) => ds.filter((x) => x.path === `/rest/v1/rpc/${fn}`)
const than = (ds: Luot[], fn: string) => goi(ds, fn).map((x) => x.body as Record<string, unknown>)
/** Đường cũ (sổ chưa chạy mig 253): kéo cả sổ khách. */
const laSoKhachCu = (x: Luot) => x.path === "/rest/v1/customers" && decodeURIComponent(x.query ?? "").includes("gps_lat")

test.beforeEach(async () => {
  await api("users", "POST", [SAU, BAY, MOI])
  await api("customers", "POST", KH)
  await api("customer_assignments", "POST", PC)
  await api("customer_photos", "POST", ANH)
  await api("customer_photo_requests", "POST", [YC])
})
test.afterEach(async () => {
  await tatRpc([])
  await api(`users?id=eq.${OWNER}`, "PATCH", { role: "owner" })
  await api(`customer_photo_requests?id=eq.${YC.id}`, "DELETE")
  for (const a of ANH) await api(`customer_photos?id=eq.${a.id}`, "DELETE")
  for (const a of PC) await api(`customer_assignments?id=eq.${a.id}`, "DELETE")
  for (const i of [0, 1, 2]) await api(`customer_assignments?id=eq.pc-dd267-chu-${i}`, "DELETE")
  for (const c of KH) await api(`customers?id=eq.${c.id}`, "DELETE")
  if (daGieoLo) {
    for (const c of LO) await api(`customers?id=eq.${c.id}`, "DELETE")
    daGieoLo = false
  }
  for (const u of [SAU, BAY, MOI]) await api(`users?id=eq.${u.id}`, "DELETE")
})

const tab = (page: Page, ten: string) => page.getByRole("button", { name: new RegExp(`^${ten}`) })
const oNv = (page: Page) => page.getByRole("combobox", { name: "Nhân viên phụ trách" })
const dsDaDuyet = (page: Page) => page.getByTestId("ds-da-duyet-anh")
const dsChoDuyet = (page: Page) => page.getByTestId("ds-cho-duyet-anh")
/** Tên điểm bán theo thứ tự trên màn (dòng đậm đầu mỗi thẻ). */
const tenThe = (ds: ReturnType<Page["getByTestId"]>) => ds.locator(":scope > div p.font-bold").allTextContents()
const theCua = (ds: ReturnType<Page["getByTestId"]>, ten: string) => ds.locator(":scope > div").filter({ hasText: ten })

test("chủ NPP: tab Đã duyệt — duyệt mới trước, ngày + người duyệt, thiếu vị trí / yêu cầu đổi; số trên tab là tổng máy chủ", async ({ page }) => {
  await dangNhap(page)
  const t = (await nhatKy()).length
  await page.goto("/customers/missing-photos")
  await expect(tab(page, "Đã duyệt").locator("span")).toHaveText("4")
  await page.waitForLoadState("networkidle")
  expect(than(await sau(t), "khach_da_duyet_anh"), "lúc mở chỉ hỏi tổng (1 dòng)").toContainEqual({ p_offset: 0, p_limit: 1 })
  await expect(page.getByTestId("ghi-chu-tab-duyet")).toHaveCount(0)

  const t2 = (await nhatKy()).length
  await tab(page, "Đã duyệt").click()
  await expect(dsDaDuyet(page).locator(":scope > div")).toHaveCount(4)
  expect(than(await sau(t2), "khach_da_duyet_anh")).toContainEqual({ p_offset: 0, p_limit: 50 })
  expect(await tenThe(dsDaDuyet(page))).toEqual(["DD267 Sáu A2", "DD267 Bảy B1", "DD267 Sáu A1", "DD267 Trống N1"])
  await expect(page.getByTestId("ghi-chu-tab-duyet")).toHaveText(/Mới duyệt trước/)

  const a2 = theCua(dsDaDuyet(page), "DD267 Sáu A2")
  await expect(a2.getByText("Đã duyệt", { exact: true })).toBeVisible()
  await expect(a2.getByText("Chưa có vị trí")).toBeVisible()
  await expect(a2.getByText("1 yêu cầu đổi chờ duyệt")).toBeVisible()
  await expect(a2.getByTestId("duyet-luc")).toHaveText("Duyệt 25/09/2026 · Chủ NPP")
  // Đã duyệt mà còn yêu cầu đổi → người duyệt vẫn còn việc: "Mở để duyệt"; điểm khác chỉ "Xem điểm bán".
  await expect(a2.getByRole("link", { name: "Mở để duyệt" })).toHaveAttribute("href", "/customers/dd267-a2#anh-diem-ban")
  const a1 = theCua(dsDaDuyet(page), "DD267 Sáu A1")
  await expect(a1.getByText(/^2\/\d+ ảnh$/)).toBeVisible()
  await expect(a1.getByText("Chưa có vị trí")).toHaveCount(0)
  await expect(a1.getByRole("link", { name: "Xem điểm bán" })).toHaveAttribute("href", "/customers/dd267-a1#anh-diem-ban")
  await expect(theCua(dsDaDuyet(page), "DD267 Trống N1").getByTestId("duyet-luc"), "người duyệt đã xoá → chỉ còn ngày").toHaveText("Duyệt 15/09/2026")
  await expect(dsDaDuyet(page).getByRole("link", { name: "Mở để duyệt" })).toHaveCount(1)
  await expect(page.getByRole("button", { name: /Tải thêm/ })).toHaveCount(0)

  // Chờ duyệt của người duyệt: C1 chưa duyệt + A2 đã duyệt mà đang xin đổi (nằm ở cả hai tab) — "Mở để duyệt".
  await tab(page, "Chờ duyệt").click()
  await expect(theCua(dsChoDuyet(page), "DD267 Sáu C1").getByText("Chưa duyệt ảnh + vị trí")).toBeVisible()
  await expect(theCua(dsChoDuyet(page), "DD267 Sáu A2").getByText("1 yêu cầu đổi chờ duyệt")).toBeVisible()
  await expect(theCua(dsChoDuyet(page), "DD267 Sáu C1").getByRole("link", { name: "Mở để duyệt" })).toBeVisible()
  await expect(dsChoDuyet(page).getByRole("link", { name: "Xem điểm bán" })).toHaveCount(0)
})

test("NVBH: có Chờ duyệt + Đã duyệt của RIÊNG mình, nút chỉ \"Xem điểm bán\"; không ô Nhân viên, không gửi p_nv", async ({ page }) => {
  // Người đăng nhập (đóng vai NVBH) cùng phụ trách A1, A2, C1 (phụ — NV chính vẫn là Sáu).
  await api("customer_assignments", "POST", ["dd267-a1", "dd267-a2", "dd267-c1"].map((customer_id, i) => (
    { id: `pc-dd267-chu-${i}`, org_id: ORG, customer_id, user_id: OWNER, role: "secondary", status: "active" })))
  await dangNhap(page)
  await api(`users?id=eq.${OWNER}`, "PATCH", { role: "sales" })
  const t = (await nhatKy()).length
  await page.goto("/customers/missing-photos")
  await expect(tab(page, "Chờ duyệt").locator("span")).toHaveText("2")
  await expect(tab(page, "Đã duyệt").locator("span")).toHaveText("2")
  await page.waitForLoadState("networkidle")
  await expect(oNv(page)).toHaveCount(0)

  await tab(page, "Đã duyệt").click()
  await expect(dsDaDuyet(page).locator(":scope > div")).toHaveCount(2)
  expect(await tenThe(dsDaDuyet(page))).toEqual(["DD267 Sáu A2", "DD267 Sáu A1"])
  await expect(theCua(dsDaDuyet(page), "DD267 Sáu A2").getByTestId("duyet-luc")).toHaveText("Duyệt 25/09/2026 · Chủ NPP")
  await expect(dsDaDuyet(page).getByRole("link", { name: "Xem điểm bán" })).toHaveCount(2)
  await expect(dsDaDuyet(page).getByRole("link", { name: "Mở để duyệt" }), "NVBH không duyệt — kể cả điểm có yêu cầu đổi").toHaveCount(0)

  await tab(page, "Chờ duyệt").click()
  await expect(dsChoDuyet(page).locator(":scope > div")).toHaveCount(2)
  expect(await tenThe(dsChoDuyet(page))).toEqual(["DD267 Sáu A2", "DD267 Sáu C1"])
  await expect(page.getByTestId("ghi-chu-tab-duyet")).toHaveText(/yêu cầu đổi đang chờ duyệt/)
  await expect(theCua(dsChoDuyet(page), "DD267 Sáu C1").getByRole("link", { name: "Xem điểm bán" }))
    .toHaveAttribute("href", "/customers/dd267-c1#anh-diem-ban")
  await expect(dsChoDuyet(page).getByRole("link", { name: "Mở để duyệt" })).toHaveCount(0)

  const ds = await sau(t)
  expect(than(ds, "khach_cho_duyet_anh").length, "NVBH nay có hỏi Chờ duyệt").toBeGreaterThan(0)
  expect(than(ds, "khach_da_duyet_anh").length).toBeGreaterThan(0)
  expect([...than(ds, "khach_cho_duyet_anh"), ...than(ds, "khach_da_duyet_anh")].every((b) => !("p_nv" in b))).toBe(true)
  expect(goi(ds, "khach_da_duyet_theo_nv"), "NVBH không đọc số theo NV").toHaveLength(0)
  expect(ds.filter(laSoKhachCu)).toHaveLength(0)
})

test("chủ NPP lọc NV ở tab Đã duyệt: số đã duyệt cạnh tên (đếm bằng GET), chọn một người → chỉ điểm của người ấy (p_nv)", async ({ page }) => {
  await dangNhap(page)
  const t = (await nhatKy()).length
  await page.goto("/customers/missing-photos")
  await tab(page, "Đã duyệt").click()
  await expect(dsDaDuyet(page).locator(":scope > div")).toHaveCount(4)
  await oNv(page).click()
  const ds = (await page.getByRole("option").allTextContents()).map((x) => x.trim())
  await page.keyboard.press("Escape")
  expect(ds, ds.join(" | ")).toContain("Lê Thị Sáu 267 · 2")
  expect(ds).toContain("Trần Văn Bảy 267 · 1")
  expect(ds).toContain("Chưa phân công · 1")
  expect(ds.indexOf("Lê Thị Sáu 267 · 2"), "nhiều trước").toBeLessThan(ds.indexOf("Trần Văn Bảy 267 · 1"))
  const cachGoi = goi(await sau(t), "khach_da_duyet_theo_nv").map((x) => x.method)
  expect(cachGoi.length).toBeGreaterThan(0)
  expect(cachGoi.every((m) => m === "GET"), `hàm chỉ đọc gọi bằng GET: ${cachGoi.join(", ")}`).toBe(true)

  const t2 = (await nhatKy()).length
  await oNv(page).click()
  await page.getByRole("option", { name: "Lê Thị Sáu 267 · 2" }).click()
  await expect(dsDaDuyet(page).locator(":scope > div")).toHaveCount(2)
  expect(await tenThe(dsDaDuyet(page))).toEqual(["DD267 Sáu A2", "DD267 Sáu A1"])
  await expect(tab(page, "Đã duyệt").locator("span")).toHaveText("2")
  expect(than(await sau(t2), "khach_da_duyet_anh")).toContainEqual({ p_offset: 0, p_limit: 50, p_nv: SAU.id })

  await oNv(page).click()
  await page.getByRole("option", { name: "Chưa phân công · 1" }).click()
  await expect(dsDaDuyet(page).locator(":scope > div")).toHaveCount(1)
  expect(await tenThe(dsDaDuyet(page))).toEqual(["DD267 Trống N1"])

  // NV chưa có điểm nào được duyệt → danh sách trống nói rõ tên người.
  await oNv(page).click()
  await page.getByRole("option", { name: "Ngô Văn Mới 267 · 0" }).click()
  await expect(page.getByText("Chưa có điểm bán nào được duyệt — Ngô Văn Mới 267")).toBeVisible()
  await expect(tab(page, "Đã duyệt").locator("span")).toHaveText("0")
})

test("hơn 50 điểm đã duyệt: trang đầu 50 + Tải thêm (p_offset 50) nối tiếp, không lặp, hết thì ẩn nút", async ({ page }) => {
  await api("customers", "POST", LO)
  daGieoLo = true
  await dangNhap(page)
  await page.goto("/customers/missing-photos")
  await expect(tab(page, "Đã duyệt").locator("span")).toHaveText("56")
  await tab(page, "Đã duyệt").click()
  const nut = dsDaDuyet(page).getByRole("link")
  await expect(nut).toHaveCount(50)
  await expect(page.getByText("Đã hiển thị 50 / 56 điểm bán")).toBeVisible()
  const t = (await nhatKy()).length
  await page.getByRole("button", { name: "Tải thêm 6 điểm bán" }).click()
  await expect(nut).toHaveCount(56)
  expect(than(await sau(t), "khach_da_duyet_anh")).toContainEqual({ p_offset: 50, p_limit: 50 })
  await expect(page.getByRole("button", { name: /Tải thêm/ })).toHaveCount(0)
  const hrefs = await nut.evaluateAll((els) => els.map((e) => e.getAttribute("href")))
  expect(new Set(hrefs).size, "mỗi điểm bán một dòng").toBe(56)
  // Lô cũ nhất (01/09 00:00) đứng cuối — duyệt mới trước.
  expect((await tenThe(dsDaDuyet(page))).at(-1)).toBe("DD267 Lô 01")
})

test("sổ chưa chạy mig 267 → chỉ ẩn tab Đã duyệt: Chờ duyệt + ô Nhân viên vẫn chạy, không lùi về cách cũ, không hỏi lại", async ({ page }) => {
  await tatRpc(["khach_da_duyet_anh", "khach_da_duyet_theo_nv"])
  await dangNhap(page)
  const t = (await nhatKy()).length
  await page.goto("/customers/missing-photos")
  await expect(tab(page, "Chờ duyệt")).toBeVisible()
  await expect(oNv(page)).toBeVisible()
  await page.waitForLoadState("networkidle")
  await expect(tab(page, "Đã duyệt")).toHaveCount(0)
  await expect(page.getByText(/PGRST202|Could not find the function/)).toHaveCount(0)
  const ds = await sau(t)
  expect(goi(ds, "khach_da_duyet_anh").length, "đã thử hàm Đã duyệt").toBeGreaterThan(0)
  expect(ds.filter(laSoKhachCu), "không lùi về đường cũ của mig 253").toHaveLength(0)

  const t2 = (await nhatKy()).length
  await tab(page, "Chờ duyệt").click()
  await expect(theCua(dsChoDuyet(page), "DD267 Sáu C1")).toBeVisible()
  await page.waitForLoadState("networkidle")
  expect(goi(await sau(t2), "khach_da_duyet_anh"), "biết sổ chưa có hàm thì thôi hỏi").toHaveLength(0)
  await oNv(page).click()
  await expect(page.getByRole("option", { name: "Lê Thị Sáu 267 · 2" }), "số theo NV của Chờ duyệt (mig 264) vẫn đúng").toBeVisible()
  await page.keyboard.press("Escape")
})

test("NVBH, sổ chưa chạy mig 253 (đường cũ đọc thẳng bảng): vẫn có Chờ duyệt, nút chỉ \"Xem điểm bán\"; không có tab Đã duyệt", async ({ page }) => {
  // Sổ thiếu 253 thì cũng chưa có 264 / 267. Sổ giả không giả RLS khi đọc thẳng bảng — "chỉ khách mình" do RLS thật lo.
  await tatRpc(["khach_thieu_anh", "khach_cho_duyet_anh", "khach_thieu_anh_theo_nv", "khach_da_duyet_anh", "khach_da_duyet_theo_nv"])
  await dangNhap(page)
  await api(`users?id=eq.${OWNER}`, "PATCH", { role: "sales" })
  const t = (await nhatKy()).length
  await page.goto("/customers/missing-photos")
  await expect(tab(page, "Chờ duyệt"), "trước 18/12/2026 đường cũ chỉ đọc Chờ duyệt cho người duyệt").toBeVisible()
  await page.waitForLoadState("networkidle")
  expect((await sau(t)).filter(laSoKhachCu).length, "đang ở đường cũ").toBeGreaterThan(0)
  await expect(tab(page, "Đã duyệt")).toHaveCount(0)

  await tab(page, "Chờ duyệt").click()
  await expect(theCua(dsChoDuyet(page), "DD267 Sáu C1").getByRole("link", { name: "Xem điểm bán" }))
    .toHaveAttribute("href", "/customers/dd267-c1#anh-diem-ban")
  await expect(theCua(dsChoDuyet(page), "DD267 Sáu A2").getByText("1 yêu cầu đổi chờ duyệt")).toBeVisible()
  await expect(dsChoDuyet(page).getByRole("link", { name: "Mở để duyệt" })).toHaveCount(0)
})
