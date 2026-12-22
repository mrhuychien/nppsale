"use client"

/**
 * IN HÓA ĐƠN BÁN.
 *
 * ⚠ NGUỒN LÀ DÒNG HÓA ĐƠN, KHÔNG PHẢI DÒNG ĐƠN. Đơn xuất làm hai đợt thì
 * in theo đơn là mỗi tờ đều liệt kê toàn bộ hàng của đơn — khách nhận
 * một tờ giấy ghi nhiều hơn thứ thực sự có trên xe.
 *
 * ⚠ MẪU KHÔNG CÓ DÒNG THUẾ (chủ nhà chốt). `total` đã gồm thuế, và
 * `SalesInvoice` tự quy các dòng về giá đã gồm thuế để cột tiền cộng
 * khớp — xem `grossUpLines` trong `components/printing/sales-invoice.tsx`.
 */

import { giamCuaHoaDon } from "@/lib/pos/invoice-discount"
import { pctDonTuSo } from "@/lib/pos/giam-pct"
import { COT_PCT_DAU, COT_PCT_DONG, ckPctCuaDongSo } from "@/lib/orders/giam-gia-don"
import { docKemCotMoi } from "@/lib/supabase/resilient"
import { useCallback, useEffect, useRef, useState } from "react"
import { useParams, useSearchParams } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { useRoleGuard } from "@/hooks/use-role-guard"
import { PageHeader } from "@/components/ui/page-header"
import { PrintButton, moHopThoaiIn } from "@/components/ui/print-button"
import { useLeaveAfterPrint } from "@/hooks/use-leave-after-print"
import { loadOrgHeader, EMPTY_ORG_HEADER, type OrgHeader } from "@/lib/org/header"
import { hangDoiTraTrenBanIn, type InvoiceReturnRow } from "@/lib/orders/invoice-credit"
import { Skeleton } from "@/components/ui/skeleton"
import { SalesInvoice, type SalesInvoiceLine } from "@/components/printing/sales-invoice"
import { invoiceAddressOf } from "@/lib/customers/address"
import { ngayChungTu, ngayGioHoaDon } from "@/lib/printing/doc-stamp"
import { luuYTrenTo } from "@/lib/printing/luu-y-in"

interface InvoiceRow {
  id: string
  org_id: string
  invoice_code: string
  invoice_date: string
  status: string
  total: number
  /** SAU giảm giá đơn (mig 183) — để in dòng "Chiết khấu hóa đơn". */
  subtotal?: number | null
  /** % của giảm giá cả đơn khi gõ theo % (mig 268). */
  discount_pct?: number | null
  created_at: string | null
  order_id: string
  /** Ghi chú nhập lúc xuất hàng. */
  notes: string | null
  customer?: {
    store_name?: string | null
    billing_name?: string | null
    billing_address?: string | null
    address?: string | null
    // ⚠ PHƯỜNG PHẢI CÓ TRÊN TỜ IN (chủ nhà chốt). "47 Cẩm" không đủ để ai
    //   tìm ra cửa hàng; `invoiceAddressOf` ghép bốn cột lại.
    ward?: string | null
    district?: string | null
    province?: string | null
    phone?: string | null
  } | null
  sales_user?: { full_name?: string | null; phone?: string | null } | null
  /**
   * ⚠ GHI CHÚ CHUNG CỦA ĐƠN LẤY TỪ ĐƠN, KHÔNG CHÉP SANG HÓA ĐƠN. RPC
   * `post_invoice` chỉ lưu ghi chú người dùng gõ lúc xuất; ghi chú của
   * đơn nằm ở `sales_orders.notes`. Đọc thẳng từ đó thì mọi hóa đơn cũ
   * cũng in ra được — chép sang chỉ cứu được hóa đơn lập từ nay về sau.
   */
  order?: { order_code?: string | null; notes?: string | null } | null
}

