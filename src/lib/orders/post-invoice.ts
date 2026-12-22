/**
 * Xuất hàng — gọi RPC `post_invoice` (migration 125) và ĐỌC thứ nó trả về.
 *
 * Thay cho `complete-order.ts` của workflow v2. Khác biệt không nằm ở tên
 * hàm: v2 xuất TOÀN BỘ đơn trong một lần và không có gì để chọn, còn v2b
 * cho nhà phân phối chọn xuất bao nhiêu, giá nào, và xuất tiếp đợt sau.
 *
 * Toàn bộ việc nặng nằm trong RPC: trừ kho FIFO, dựng hóa đơn, sinh công
 * nợ, đổi trạng thái đơn, đẩy phiếu trả kèm đơn sang phiếu tạm — tất cả
 * trong MỘT giao dịch. Ở đây chỉ dịch kết quả và lỗi sang câu người dùng
 * đọc được.
 *
 * ⚠ VÌ SAO PHẢI ĐỌC KẾT QUẢ, không chỉ đọc `error`. Với
 * `organizations.allow_oversell = true` thì `post_stock_export` KHÔNG ném
 * lỗi khi thiếu hàng: nó trừ hết tồn có, cho tồn ÂM, vẫn ghi sổ hóa đơn,
 * vẫn sinh công nợ ĐỦ tiền, và trả `error = null`. Giao diện in "Đã xuất
 * hàng", nhà phân phối đóng hàng theo đúng số trên phiếu, tài xế tới nơi
 * thì thiếu — còn thẻ kho âm mà không ai biết cho tới kỳ kiểm kê.
 */

import type { SupabaseClient } from "@supabase/supabase-js"
import type { CheDoTraDaNhap } from "@/lib/returns/tra-da-nhap"
import { laHetGio } from "@/lib/supabase/fetch-het-gio"
import { dongPctTuNhap, pctDonDung, type CkPctDong } from "@/lib/pos/giam-pct"

/**
 * Một dòng có thể xuất, do `get_invoiceable_lines` trả về.
 *
 * ⚠ `remainingQty = 0` KHÔNG BỊ LOẠI khỏi danh sách. Giấu đi thì màn Xuất
 * hàng đợt hai trông như đơn bị mất dòng, và không cách nào biết dòng đó
 * đã xuất rồi hay chưa từng có.
 */
export interface InvoiceableLine {
  /** Rỗng với hàng đem đổi của phiếu trả — nó không thuộc dòng đơn nào. */
  orderLineId: string | null
  returnLineId: string | null
  productId: string
  productName: string
  sku: string | null
  unitName: string
  conversionFactor: number
  orderedQty: number
  invoicedQty: number
  remainingQty: number
  unitPrice: number
  /** Giá bảng theo đơn vị cơ sở — chỉ để so, không để tính tiền. */
  listPrice: number
  lineDiscount: number
  vatRate: number
  /**
   * Tồn kho bán hiện có, tính bằng ĐƠN VỊ CƠ SỞ.
   *
   * ⚠ ĐÂY LÀ THÔNG TIN, KHÔNG PHẢI CHỐT CHẶN. Tổ chức bật cho phép bán âm
   * thì vẫn xuất được; chặn ở giao diện là đặt ra một luật thứ hai mâu
   * thuẫn với cấu hình của chính tổ chức đó.
   */
  availableBase: number
  isExchange: boolean
  note: string | null
  /** Giảm giá dòng gõ theo % ở ĐƠN (mig 268) — hàm máy chủ không trả, `ganCkPct` gắn vào. Vắng = giảm bằng tiền / không giảm. */
  ckPct?: CkPctDong
}

export interface InvoiceDraftLine {
  orderLineId: string | null
  productId: string
  unitName: string
  conversionFactor: number
  quantity: number
  unitPrice: number
  lineDiscount: number
  vatRate: number
  isExchange: boolean
  note: string | null
  /** Giảm giá dòng gõ theo %: % + đơn giá trước giảm — để tờ in hiện "5%" (mig 268). Vắng = hiện số tiền. */
  ckPct?: CkPctDong
}

export interface InvoiceTotals {
  /** SAU giảm giá đơn, trước thuế — cùng nghĩa `sales_invoices.subtotal` (mig 183). */
  subtotal: number
  vat: number
  total: number
  /** Tiền hàng trước giảm giá đơn = Σ SL × giá. */
  goods: number
  /** Giảm giá cả đơn thực áp (đã kẹp). */
  discount: number
}

/**
 * Cộng tiền của hóa đơn sắp lập.
 *
 * ⚠ PHẢI RA ĐÚNG CON SỐ MÀ `post_invoice` SẼ GHI. Màn hình hiện một số,
 * hóa đơn in ra một số khác, thì không ai tin được màn hình nữa.
 *
 * ⚠ LÀM TRÒN Ở TỔNG, KHÔNG Ở DÒNG — và `total` làm tròn tổng
 * `subtotal + vat` CHƯA làm tròn, không phải `round(subtotal) +
 * round(vat)`. Đó là đúng từng bước của `cartTotals` và của SQL. Port sai
 * chỗ làm tròn là lệch vài đồng mỗi hóa đơn.
 *
 * ⚠ KHÔNG trừ `lineDiscount`: chiết khấu đã nằm trong `unitPrice`.
 */
