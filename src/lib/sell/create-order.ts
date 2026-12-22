import type { OfflineOrderLine, OfflineOrderPayload } from "@/lib/orders/create"
import { ckPctCuaDong, ckPctDung, netPriceOf, pctDonDung, type CartLine, type CartTotals } from "@/lib/sell/cart"
import { toReturnLine, type ReturnCartLine } from "@/lib/sell/returns"

/**
 * Dựng gói đơn hàng từ giỏ.
 *
 * VÌ SAO ĐI QUA ĐÚNG MỘT GÓI
 *   `OfflineOrderPayload` vốn sinh ra cho hàng đợi ngoại tuyến, và
 *   `createOrderRecords` biết cách ghi nó xuống DB một cách BẤT BIẾN theo
 *   `client_request_id` — gọi lại không tạo đơn trùng.
 *
 *   Nên luồng bán hàng mới dùng chung đúng gói đó cho cả hai đường: có
 *   mạng thì ghi thẳng, không mạng thì xếp hàng. Một dạng dữ liệu, một
 *   phép ghi, và đường ngoại tuyến không còn là nhánh ít ai chạy tới —
 *   nó là chính đường kia, chỉ hoãn lại.
 */
export interface BuildPayloadInput {
  /** Khoá BẤT BIẾN sinh TRƯỚC khi gửi. Gửi lại vẫn là một đơn. */
  clientRequestId: string
  orderCode: string
  customerId: string
  customerName: string
  paymentTerms: string
  expectedDelivery: string | null
  notes: string
  cart: CartLine[]
  totals: CartTotals
  /** ISO. Truyền vào chứ không gọi `new Date()` bên trong — để test được. */
  createdAt: string
  returnReason: string
  returnLines: ReturnCartLine[]
  /**
   * NPP lập đơn GIÚP nhân viên — mã nhân viên đứng tên đơn.
   *
   * ⚠ RỖNG LÀ CHÍNH NGƯỜI ĐANG LẬP, và đó là đường thường ngày. Chỉ NPP
   * / quản lý mới đặt được cột này sang người khác; trigger mig 153 là
   * chỗ chặn, không phải màn hình.
   */
  salesUserId?: string | null
  /**
   * Giảm giá CẢ ĐƠN gõ theo % (`pctDonGhiSo`), để tờ in hiện "5%" — mig 268. Rỗng = giảm bằng tiền / không giảm. TIỀN đã nằm
   * trong `totals.subtotal`; ở đây chỉ là cách nhập.
   */
  docDiscountPct?: number | null
}

/**
 * Chiết khấu của MỘT dòng, tính bằng tiền.
 *
 * ⚠ Chỉ nhận phần GIẢM. Nhân viên được nâng giá trong hạn mức, và một
 * dòng "chiết khấu âm" ghi xuống sổ kế toán thì không ai đối chiếu nổi.
 */
export function lineDiscountOf(
  line: Pick<CartLine, "qty" | "listPrice" | "price">
): number {
  return Math.max(0, Math.round(line.qty * (line.listPrice - line.price)))
}

/**
 * Thành tiền của MỘT dòng.
 *
 * ⚠ KHÔNG TRỪ `line_discount`. Chiết khấu đã nằm sẵn trong `price` —
 * `line_discount` chỉ GHI NHỚ mình đã giảm bao nhiêu so với giá bảng.
 * Trừ nó lần nữa là trừ hai lần, và lệch đúng bằng phần giảm.
 *
 * ⚠ Từng có thật: màn chi tiết đơn tính `qty × unit_price − line_discount`
 * rồi GHI ngược số đó vào `sales_order_lines.line_total`. Dòng bán đúng
 * giá bảng có `line_discount = 0` nên hai cách bằng nhau — đó là lý do
 * nó sống lâu đến thế. Mọi chỗ tính thành tiền của một dòng đơn đều phải
 * gọi hàm này.
 */
export function lineTotalOf(line: Pick<CartLine, "qty" | "price">): number {
  return Math.max(0, Math.round(line.qty * line.price))
}

