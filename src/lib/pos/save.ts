/**
 * GHI SỔ TỪ CÁC MÀN `/pos`.
 *
 * ⚠ KHÔNG MỘT DÒNG NGHIỆP VỤ MỚI NÀO Ở ĐÂY. Spec §"Không đụng vào"
 * cấm RPC mới và đổi schema; Coder Pack cấm ghi thẳng vào tồn kho /
 * công nợ / trạng thái đơn từ trình duyệt. Nên mọi hàm dưới đây chỉ
 * DỊCH state của màn POS sang đúng tải trọng mà lib/RPC đang chạy đã
 * nhận, rồi gọi chúng:
 *
 *   đơn hàng   → `createOrderRecords` / `applyOrderEdit`
 *   hóa đơn    → `postInvoice` / `reissueInvoice`
 *   phiếu trả  → bảng `returns` + `completeReturn`
 *   phiếu nhập → bảng `purchase_invoices` + `saveReceiptLines`
 *                + RPC `complete_purchase_invoice`
 *   trả NCC    → bảng `supplier_returns` + `saveReturnLines`
 *                + RPC `complete_supplier_return`
 *
 * ⚠ ĐÂY LÀ CHỖ THỨ HAI GỌI HAI RPC MUA HÀNG (màn `/purchasing` và
 * `/purchase-returns` đang gọi thẳng trong page). Hai chỗ gọi cùng một
 * RPC là hai chỗ trôi xa nhau được, nên có chốt đối chiếu tên RPC và
 * tên tham số giữa chúng. Không gộp màn cũ vào đây: sửa một module
 * đang chạy ngoài thị trường không nằm trong đợt này.
 *
 * ⚠ RLS TỪ CHỐI = 0 DÒNG, HTTP 200, `error` NULL. Mọi `insert`/`update`
 * dưới đây `.select("id")` rồi đếm — im lặng ở đây là người dùng thấy
 * "đã lưu" mà sổ không có gì.
 */

import type { SupabaseClient } from "@supabase/supabase-js"
import { createOrderRecords, type OfflineOrderPayload } from "@/lib/orders/create"
import { applyOrderEdit } from "@/lib/sell/order-edit"
import { completeReturn, explainReturnError, type ReturnZone } from "@/lib/returns/complete-return"
import { saveReceiptLines, saveReturnLines, suaPhieuNhapDaXong } from "@/lib/purchasing/save-receipt"
import { percentToRatio } from "@/lib/purchasing/return-form"
import type { ReceiptLine } from "@/lib/purchasing/receipt-form"
import { lineGross, discountAmount } from "@/lib/pos/discount"
import { ckPctCuaDong } from "@/lib/pos/giam-pct"
import type { PosLine } from "@/lib/pos/types"
import type { CartLine } from "@/lib/sell/cart"
import type { ReturnCartLine } from "@/lib/sell/returns"

/** ⚠ RLS từ chối thì 0 dòng, HTTP 200, không lỗi. */
function assertWrote(rows: unknown[] | null, what: string): void {
  if (!rows || rows.length === 0) {
    throw new Error(
      `Không ghi được ${what} — nhiều khả năng bạn không có quyền, hoặc phiên đã hết hạn. ` +
        "Tải lại trang rồi thử lại."
    )
  }
}

/* ==================================================================
 * ĐƠN HÀNG — màn 1 / 1b
 * ================================================================== */

