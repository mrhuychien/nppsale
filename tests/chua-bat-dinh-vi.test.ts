/**
 * Chủ nhà 11/12/2026: "Phần vào Khách hàng check in / chụp ảnh định vị, nếu người dùng chưa bật định vị trên điện thoại, hiện
 * thông báo rõ và có nút ấn để nhảy sang phần bật định vị điện thoại". Luật: `huongDanBatViTri` (`@/lib/customers/vi-tri`),
 * khung: `src/components/customers/chua-bat-dinh-vi.tsx`. Bấm thật: e2e/chua-bat-dinh-vi.spec.ts.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { huongDanBatViTri, lyDoMatViTri, trinhDuyet, type MayDung } from "@/lib/customers/vi-tri"
import { laLoiDinhVi } from "@/components/customers/chua-bat-dinh-vi"

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf-8")

const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1"
const IPHONE_ZALO = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/582 ZaloTheme/light ZaloLanguage/vn"
const IPAD_MOI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15"
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
const ANDROID_SAMSUNG = "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36"
const ANDROID_COCCOC = "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) coc_coc_browser/131.0.212 Chrome/125.0.0.0 Mobile Safari/537.36"
const ANDROID_ZALO = "Mozilla/5.0 (Linux; Android 14; SM-A546E; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Zalo android/12345 ZaloTheme/light"
const ANDROID_FB = "Mozilla/5.0 (Linux; Android 14; SM-A546E Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.48.79;]"
/** Khung web trong app lạ (không Zalo / Facebook) — Chrome không hỏi bật vị trí được. */
const ANDROID_WEBVIEW = "Mozilla/5.0 (Linux; Android 14; SM-A546E; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36"
const MAY_TINH = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

const may = (ua: string, touch = 5): MayDung => ({ ua, touch })

describe("lỗi đọc vị trí → lý do hiện khung", () => {
  it("1 (từ chối / Android tắt vị trí), 2 (không xác định) = chưa bật; 3 = hết giờ; 0 = không hỗ trợ; huỷ / lỗi khác = không hiện", () => {
    expect(lyDoMatViTri({ code: 1 })).toBe("chua-bat")
    expect(lyDoMatViTri({ code: 2 })).toBe("chua-bat")
    expect(lyDoMatViTri({ code: 3 })).toBe("het-gio")
    expect(lyDoMatViTri({ code: 0 })).toBe("khong-ho-tro")
    expect(lyDoMatViTri({ code: -1 }), "đóng hộp giữa chừng (LoiViTri -1)").toBeNull()
    expect(lyDoMatViTri({})).toBeNull()
    expect(lyDoMatViTri(null)).toBeNull()
    expect(laLoiDinhVi({ code: 1, message: "User denied Geolocation" })).toBe(true)
    expect(laLoiDinhVi(new Error("mạng hỏng"))).toBe(false)
    expect(laLoiDinhVi(null)).toBe(false)
  })
})

describe("trình duyệt đang mở app", () => {
  it("Zalo / Facebook trước; Samsung, Cốc Cốc trước Chrome (cùng mang chữ Chrome/)", () => {
    expect(trinhDuyet(IPHONE_SAFARI)).toBe("safari")
    expect(trinhDuyet(IPHONE_CHROME)).toBe("chrome")
    expect(trinhDuyet(IPHONE_ZALO)).toBe("zalo")
    expect(trinhDuyet(ANDROID_CHROME)).toBe("chrome")
    expect(trinhDuyet(ANDROID_SAMSUNG)).toBe("samsung")
    expect(trinhDuyet(ANDROID_COCCOC)).toBe("coccoc")
    expect(trinhDuyet(ANDROID_ZALO)).toBe("zalo")
    expect(trinhDuyet(ANDROID_FB)).toBe("facebook")
    expect(trinhDuyet("")).toBe("khac")
  })
})