export function invoiceTotals(lines: InvoiceDraftLine[], discount = 0): InvoiceTotals {
  let subRaw = 0
  let vatRaw = 0
  for (const l of lines) {
    const qty = Number(l.quantity) || 0
    if (qty <= 0) continue
    const line = qty * (Number(l.unitPrice) || 0)
    subRaw += line
    vatRaw += line * (Number(l.vatRate) || 0)
  }
  /* ⚠ GIẢM GIÁ ĐƠN (mig 183): CÙNG phép `_giam_gia_don` — làm tròn số gửi
     lên, kẹp trong [0, tiền hàng], trừ vào subtotal; thuế vẫn trên giá dòng. */
  const giam = Math.min(Math.max(Math.round(Number(discount) || 0), 0), Math.max(subRaw, 0))
  return {
    subtotal: Math.round(subRaw - giam),
    vat: Math.round(vatRaw),
    total: Math.max(0, Math.round(subRaw - giam + vatRaw)),
    goods: Math.round(subRaw),
    discount: giam,
  }
}

/**
 * Số đơn vị cơ sở còn THIẾU của một dòng so với tồn kho bán.
 *
 * ⚠ QUY VỀ ĐƠN VỊ CƠ SỞ TRƯỚC KHI SO. Dòng đặt "2 thùng" mà tồn ghi "20
 * hộp" thì so thẳng hai con số ra kết luận thừa hàng, trong khi thực tế
 * vừa đủ. Trả 0 khi đủ — số dương mới là vấn đề.
 */
export function shortageOf(
  line: Pick<InvoiceableLine, "conversionFactor" | "availableBase">,
  quantity: number
): number {
  const need = (Number(quantity) || 0) * (Number(line.conversionFactor) || 1)
  const have = Number(line.availableBase) || 0
  return Math.max(0, need - have)
}

export interface PostInvoiceResult {
  invoiceId: string | null
  invoiceCode: string | null
  /** Phiếu xuất kho vừa dựng. */
  entryId: string | null
  /** Công nợ vừa sinh. */
  receivableId: string | null
  /**
   * Số lượng thiếu so với tồn, tính bằng ĐƠN VỊ CƠ SỞ và GỘP mọi sản
   * phẩm. Chỉ > 0 khi tổ chức bật cho phép bán âm.
   *
   * ⚠ ĐƠN VỊ CƠ SỞ, không phải đơn vị bán. Đơn 2 thùng loại 24 chai mà
   * thiếu đúng một thùng thì số này là 24, không phải 1 — ghép thẳng nó
   * với chữ "thùng" là báo sai 24 lần. Và nó không nói thiếu sản phẩm
   * nào, nên câu cảnh báo phải nói chung chung rồi mời người ta đi kiểm.
   */
  shortQty: number
  /**
   * Số LƯỢT FIFO lấy hàng từ một lô có hạn xa hơn lô cận hạn nhất đang
   * nằm trong kho.
   *
   * ⚠ KHÔNG PHẢI "số lô hết hạn bị bỏ qua". Đây là chuyện bình thường
   * của FIFO theo ngày nhập, và phép đếm còn đếm DƯ. Chỉ đủ tin cho một
   * dòng nhắc nhẹ — đừng dựng cảnh báo đỏ hay chặn trên nó.
   */
  nearExpirySkipped: number
  /**
   * Sửa HĐ có đổi khách mà tờ mới VẪN mang khách cũ (sổ chưa chạy mig 261 — `reissue_invoice` cũ bỏ qua `customer_id`): câu
   * báo cho màn hiện ĐỎ. Lập lại vẫn đã xong — chỉ khách chưa đổi. Không đổi khách thì không có.
   */
  canhBaoKhach?: string | null
  /** Trạng thái đơn sau khi ghi sổ — do RPC suy ra, không tự đoán. */
  orderStatus: string | null
}

/**
 * Đổi lỗi của RPC sang câu tiếng Việt.
 *
 * ⚠ Không nuốt lỗi lạ thành một câu chung chung. Lỗi không nhận ra thì
 * trả về NGUYÊN VĂN — người dùng đọc không hiểu còn hơn tôi đoán sai rồi
 * họ đi sửa nhầm chỗ.
 *
 * ⚠ Mọi RPC của v2/v2b RAISE với `ERRCODE = 'P0001'` và message mở đầu
 * bằng MÃ LỖI. `errorMessage` dùng chung không biết mã P0001 nên nó in
 * nguyên văn kỹ thuật kèm "(mã P0001)" — đó là lý do hàm này tồn tại.
 */