/** Dòng POS → dòng giỏ, đúng hình dạng `applyOrderEdit` và `buildOrderPayload` nhận. */
export function posLinesToCart(lines: readonly PosLine[]): CartLine[] {
  return lines.map((l) => {
    const g = lineGross(l.qty, l.price)
    const giam = discountAmount(l.discount, g)
    /**
     * ⚠ QUY KHOẢN GIẢM VỀ ĐƠN GIÁ. TIỀN của dòng nằm trọn ở `unit_price`;
     * gửi giá gốc rồi bỏ khoản giảm là đơn ghi cao hơn số đã thoả thuận.
     *
     * Cách NHẬP thì đi riêng: gõ theo % là cặp (%, giá trước giảm) đi theo
     * ở `ckPct` để mở lại và in ra vẫn thấy "5%" (mig 268, chủ nhà
     * 22/12/2026). `l.ckPct` = cặp nạp từ sổ mà ô giảm giá phải để bằng tiền.
     */
    const net = l.qty > 0 ? Math.round((g - giam) / l.qty) : 0
    const ckPct = ckPctCuaDong({ price: l.price, qty: l.qty, net, discount: l.discount }) ?? l.ckPct
    return {
      productId: l.productId,
      unit: l.unit,
      qty: l.qty,
      price: net,
      ...(ckPct ? { ckPct } : {}),
      /**
       * ⚠ GIÁ BẢNG, KHÔNG PHẢI GIÁ ĐÃ GÕ. Bản đầu đặt `listPrice =
       * l.price`: `lineDiscountOf` khi đó luôn ra đúng khoản giảm theo
       * dòng của POS và BỎ QUA phần người bán tự hạ đơn giá. Đơn ghi
       * chiết khấu thiếu đúng bằng phần ấy. Dòng chưa tra được giá bảng
       * (mặt hàng ngoài danh mục) thì rơi về giá đang gõ — chiết khấu 0
       * còn hơn một con số âm.
       */
      listPrice: l.listPrice ?? l.price,
      note: l.note ?? "",
      conversion: l.units.find((u) => u.unit_name === l.unit)?.conversion || 1,
      /* ⚠ THUẾ THEO DÒNG ĐI VÀO `sales_orders.vat` qua `cartTotals`. */
      vatRate: Number(l.vatRate) || 0,
    }
  })
}

/**
 * Dòng hàng trả/đổi kèm đơn (bảng dưới bảng hàng, `F8`/`F9`) → dòng giỏ
 * hàng trả, đúng hình dạng `buildOrderPayload.returnLines` nhận.
 *
 * ⚠ BỎ DÒNG CHƯA CHỌN MẶT HÀNG VÀ DÒNG SỐ LƯỢNG 0. `F8` thêm một dòng
 * trống để người dùng chọn; họ đổi ý và để nguyên thì dòng ấy không
 * được đi vào phiếu trả — `return_lines.product_id` là `NOT NULL`, và
 * một dòng rỗng là cả lệnh lưu nổ ở bước phụ sau khi đầu đơn đã ghi.
 */
export function posLinesToReturnCart(lines: readonly PosLine[]): ReturnCartLine[] {
  return lines
    .filter((l) => l.productId && l.qty > 0)
    .map((l) => ({
      productId: l.productId,
      unit: l.unit,
      qty: l.qty,
      price: l.price,
      vatRate: 0,
      isExchange: l.isExchange === true,
      note: l.note ?? "",
      ...(l.reason ? { reason: l.reason } : {}),
    }))
}

