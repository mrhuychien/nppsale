import { formatCurrency, formatInt } from "@/lib/utils"
import { ReportTable, TotalsRow } from "@/components/analytics/report-table"

export interface ProfitByDayRow {
  date: string
  label: string
  /** Doanh thu THUẦN = hóa đơn − hàng trả (chủ nhà 25/09/2026, mig 192). */
  revenue: number
  /** Giá vốn THUẦN = giá vốn hàng bán (dòng HĐ × giá nhập, theo ngày HĐ) − giá vốn hàng trả (dòng trả × giá nhập). */
  cogs: number
  profit: number
  margin: number
}

/** Số mã hiện tên trong dải báo — còn lại gộp "… và N mã khác" (Xuất Excel / Báo cáo tổng hợp có đủ). */
const SO_MA_HIEN = 5

/** Dải báo mã hàng chưa có giá nhập (bảng giá nhập lẫn "Giá vốn" của sản phẩm) — lợi nhuận của chúng đang tính giá vốn 0. */
export function ThieuGiaVonNotice({
  items,
}: {
  items: ReadonlyArray<{ id: string; label: string; tien: number; sl: number; donVi: string }>
}) {
  if (!items.length) return null
  const tong = items.reduce((s, x) => s + x.tien, 0)
  return (
    <div
      data-testid="ln-thieu-gia-von"
      className="mb-3 rounded-xl border border-warning/40 bg-warning-container px-4 py-3 text-sm text-on-warning-container"
    >
      <p className="font-semibold">
        {items.length} mã hàng chưa có giá nhập — lợi nhuận đang tính giá vốn 0 (doanh thu {formatCurrency(tong)})
      </p>
      <ul className="mt-1 space-y-0.5">
        {items.slice(0, SO_MA_HIEN).map((x) => (
          <li key={x.id} className="flex justify-between gap-3">
            <span className="min-w-0 truncate">
              {x.label} · bán {formatInt(x.sl)} {x.donVi}
            </span>
            <span className="shrink-0 tabular-nums">{formatCurrency(x.tien)}</span>
          </li>
        ))}
      </ul>
      {items.length > SO_MA_HIEN && <p className="mt-0.5 text-xs">… và {items.length - SO_MA_HIEN} mã khác</p>}
      <p className="mt-1 text-xs">
        Chưa có giá nhập ở đơn vị đã bán và chưa có &quot;Giá vốn&quot; ở sản phẩm — nhập giá ở Bảng giá nhập (hoặc hoàn thành một phiếu
        nhập của mã ấy), hoặc điền ô Giá vốn của sản phẩm.
      </p>
    </div>
  )
}

export function ProfitByTimeView({ rows }: { rows: ProfitByDayRow[] }) {
  const totals = rows.reduce(
    (acc, r) => ({
      revenue: acc.revenue + r.revenue,
      cogs: acc.cogs + r.cogs,
      profit: acc.profit + r.profit,
    }),
    { revenue: 0, cogs: 0, profit: 0 }
  )
  const totalMargin = totals.revenue > 0 ? (totals.profit / totals.revenue) * 100 : 0
  return (
    <ReportTable
      rows={rows}
      rowKey={(r) => r.date}
      columns={[
        { key: "time", label: "Thời gian", render: (r) => <span className="font-medium text-primary">{r.label}</span> },
        { key: "rev", label: "Doanh thu thuần", align: "right", render: (r) => formatCurrency(r.revenue) },
        { key: "cogs", label: "Giá vốn thuần", align: "right", render: (r) => formatCurrency(r.cogs) },
        {
          key: "profit",
          label: "Lợi nhuận",
          align: "right",
          render: (r) => (
            <span className={r.profit >= 0 ? "font-semibold text-tertiary" : "font-semibold text-error"}>
              {formatCurrency(r.profit)}
            </span>
          ),
        },
        { key: "m", label: "Biên LN", align: "right", render: (r) => `${r.margin.toFixed(1)}%` },
      ]}
      totalsRow={
        <TotalsRow
          cells={[
            { content: `Số ngày: ${rows.length}` },
            { content: formatCurrency(totals.revenue), align: "right" },
            { content: formatCurrency(totals.cogs), align: "right" },
            { content: formatCurrency(totals.profit), align: "right", className: "text-primary" },
            { content: `${totalMargin.toFixed(1)}%`, align: "right" },
          ]}
        />
      }
    />
  )
}