export function toOrderLine(line: CartLine): OfflineOrderLine {
  const note = line.note?.trim()
  /* ⚠ Giảm giá dòng quy về đơn giá (`netPriceOf`); `line_discount` so với giá
     bảng nên gồm luôn khoản giảm này. */
  const gia = netPriceOf(line)
  /* Gõ theo % thì ghi thêm cặp (%, giá trước giảm) để tờ in hiện "5%" (mig 268) — cặp nạp từ sổ chỉ giữ khi đơn giá chưa đổi. */
  const ck = line.ckPct
    ? ckPctDung({ ...line.ckPct, net: gia, qty: line.qty })
    : ckPctCuaDong({ price: line.price, qty: line.qty, net: gia, discount: line.discount })
  return {
    product_id: line.productId,
    unit_name: line.unit,
    quantity: line.qty,
    unit_price: gia,
    line_discount: lineDiscountOf({ ...line, price: gia }),
    line_total: lineTotalOf({ qty: line.qty, price: gia }),
    // ⚠ Chốt hệ số quy đổi NGAY LÚC NÀY. Đơn nằm trong hàng đợi vài giờ
    // rồi mới đẩy lên; nếu lúc đó mới tra lại hệ số mà ai đó vừa sửa quy
    // cách đóng gói thì số lượng xuất kho lệch, không ai biết vì sao.
    conversion_factor: line.conversion || 1,
    ...(note ? { note } : {}),
    /* ⚠ THUẾ DÒNG ĐI XUỐNG ĐƠN (mig 183) — trước chỉ tổng thuế vào đầu đơn,
       và hóa đơn lấy lại thuế của danh mục thay cho thuế người bán đã chọn. */
    vat_rate: Number(line.vatRate) || 0,
    ...(ck ? { discount_pct: ck.pct, gross_unit_price: ck.gia } : {}),
  }
}

/** Giảm giá cả đơn (đồng) nằm trong tải trọng: tiền hàng các dòng − `subtotal`. */
function giamDonCua(lines: readonly OfflineOrderLine[], subtotal: number): number {
  return Math.round(lines.reduce((s, l) => s + l.quantity * l.unit_price, 0)) - subtotal
}

export function buildOrderPayload(i: BuildPayloadInput): OfflineOrderPayload {
  const lines = i.cart.map(toOrderLine)
  const pct = pctDonDung({ pct: i.docDiscountPct, giam: giamDonCua(lines, i.totals.subtotal), dong: lines })
  return {
    clientRequestId: i.clientRequestId,
    order: {
      order_code: i.orderCode,
      customer_id: i.customerId,
      payment_terms: i.paymentTerms,
      expected_delivery: i.expectedDelivery || null,
      // `subtotal` là số SAU chiết khấu và TRƯỚC thuế — đúng nghĩa cột
      // trong `sales_orders`, và là nền để quy tắc chiết khấu sâu chạy.
      subtotal: i.totals.subtotal,
      vat: i.totals.vat,
      total: i.totals.grandTotal,
      notes: i.notes.trim() || null,
      /* Rỗng = chính người đang lập. Xem `OfflineOrderPayload`. */
      sales_user_id: i.salesUserId || null,
      ...(pct !== null ? { discount_pct: pct } : {}),
    },
    lines,
    // ⚠ Không có dòng trả thì KHÔNG tạo phiếu trả rỗng. Một phiếu trả 0
    // dòng vẫn hiện ở màn /returns chờ quản lý duyệt, và không ai biết
    // phải duyệt cái gì.
    returns: i.returnLines.length ? { reason: i.returnReason, notes: null } : null,
    returnLines: i.returnLines.map(toReturnLine),
    meta: {
      customerName: i.customerName,
      total: i.totals.grandTotal,
      createdAt: i.createdAt,
      lineCount: i.cart.length,
    },
  }
}

/**
 * Giá trị hàng TRƯỚC chiết khấu, chưa thuế.
 *
 * Quy tắc duyệt cần con số này riêng: mọi ngưỡng đều xét tổng SAU chiết
 * khấu, nên chiết khấu 100% làm đơn tụt xuống dưới ngưỡng và TỰ ĐỘNG
 * DUYỆT — cho không hàng mà không ai được hỏi.
 */
export function grossBeforeDiscountOf(cart: CartLine[]): number {
  return Math.round(cart.reduce((s, l) => s + l.qty * l.listPrice, 0))
}