export async function savePosOrder(
  sb: SupabaseClient,
  o: {
    /** `null` = đơn mới. */
    orderId: string | null
    payload: OfflineOrderPayload
    lines: PosLine[]
    status: "draft" | "submitted"
    reason: string
    userId: string
    orgId: string
    salesUserId?: string | null
    /**
     * Phiếu trả kèm đơn mà màn đang nắm — cùng ba giá trị với
     * `applyOrderEdit`: `string` ghi đè phiếu ấy, `null` là đơn chưa có
     * phiếu (tạo mới nếu có dòng), `undefined` là KHÔNG BIẾT và đứng yên.
     */
    heldReturnId?: string | null
    productName?: (id: string) => string | undefined
    /**
     * Lý do NPP phải ngó trước khi xuất hàng (vượt hạn mức…). Chuỗi RỖNG
     * nghĩa là đơn sạch — xem chỗ gọi `createOrderRecords` bên dưới.
     */
    approvalReason?: string
  }
): Promise<{ orderId: string; orderCode: string }> {
  const cart = posLinesToCart(o.lines)
  if (o.orderId) {
    await applyOrderEdit(sb as never, {
      orderId: o.orderId,
      payload: o.payload,
      cart,
      status: o.status,
      reason: o.reason,
      userId: o.userId,
      orgId: o.orgId,
      /* ⚠ `undefined` = KHÔNG BIẾT phiếu trả nào, và `syncOrderReturn`
         phải đứng yên — không ép về `null` (ép là nó tạo thêm một
         phiếu). Màn đơn đọc phiếu trả nháp của đơn rồi truyền xuống. */
      heldReturnId: o.heldReturnId,
      salesUserId: o.salesUserId,
      productName: o.productName,
    })
    return { orderId: o.orderId, orderCode: o.payload.order.order_code }
  }
  /**
   * ⚠ TRẠNG THÁI PHẢI ĐI CÙNG TẢI TRỌNG, KHÔNG NẰM NGOÀI NÓ.
   *
   *   Đây là lỗi chủ nhà báo 22/09/2026: "khi tạo đơn ấn Gửi đơn thì ra
   *   phiếu nháp, đúng ra phải ra phiếu tạm". Hàm này nhận `o.status`
   *   rồi… vứt đi, chỉ truyền `o.payload` xuống. Mà
   *   `createOrderRecords` đọc trạng thái từ `payload.targetStatus`, nên
   *   MỌI đơn mới lập ở `/pos` đều rơi vào `draft` — bấm "Gửi đơn" cũng
   *   thế. Màn `/sell` không dính vì nó đi qua `submitSellOrder`, và
   *   hàm ấy có đặt `targetStatus`.
   *
   * ⚠ LÝ DO DUYỆT CHỈ GỬI KHI ĐÃ GỬI ĐƠN. Với đơn nháp,
   *   `createOrderRecords` tự điền `DRAFT_APPROVAL_REASON`; truyền một
   *   chuỗi rỗng vào là đè mất nó.
   *
   * ⚠ VÀ PHẢI LÀ CHUỖI RỖNG, KHÔNG PHẢI `null`, khi đơn sạch. Bên kia
   *   dùng `??` nên `null` vẫn rơi xuống câu "Tạo offline — NPP kiểm
   *   tồn/công nợ trước khi xuất hàng" — một câu SAI về một đơn lập khi
   *   đang có mạng, và nó hiện lên huy hiệu cảnh báo ở danh sách đơn.
   */
  const r = await createOrderRecords(
    sb as never,
    {
      ...o.payload,
      targetStatus: o.status,
      ...(o.status === "submitted" ? { approvalReason: o.approvalReason ?? "" } : {}),
    },
    { userId: o.userId, orgId: o.orgId }
  )
  return { orderId: r.orderId, orderCode: r.orderCode }
}

/* ==================================================================
 * HÓA ĐƠN — màn 2 / 7
 * ================================================================== */

/* ==================================================================
 * PHIẾU TRẢ HÀNG — màn 3 / 8
 * ================================================================== */

/**
 * Dòng POS → một hàng `return_lines`.
 *
 * ⚠ `line_total` LÀ NOT NULL — bản trước không gửi, và lưu phiếu trả POS
 *   gãy 23502 (chủ nhà báo 23/09/2026). Cùng công thức với `toReturnLine`
 *   và mig 152: làm tròn SL × giá × (1 + VAT). Dòng ĐỔI cũng mang số ấy —
 *   máy chủ tự bỏ dòng đổi khỏi khoản trừ công nợ.
 */
export function dongTraGhiSo(returnId: string, l: PosLine) {
  const vat = l.vatRate || 0
  return {
    return_id: returnId,
    product_id: l.productId,
    unit_name: l.unit,
    quantity: l.qty,
    unit_price: l.price,
    vat_rate: vat,
    line_total: Math.round(l.qty * l.price * (1 + vat)),
    is_exchange: l.isExchange === true,
    note: l.note?.trim() || null,
    /* Lý do từng dòng (mig 159) — dòng đổi không có lý do trả. */
    ...(l.reason && l.isExchange !== true ? { reason: l.reason } : {}),
  }
}

/** Dòng trả gửi lên `save_pos_return` — máy chủ tự tính `line_total`. */
export function dongTraGuiLen(l: PosLine) {
  const { return_id: _r, line_total: _t, ...dong } = dongTraGhiSo("", l)
  void _r; void _t
  return dong
}

/** Sổ chưa có hàm `save_pos_return` (chưa chạy mig 190). */
export function thieuHamLuuTra(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false
  return (err.code === "PGRST202" || err.code === "42883") && (err.message || "").includes("save_pos_return")
}

/** Sổ chưa có cột `returns.return_date` (chưa chạy mig 188). */
export function thieuCotNgayTra(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false
  const msg = (err.message || "").toLowerCase()
  return (err.code === "PGRST204" || err.code === "42703") && msg.includes("return_date")
}

