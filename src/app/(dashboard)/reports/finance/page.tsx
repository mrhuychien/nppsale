"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { docDuHoacNem } from "@/lib/supabase/aggregate"
import { errorMessage } from "@/lib/errors"
import { ReportLoadNotice } from "../_components/report-load-notice"
import { useAuth } from "@/hooks/use-auth"
import { useLuotNap } from "@/hooks/use-luot-nap"
import { useRoleGuard } from "@/hooks/use-role-guard"
import { Skeleton } from "@/components/ui/skeleton"
import { ReportShell, FilterField } from "@/components/analytics/report-shell"
import { downloadXlsx } from "@/components/analytics/report-frame"
import {
  type DateRange,
  type PeriodPreset,
  rangeFromPreset,
  homNayVN,
  formatRangeLabel,
} from "@/lib/analytics/period"
import {
  fetchRevenueInvoicesDu,
  fetchInvoiceLines,
  fetchOrgRows,
  fetchReturnLines,
  giamGiaHoaDon,
  type InvoiceLineRow,
  type ReturnLineRow,
  type RevenueInvoiceRow,
  fetchReturnsValueDu,
} from "@/lib/analytics/sales"
import { docGiaNhapBaoCao, giaVonCacDong, soGiaVon, type HangGiaVon } from "@/lib/analytics/gia-von-nhap"
import { docSoBanKy } from "@/lib/bao-cao/nap-ban-hang"
import { baoNapSauKhiVe } from "@/lib/pos/bao-nap"
import { formatCurrency } from "@/lib/utils"
import { cn } from "@/lib/utils"
import { useClientNow } from "@/hooks/use-client-now"

type Variant = "income_statement" | "balance" | "cash_flow"

const VARIANTS = [
  { key: "income_statement" as const, label: "Kết quả HĐKD" },
  { key: "balance" as const, label: "Cân đối tài sản" },
  { key: "cash_flow" as const, label: "Lưu chuyển tiền tệ" },
] as const

interface ExpenseRow {
  amount: number
  expense_date: string
  is_paid: boolean
  category: { id: string; code: string; name: string; bucket: string } | null
}

type ExpRowRaw = {
  amount: number
  expense_date: string
  is_paid: boolean
  category?: { id: string; code: string; name: string; bucket: string } | null
}

const BUCKET_LABEL: Record<string, string> = {
  cogs: "Điều chỉnh giá vốn",
  operating: "Chi phí vận hành",
  hr: "Chi phí nhân sự",
  financial: "Chi phí tài chính",
  tax: "Thuế",
  other: "Chi phí khác",
}