interface LineRow {
  id: string
  unit_name: string
  quantity: number
  unit_price: number
  line_discount: number
  /** Chiết khấu dòng gõ theo % + đơn giá trước giảm (mig 268) — vắng = giảm bằng tiền. */
  discount_pct?: number | null
  gross_unit_price?: number | null
  line_total: number
  is_exchange?: boolean | null
  /** Ghi chú riêng của dòng hàng (`sales_invoice_lines.note`). */
  note?: string | null
  product?: { name?: string | null; sku?: string | null } | null
}

export default function SalesInvoicePrintPage() {
  const { id } = useParams<{ id: string }>()
  const params = useSearchParams()
  const { loading: authLoading } = useRoleGuard("orders")
  const supabase = createClient()
  const [inv, setInv] = useState<InvoiceRow | null>(null)
  const [lines, setLines] = useState<LineRow[]>([])
  const [invReturns, setInvReturns] = useState<InvoiceReturnRow[]>([])
  const [org, setOrg] = useState<OrgHeader>(EMPTY_ORG_HEADER)
  const [loading, setLoading] = useState(true)

  const fetchData = useCallback(async () => {
    setLoading(true)
    const [invRes, lineRes, retRes] = await Promise.all([
      docKemCotMoi((moi) =>
        supabase
          .from("sales_invoices")
          .select(
            `id, org_id, invoice_code, invoice_date, status, subtotal, total, created_at, notes, order_id, customer:customers(store_name, billing_name, billing_address, address, ward, district, province, phone), sales_user:users!sales_invoices_sales_user_id_fkey(full_name, phone), order:sales_orders(order_code, notes)${moi ? COT_PCT_DAU : ""}`
          )
          .eq("id", id)
          .maybeSingle()
      ),
      docKemCotMoi((moi) =>
        supabase
          .from("sales_invoice_lines")
          .select(
            `id, unit_name, quantity, unit_price, line_discount, line_total, is_exchange, note, product:products(name, sku)${moi ? COT_PCT_DONG : ""}`
          )
          .eq("invoice_id", id)
          .order("sort_order", { ascending: true })
      ),
      supabase
        .from("returns")
        .select(
          "id, status, credit_note_amount, credit_with_invoice, " +
            "lines:return_lines(id, unit_name, quantity, unit_price, line_total, is_exchange, product:products(name))"
        )
        .eq("invoice_id", id),
    ])
    if (invRes.error) console.error("[sales-invoices/print] truy vấn lỗi:", invRes.error.message)
    if (lineRes.error) console.error("[sales-invoices/print] truy vấn lỗi:", lineRes.error.message)

    const row = ((invRes.data as unknown) as InvoiceRow) || null
    setInv(row)
    setLines(((lineRes.data as unknown) as LineRow[]) || [])
    if (retRes.error) console.error("[sales-invoices/print] truy vấn lỗi:", retRes.error.message)
    setInvReturns(((retRes.data as unknown) as InvoiceReturnRow[]) || [])

    if (row?.org_id) {
      /**
       * ⚠ QUA `loadOrgHeader`, KHÔNG HỎI THẲNG `address`/`phone`. Hai cột
       *   đó KHÔNG TỒN TẠI trên bảng `organizations` — chúng nằm trong
       *   `settings` jsonb. Bản cũ hỏi thẳng nên câu truy vấn lỗi, mã
       *   nguồn nuốt lỗi vào `console.error`, và tờ hóa đơn in ra thiếu
       *   hẳn phần đầu: không tên công ty, không địa chỉ, không điện
       *   thoại. Không toast, không màn đỏ — chỉ một tờ giấy thiếu đi
       *   tới tay khách.
       */
      setOrg(await loadOrgHeader(supabase, row.org_id))
    }
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => {
    if (!authLoading) fetchData()
  }, [authLoading, fetchData])

  /**
   * IN NGAY khi tới từ màn soạn (`?auto=1`).
   *
   * ⚠ CHỜ DỮ LIỆU XONG MỚI IN. Gọi lúc còn `loading` là in ra một trang
   *   toàn khung xương — trình duyệt không đợi React vẽ xong.
   *
   * ⚠ CHỈ MỘT LẦN. `window.print()` khoá luồng cho tới khi người dùng
   *   đóng hộp thoại; render lại sau đó mà không gác thì cửa sổ in bật
   *   lên lần nữa, và người dùng không thoát ra được.
   */
  const printedRef = useRef(false)
  useEffect(() => {
    if (loading || !inv || printedRef.current) return
    if (params.get("auto") !== "1") return
    printedRef.current = true
    moHopThoaiIn()
  }, [loading, inv, params])

  /**
   * ⚠ IN XONG LÀ RỜI MÀN IN (chủ nhà chốt 20/09/2026). Bật sau khi dữ
   *   liệu về: gắn sớm hơn thì một lần in của trang KHÁC còn đang dở
   *   cũng bắn `afterprint` vào đây. Xem `useLeaveAfterPrint`.
   */
  useLeaveAfterPrint(!loading)

  if (authLoading || loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-96" />
      </div>
    )
  }

  if (!inv) {
    return <PageHeader title="Không tìm thấy hóa đơn" backHref="/sales-invoices" />
  }

  /**
   * Hàng đổi / trả in kèm + khoản trừ — luật chung `hangDoiTraTrenBanIn` (cùng tệp Excel "như mẫu in").
   *
   * ⚠ CHỦ NHÀ 13/10/2026: "mẫu phiếu in hiện tại không in ra hàng đổi và hàng trả hóa đơn". In MỌI dòng của phiếu
   *   đã trừ vào tờ này — kể cả hoá đơn chỉ có hàng đổi (trừ 0đ) và hoá đơn đã phát hành HĐĐT. Phiếu nháp / đã huỷ
   *   không in (`creditCounted` — luật chung với sổ).
   */
  const doiTra = hangDoiTraTrenBanIn(invReturns)

  /**
   * ⚠ BỎ DÒNG HÀNG ĐỔI XUẤT ĐI (chủ nhà chốt). `get_invoiceable_lines`
   *   đưa hàng đổi lên hóa đơn thành một dòng đơn giá 0 để kho biết mà
   *   lấy hàng ra. Trên tờ giấy đưa khách thì cùng một món hiện HAI lần —
   *   một dòng 0đ không tên và một dòng "(Hàng đổi)" ngay dưới — và
   *   khách hỏi vì sao có món mình không mua.
   *
   * ⚠ CHỈ BỎ TRÊN BẢN IN. Dòng ấy vẫn là dòng hóa đơn thật, vẫn trừ kho,
   *   vẫn nằm trong `total`. Xóa nó khỏi sổ là chuyện hoàn toàn khác.
   */
  const printLines: SalesInvoiceLine[] = lines.filter((l) => !l.is_exchange).map((l) => ({
    id: l.id,
    name: l.product?.name || "—",
    spec: l.product?.sku || null,
    unitName: l.unit_name,
    quantity: Number(l.quantity) || 0,
    unitPrice: Number(l.unit_price) || 0,
    discount: Number(l.line_discount) || 0,
    ...ckPctCuaDongSo(l),
    lineTotal: Number(l.line_total) || 0,
    note: l.note ?? null,
  }))

  return (
    <div className="space-y-4">
      <div className="no-print">
        <PageHeader
          title="In hóa đơn bán"
          description={`Hóa đơn ${inv.invoice_code}`}
          backHref={`/sales-invoices/${id}`}
        >
          {/*
            ⚠ HÓA ĐƠN ĐÃ HUỶ VẪN IN ĐƯỢC, và có dòng chữ nói rõ. Chặn in
              thì người đang cầm tờ cũ trong tay không có cách nào đối
              chiếu; in ra một tờ trông y như tờ còn hiệu lực thì tệ hơn.
            ⚠ A5 MẶC ĐỊNH (chủ nhà chốt). Trước đây để A4 vì bảy cột ở
              khổ A5 thì chữ rơi xuống 8pt; nhưng giấy A5 mới là thứ nằm
              trong máy in của kho, và nhà phân phối in tờ này mỗi ngày
              vài chục lần. Ai cần A4 thì vẫn chọn được ở dropdown.
          */}
          <PrintButton label="In hóa đơn" />
        </PageHeader>
      </div>

      <div className="rounded-lg border border-border/40 bg-white p-8 print:border-none print:p-0">
        <SalesInvoice
          /* `printNote` — câu "Lưu ý" của NPP dưới bảng hàng (chủ nhà 10/11/2026); có mã QR mà chưa viết câu thì câu mặc định
             theo tài khoản (11/11/2026: "vẫn thêm dòng Lưu ý khi có mã qr") — `luuYTrenTo`. */
          org={{ name: org.name, address: org.address, phone: org.phone, printNote: luuYTrenTo(org) }}
          invoiceNumber={inv.invoice_code}
          /* NGÀY HOÁ ĐƠN + GIỜ TẠO HOÁ ĐƠN (chủ nhà 10/11/2026: "Thêm vào cạnh ngày hóa đơn giờ tạo hóa đơn"). Ngày từ
             `invoice_date` (DATE — dựng giờ từ nó là bịa "07:00"), giờ từ `created_at`; khác ngày thì ghi "(lập …)" —
             xem `ngayGioHoaDon`. `issuedAt` còn là ngày ký ở chân tờ. */
          issuedAt={ngayChungTu(inv.invoice_date)}
          issuedText={ngayGioHoaDon(inv.invoice_date, inv.created_at)}
          customerName={inv.customer?.billing_name || inv.customer?.store_name || ""}
          customerAddress={invoiceAddressOf(inv.customer ?? {})}
          customerPhone={inv.customer?.phone}
          salesPersonName={inv.sales_user?.full_name}
          salesPersonPhone={inv.sales_user?.phone}
          lines={printLines}
          /**
           * ⚠ HAI GHI CHÚ LÀ HAI THỨ KHÁC NHAU, in cả hai và ghi rõ của
           *   ai: ghi chú của đơn là lời người bán dặn lúc đặt hàng, ghi
           *   chú hóa đơn là lời người xuất kho dặn lúc giao. Gộp làm một
           *   là mất mất ai nói câu nào. Trùng chữ thì `SalesInvoice` tự
           *   bỏ bớt một.
           */
          notes={[
            { label: "Ghi chú hóa đơn", text: inv.notes },
          ]}
          total={Number(inv.total) || 0}
          /* ⚠ GIẢM GIÁ CẢ ĐƠN (mig 183) — in đúng dòng "Chiết khấu hóa đơn"; gõ theo % thì in % (mig 268). */
          invoiceDiscount={inv.subtotal == null ? 0 : giamCuaHoaDon(lines, inv.subtotal)}
          invoiceDiscountPct={pctDonTuSo(inv, lines)}
          returnCredit={doiTra.credit}
          returnLines={doiTra.lines}
          footerNote={
            inv.status === "posted"
              ? inv.order?.order_code
                ? `Theo đơn ${inv.order.order_code}`
                : null
              : "⚠ HÓA ĐƠN ĐÃ HUỶ — không có giá trị thanh toán."
          }
          /* Mã QR chuyển khoản số còn phải thu, cạnh khu vực ký (chủ nhà 10/11/2026) — tài khoản ở Cấu hình tổ chức. Hoá đơn
             huỷ "không có giá trị thanh toán" → không có mã. */
          paymentQr={inv.status === "posted" ? org.bank : null}
        />
      </div>
    </div>
  )
}