export async function savePosReturn(
  sb: SupabaseClient,
  o: {
    /** `null` = phiếu mới. */
    returnId: string | null
    orgId: string
    userId: string
    customerId: string
    /** Hóa đơn gốc, nếu có. */
    invoiceId?: string | null
    reason: string
    notes: string
    /** Ngày chứng từ (YYYY-MM-DD, mig 188). Rỗng = để máy chủ lấy hôm nay. */
    returnDate?: string | null
    lines: PosLine[]
    /** `true` = ghi nhận và nhập kho ngay; `false` = để nháp. */
    complete: boolean
    /**
     * Vùng kho nhận hàng trả.
     *
     * ⚠ CHỈ CÓ HAI VÙNG (`ReturnZone` của `complete-return.ts`): `sale`
     * và `date`. Không có vùng "hàng lỗi" riêng ở mức này — hàng hỏng
     * đi vào kho cận date rồi xử lý tiếp. Bịa thêm một vùng thứ ba là
     * gửi cho RPC một giá trị nó không nhận.
     */
    zone: ReturnZone
  }
): Promise<{ returnId: string }> {
  /**
   * ⚠ MỘT RPC, MỘT GIAO DỊCH (mig 190). Đường ghi thẳng bên dưới lập phiếu ở
   *   'draft' rồi gọi `complete_return` — hàm chỉ nhận 'submitted', nên "Ghi
   *   nhận & nhập kho" luôn hỏng, và mỗi lần bấm lại để lại thêm một phiếu nháp.
   *   Sửa phiếu đã nhập kho thì RPC đảo bút toán cũ rồi ghi lại (spec §7.2).
   */
  const { data: rpcId, error: rpcErr } = await sb.rpc("save_pos_return", {
    p: {
      return_id: o.returnId,
      customer_id: o.customerId,
      invoice_id: o.invoiceId ?? null,
      reason: o.reason || null,
      notes: o.notes || null,
      return_date: o.returnDate || null,
      complete: o.complete,
      zone: o.zone,
      lines: o.lines.filter((l) => l.productId && l.qty > 0).map(dongTraGuiLen),
    },
  })
  if (rpcErr && !thieuHamLuuTra(rpcErr)) throw new Error(explainReturnError(rpcErr.message || String(rpcErr)))
  if (!rpcErr && typeof rpcId === "string" && rpcId) return { returnId: rpcId }

  /* Sổ chưa chạy mig 190 → đường cũ (chỉ Lưu nháp là chạy được). */
  let id = o.returnId
  /**
   * ⚠ NGÀY CHỨNG TỪ (mig 188) — chủ nhà 24/09/2026: "POS phiếu trả hàng cho phép
   *   chọn ngày". Sổ chưa chạy mig 188 thì chưa có cột: ghi lại KHÔNG kèm ngày
   *   (phiếu vẫn lưu, ngày = hôm nay) thay vì hỏng cả phiếu.
   */
  const ngay = o.returnDate ? { return_date: o.returnDate } : {}
  const thuLaiKhongNgay = (r: { error: { message?: string; code?: string } | null }) =>
    !!o.returnDate && thieuCotNgayTra(r.error)
  if (!id) {
    const chen = (kemNgay: boolean) =>
      sb
        .from("returns")
        .insert({
          org_id: o.orgId,
          customer_id: o.customerId,
          invoice_id: o.invoiceId ?? null,
          requested_by: o.userId,
          reason: o.reason || null,
          notes: o.notes || null,
          status: "draft",
          ...(kemNgay ? ngay : {}),
        })
        .select("id")
    let r = await chen(true)
    if (thuLaiKhongNgay(r)) r = await chen(false)
    if (r.error) throw r.error
    assertWrote(r.data as unknown[], "phiếu trả")
    id = ((r.data as unknown) as Array<{ id: string }>)[0].id
  } else {
    const sua = (kemNgay: boolean) =>
      sb
        .from("returns")
        .update({
          customer_id: o.customerId,
          invoice_id: o.invoiceId ?? null,
          reason: o.reason || null,
          notes: o.notes || null,
          ...(kemNgay ? ngay : {}),
        })
        .eq("id", id!)
        .select("id")
    let r = await sua(true)
    if (thuLaiKhongNgay(r)) r = await sua(false)
    if (r.error) throw r.error
    assertWrote(r.data as unknown[], "phiếu trả")
  }

  /**
   * ⚠ XOÁ RỒI CHÈN LẠI, VÀ ĐỌC LẠI BẮT PHẢI RỖNG. Cùng luật với
   * `syncOrderReturn`: xoá bị RLS từ chối mà vẫn chèn tiếp thì phiếu có
   * hai bộ dòng, và công nợ của khách bị trừ gấp đôi lúc hoàn thành.
   */
  const { error: dlErr } = await sb.from("return_lines").delete().eq("return_id", id)
  if (dlErr) throw dlErr
  const { data: con, error: chkErr } = await sb
    .from("return_lines")
    .select("id")
    .eq("return_id", id)
    .limit(1)
  if (chkErr) throw chkErr
  if (con && con.length > 0) {
    throw new Error(
      "Không xoá được dòng hàng trả cũ — chưa ghi dòng mới để tránh trừ công nợ hai lần."
    )
  }

  const rows = o.lines
    .filter((l) => l.productId && l.qty > 0)
    .map((l) => dongTraGhiSo(id!, l))
  if (rows.length > 0) {
    const { data, error } = await sb.from("return_lines").insert(rows).select("id")
    if (error) throw error
    assertWrote(data as unknown[], "dòng hàng trả")
  }

  // ⚠ GHI KHO ĐI QUA RPC, một giao dịch. Không loop update từ trình duyệt.
  if (o.complete) await completeReturn(sb, id, o.zone)
  return { returnId: id }
}

