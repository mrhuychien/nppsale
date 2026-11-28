import { navigatorLock } from "@supabase/supabase-js"

/**
 * KHOÁ PHIÊN ĐĂNG NHẬP: BỊ GIẬT KHOÁ THÌ CHỜ VIỆC ĐANG CHẠY, KHÔNG LÀM HỎNG CÂU HỎI — chủ nhà 28/11/2026 (ảnh màn Đơn hàng
 * 18:24): "Sao hay bị lỗi này" — "Không tải được danh sách đơn hàng — AbortError: Lock broken by another request with the
 * 'steal' option."
 *
 * Mọi câu hỏi Supabase (đọc / ghi / RPC) lấy phiên qua `auth.getSession()` trong KHOÁ PHIÊN của auth-js (Web Locks — chung
 * MỌI tab của trình duyệt). auth-js 2.10x chờ khoá quá `lockAcquireTimeout` (5 giây) thì GIẬT (`steal: true`) để thoát khoá
 * mồ côi. Việc của bên bị giật VẪN CHẠY TIẾP tới xong (Web Locks không dừng được hàm đang chạy) nhưng thư viện ném lỗi cho
 * người gọi — câu hỏi hỏng dù việc vẫn xong. Cả chùm câu của một màn chờ cùng lúc thì hết giờ cùng lúc và giật của NHAU:
 * câu giật được rồi lại bị câu sau giật đúng lúc nó đang làm mới phiên → lỗi trên. Khoá bị giữ lâu khi một tab đang làm mới
 * phiên (gọi máy chủ Auth) lúc máy chủ chậm — giờ cao điểm, nhiều tab.
 *
 * Ở đây: việc ĐÃ CHẠY mà khoá bị giật → chờ chính việc ấy xong, trả kết quả của nó. KHÔNG chạy lại (chạy hai lần là hai lượt
 * làm mới phiên song song). Việc chưa chạy (khoá không lấy được ngay — bộ tự làm mới của auth-js hỏi với `acquireTimeout` 0)
 * → lỗi như cũ, thư viện tự bỏ qua. Lỗi của chính việc → chờ nó cũng ném đúng lỗi ấy. Trình duyệt không có Web Locks (hoặc
 * chạy ở máy chủ) → chạy thẳng, như auth-js tự làm khi không có `navigator.locks`.
 *
 * ⚠ Đừng đổi sang `lockAcquireTimeout: -1` (không bao giờ giật): khoá mồ côi (tab treo giữa chừng) là cả app đứng im.
 * Đừng bắt lỗi ở `fetch` (`fetch-het-gio.ts`): lỗi khoá ném ra TRƯỚC khi câu hỏi được gửi, `fetch` không thấy.
 */
export async function khoaPhien<R>(ten: string, choToiDa: number, viec: () => Promise<R>): Promise<R> {
  if (typeof globalThis.navigator === "undefined" || !globalThis.navigator.locks) return await viec()
  const dangChay: { p?: Promise<R> } = {}
  try {
    return await navigatorLock(ten, choToiDa, () => (dangChay.p = viec()))
  } catch (e) {
    if (dangChay.p) return await dangChay.p
    throw e
  }
}