describe("khung Chưa bật định vị — theo máy + trình duyệt", () => {
  it("Android Chrome: nút 'Bật định vị' đứng TRƯỚC các bước (Chrome tự hỏi bật vị trí), các bước là đường bật tay", () => {
    const hd = huongDanBatViTri("chua-bat", may(ANDROID_CHROME), "npp.sale")
    expect(hd.tieuDe).toBe("Chưa bật định vị")
    expect(hd.cau).toBe("Điện thoại đang tắt Vị trí, hoặc chưa cho app lấy vị trí.")
    expect(hd.tenMay).toBe("Android · Chrome")
    expect(hd.nut).toBe("Bật định vị")
    expect(hd.nutTruoc).toBe(true)
    expect(hd.ghiChuNut).toBe("Bấm nút — máy hỏi bật vị trí thì chọn Đồng ý / Bật.")
    expect(hd.tieuDeBuoc).toBe("Không thấy máy hỏi? Bật tay (Android · Chrome):")
    expect(hd.buoc).toEqual([
      "Kéo thanh thông báo từ đỉnh màn hình xuống, bấm ô Vị trí cho sáng lên.",
      "Vẫn không được: mở Chrome → ⋮ → Cài đặt → Cài đặt trang web → Vị trí → bật; npp.sale nằm ở mục Bị chặn thì bấm vào → Cho phép.",
      "Máy hỏi cho Chrome dùng vị trí thì chọn Trong khi dùng ứng dụng.",
    ])
    // Không có tên miền → "trang này".
    expect(huongDanBatViTri("chua-bat", may(ANDROID_CHROME)).buoc[1]).toContain("; trang này nằm ở mục Bị chặn")
  })

  it("Android Samsung Internet / Cốc Cốc: cũng có nút Bật định vị; quyền vị trí của ĐÚNG app ấy", () => {
    const ss = huongDanBatViTri("chua-bat", may(ANDROID_SAMSUNG))
    expect(ss.tenMay).toBe("Android · Samsung Internet")
    expect(ss.nut).toBe("Bật định vị")
    expect(ss.nutTruoc).toBe(true)
    expect(ss.buoc[1]).toBe("Vẫn không được: Cài đặt → Ứng dụng → Samsung Internet → Quyền → Vị trí → Chỉ cho phép khi dùng ứng dụng.")
    const cc = huongDanBatViTri("chua-bat", may(ANDROID_COCCOC))
    expect(cc.tenMay).toBe("Android · Cốc Cốc")
    expect(cc.nut).toBe("Bật định vị")
    expect(cc.buoc[1]).toContain("→ Cốc Cốc → Quyền → Vị trí")
  })

  it("Android trong Zalo / Facebook / khung web lạ: không có hộp bật của Chrome → nút Thử lại sau các bước", () => {
    for (const [ua, app] of [[ANDROID_ZALO, "Zalo"], [ANDROID_FB, "Facebook"]] as const) {
      const hd = huongDanBatViTri("chua-bat", may(ua))
      expect(hd.tenMay).toBe(`Android · ${app}`)
      expect(hd.nut).toBe("Thử lại")
      expect(hd.nutTruoc).toBe(false)
      expect(hd.ghiChuNut).toBe("Bật theo các bước trên rồi bấm Thử lại.")
      expect(hd.buoc).toEqual([
        "Kéo thanh thông báo từ đỉnh màn hình xuống, bấm ô Vị trí cho sáng lên.",
        `Cài đặt → Ứng dụng → ${app} → Quyền → Vị trí → Chỉ cho phép khi dùng ứng dụng.`,
        "Hoặc mở bằng Chrome: bấm ⋮ ở góc trên → Mở bằng trình duyệt.",
      ])
    }
    const wv = huongDanBatViTri("chua-bat", may(ANDROID_WEBVIEW))
    expect(wv.nut, "khung web có chữ Chrome/ nhưng mang '; wv)'").toBe("Thử lại")
    expect(wv.nutTruoc).toBe(false)
  })

  it("iPhone Safari: Dịch vụ định vị → Trang web Safari → Vị trí chính xác; trang web không mở được Cài đặt — nói thẳng", () => {
    const hd = huongDanBatViTri("chua-bat", may(IPHONE_SAFARI))
    expect(hd.tenMay).toBe("iPhone · Safari")
    expect(hd.nut).toBe("Thử lại")
    expect(hd.nutTruoc).toBe(false)
    expect(hd.ghiChuNut).toBe("iPhone không cho trang web tự mở Cài đặt — bật theo các bước trên rồi bấm Thử lại.")
    expect(hd.tieuDeBuoc).toBe("Cách bật (iPhone · Safari):")
    expect(hd.buoc).toEqual([
      "Mở Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị → bật Dịch vụ định vị.",
      "Cùng màn ấy, kéo xuống Trang web Safari → chọn Khi dùng ứng dụng, bật Vị trí chính xác.",
      "Quay lại app, bấm Thử lại — Safari hỏi thì chọn Cho phép.",
      "Lỡ chọn Không cho phép: bấm nút bên trái thanh địa chỉ (aA) → Cài đặt trang web → Vị trí → Cho phép.",
    ])
    const ipad = huongDanBatViTri("chua-bat", may(IPAD_MOI, 5))
    expect(ipad.tenMay, "iPad mới báo là Macintosh nhưng có cảm ứng").toBe("iPad · Safari")
    expect(ipad.ghiChuNut).toMatch(/^iPad không cho trang web tự mở Cài đặt/)
  })

  it("iPhone Chrome / Zalo: quyền vị trí của ĐÚNG app trong Dịch vụ định vị", () => {
    const ch = huongDanBatViTri("chua-bat", may(IPHONE_CHROME))
    expect(ch.tenMay).toBe("iPhone · Chrome")
    expect(ch.buoc[1]).toBe("Cùng màn ấy, chọn Chrome → Khi dùng ứng dụng, bật Vị trí chính xác.")
    expect(ch.buoc[2]).toBe("Quay lại app, bấm Thử lại — Chrome hỏi thì chọn Cho phép.")
    const za = huongDanBatViTri("chua-bat", may(IPHONE_ZALO))
    expect(za.tenMay).toBe("iPhone · Zalo")
    expect(za.buoc[1]).toBe("Cùng màn ấy, chọn Zalo → Khi dùng ứng dụng, bật Vị trí chính xác.")
    expect(za.buoc[2]).toContain("mở bằng Safari")
    expect(za.nut).toBe("Thử lại")
  })

  it("máy tính: cho phép ở thanh địa chỉ + nhắc định vị theo mạng — dùng điện thoại", () => {
    const hd = huongDanBatViTri("chua-bat", may(MAY_TINH, 0))
    expect(hd.tenMay).toBe("Máy tính")
    expect(hd.cau).toBe("Trình duyệt chưa cho trang lấy vị trí.")
    expect(hd.nut).toBe("Thử lại")
    expect(hd.nutTruoc).toBe(false)
    expect(hd.ghiChuNut).toBe("")
    expect(hd.buoc[0]).toMatch(/^Bấm biểu tượng ở đầu thanh địa chỉ/)
    expect(hd.buoc[1]).toMatch(/làm bằng điện thoại\.$/)
  })

  it("hết giờ: bật Vị trí + ra chỗ thoáng, nút Thử lại; không hỗ trợ: đổi trình duyệt, KHÔNG có nút", () => {
    const and = huongDanBatViTri("het-gio", may(ANDROID_CHROME))
    expect(and.tieuDe).toBe("Chưa bắt được vị trí")
    expect(and.nut).toBe("Thử lại")
    expect(and.nutTruoc).toBe(false)
    expect(and.buoc).toEqual([
      "Kéo thanh thông báo từ đỉnh màn hình xuống, bấm ô Vị trí cho sáng lên.",
      "Ra chỗ thoáng (trước cửa hàng, không đứng sâu trong nhà) rồi bấm Thử lại.",
    ])
    expect(huongDanBatViTri("het-gio", may(IPHONE_SAFARI)).buoc[0]).toMatch(/^Kiểm tra Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị/)
    const kh = huongDanBatViTri("khong-ho-tro", may(IPHONE_ZALO))
    expect(kh.tieuDe).toBe("Máy không hỗ trợ định vị")
    expect(kh.nut).toBeNull()
    expect(kh.buoc).toEqual(["Mở app bằng Chrome (Android) hoặc Safari (iPhone) rồi làm lại."])
  })
})