/* ==================================================================
 * MUA HÀNG — màn 9 / 10 / 11 / 12
 * ================================================================== */

/** Dòng POS → `ReceiptLine`, đúng hình dạng `saveReceiptLines` nhận. */
export function posLinesToReceipt(lines: readonly PosLine[]): ReceiptLine[] {
  return lines.map((l, i) => {
    const g = lineGross(l.qty, l.price)
    return {
      id: `${l.key}-${i}`,
      product_id: l.productId,
      product_name: l.name,
      sku: l.sku,
      note: l.note ?? "",
      unit_name: l.unit,
      quantity: String(l.qty),
      unit_price: String(l.price),
      /**
       * ⚠ GỬI SỐ TIỀN ĐÃ QUY, VÀ ĐẶT `discount_mode: "amount"`. Cột
       * `purchase_invoice_lines.line_discount` là SỐ TIỀN; gửi phần
       * trăm xuống là cột ấy mang hai nghĩa tuỳ dòng — đúng cái bẫy đã
       * làm thuế phiếu trả NCC hụt 100 lần (xem migration 141).
       */
      line_discount: String(discountAmount(l.discount, g)),
      discount_mode: "amount" as const,
      /* ⚠ Ô NÀY LÀ PHẦN TRĂM (10 = 10%), không phải tỉ lệ. Thuế của màn
         POS đặt ở cấp chứng từ nên dòng để 0. */
      vat_percent: "0",
      conversion_factor: String(l.units.find((u) => u.unit_name === l.unit)?.conversion || 1),
      available_units: [],
      base_unit: l.units[0]?.unit_name || l.unit,
      /**
       * ⚠ KHÔNG GỬI MÃ LÔ, VÀ ĐÓ LÀ SỬA MỘT LỖI CỦA CHÍNH BẢN NÀY. Bản
       * đầu nhét `batch_code` và `shelf_life_days` vào đây qua một phép
       * ép kiểu — `ReceiptLine` không có hai trường ấy, và
       * `linePayloadOf` (`lib/purchasing/save-receipt.ts:34`) ghi đúng
       * 10 cột, không cột nào nhận mã lô. Hai trường ấy rơi vào hư
       * không trong khi màn hình bắt người dùng gõ chúng. Lô do
       * `complete_purchase_invoice` sinh — xem `generatedLotCode`.
       */
    } satisfies ReceiptLine
  })
}