export default function FinanceReportPage() {
  const printedAt = useClientNow()
  const { loading: authLoading } = useRoleGuard("reports")
  const { user } = useAuth()
  const supabase = createClient()
  const [variant, setVariant] = useState<Variant>("income_statement")
  const [preset, setPreset] = useState<PeriodPreset>("this_month")
  const [range, setRange] = useState<DateRange>(() => rangeFromPreset("this_month"))
  const [yearMode, setYearMode] = useState(false)
  const [year, setYear] = useState<number>(homNayVN().getFullYear())
  const [loading, setLoading] = useState(true)

  const [revenue, setRevenue] = useState(0)
  const [discount, setDiscount] = useState(0)
  const [returnsValue, setReturnsValue] = useState(0)
  const [cogs, setCogs] = useState(0)
  const [expenses, setExpenses] = useState<ExpenseRow[]>([])

  // Balance sheet snapshots
  const [recvOpen, setRecvOpen] = useState(0)
  const [payOpen, setPayOpen] = useState(0)
  const [inventoryValue, setInventoryValue] = useState(0)

  // Cash flow
  const [cashIn, setCashIn] = useState(0)
  const [cashOutPaid, setCashOutPaid] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [truncated, setTruncated] = useState(false)

  const effectiveRange: DateRange = useMemo(() => {
    if (yearMode) {
      return { from: `${year}-01-01`, to: `${year}-12-31` }
    }
    return range
  }, [yearMode, year, range])

  const batLuot = useLuotNap()
  const load = useCallback(async () => {
    if (!user?.org_id) return
    const conMoi = batLuot()
    /**
     * ⚠ HỎNG MỘT CÂU LÀ KHÔNG HIỆN BÁO CÁO. Bản cũ chỉ `console.error` lỗi
     *   của bốn hàm RPC và của bảng chi phí rồi đọc `data ?? 0` — công nợ
     *   phải thu, phải trả, giá trị kho, tiền thu, lãi ròng đều hiện 0
     *   trông y như số thật. Bảng cân đối mà ra 0 thì còn tệ hơn trống.
     */
    const batDau = typeof performance !== "undefined" ? performance.now() : 0
    let loiNap: string | null = null
    let soHd = 0
    try {
      setLoading(true)
      setLoadError(null)
      const r = effectiveRange
      const orgId = user.org_id
      /* ⚠ MỘT LƯỢT (chủ nhà 03/11/2026: "chuyển nốt các báo cáo cũ đi em"): hoá đơn + dòng, phiếu trả + dòng trả của kỳ qua
         `bao_cao_so_ban` CÙNG ĐỢT với chi phí, bốn số tổng, mặt hàng + bảng giá nhập (giá vốn = SL × giá nhập của dòng — chủ
         nhà 10/12/2026). Sổ chưa có hàm (`null`) → đọc từng bảng như cũ, bên dưới. */
      const [mot, expensesRes, recvRes, payRes, batchesRes, cashRes, hangRes, giaNhap] =
        await Promise.all([
          docSoBanKy(supabase, r),
          docDuHoacNem<ExpRowRaw>(
            (from, to) =>
              supabase
                .from("expenses")
                .select(
                  "amount, expense_date, is_paid, category:expense_categories(id, code, name, bucket)",
                  { count: "exact" }
                )
                .eq("org_id", orgId)
                .gte("expense_date", r.from)
                .lte("expense_date", r.to)
                .order("id")
                .range(from, to),
            "đọc chi phí"
          ),
          // Bốn con số dưới đây do DATABASE cộng (migration 093) — mỗi cái
          // một lời gọi trả về đúng một số, thay cho việc tải cả bảng về.
          supabase.rpc("receivables_summary").maybeSingle(),
          supabase.rpc("payables_summary", { p_since: `${r.from}T00:00:00` }).maybeSingle(),
          supabase.rpc("stock_value_summary").maybeSingle(),
          supabase.rpc("cash_received_total", { p_from: r.from, p_to: r.to }),
          fetchOrgRows<{ id: string } & HangGiaVon>(
            supabase, "products", orgId, "id, base_unit, cost_price, units:product_units(unit_name, conversion)", "đọc mặt hàng"
          ),
          docGiaNhapBaoCao(supabase),
        ])
      const rpcErr = ([recvRes, payRes, batchesRes, cashRes] as Array<{ error?: { message?: string } | null }>)
        .find((x) => x?.error)?.error
      if (rpcErr) throw new Error(`tính số tổng ở máy chủ: ${errorMessage(rpcErr)}`)
      /* Hóa đơn không có cột giảm giá: giảm = Σ dòng − subtotal (mig 183).
         ⚠ `total` ĐÃ trừ giảm giá, nên dòng (1) phải là total + giảm — lấy
         total rồi trừ giảm lần nữa là trừ HAI lần. */
      /* ⚠ GIÁ VỐN (4) = giá vốn hàng bán − giá vốn hàng trả (CLAUDE.md: "Lãi gộp = doanh thu thuần − (giá vốn bán − giá vốn
         trả)"); mỗi dòng = SL × giá nhập của đúng đơn vị dòng (chủ nhà 10/12/2026: "Lợi nhuận ko cần phức tạp vậy, lấy luôn giá
         bán - giá nhập") — như `finance_pnl` (mig 266, /reports/finance/pnl). Doanh thu thuần đã trừ hàng trả (2.2); không trừ
         giá vốn của chính số hàng ấy là lợi nhuận gộp thấp oan. */
      let invoiceList: RevenueInvoiceRow[]
      let dong: InvoiceLineRow[]
      let dongTra: ReturnLineRow[]
      let retVal: number
      let tranSoBan: boolean
      if (mot) {
        invoiceList = mot.hd
        dong = mot.dongHd
        dongTra = mot.dongTra
        // Như fetchReturnsValueDu: Σ |tiền ghi có| của phiếu trả theo ngày trừ doanh số.
        retVal = mot.tra.reduce((s, t) => s + Math.abs(Number(t.credit_note_amount || 0)), 0)
        tranSoBan = false
      } else {
        const [invoiceRes, retRes] = await Promise.all([
          // Doanh thu = hóa đơn ĐÃ GHI SỔ theo ngày hóa đơn (chủ nhà 24/09/2026).
          fetchRevenueInvoicesDu(supabase, orgId, r),
          fetchReturnsValueDu(supabase, orgId, r),
        ])
        const [dongCu, dongTraCu] = await Promise.all([
          fetchInvoiceLines(supabase, invoiceRes.rows.map((o) => o.id)),
          fetchReturnLines(supabase, retRes.ids),
        ])
        invoiceList = invoiceRes.rows
        dong = dongCu
        dongTra = dongTraCu
        retVal = retRes.total
        tranSoBan = invoiceRes.truncated || retRes.truncated
      }
      soHd = invoiceList.length
      if (conMoi()) setTruncated(tranSoBan || expensesRes.truncated || hangRes.truncated || giaNhap.truncated)
      const dongTheoHd = new Map<string, InvoiceLineRow[]>()
      for (const l of dong) {
        const a = dongTheoHd.get(l.invoice_id) || []
        a.push(l)
        dongTheoHd.set(l.invoice_id, a)
      }

      let totalRevenue = 0
      let totalDiscount = 0
      for (const o of invoiceList) {
        const giam = giamGiaHoaDon(o, dongTheoHd.get(o.id) || [])
        totalRevenue += Number(o.total || 0) + giam
        totalDiscount += giam
      }
      if (conMoi()) setRevenue(totalRevenue)
      if (conMoi()) setDiscount(totalDiscount)
      if (conMoi()) setReturnsValue(retVal)
      const so = soGiaVon(hangRes.rows, giaNhap.bang)
      if (conMoi()) setCogs(giaVonCacDong(dong, so) - giaVonCacDong(dongTra, so))

      const exps = expensesRes.rows.map((e) => ({
        amount: Number(e.amount || 0),
        expense_date: e.expense_date,
        is_paid: !!e.is_paid,
        category: e.category || null,
      }))
      if (conMoi()) setExpenses(exps)

      if (conMoi()) setRecvOpen(Number((recvRes.data as { total_outstanding?: number } | null)?.total_outstanding ?? 0))
      if (conMoi()) setPayOpen(Number((payRes.data as { open_payables?: number } | null)?.open_payables ?? 0))
      if (conMoi()) setInventoryValue(Number((batchesRes.data as { inventory_value?: number } | null)?.inventory_value ?? 0))
      if (conMoi()) setCashIn(Number(cashRes.data ?? 0))

      let co = 0
      for (const e of exps) if (e.is_paid) co += e.amount
      if (conMoi()) setCashOutPaid(co)
    } catch (err) {
      if (conMoi()) setLoadError(errorMessage(err))
      loiNap = errorMessage(err)
    } finally {
      if (conMoi()) setLoading(false)
      if (conMoi()) baoNapSauKhiVe("bc-tai-chinh", batDau, { loi: loiNap, dong: soHd })
    }
  }, [user?.org_id, effectiveRange, supabase, batLuot])

  useEffect(() => {
    load()
  }, [load])

  const expensesByCategory = useMemo(() => {
    const m = new Map<
      string,
      { id: string; code: string; name: string; bucket: string; amount: number }
    >()
    for (const e of expenses) {
      if (!e.category) continue
      const k = e.category.id
      const existing = m.get(k) || {
        id: k,
        code: e.category.code,
        name: e.category.name,
        bucket: e.category.bucket,
        amount: 0,
      }
      existing.amount += e.amount
      m.set(k, existing)
    }
    return Array.from(m.values()).sort((a, b) => b.amount - a.amount)
  }, [expenses])

  // Income statement values
  const grossRevenue = revenue
  const totalDeduction = discount + returnsValue
  const netRevenue = grossRevenue - totalDeduction
  const grossProfit = netRevenue - cogs
  // Exclude bucket "cogs" because it's already in COGS line; combine others under "Chi phí (6)"
  const operatingExpenses = expenses
    .filter((e) => e.category?.bucket !== "cogs")
    .reduce((s, e) => s + e.amount, 0)
  const netProfit = grossProfit - operatingExpenses

  const handleExport = () => {
    if (variant === "income_statement") {
      const out: (string | number)[][] = [["Mục", "Giá trị"]]
      out.push(["Doanh thu bán hàng (1)", grossRevenue])
      out.push(["  Chiết khấu hóa đơn (2.1)", discount])
      out.push(["  Giá trị hàng bán bị trả lại (2.2)", returnsValue])
      out.push(["Giảm trừ Doanh thu (2)", totalDeduction])
      out.push(["Doanh thu thuần (3=1-2)", netRevenue])
      out.push(["Giá vốn hàng bán (4) — theo giá nhập, đã trừ giá vốn hàng trả", cogs])
      out.push(["Lợi nhuận gộp (5=3-4)", grossProfit])
      for (const c of expensesByCategory) {
        out.push([`  ${c.name} [${BUCKET_LABEL[c.bucket] || c.bucket}]`, c.amount])
      }
      out.push(["Tổng chi phí (6)", operatingExpenses])
      out.push(["Lợi nhuận thuần (7=5-6)", netProfit])
      downloadXlsx(`bao-cao-tai-chinh-kqhdkd-${effectiveRange.from}-${effectiveRange.to}`, out)
    } else if (variant === "balance") {
      const out: (string | number)[][] = [
        ["Mục", "Giá trị"],
        ["TÀI SẢN", ""],
        ["  Tiền mặt thu trong kỳ", cashIn],
        ["  Công nợ phải thu", recvOpen],
        ["  Hàng tồn kho", inventoryValue],
        ["NGUỒN VỐN", ""],
        ["  Công nợ phải trả NCC", payOpen],
      ]
      downloadXlsx(`bao-cao-tai-chinh-cdts-${effectiveRange.from}-${effectiveRange.to}`, out)
    } else {
      const out: (string | number)[][] = [
        ["Mục", "Giá trị"],
        ["DÒNG TIỀN VÀO", ""],
        ["  Thu từ phiếu thu (đã nhận)", cashIn],
        ["DÒNG TIỀN RA", ""],
        ["  Chi phí đã thanh toán", cashOutPaid],
        ["Chênh lệch dòng tiền", cashIn - cashOutPaid],
      ]
      downloadXlsx(`bao-cao-tai-chinh-dongtien-${effectiveRange.from}-${effectiveRange.to}`, out)
    }
  }

  if (authLoading) return <Skeleton className="h-64" />

  return (
    <ReportShell
      title="Báo cáo tài chính"
      variants={VARIANTS}
      variant={variant}
      onVariantChange={(v) => setVariant(v)}
      range={effectiveRange}
      preset={preset}
      onChangeRange={(p, r) => {
        setPreset(p)
        setRange(r)
        setYearMode(false)
      }}
      onExportCsv={handleExport}
      extraOptions={
        <FilterField label="Tùy chọn">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              checked={yearMode}
              onChange={() => setYearMode(true)}
              className="h-4 w-4"
            />
            <span>Theo năm</span>
            <input
              type="number"
              value={year}
              onChange={(e) => setYear(Number(e.target.value) || homNayVN().getFullYear())}
              className="ml-2 h-7 w-20 rounded-md border border-border/60 bg-card px-2 text-sm"
              min={2000}
              max={2100}
            />
          </label>
          <label className="mt-2 flex items-center gap-2 text-sm">
            <input
              type="radio"
              checked={!yearMode}
              onChange={() => setYearMode(false)}
              className="h-4 w-4"
            />
            <span>Theo khoảng ngày</span>
          </label>
        </FilterField>
      }
    >
      <div className="hidden print:block mb-3 text-center">
        <p className="text-xs text-muted-foreground">Ngày lập: {printedAt}</p>
        <h2 className="mt-1 text-lg font-bold uppercase">
          {variant === "income_statement"
            ? "Báo cáo kết quả hoạt động kinh doanh"
            : variant === "balance"
              ? "Bảng cân đối tài sản"
              : "Báo cáo lưu chuyển tiền tệ"}
        </h2>
        <p className="text-sm">
          Từ ngày {formatRangeLabel(effectiveRange).split(" - ")[0]} đến ngày{" "}
          {formatRangeLabel(effectiveRange).split(" - ")[1]}
        </p>
      </div>
      {!loadError && <ReportLoadNotice truncated={truncated} />}
      {loadError ? (
        <ReportLoadNotice error={loadError} />
      ) : loading ? (
        <Skeleton className="h-72" />
      ) : variant === "income_statement" ? (
        <IncomeStatement
          revenue={grossRevenue}
          discount={discount}
          returnsValue={returnsValue}
          totalDeduction={totalDeduction}
          netRevenue={netRevenue}
          cogs={cogs}
          grossProfit={grossProfit}
          expensesByCategory={expensesByCategory}
          operatingExpenses={operatingExpenses}
          netProfit={netProfit}
        />
      ) : variant === "balance" ? (
        <BalanceSheet recv={recvOpen} payable={payOpen} inventory={inventoryValue} cash={cashIn} />
      ) : (
        <CashFlow cashIn={cashIn} cashOut={cashOutPaid} />
      )}
    </ReportShell>
  )
}