export function explainInvoiceError(message: string): string {
  const m = message || ""

  // Mã đã deploy nhưng migration chưa chạy. Nói đúng việc cần làm, đừng
  // để người ta tưởng đơn hỏng.
  if (m.includes("does not exist") && /post_invoice|cancel_invoice|reissue_invoice|close_order|get_invoiceable_lines/.test(m)) {
    return "Chưa chạy migration 124 + 125 + 126 trên cơ sở dữ liệu — chạy `supabase db push` rồi thử lại."
  }

  if (m.includes("INSUFFICIENT_STOCK")) {
    // Thông điệp của RPC đã nói rõ thiếu bao nhiêu, sản phẩm nào.
    return m.replace(/^.*INSUFFICIENT_STOCK:\s*/, "Không đủ tồn: ")
  }
  /* Hàng trả thêm ở Xuất hàng / Sửa HĐ chạm trần (mig 230) / sàn (mig 263, chủ nhà 15/11/2026) — câu máy chủ đã nói đủ số. */
  if (m.includes("RETURN_PRICE_BELOW_FLOOR")) {
    return m.replace(/^.*RETURN_PRICE_BELOW_FLOOR:\s*/, "Hàng trả: ")
  }
  if (m.includes("RETURN_PRICE_OVER_CEILING")) {
    return m.replace(/^.*RETURN_PRICE_OVER_CEILING:\s*/, "Hàng trả: ")
  }
  if (m.includes("ORDER_NOT_INVOICEABLE")) {
    return m.replace(
      /^.*ORDER_NOT_INVOICEABLE:\s*/,
      "Đơn không còn xuất hàng được — có thể ai đó vừa xuất, đóng hoặc huỷ. Tải lại trang. "
    )
  }
  if (m.includes("NO_LINES")) {
    return "Chưa chọn dòng nào để xuất — nhập số lượng cho ít nhất một dòng."
  }
  if (m.includes("HAS_INVOICE")) {
    return m.replace(/^.*HAS_INVOICE:\s*/, "")
  }
  if (m.includes("ORDER_NOT_PARTIAL")) {
    return m.replace(/^.*ORDER_NOT_PARTIAL:\s*/, "")
  }
  if (m.includes("ORDER_LOCKED")) {
    return m.replace(/^.*ORDER_LOCKED:\s*/, "")
  }
  if (m.includes("INVOICE_NOT_POSTED")) {
    return m.replace(
      /^.*INVOICE_NOT_POSTED:\s*/,
      "Hóa đơn không còn hiệu lực — có thể ai đó vừa huỷ. Tải lại trang. "
    )
  }
  if (m.includes("INVOICE_NOT_FOUND")) return "Không tìm thấy hóa đơn."
  /* Sửa HĐ đổi khách (mig 261) — câu của máy chủ đã nói lý do + việc cần làm. */
  if (m.includes("REISSUE_DOI_KHACH_DA_THU")) {
    return m.replace(/^.*REISSUE_DOI_KHACH_DA_THU:\s*/, "Chưa đổi được khách: ")
  }
  if (m.includes("REISSUE_KHACH_KHONG_HOP_LE")) {
    return m.replace(/^.*REISSUE_KHACH_KHONG_HOP_LE:\s*/, "Chưa đổi được khách: ")
  }
  if (m.includes("LOCKED_HAS_PAYMENT")) {
    return m.replace(/^.*LOCKED_HAS_PAYMENT:\s*/, "")
  }
  if (m.includes("LOCKED_EINVOICE")) {
    return m.replace(/^.*LOCKED_EINVOICE:\s*/, "")
  }
  if (m.includes("LOCKED_RETURN_DONE")) {
    return m.replace(/^.*LOCKED_RETURN_DONE:\s*/, "")
  }
  // (mig 210) Có phiếu trả đã nhập kho mà màn hình chưa hỏi Có / Không.
  if (m.includes("REISSUE_RETURN_STOCKED")) {
    return m.replace(/^.*REISSUE_RETURN_STOCKED:\s*/, "")
  }
  if (m.includes("REISSUE_BREAKS_RETURN")) {
    return m.replace(/^.*REISSUE_BREAKS_RETURN:\s*/, "")
  }
  if (m.includes("RETURN_NEEDS_INVOICE")) {
    return m.replace(/^.*RETURN_NEEDS_INVOICE:\s*/, "")
  }
  if (m.includes("REASON_REQUIRED")) {
    return m.replace(/^.*REASON_REQUIRED:\s*/, "")
  }
  if (m.includes("ORDER_NOT_FOUND")) return "Không tìm thấy đơn."
  if (m.includes("ORG_MISMATCH")) return "Đơn không thuộc đơn vị của bạn."
  if (m.includes("FORBIDDEN_NOT_OWNER")) {
    return m.replace(/^.*FORBIDDEN_NOT_OWNER:\s*/, "")
  }
  if (m.includes("FORBIDDEN")) {
    return m.replace(/^.*FORBIDDEN:\s*/, "")
  }
  if (m.includes("USE_RPC")) {
    // Ai đó ghi thẳng vào cột status thay vì gọi RPC — trigger 124 chặn.
    return "Bước này phải đi qua nút Xuất hàng / Huỷ hóa đơn, không đổi trạng thái trực tiếp được."
  }
  if (m.includes("ORDER_CLOSE_REMOVED")) {
    return "Không còn đóng đơn — đơn xuất hóa đơn xong là Hoàn thành."
  }
  return m
}

/**
 * Câu cảnh báo kèm theo khi xuất hàng xong, hoặc null nếu không có gì.
 *
 * ⚠ Xuất hàng THÀNH CÔNG và xuất hàng ĐỦ là hai chuyện khác nhau. Hàm
 * này là chỗ duy nhất nói ra sự khác nhau đó.
 */
export function invoiceWarnings(r: PostInvoiceResult): string | null {
  const parts: string[] = []
  if (r.shortQty > 0) {
    parts.push(
      `⚠ Thiếu ${r.shortQty} đơn vị cơ sở so với tồn — vẫn xuất vì đơn vị cho phép bán âm. Tồn kho giờ đang âm, kiểm lại trước khi giao.`
    )
  }
  if (r.nearExpirySkipped > 0) {
    // Cái giá phải trả của FIFO theo ngày nhập, nói thẳng ra thay vì để
    // nó âm thầm.
    parts.push(
      `⚠ ${r.nearExpirySkipped} lượt lấy lô nhập trước trong khi còn lô có hạn gần hơn — hàng cận hạn đang nằm lại trong kho.`
    )
  }
  return parts.length > 0 ? parts.join(" ") : null
}