/** Trạng thái hiện tại của phiếu — đọc NGAY TRƯỚC khi ghi, không tin số lúc mở màn. */
async function docTrangThai(
  sb: SupabaseClient,
  bang: "purchase_invoices" | "supplier_returns",
  id: string
): Promise<string> {
  const { data, error } = await sb.from(bang).select("status").eq("id", id).maybeSingle()
  if (error) throw error
  const st = (data as { status?: string } | null)?.status
  if (!st) throw new Error("Không đọc được phiếu — có thể đã bị xoá, hoặc bạn không có quyền với phiếu này.")
  return st
}

export async function savePosPurchase(
  sb: SupabaseClient,
  o: {
    receiptId: string | null
    orgId: string
    userId: string
    supplierId: string
    invoiceNumber: string
    invoiceDate: string
    zone: string
    discount: number
    notes: string
    lines: PosLine[]
    complete: boolean
    subtotal: number
    vat: number
    total: number
  }
): Promise<{ receiptId: string }> {
  const head = {
    supplier_id: o.supplierId,
    invoice_number: o.invoiceNumber.trim() || null,
    invoice_date: o.invoiceDate,
    warehouse_zone: o.zone,
    discount: o.discount,
    notes: o.notes.trim() || null,
    /* ⚠ BA SỐ NÀY CHỈ ĐỂ XEM Ở DANH SÁCH KHI CÒN LÀ PHIẾU TẠM. Lúc
       hoàn thành, `complete_purchase_invoice` tính lại từ dòng hàng và
       ghi đè — nó mới là số đi vào công nợ NCC. */
    subtotal: o.subtotal,
    vat: o.vat,
    total: o.total,
    /**
     * ⚠ THUẾ GÕ Ở CẤP PHIẾU PHẢI ĐI QUA `vat_override`. Dòng gửi xuống
     * mang `vat_rate = 0` (thuế của màn POS đặt ở panel), nên lúc hoàn
     * thành RPC tự cộng ra 0 — và cột `vat` ở trên bị ghi đè bằng 0.
     * `vat_override` là đúng cái cổng migration 145 mở cho trường hợp
     * "số gõ tay thắng số tự cộng"; `/purchasing` cũng gửi qua đó.
     * Không có thuế thì để `null` để RPC tự cộng như thường.
     */
    vat_override: o.vat > 0 ? o.vat : null,
  }

  let id = o.receiptId
  if (!id) {
    const { data, error } = await sb
      .from("purchase_invoices")
      .insert({ ...head, org_id: o.orgId, status: "draft", created_by: o.userId })
      .select("id")
    if (error) throw error
    assertWrote(data as unknown[], "phiếu nhập")
    id = ((data as unknown) as Array<{ id: string }>)[0].id
  } else {
    /**
     * ⚠ PHIẾU ĐÃ HOÀN THÀNH THÌ HUỶ TRƯỚC, hỏng thì DỪNG HẲN — đúng như
     *   `/purchasing/receipts/[id]/edit`. Bản cũ ghi đè đầu phiếu và dòng
     *   hàng lên phiếu `completed`, rồi `complete_purchase_invoice` gặp
     *   `completed` thì đứng yên. Đã đo: phiếu báo 10 thùng / 500.000
     *   trong khi kho vẫn 48 và công nợ NCC vẫn 96.000 — chứng từ nói một
     *   đằng, kho và sổ nợ nói một nẻo.
     */
    const trangThai = await docTrangThai(sb, "purchase_invoices", id)
    if (trangThai === "cancelled") {
      throw new Error("Phiếu nhập này đã huỷ — không sửa được. Khôi phục phiếu ở màn chi tiết trước, hoặc lập phiếu mới.")
    }
    /**
     * ⚠ PHIẾU ĐÃ HOÀN THÀNH: SỬA TẠI CHỖ (mig 235), KHÔNG huỷ-rồi-lập-lại. Huỷ bị chặn khi hàng đã bán ra / đã trả
     *   tiền NCC — chủ nhà 06/10/2026: "những phiếu nhập hàng từ NCC đã bán hàng ra không sửa được, tao muốn sửa
     *   được". RPC giữ lô, sửa công nợ, tính lại giá vốn phần đã bán trong MỘT giao dịch.
     */
    if (trangThai === "completed") {
      await suaPhieuNhapDaXong(
        sb,
        id,
        {
          supplier_id: head.supplier_id,
          invoice_number: head.invoice_number,
          invoice_date: head.invoice_date,
          warehouse_zone: head.warehouse_zone,
          discount: head.discount,
          vat_override: head.vat_override,
          notes: head.notes,
        },
        posLinesToReceipt(o.lines),
        percentToRatio
      )
      return { receiptId: id }
    }
    const { data, error } = await sb.from("purchase_invoices").update(head).eq("id", id).select("id")
    if (error) throw error
    assertWrote(data as unknown[], "phiếu nhập")
  }

  await saveReceiptLines(sb, id, posLinesToReceipt(o.lines), percentToRatio)

  if (o.complete) {
    const { error } = await sb.rpc("complete_purchase_invoice", { p_invoice_id: id })
    if (error) throw error
  }
  return { receiptId: id }
}