describe("mọi chỗ lấy vị trí của khách đều hiện khung khi không đọc được", () => {
  it("Ghé thăm: khung thay dòng lỗi, nút đọc lại qua effect ngay sau lần bấm; vẫn ghi nhận được", () => {
    const f = read("src/components/customers/visit-checkin-dialog.tsx")
    expect(f).toContain("<ChuaBatDinhVi")
    expect(f).toContain("onThuLai={() => setLuotDoc((n) => n + 1)}")
    expect(f).toContain('hauQua="Ghi nhận lúc này sẽ không có toạ độ check-in."')
    // Không chặn ghi nhận khi thiếu vị trí (chỉ chờ lúc đang đọc lần đầu).
    expect(f).toContain("disabled={saving || (gpsLoading && !fix)}")
    expect(f).not.toContain("gpsError")
  })
  it("Ảnh điểm bán: câu tiếng Việt theo mã (không còn err.message tiếng Anh); điện thoại có khung, nút đọc NGAY trong lúc bấm", () => {
    const f = read("src/components/customers/customer-photo-capture.tsx")
    expect(f).toContain("setGpsLoi({ code: err.code, message: cauLoiViTri(err) })")
    expect(f).not.toContain("err.message")
    expect(f).toContain("<ChuaBatDinhVi")
    expect(f).toMatch(/onThuLai=\{\(\) => \{\s*setLanBatViTri\(\(n\) => n \+ 1\)[\s\S]{0,200}readFix\(undefined, true\)/)
    expect(f).toContain('loaiMay(mayDangDung()) === "may-tinh"')
  })
  it("Check-in Đi tuyến, Định vị form khách: hộp Chưa bật định vị; bấm lại gọi lại đúng hàm đọc", () => {
    const pjp = read("src/app/(dashboard)/sales/pjp/page.tsx")
    expect(pjp).toContain("<HopChuaBatDinhVi")
    expect(pjp).toContain("if (laLoiDinhVi(err)) {")
    expect(pjp).toContain("onThuLai={() => loiCheckIn && handleCheckIn(loiCheckIn.customerId, loiCheckIn.lan + 1)}")
    const form = read("src/components/customers/customer-form.tsx")
    expect(form).toContain("<HopChuaBatDinhVi")
    expect(form).toContain("onThuLai={() => handleGetGps((loiDinhVi?.lan ?? 0) + 1)}")
    // Nút Định vị không được truyền thẳng hàm (sự kiện bấm rơi vào tham số `lan`).
    expect(form).toContain("onClick={() => handleGetGps()}")
    expect(form).toMatch(/\{bieuMau\}\{khungTuyen\}\{hopGhim\}\{hopDinhVi\}<\/>/)
    expect(form).toMatch(/<CardContent>\{bieuMau\}\{khungTuyen\}\{hopGhim\}\{hopDinhVi\}<\/CardContent>/)
  })
  it("Tạo nhanh khách trên điện thoại: khung ngay dưới nút Lấy vị trí hiện tại", () => {
    const f = read("src/components/customers/tao-khach-dien-thoai.tsx")
    expect(f).toContain("<ChuaBatDinhVi")
    expect(f).toContain("onThuLai={() => dinhVi(loiViTri.lan + 1)}")
    expect(f).toContain("onClick={() => dinhVi()}")
  })
})