/** `RETURNS TABLE` nên `data` là MỘT MẢNG, không phải object. */
function firstRow<T>(data: unknown): T | null {
  return ((Array.isArray(data) ? data[0] : data) ?? null) as T | null
}

/**
 * Dòng đơn để xuất hoá đơn (POS "Xuất hàng", sửa đơn, màn xuất hàng cũ).
 *
 * ⚠ GỌI BẰNG GET (chủ nhà 03/11/2026: "phần load đơn vào pos vẫn có hiện tượng chậm hoặc báo lỗi quá 10s"). Hàm chỉ ĐỌC,
 *   nhưng gửi POST thì bộ hẹn giờ coi là câu GHI: máy chủ khựng quá 10 giây là báo hỏng ngay, KHÔNG thử lại, kèm câu
 *   nhầm "thao tác có thể đã được ghi". GET: hết giờ thử lại một lần như mọi câu đọc. PostgREST 12 cho GET cả hàm
 *   VOLATILE (chạy giao dịch chỉ đọc — đã thử thật 03/11/2026), nên sổ không cần migration nào.
 */
export async function loadInvoiceableLines(
  supabase: SupabaseClient,
  orderId: string
): Promise<InvoiceableLine[]> {
  const { data, error } = await supabase.rpc("get_invoiceable_lines", { p_order_id: orderId }, { get: true })
  if (error) throw new Error(explainInvoiceError(error.message || String(error)))

  const rows = (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    orderLineId: (r.order_line_id as string) ?? null,
    returnLineId: (r.return_line_id as string) ?? null,
    productId: String(r.product_id ?? ""),
    productName: (r.product_name as string) || "—",
    sku: (r.sku as string) ?? null,
    unitName: (r.unit_name as string) || "",
    conversionFactor: Number(r.conversion_factor ?? 1) || 1,
    orderedQty: Number(r.ordered_qty ?? 0),
    invoicedQty: Number(r.invoiced_qty ?? 0),
    remainingQty: Number(r.remaining_qty ?? 0),
    unitPrice: Number(r.unit_price ?? 0),
    listPrice: Number(r.list_price ?? 0),
    lineDiscount: Number(r.line_discount ?? 0),
    vatRate: Number(r.vat_rate ?? 0),
    availableBase: Number(r.available_base ?? 0),
    isExchange: r.is_exchange === true,
    note: (r.note as string) ?? null,
  }))
}

export interface PostInvoicePayload {
  orderId: string
  lines: InvoiceDraftLine[]
  invoiceDate?: string | null
  paymentTerms?: string | null
  notes?: string | null
  /**
   * GIẢM GIÁ CẢ ĐƠN của lần xuất này, số tiền (mig 183). Máy chủ kẹp trong
   * [0, tiền hàng] và ghi `subtotal` SAU giảm — cùng nghĩa với đơn.
   */
  discount?: number
  /** % của khoản giảm ấy khi gõ theo % (`pctDonGhiSo`) — tờ in hiện "5%" (mig 268). Rỗng = gõ bằng tiền. */
  discountPct?: number | null
}

/**
 * Một dòng hóa đơn lên RPC — MỘT chỗ cho cả xuất lần đầu lẫn lập lại.
 *
 * ⚠ CHỦ NHÀ 24/09/2026: "Bê nguyên các trường từ Đơn hàng sang Hóa đơn, ko
 *   được để sót". Bản trước dựng hai lần, và CẢ HAI bỏ `vat_rate` — thuế trên
 *   màn chỉ để nhìn, máy chủ lấy thuế danh mục. Thêm cột nào thì thêm ở đây.
 */
export function dongGuiLen(l: InvoiceDraftLine) {
  return {
    order_line_id: l.orderLineId,
    product_id: l.productId,
    unit_name: l.unitName,
    conversion_factor: l.conversionFactor,
    quantity: l.quantity,
    unit_price: l.unitPrice,
    line_discount: l.lineDiscount,
    vat_rate: l.vatRate,
    is_exchange: l.isExchange,
    note: l.note,
    /* ⚠ LUÔN GỬI, kể cả rỗng (mig 268): vắng khoá thì máy chủ lấy % của dòng ĐƠN — tờ đã đổi sang giảm bằng tiền lại in "5%". */
    discount_pct: l.ckPct?.pct ?? null,
    gross_unit_price: l.ckPct?.gia ?? null,
  }
}

/**
 * Khoá `discount` của tải trọng.
 *
 * ⚠ (mig 213) VẮNG KHOÁ ≠ KHÔNG GIẢM KHI SỬA HÓA ĐƠN: `reissue_invoice` thấy vắng khoá
 *   thì GIỮ giảm giá đơn của tờ cũ. Mọi màn nay đều biết giảm giá và gửi số, kể cả 0 — bỏ giảm là
 *   gửi `discount: 0`.
 *
 * `discount_pct` đi kèm (mig 268): % đã gõ, CHỈ khi còn khớp số tiền trên các dòng đang gửi — xuất ít hàng hơn mà khoản giảm để
 * bằng tiền thì không còn là 5% nữa.
 */
export function giamGiaDonPayload(discount?: number, pct?: number | null, lines: readonly InvoiceDraftLine[] = []) {
  if (discount === undefined || discount === null) return {}
  const giam = Math.max(0, Math.round(Number(discount) || 0))
  return { discount: giam, discount_pct: pctDonDung({ pct, giam, dong: dongPctTuNhap(lines) }) }
}