export async function savePosSupplierReturn(
  sb: SupabaseClient,
  o: {
    returnId: string | null
    orgId: string
    userId: string
    supplierId: string
    returnDate: string
    zone: string
    reason: string
    notes: string
    discount: number
    lines: PosLine[]
    complete: boolean
    subtotal: number
    vat: number
    total: number
  }
): Promise<{ returnId: string }> {
  const head = {
    supplier_id: o.supplierId,
    return_date: o.returnDate,
    warehouse_zone: o.zone,
    reason: o.reason || null,
    notes: o.notes.trim() || null,
    discount: o.discount,
    subtotal: o.subtotal,
    vat: o.vat,
    total: o.total,
    /* ⚠ Thuế cả phiếu đi qua `vat_override` (như phiếu nhập): dòng POS mang `vat_rate = 0`, để null là
       `complete_supplier_return` tự cộng ra 0 — rơi mất thuế. */
    vat_override: o.vat > 0 ? o.vat : null,
  }

  let id = o.returnId
  if (!id) {
    const { data, error } = await sb
      .from("supplier_returns")
      .insert({ ...head, org_id: o.orgId, status: "draft", created_by: o.userId })
      .select("id")
    if (error) throw error
    assertWrote(data as unknown[], "phiếu trả NCC")
    id = ((data as unknown) as Array<{ id: string }>)[0].id
  } else {
    /* ⚠ Cùng luật với phiếu nhập ở trên: phiếu đã gửi thì huỷ trước
       (hàng về lại kho, khoản giảm công nợ NCC bị xoá), hỏng thì dừng. */
    const trangThai = await docTrangThai(sb, "supplier_returns", id)
    if (trangThai === "cancelled") {
      throw new Error("Phiếu trả NCC này đã huỷ — không sửa được. Khôi phục phiếu ở màn chi tiết trước, hoặc lập phiếu mới.")
    }
    if (trangThai === "completed") {
      const { error } = await sb.rpc("cancel_supplier_return", { p_return_id: id, p_reason: "Sửa phiếu từ POS — lập lại" })
      if (error) throw error
    }
    const { data, error } = await sb
      .from("supplier_returns")
      .update(trangThai === "completed" ? { ...head, status: "draft", cancel_reason: null } : head)
      .eq("id", id)
      .select("id")
    if (error) throw error
    assertWrote(data as unknown[], "phiếu trả NCC")
  }

  await saveReturnLines(sb, id, posLinesToReceipt(o.lines), percentToRatio)

  if (o.complete) {
    const { error } = await sb.rpc("complete_supplier_return", { p_return_id: id })
    if (error) throw error
  }
  return { returnId: id }
}

/* ==================================================================
 * NGƯỜI ĐƯỢC GÁN — hóa đơn / phiếu trả
 * ================================================================== */

/**
 * Gán lại người đứng tên hóa đơn / phiếu trả — RPC `assign_doc_seller` (mig 178).
 *
 * ⚠ QUA RPC, KHÔNG `update` THẲNG. Đổi người đứng tên hóa đơn phải đổi cả
 *   công nợ của nó trong cùng một giao dịch; và quyền (chỉ chủ / quản lý)
 *   nằm ở máy chủ, không ở cái nút.
 */
export async function assignDocSeller(
  sb: SupabaseClient,
  kind: "invoice" | "return",
  docId: string,
  userId: string
): Promise<void> {
  const { error } = await sb.rpc("assign_doc_seller", { p_kind: kind, p_id: docId, p_user: userId })
  if (error) throw error
}