interface FlatRowProps {
  label: string
  value: number
  level?: number
  bold?: boolean
  /** Highlight as section header (sky-blue) */
  header?: boolean
  /** Sub-row indent and color */
  sub?: boolean
  /** Render value with red color when negative */
  negative?: boolean
  /** Use colored value */
  accent?: "primary" | "negative" | "default"
}

function Row({ label, value, level = 0, bold, sub, accent }: FlatRowProps) {
  const valueColor =
    accent === "primary"
      ? "text-primary"
      : accent === "negative"
        ? "text-error"
        : ""
  return (
    <tr className={cn("border-b border-border/40", bold ? "font-semibold" : "")}>
      <td
        className={cn("px-4 py-2.5", level === 1 ? "pl-8" : level === 2 ? "pl-12" : "")}
        style={{ paddingLeft: level > 0 ? `${1 + level * 1}rem` : undefined }}
      >
        <span className={sub ? "text-muted-foreground" : ""}>{label}</span>
      </td>
      <td
        className={cn(
          "px-4 py-2.5 text-right tabular-nums",
          valueColor,
          sub ? "text-muted-foreground" : ""
        )}
      >
        {value === 0 ? "0" : formatCurrency(Math.abs(value))}
      </td>
    </tr>
  )
}

function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <tr className="bg-[#eff8ff] print:bg-[#eff8ff]">
      <td colSpan={2} className="px-4 py-2.5 text-center font-semibold text-foreground">
        {children}
      </td>
    </tr>
  )
}