/**
 * Lập và ghi sổ MỘT hóa đơn.
 *
 * ⚠ LỌC DÒNG SỐ LƯỢNG 0 NGAY Ở ĐÂY. RPC cũng bỏ qua chúng, nhưng gửi lên
 * rồi để nó lọc thì `NO_LINES` báo về sau khi người dùng đã bấm — chặn
 * sớm và nói rõ hơn.
 */
export async function postInvoice(
  supabase: SupabaseClient,
  /**
   * `returnEdits` — sửa hàng trả KÈM ĐƠN ngay lúc xuất lần đầu (mig 180): máy
   * chủ áp sau khi gắn phiếu vào tờ mới, trước khi tính công nợ.
   */
  payload: PostInvoicePayload & { returnAdds?: ReturnLineAdd[]; returnEdits?: ReturnLineEdit[] }
): Promise<PostInvoiceResult> {
  const lines = payload.lines.filter((l) => (Number(l.quantity) || 0) > 0)
  if (lines.length === 0) {
    throw new Error("Chưa chọn dòng nào để xuất — nhập số lượng cho ít nhất một dòng.")
  }

  const { data, error } = await supabase.rpc("post_invoice", {
    p: {
      order_id: payload.orderId,
      invoice_date: payload.invoiceDate || null,
      payment_terms: payload.paymentTerms || null,
      notes: payload.notes || null,
      lines: lines.map(dongGuiLen),
      ...giamGiaDonPayload(payload.discount, payload.discountPct, lines),
      ...returnAddsPayload(payload.returnAdds),
      ...(payload.returnEdits && payload.returnEdits.length > 0
        ? { return_edits: payload.returnEdits.map(suaTraGuiLen) }
        : {}),
    },
  })
  if (error) throw new Error(explainInvoiceError(error.message || String(error)))

  const row = firstRow<{
    invoice_id?: string | null
    invoice_code?: string | null
    entry_id?: string | null
    receivable_id?: string | null
    short_qty?: number | null
    near_expiry_skipped?: number | null
    order_status?: string | null
  }>(data)

  return {
    invoiceId: row?.invoice_id ?? null,
    invoiceCode: row?.invoice_code ?? null,
    entryId: row?.entry_id ?? null,
    receivableId: row?.receivable_id ?? null,
    shortQty: Number(row?.short_qty ?? 0),
    nearExpirySkipped: Number(row?.near_expiry_skipped ?? 0),
    orderStatus: row?.order_status ?? null,
  }
}

/* =====================================================================
 * XUẤT HÀNG MÀ CHƯA BIẾT KẾT QUẢ — kiểm lại sổ trước khi báo hỏng.
 *
 * ⚠ CHỦ NHÀ 03/11/2026 (khách NPP gửi ảnh): "Đơn trên a chưa tạo mới bấm vào xuất hàng mà khi loát kém a thoát máy rồi vào lại
 *   thì nó đã ra hoàn thành" · "người nào ko quen mà in đơn sẽ rơi vào quên đơn đó". Máy chủ chậm: `post_invoice` chưa trả
 *   lời kịp, màn báo "Chưa xuất được" — nhưng máy chủ VẪN ghi xong. Bỏ chờ không dừng được máy chủ, nên:
 *     · KHÔNG BIẾT kết quả (hết giờ, rớt mạng giữa chừng) → hỏi lại sổ vài lượt; có tờ của đơn thì coi là xuất xong — in và
 *       mở tờ như trả lời bình thường.
 *     · Máy chủ nói "đơn không còn xuất được" (lần bấm TRƯỚC đã xong) → mở tờ đã có, nhắc In (không tự in).
 *     · Mở lại màn Xuất hàng của đơn đã có hoá đơn (tải lại trang, trình duyệt mở lại tab cũ) → sang thẳng tờ ấy, nhắc In.
 *   Bấm lại thì an toàn: một đơn một hoá đơn (`uq_sales_invoices_mot_don_mot_hd`, mig 217) — không lập trùng được.
 * ===================================================================== */

/** Câu dặn thêm khi đã hỏi lại sổ mà chưa thấy tờ của đơn — bấm lại là an toàn. */
export const DA_KIEM_LAI_CHUA_THAY =
  "Đã kiểm lại sổ: chưa thấy hoá đơn của đơn này — bấm lại để xuất (mỗi đơn chỉ một hoá đơn, không lập trùng được)."

/** Chờ máy chủ quá ngần này thì nút Xuất hàng báo "máy chủ chậm — đang chờ, đừng tắt máy". */
export const CHO_LAU_MS = 6000

/** Chữ trên nút Xuất hàng / Lập lại lúc đang ghi sổ: chờ lâu thì nói thẳng là máy chủ chậm, đừng tắt máy. */
export function nhanDangGhi(tt: { kiemLai: boolean; choLau: boolean }): string {
  if (tt.kiemLai) return "Đang kiểm lại hoá đơn…"
  if (tt.choLau) return "Máy chủ chậm — đang chờ, đừng tắt máy…"
  return "Đang ghi sổ…"
}

/** Hoá đơn đã ghi sổ của một đơn. */
export interface HoaDonCuaDon {
  id: string
  code: string
}

/** Màn xem tờ đã có, kèm dải nhắc In (`?daXuat=1`) — đơn đã xuất ở một lần bấm trước. */
export const duongTaiHoaDonDaCo = (invoiceId: string) => `/pos/hoa-don/${invoiceId}?daXuat=1`

