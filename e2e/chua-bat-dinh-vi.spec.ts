import { test, expect, type Browser, type Page } from "@playwright/test"
import { dangNhap, FAKE } from "./helpers"

/**
 * CHỦ NHÀ 11/12/2026: "Phần vào Khách hàng check in / chụp ảnh định vị, nếu người dùng chưa bật định vị trên điện thoại, hiện
 * thông báo rõ và có nút ấn để nhảy sang phần bật định vị điện thoại".
 *
 * Trang web không mở được Cài đặt của máy; Android Chrome thì XIN VỊ TRÍ SAU MỘT LẦN BẤM là tự hiện hộp "bật vị trí" của nó —
 * nút "Bật định vị" làm đúng việc ấy. Ở đây máy "tắt định vị" = CHƯA CẤP quyền vị trí: Chromium từ chối ngay (mã 1) — y như
 * Android Chrome khi máy tắt Vị trí. "Bật" = cấp quyền + đặt toạ độ rồi bấm nút. Luật: tests/chua-bat-dinh-vi.test.ts.
 */
const ORG = "00000000-0000-4000-8000-0000000000a1"
const OWNER = "00000000-0000-4000-8000-0000000000b1"
const KHACH = "00000000-0000-4000-8000-0000000000c1"
const CUA_HANG = { lat: 20.85, lng: 106.68 }
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"

