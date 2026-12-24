/**
 * UUID v4 cho mã chống gửi trùng (`client_request_id`, `client_key` — cột kiểu uuid).
 *
 * ⚠ `crypto.randomUUID` KHÔNG CÓ ở iPhone dưới iOS 15.4, máy Android cũ và trang mở bằng HTTP. Bản cũ lùi về chuỗi
 *   "giờ-ngẫu nhiên": không phải uuid, Postgres trả 22P02 ("invalid input syntax for type uuid") — đơn không gửi được,
 *   bấm lại bao nhiêu lần cũng thế (diễn tập máy chủ 24/12/2026). `getRandomValues` thì trình duyệt nào cũng có.
 */
export function sinhUuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