/** Trạng thái đơn còn xuất hàng được — CÙNG luật `post_invoice` (mig 125: ngoài hai trạng thái này là ORDER_NOT_INVOICEABLE). */
export const DON_CON_XUAT_DUOC: readonly string[] = ["submitted", "partially_invoiced"]

/**
 * Mở màn Xuất hàng của một đơn KHÔNG còn xuất được mà đã có hoá đơn ghi sổ (tải lại trang lúc đang chờ, trình duyệt mở lại
 * tab cũ, bấm lại link cũ) → id tờ phải mở thay cho màn xuất. `null` = dựng màn xuất như thường. Đơn còn xuất được thì luôn
 * dựng màn xuất — máy chủ là nơi quyết.
 */
export function hoaDonThayManXuat(trangThaiDon: string, hoaDonGhiSo: ReadonlyArray<{ id: string }>): string | null {
  if (DON_CON_XUAT_DUOC.includes(trangThaiDon)) return null
  return hoaDonGhiSo[0]?.id ?? null
}

/**
 * Hoá đơn ĐÃ GHI SỔ của đơn (một đơn một hoá đơn — mig 217), mới nhất trước. `boQua` = tờ đang sửa: Sửa HĐ thì tờ cũ còn
 * `posted` cho tới khi `reissue_invoice` xong — tìm tờ MỚI. Đọc hỏng thì NÉM.
 */
export async function timHoaDonCuaDon(sb: SupabaseClient, orderId: string, boQua?: string | null): Promise<HoaDonCuaDon | null> {
  const { data, error } = await sb
    .from("sales_invoices")
    .select("id, invoice_code")
    .eq("order_id", orderId)
    .eq("status", "posted")
    .order("created_at", { ascending: false })
    .limit(3)
  if (error) throw new Error(`kiểm lại hoá đơn của đơn: ${error.message}`)
  const r = ((data ?? []) as Array<{ id: string; invoice_code: string }>).find((h) => h.id !== (boQua ?? null))
  return r ? { id: r.id, code: r.invoice_code } : null
}

/**
 * Lỗi của lần Xuất hàng / Sửa HĐ mà CHƯA CHẮC là hỏng — vì sao phải hỏi lại sổ:
 *   · `"chua-biet"`: hết giờ chờ máy chủ, rớt mạng giữa chừng — câu có thể đã tới máy chủ và đang / đã ghi. Thấy tờ thì đó là
 *     tờ của CHÍNH lần bấm này → xử lý như trả lời bình thường (in + mở tờ).
 *   · `"da-co"`: máy chủ nói đơn không còn xuất được / tờ cũ không còn hiệu lực / đơn đã có hoá đơn — lần bấm TRƯỚC (tưởng
 *     hỏng) đã xong, hoặc người khác vừa xuất. Thấy tờ thì mở tờ ấy và nhắc In — KHÔNG tự in (có thể đã in rồi).
 *   · `null`: lỗi thật (thiếu tồn, thiếu quyền…) — báo như cũ.
 */
export type LyDoKiemLai = "chua-biet" | "da-co"

export function lyDoKiemLaiSauXuat(err: unknown): LyDoKiemLai | null {
  if (laHetGio(err)) return "chua-biet"
  const m = String((err as { message?: unknown } | null)?.message ?? err ?? "")
  if (/Failed to fetch|NetworkError|Load failed|network connection was lost/i.test(m)) return "chua-biet"
  if (
    /ORDER_NOT_INVOICEABLE|INVOICE_NOT_POSTED|uq_sales_invoices_mot_don_mot_hd/.test(m) ||
    // Câu đã dịch bởi `explainInvoiceError` (postInvoice / reissueInvoice ném câu tiếng Việt, mã đã bị cắt).
    m.includes("Đơn không còn xuất hàng được") ||
    m.includes("Hóa đơn không còn hiệu lực")
  )
    return "da-co"
  return null
}

/**
 * Chờ hoá đơn của đơn hiện ra trong sổ — máy chủ có thể còn đang ghi lúc trình duyệt bỏ chờ. Hỏi `lan` lần, cách nhau
 * `cachMs`; một lượt đọc hỏng thì thử lượt sau (mạng vẫn đang chập chờn). Không thấy → `null` (nơi gọi báo như cũ).
 */
export async function choHoaDonCuaDon(
  sb: SupabaseClient,
  orderId: string,
  boQua?: string | null,
  opt: { lan?: number; cachMs?: number; ngu?: (ms: number) => Promise<unknown> } = {}
): Promise<HoaDonCuaDon | null> {
  const lan = opt.lan ?? 4
  const cachMs = opt.cachMs ?? 5000
  const ngu = opt.ngu ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  for (let i = 0; i < lan; i++) {
    if (i > 0) await ngu(cachMs)
    try {
      const hd = await timHoaDonCuaDon(sb, orderId, boQua)
      if (hd) return hd
    } catch {
      /* đọc hỏng (mạng / máy chủ còn chậm) — thử lượt sau */
    }
  }
  return null
}

export interface KetQuaKiemLai {
  lyDo: LyDoKiemLai
  /** Tờ thấy trong sổ — `null` là đã hỏi mà chưa thấy (nơi gọi báo lỗi gốc; "chua-biet" thì kèm `DA_KIEM_LAI_CHUA_THAY`). */
  hd: HoaDonCuaDon | null
}

/**
 * Xuất hàng / Sửa HĐ vừa báo lỗi → hỏi lại sổ nếu lỗi CHƯA CHẮC là hỏng. MỘT luật cho mọi đường xuất (màn POS, màn Xuất hàng
 * điện thoại, Xuất đủ ở danh sách đơn): "chua-biet" chờ vài lượt (`choHoaDonCuaDon`), "da-co" hỏi một lượt. Lỗi thật → `null`.
 */