interface IncomeProps {
  revenue: number
  discount: number
  returnsValue: number
  totalDeduction: number
  netRevenue: number
  cogs: number
  grossProfit: number
  expensesByCategory: { id: string; name: string; bucket: string; amount: number }[]
  operatingExpenses: number
  netProfit: number
}

function IncomeStatement(p: IncomeProps) {
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <SectionHeader>Tổng</SectionHeader>
      </thead>
      <tbody>
        <Row label="Doanh thu bán hàng (1)" value={p.revenue} bold accent="primary" />
        <Row label="Giảm trừ Doanh thu (2 = 2.1+2.2)" value={p.totalDeduction} bold />
        <Row label="Chiết khấu hóa đơn (2.1)" value={p.discount} level={1} sub accent="primary" />
        <Row label="Giá trị hàng bán bị trả lại (2.2)" value={p.returnsValue} level={1} sub accent="primary" />
        <Row label="Doanh thu thuần (3 = 1-2)" value={p.netRevenue} bold accent="primary" />
        <Row label="Giá vốn hàng bán (4) — theo giá nhập, đã trừ giá vốn hàng trả" value={p.cogs} bold />
        <Row
          label="Lợi nhuận gộp về bán hàng (5 = 3-4)"
          value={p.grossProfit}
          bold
          accent={p.grossProfit >= 0 ? "primary" : "negative"}
        />
        <Row label="Chi phí (6)" value={p.operatingExpenses} bold />
        {p.expensesByCategory.length === 0 ? (
          <tr className="border-b border-border/40">
            <td colSpan={2} className="px-4 py-2 text-sm text-muted-foreground" style={{ paddingLeft: "2rem" }}>
              Chưa có chi phí nào trong kỳ
            </td>
          </tr>
        ) : (
          p.expensesByCategory.map((c) => (
            <Row key={c.id} label={c.name} value={c.amount} level={1} sub />
          ))
        )}
        <tr className="border-t-2 border-foreground/40 bg-[#fff4ed] font-bold">
          <td className="px-4 py-3">Lợi nhuận thuần (7 = 5-6)</td>
          <td
            className={cn(
              "px-4 py-3 text-right tabular-nums text-base",
              p.netProfit >= 0 ? "text-tertiary" : "text-error"
            )}
          >
            {p.netProfit < 0 ? `(${formatCurrency(Math.abs(p.netProfit))})` : formatCurrency(p.netProfit)}
          </td>
        </tr>
      </tbody>
    </table>
  )
}