const api = (p: string, method: string, body?: unknown) =>
  fetch(`${FAKE}/rest/v1/${p}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
type Db = { visit_logs?: Array<Record<string, unknown>> }
const luotGhe = async () => (((await (await fetch(`${FAKE}/__db`)).json()) as Db).visit_logs ?? []).filter((v) => v.customer_id === KHACH)
const doiVai = (role: string) => api(`users?id=eq.${OWNER}`, "PATCH", { role })

test.beforeEach(async () => {
  await api(`visit_logs?customer_id=eq.${KHACH}`, "DELETE")
  await api(`customers?id=eq.${KHACH}`, "PATCH", { gps_lat: CUA_HANG.lat, gps_lng: CUA_HANG.lng, photo_approved_at: null })
})
test.afterAll(async () => {
  await doiVai("owner")
  await api("pjp_routes?id=eq.pjp-dinh-vi", "DELETE")
  await api(`visit_logs?customer_id=eq.${KHACH}`, "DELETE")
  await api(`customers?id=eq.${KHACH}`, "PATCH", { gps_lat: null, gps_lng: null })
})

/** Máy theo user agent; KHÔNG cấp quyền vị trí = máy đang tắt định vị. */
async function mayTatDinhVi(browser: Browser, ua?: string, dienThoai = false) {
  const ctx = await browser.newContext({
    ...(ua ? { userAgent: ua } : {}),
    ...(dienThoai ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}),
  })
  return { ctx, page: await ctx.newPage() }
}
/** Người dùng bật định vị: cấp quyền + máy có toạ độ. */
async function batDinhVi(page: Page, viTri = { latitude: 20.8501, longitude: 106.6801, accuracy: 6 }) {
  await page.context().grantPermissions(["geolocation"])
  await page.context().setGeolocation(viTri)
}

test("Ghé thăm trên Android Chrome: khung Chưa bật định vị + nút 'Bật định vị' TRƯỚC các bước; bấm lại vẫn tắt → nói thẳng; bật xong bấm → có toạ độ, ghi nhận kèm toạ độ", async ({ browser }) => {
  const { ctx, page } = await mayTatDinhVi(browser, ANDROID_CHROME)
  await dangNhap(page)
  await page.goto(`/customers/${KHACH}`)
  await page.getByRole("button", { name: "Ghé thăm" }).first().click()
  const hop = page.getByRole("dialog")
  const khung = hop.getByTestId("chua-bat-dinh-vi")
  await expect(khung).toBeVisible()
  await expect(khung).toHaveAttribute("data-ly-do", "chua-bat")
  await expect(khung).toContainText("Chưa bật định vị")
  await expect(khung).toContainText("Điện thoại đang tắt Vị trí, hoặc chưa cho app lấy vị trí. Ghi nhận lúc này sẽ không có toạ độ check-in.")
  await expect(khung).toContainText("Không thấy máy hỏi? Bật tay (Android · Chrome):")
  const buoc = khung.getByTestId("buoc-bat-dinh-vi").getByRole("listitem")
  await expect(buoc).toHaveText([
    "Kéo thanh thông báo từ đỉnh màn hình xuống, bấm ô Vị trí cho sáng lên.",
    "Vẫn không được: mở Chrome → ⋮ → Cài đặt → Cài đặt trang web → Vị trí → bật; 127.0.0.1:3100 nằm ở mục Bị chặn thì bấm vào → Cho phép.",
    "Máy hỏi cho Chrome dùng vị trí thì chọn Trong khi dùng ứng dụng.",
  ])
  const nut = khung.getByTestId("nut-bat-dinh-vi")
  await expect(nut).toHaveText("Bật định vị")
  await expect(khung).toContainText("Bấm nút — máy hỏi bật vị trí thì chọn Đồng ý / Bật.")
  // Nút đứng TRƯỚC các bước: bấm là đường bật chính, các bước là đường bật tay.
  const yNut = (await nut.boundingBox())!.y
  const yBuoc = (await khung.getByTestId("buoc-bat-dinh-vi").boundingBox())!.y
  expect(yNut).toBeLessThan(yBuoc)
  // Khung có nút riêng → bỏ nút "Lấy lại vị trí" ở đầu khối, không hai nút cùng việc.
  await expect(hop.getByRole("button", { name: "Lấy lại vị trí" })).toHaveCount(0)
  await expect(khung.getByTestId("van-chua-co-vi-tri")).toHaveCount(0)

  // Bấm mà máy vẫn tắt → khung nói thẳng, chuyển sang bật tay.
  await nut.click()
  await expect(khung.getByTestId("van-chua-co-vi-tri")).toHaveText("Vẫn chưa lấy được vị trí — bật theo các bước rồi bấm lại.")

  // Bật định vị rồi bấm → có toạ độ, khung biến mất, đối chiếu điểm bán như thường.
  await batDinhVi(page)
  await nut.click()
  await expect(hop.getByTestId("toa-do-check-in")).toHaveText("20.850100, 106.680100 (±6m)")
  await expect(hop.getByTestId("chua-bat-dinh-vi")).toHaveCount(0)
  await expect(hop.getByTestId("vi-tri-check-in")).toContainText("Đúng vị trí điểm bán (15m)")
  await hop.getByRole("button", { name: "Ghi nhận" }).click()
  await expect(page.getByText("Đã ghi nhận ghé thăm: Tạp hoá Cô Ba").first()).toBeVisible()
  expect((await luotGhe()).map((v) => [v.check_in_lat, v.check_in_lng])).toEqual([[20.8501, 106.6801]])
  await ctx.close()
})

test("Ghé thăm trên iPhone Safari: các bước Cài đặt của iPhone, nút Thử lại SAU các bước, nói rõ iPhone không cho mở Cài đặt; không bật vẫn ghi nhận được (không toạ độ)", async ({ browser }) => {
  const { ctx, page } = await mayTatDinhVi(browser, IPHONE_SAFARI)
  await dangNhap(page)
  await page.goto(`/customers/${KHACH}`)
  await page.getByRole("button", { name: "Ghé thăm" }).first().click()
  const hop = page.getByRole("dialog")
  const khung = hop.getByTestId("chua-bat-dinh-vi")
  await expect(khung).toContainText("Cách bật (iPhone · Safari):")
  await expect(khung.getByTestId("buoc-bat-dinh-vi").getByRole("listitem")).toHaveText([
    "Mở Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị → bật Dịch vụ định vị.",
    "Cùng màn ấy, kéo xuống Trang web Safari → chọn Khi dùng ứng dụng, bật Vị trí chính xác.",
    "Quay lại app, bấm Thử lại — Safari hỏi thì chọn Cho phép.",
    "Lỡ chọn Không cho phép: bấm nút bên trái thanh địa chỉ (aA) → Cài đặt trang web → Vị trí → Cho phép.",
  ])
  const nut = khung.getByTestId("nut-bat-dinh-vi")
  await expect(nut).toHaveText("Thử lại")
  await expect(khung).toContainText("iPhone không cho trang web tự mở Cài đặt — bật theo các bước trên rồi bấm Thử lại.")
  expect((await nut.boundingBox())!.y).toBeGreaterThan((await khung.getByTestId("buoc-bat-dinh-vi").boundingBox())!.y)

  await hop.getByRole("button", { name: "Ghi nhận" }).click()
  await expect(page.getByText("Đã ghi nhận ghé thăm: Tạp hoá Cô Ba").first()).toBeVisible()
  expect((await luotGhe()).map((v) => [v.check_in_lat, v.check_in_lng])).toEqual([[null, null]])
  await ctx.close()
})

test("Ảnh điểm bán trên điện thoại: mở khách mà máy tắt định vị → khung ngay trong khối ảnh; bật rồi bấm → có toạ độ. Máy tính chỉ một dòng tiếng Việt", async ({ browser }) => {
  const { ctx, page } = await mayTatDinhVi(browser, ANDROID_CHROME)
  await dangNhap(page)
  await page.goto(`/customers/${KHACH}`)
  const khoi = page.locator("#anh-diem-ban")
  const khung = khoi.getByTestId("chua-bat-dinh-vi")
  await expect(khung).toContainText("Điện thoại đang tắt Vị trí, hoặc chưa cho app lấy vị trí. Ảnh vẫn chụp được nhưng sẽ không có toạ độ.")
  await expect(khung).toContainText("Android · Chrome")
  await expect(khoi.getByRole("button", { name: "Không có vị trí — thử lại" })).toBeVisible()

  await batDinhVi(page, { latitude: 20.8502, longitude: 106.6802, accuracy: 8 })
  await khung.getByTestId("nut-bat-dinh-vi").click()
  await expect(khoi).toContainText("20.85020, 106.68020 (±8m)")
  await expect(khoi.getByTestId("chua-bat-dinh-vi")).toHaveCount(0)
  await ctx.close()

  // Máy tính (văn phòng duyệt ảnh): không bung khung — một dòng tiếng Việt, không còn câu tiếng Anh của trình duyệt.
  const mt = await mayTatDinhVi(browser)
  await dangNhap(mt.page)
  await mt.page.goto(`/customers/${KHACH}`)
  const khoiMt = mt.page.locator("#anh-diem-ban")
  await expect(khoiMt.getByTestId("loi-vi-tri-anh")).toHaveText(
    "Máy đang tắt định vị hoặc chưa cho phép lấy vị trí — bật Vị trí, cho phép lấy vị trí rồi thử lại. Ảnh vẫn lưu được nhưng sẽ không có toạ độ."
  )
  await expect(khoiMt.getByTestId("chua-bat-dinh-vi")).toHaveCount(0)
  await expect(khoiMt).not.toContainText("User denied")
  await mt.ctx.close()
})

test("Định vị ở form Sửa thông tin (máy tính): hộp Chưa bật định vị, vị trí điểm bán giữ nguyên; bật rồi Thử lại → hỏi dời vị trí như thường", async ({ browser }) => {
  const { ctx, page } = await mayTatDinhVi(browser)
  await dangNhap(page)
  await page.goto(`/customers/${KHACH}`)
  await page.getByRole("tab", { name: "Sửa thông tin" }).click()
  await page.getByTestId("cf-dinh-vi").click()
  const hop = page.getByTestId("hop-chua-bat-dinh-vi")
  await expect(hop).toContainText("Định vị điểm bán")
  const khung = hop.getByTestId("chua-bat-dinh-vi")
  await expect(khung).toContainText("Trình duyệt chưa cho trang lấy vị trí. Vị trí điểm bán giữ nguyên.")
  await expect(khung).toContainText("Cách bật (Máy tính):")
  await expect(khung.getByTestId("buoc-bat-dinh-vi")).toContainText("Bấm biểu tượng ở đầu thanh địa chỉ")

  await batDinhVi(page, { latitude: 20.86, longitude: 106.69, accuracy: 5 })
  await khung.getByTestId("nut-bat-dinh-vi").click()
  await expect(page.getByTestId("hop-chua-bat-dinh-vi")).toHaveCount(0)
  const hoi = page.getByRole("dialog")
  await expect(hoi).toContainText("Cập nhật vị trí điểm bán?")
  await expect(hoi).toContainText("cách vị trí cũ khoảng 1,5 km")
  await hoi.getByRole("button", { name: "Hủy" }).click()
  await ctx.close()
})

test("Check-in Đi tuyến (NVBH, Android): hộp 'Check-in: <khách>' thay câu báo lỗi, chưa ghi gì; bật rồi Bật định vị → check-in kèm toạ độ", async ({ browser }) => {
  // 30/09/2026 là thứ Tư → day_of_week 2 (0 = thứ Hai). Sổ giả trả nguyên dòng nên dựng sẵn khách nhúng.
  await api("pjp_routes?id=eq.pjp-dinh-vi", "DELETE")
  await api("pjp_routes", "POST", [{
    id: "pjp-dinh-vi", org_id: ORG, sales_user_id: OWNER, day_of_week: 2, customer_id: KHACH, visit_order: 1, is_active: true,
    customer: { id: KHACH, store_name: "Tạp hoá Cô Ba", address: "12 Lạch Tray" },
  }])
  const { ctx, page } = await mayTatDinhVi(browser, ANDROID_CHROME, true)
  try {
    await dangNhap(page)
    await doiVai("sales")
    await page.goto("/sales/pjp")
    const checkIn = page.getByTestId(`check-in-${KHACH}`)
    await checkIn.click()
    const hop = page.getByTestId("hop-chua-bat-dinh-vi")
    await expect(hop).toContainText("Check-in: Tạp hoá Cô Ba")
    const khung = hop.getByTestId("chua-bat-dinh-vi")
    await expect(khung).toContainText("Điện thoại đang tắt Vị trí, hoặc chưa cho app lấy vị trí. Chưa check-in được khi chưa có vị trí.")
    await expect(khung.getByTestId("nut-bat-dinh-vi")).toHaveText("Bật định vị")
    await expect(page.getByText("Không lấy được vị trí")).toHaveCount(0)
    expect(await luotGhe()).toHaveLength(0)

    await khung.getByTestId("nut-bat-dinh-vi").click()
    await expect(khung.getByTestId("van-chua-co-vi-tri")).toBeVisible()
    expect(await luotGhe()).toHaveLength(0)

    await batDinhVi(page)
    await khung.getByTestId("nut-bat-dinh-vi").click()
    await expect(page.getByTestId("hop-chua-bat-dinh-vi")).toHaveCount(0)
    await expect(page.getByText("Đang ghé").first()).toBeVisible()
    expect((await luotGhe()).map((v) => [v.check_in_lat, v.check_in_lng])).toEqual([[20.8501, 106.6801]])
  } finally {
    await doiVai("owner")
    await api("pjp_routes?id=eq.pjp-dinh-vi", "DELETE")
    await ctx.close()
  }
})

test("Tạo khách trên điện thoại: Lấy vị trí hiện tại khi máy tắt định vị → khung ngay dưới nút; bật rồi bấm → đã lấy vị trí", async ({ browser }) => {
  const { ctx, page } = await mayTatDinhVi(browser, ANDROID_CHROME, true)
  await dangNhap(page)
  await page.goto("/customers/new?sdt=0912345671")
  await expect(page.getByTestId("tk-khong-trung")).toBeVisible()
  await page.getByTestId("tk-tao-moi").click()
  const nutLay = page.getByTestId("tk-dinh-vi")
  await nutLay.click()
  const khung = page.getByTestId("chua-bat-dinh-vi")
  await expect(khung).toContainText("Khách vẫn lưu được, chỉ là chưa có vị trí điểm bán.")
  await expect(khung.getByTestId("nut-bat-dinh-vi")).toHaveText("Bật định vị")
  await expect(nutLay).toHaveText("Lấy vị trí hiện tại")

  await batDinhVi(page, { latitude: 20.8701, longitude: 106.6601, accuracy: 7 })
  await khung.getByTestId("nut-bat-dinh-vi").click()
  await expect(nutLay).toHaveText("Đã lấy vị trí (±7m) · bấm để lấy lại")
  await expect(page.getByTestId("chua-bat-dinh-vi")).toHaveCount(0)
  await ctx.close()
})