export async function kiemLaiSauLoiXuat(
  sb: SupabaseClient,
  orderId: string,
  err: unknown,
  boQua?: string | null,
  opt?: Parameters<typeof choHoaDonCuaDon>[3]
): Promise<KetQuaKiemLai | null> {
  const lyDo = lyDoKiemLaiSauXuat(err)
  if (!lyDo) return null
  const hd =
    lyDo === "chua-biet"
      ? await choHoaDonCuaDon(sb, orderId, boQua, opt)
      : await timHoaDonCuaDon(sb, orderId, boQua).catch(() => null)
  return { lyDo, hd }
}

export interface CancelInvoiceResult {
  importEntryId: string | null
  orderStatus: string | null
}

/**
 * Lời cảnh báo trong hộp xác nhận huỷ hóa đơn (mig 217, chủ nhà 30/09/2026: "Khi hủy hóa đơn
 * -> coi như đóng đơn hàng -> Chuyển luôn đơn hàng về trạng thái Đã hủy … trả hàng cũng hủy
 * theo luôn ko cần nháp").
 */
export const MO_TA_HUY_HOA_DON =
  "Hàng hoàn về đúng các lô đã lấy, công nợ của hóa đơn bị xoá. Đơn hàng của hóa đơn và phiếu trả " +
  "chưa nhập kho kèm theo cũng bị huỷ luôn. Không hoàn tác được — muốn sửa số liệu thì dùng Sửa HĐ."

/** Lời báo sau khi huỷ: nói rõ đơn cũng đã huỷ theo. */
export function baoDaHuyHoaDon(maHoaDon: string, orderStatus: string | null): string {
  return orderStatus === "cancelled"
    ? `Đã huỷ hóa đơn ${maHoaDon} và đơn hàng của nó`
    : `Đã huỷ hóa đơn ${maHoaDon}`
}

/**
 * Huỷ hóa đơn — hoàn hàng về ĐÚNG các lô đã lấy, xoá công nợ của nó; đơn và phiếu trả
 * chưa nhập kho huỷ theo (mig 217).
 *
 * ⚠ KHÔNG CÓ "SỬA HÓA ĐƠN" TRỰC TIẾP. Hàng đã rời kho theo lô nào thì
 * phải về đúng lô ấy; phép tính chênh lệch tổng số không làm được điều
 * đó. `reissue_invoice` bên dưới chính là huỷ + lập lại trong một giao
 * dịch.
 */
export async function cancelInvoice(
  supabase: SupabaseClient,
  invoiceId: string,
  reason: string
): Promise<CancelInvoiceResult> {
  const { data, error } = await supabase.rpc("cancel_invoice", {
    p_invoice_id: invoiceId,
    p_reason: reason,
  })
  if (error) throw new Error(explainInvoiceError(error.message || String(error)))
  const row = firstRow<{ import_entry_id?: string | null; order_status?: string | null }>(data)
  return {
    importEntryId: row?.import_entry_id ?? null,
    orderStatus: row?.order_status ?? null,
  }
}

/**
 * Sửa hóa đơn — về nghiệp vụ là sửa, về kỹ thuật là huỷ rồi lập lại
 * trong MỘT giao dịch.
 *
 * ⚠ TRẢ VỀ HÓA ĐƠN MỚI, MÃ MỚI. Màn hình gọi hàm này phải điều hướng
 * sang bản mới; đứng lại ở trang cũ là người dùng nhìn một hóa đơn vừa
 * bị huỷ và tưởng việc sửa thất bại.
 */
/**
 * Phần sửa DÒNG PHIẾU TRẢ gửi kèm khi sửa hóa đơn.
 *
 * ⚠ CHỦ NHÀ CHỐT 21/09/2026: "Khi sửa và tạo hoá đơn cho phép sửa cả
 * đổi trả -> sửa thế nào cập nhật vào phiếu trả là xong".
 *
 * ⚠ KHÔNG GỬI `line_total`. Con số ấy đi thẳng vào
 * `returns.credit_note_amount` rồi vào công nợ của khách; để trình
 * duyệt gửi là mở một đường ghi tiền tuỳ ý. RPC `_apply_return_edits`
 * (mig 149) tính lại từ `unit_price` và `vat_rate` đang lưu.
 */
export interface ReturnLineEdit {
  lineId: string
  /** 0 nghĩa là BỎ HẲN dòng đó. */
  quantity: number
  /** Quy cách mới (mig 181) — giá máy chủ tự quy theo hệ số. */
  unitName?: string
  /** Ghi chú / lý do dòng (mig 183). `undefined` = không đổi; chuỗi rỗng = xoá. */
  note?: string
  reason?: string
}

/** Một dòng sửa hàng trả lên RPC — khoá chỉ có mặt khi thật sự đổi. */
export function suaTraGuiLen(e: ReturnLineEdit) {
  return {
    line_id: e.lineId,
    quantity: e.quantity,
    ...(e.unitName ? { unit_name: e.unitName } : {}),
    ...(e.note !== undefined ? { note: e.note } : {}),
    ...(e.reason !== undefined ? { reason: e.reason } : {}),
  }
}