function BalanceSheet({
  recv,
  payable,
  inventory,
  cash,
}: {
  recv: number
  payable: number
  inventory: number
  cash: number
}) {
  const totalAssets = cash + recv + inventory
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <SectionHeader>Tổng</SectionHeader>
      </thead>
      <tbody>
        <tr className="bg-muted/30 font-semibold">
          <td className="px-4 py-2">TÀI SẢN</td>
          <td className="px-4 py-2 text-right">{formatCurrency(totalAssets)}</td>
        </tr>
        <Row label="Tiền mặt thu trong kỳ" value={cash} level={1} sub />
        <Row label="Công nợ phải thu" value={recv} level={1} sub />
        <Row label="Hàng tồn kho" value={inventory} level={1} sub />
        <tr className="bg-muted/30 font-semibold">
          <td className="px-4 py-2">NGUỒN VỐN</td>
          <td className="px-4 py-2 text-right">{formatCurrency(payable)}</td>
        </tr>
        <Row label="Công nợ phải trả NCC" value={payable} level={1} sub />
        <tr className="border-t-2 border-foreground/40 bg-[#fff4ed] font-bold">
          <td className="px-4 py-3">Vốn chủ sở hữu (ước tính)</td>
          <td className="px-4 py-3 text-right tabular-nums text-primary">
            {formatCurrency(totalAssets - payable)}
          </td>
        </tr>
      </tbody>
    </table>
  )
}