/**
 * Dòng hàng đổi / trả THÊM MỚI, gửi kèm khi xuất hoặc sửa hóa đơn.
 *
 * ⚠ CHỦ NHÀ CHỐT 21/09/2026: "Sao phần Tạo hoá đơn (Xuất hàng) và Sửa
 * hoá đơn không thêm được hàng đổi / trả".
 *
 * ⚠ KHÔNG GỬI `line_total` — RPC `_apply_return_adds` (mig 152) tính
 * lại từ `quantity`, `unitPrice`, `vatRate`. Con số ấy đi thẳng vào
 * `credit_note_amount` rồi vào công nợ khách.
 */
export interface ReturnLineAdd {
  productId: string
  unitName: string
  quantity: number
  unitPrice: number
  vatRate: number
  /** Đổi hàng thì KHÔNG trừ công nợ — chỉ ra khỏi kho. */
  isExchange: boolean
  note?: string | null
  /** Lý do dòng (mig 159) — `_apply_return_adds` ghi từ mig 183. */
  reason?: string | null
}

/** Dựng phần `return_adds` của tải trọng, hoặc bỏ hẳn khoá khi rỗng. */
function returnAddsPayload(adds?: ReturnLineAdd[]) {
  if (!adds || adds.length === 0) return {}
  return {
    return_adds: adds.map((a) => ({
      product_id: a.productId,
      unit_name: a.unitName,
      quantity: a.quantity,
      unit_price: a.unitPrice,
      vat_rate: a.vatRate,
      is_exchange: a.isExchange,
      ...(a.note ? { note: a.note } : {}),
      ...(a.reason ? { reason: a.reason } : {}),
    })),
  }
}

export async function reissueInvoice(
  supabase: SupabaseClient,
  invoiceId: string,
  payload: Omit<PostInvoicePayload, "orderId"> & {
    returnEdits?: ReturnLineEdit[]
    returnAdds?: ReturnLineAdd[]
    /** Phiếu trả tự sinh đã nhập kho: Có = 'lam_lai', Không = 'giu' (mig 210). */
    traDaNhap?: CheDoTraDaNhap | null
    /**
     * Khách MỚI của tờ (chủ nhà 12/11/2026, mig 261) — chỉ gửi khi khác khách cũ (`khachGuiLen`). Tờ mới, đơn và phiếu trả
     * bám tờ sang khách này; máy chủ chặn khi tờ đã thu tiền.
     */
    customerId?: string | null
  }
): Promise<PostInvoiceResult> {
  const lines = payload.lines.filter((l) => (Number(l.quantity) || 0) > 0)
  if (lines.length === 0) {
    throw new Error("Hóa đơn phải còn ít nhất một dòng — muốn bỏ hết thì huỷ hóa đơn.")
  }

  const { data, error } = await supabase.rpc("reissue_invoice", {
    p_invoice_id: invoiceId,
    p: {
      invoice_date: payload.invoiceDate || null,
      payment_terms: payload.paymentTerms || null,
      notes: payload.notes || null,
      lines: lines.map(dongGuiLen),
      ...giamGiaDonPayload(payload.discount, payload.discountPct, lines),
      /**
       * ⚠ BỎ QUA HẲN KHI KHÔNG CÓ GÌ SỬA. Gửi `[]` cũng vô hại (RPC
       * đọc ra 0 dòng), nhưng một tải trọng không có khoá ấy là bằng
       * chứng rõ ràng rằng màn hình KHÔNG định đụng vào phiếu trả.
       */
      ...(payload.returnEdits && payload.returnEdits.length > 0
        ? {
            return_edits: payload.returnEdits.map(suaTraGuiLen),
          }
        : {}),
      ...returnAddsPayload(payload.returnAdds),
      ...(payload.traDaNhap ? { tra_da_nhap: payload.traDaNhap } : {}),
      ...(payload.customerId ? { customer_id: payload.customerId } : {}),
    },
  })
  if (error) throw new Error(explainInvoiceError(error.message || String(error)))

  const row = firstRow<{
    invoice_id?: string | null
    invoice_code?: string | null
    entry_id?: string | null
    receivable_id?: string | null
    short_qty?: number | null
    near_expiry_skipped?: number | null
    order_status?: string | null
  }>(data)

  const ketQua: PostInvoiceResult = {
    invoiceId: row?.invoice_id ?? null,
    invoiceCode: row?.invoice_code ?? null,
    entryId: row?.entry_id ?? null,
    receivableId: row?.receivable_id ?? null,
    shortQty: Number(row?.short_qty ?? 0),
    nearExpirySkipped: Number(row?.near_expiry_skipped ?? 0),
    orderStatus: row?.order_status ?? null,
  }
  /* ⚠ SỔ CHƯA CHẠY MIG 261 thì `reissue_invoice` cũ lặng lẽ bỏ qua `customer_id` (preview và production dùng chung một sổ —
     thử trên preview trước khi chạy migration là gặp): hỏi lại khách của tờ mới, lệch thì báo đỏ thay vì im. Đọc hỏng thì
     thôi — tờ đã lập xong, đây chỉ là phép soát. */
  if (payload.customerId && ketQua.invoiceId) {
    const { data: hd, error: loiDoc } = await supabase
      .from("sales_invoices").select("customer_id").eq("id", ketQua.invoiceId).maybeSingle()
    if (!loiDoc && hd && (hd as { customer_id?: string | null }).customer_id !== payload.customerId) {
      ketQua.canhBaoKhach =
        "Hóa đơn đã lập lại nhưng máy chủ CHƯA đổi khách — cơ sở dữ liệu chưa chạy migration 261. Chạy migration rồi sửa lại hóa đơn để đổi khách."
    }
  }
  return ketQua
}