function CashFlow({ cashIn, cashOut }: { cashIn: number; cashOut: number }) {
  const diff = cashIn - cashOut
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <SectionHeader>Tổng</SectionHeader>
      </thead>
      <tbody>
        <tr className="bg-muted/30 font-semibold">
          <td className="px-4 py-2">DÒNG TIỀN VÀO</td>
          <td className="px-4 py-2 text-right text-tertiary">{formatCurrency(cashIn)}</td>
        </tr>
        <Row label="Thu từ phiếu thu (đã nhận)" value={cashIn} level={1} sub />
        <tr className="bg-muted/30 font-semibold">
          <td className="px-4 py-2">DÒNG TIỀN RA</td>
          <td className="px-4 py-2 text-right text-error">{formatCurrency(cashOut)}</td>
        </tr>
        <Row label="Chi phí đã thanh toán" value={cashOut} level={1} sub />
        <tr className="border-t-2 border-foreground/40 bg-[#fff4ed] font-bold">
          <td className="px-4 py-3">Chênh lệch dòng tiền</td>
          <td
            className={cn(
              "px-4 py-3 text-right tabular-nums text-base",
              diff >= 0 ? "text-tertiary" : "text-error"
            )}
          >
            {diff < 0 ? `(${formatCurrency(Math.abs(diff))})` : formatCurrency(diff)}
          </td>
        </tr>
      </tbody>
    </table>
  )
}
