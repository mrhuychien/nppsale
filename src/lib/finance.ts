import type { SupabaseClient } from "@supabase/supabase-js"
import type { ExpenseBucket } from "@/types"

export interface FinancePeriod {
  from: string // YYYY-MM-DD
  to: string   // YYYY-MM-DD
}

export interface PnlData {
  /** Doanh thu THUẦN = hóa đơn đã ghi sổ − hàng trả (mig 192). */
  revenue: number
  /** Hóa đơn đã ghi sổ, chưa trừ hàng trả. */
  revenueGross: number
  /** Hàng trả trừ doanh số trong kỳ (theo `returns.revenue_date`). */
  returnsValue: number
  /** Giá vốn THUẦN = giá vốn hàng bán − giá vốn hàng trả; mỗi dòng = SL × giá nhập đúng đơn vị (mig 266). */
  cogs: number
  returnsCogs: number
  grossProfit: number
  expensesByBucket: Record<ExpenseBucket, number>
  totalExpenses: number
  operatingProfit: number
  netProfit: number
  orderCount: number
}

/**
 * Lỗi của một hàm cộng sổ phía database.
 *
 * ⚠ NÉM, KHÔNG TRẢ SỐ 0. Bản cũ `if (error) console.error` rồi đọc
 *   `data || {}` — một lần rớt mạng, hay máy chủ CHƯA CHẠY migration 093
 *   (PGRST202 "Could not find the function"), là báo cáo Lãi lỗ / Cân đối /
 *   Dòng tiền hiện toàn 0đ, trông y hệt một kỳ không phát sinh. Với báo cáo
 *   tài chính, con số sai im lặng tệ hơn không có số.
 *
 * ⚠ GIỮ `code` / `details` / `hint` của PostgREST trên lỗi ném ra, để
 *   `errorMessage()` ở màn hình dịch được đúng câu (vd. PGRST202 → "máy chủ
 *   chưa chạy migration mới").
 */
function loiRpc(
  ten: string,
  error: { message: string; code?: string; details?: string; hint?: string }
): Error {
  return Object.assign(new Error(`${ten}: ${error.message}`), {
    code: error.code,
    details: error.details,
    hint: error.hint,
  })
}

/**
 * Profit & Loss for a date range. Revenue = sum of delivered sales orders.
 * COGS = sum of absolute export quantity × unit_cost from posted
 * stock_entry_lines of type 'export' (same period). Expenses pulled from
 * `expenses` table grouped by category bucket.
 */
export async function fetchPnl(
  supabase: SupabaseClient,
  orgId: string,
  period: FinancePeriod
): Promise<PnlData> {
  // Cộng ở PHÍA DATABASE (migration 093). Trước đây hàm này tải cả bảng đơn
  // hàng, dòng xuất kho và chi phí về trình duyệt rồi cộng bằng JavaScript —
  // vừa chậm, vừa từng cho ra số THIẾU vì `db.max_rows` cắt bớt dòng.
  //
  // orgId không còn dùng để lọc: hàm SQL tự lọc theo `public.user_org_id()`.
  // Giữ tham số để không phải sửa mọi nơi gọi, và vì nó vẫn đúng ngữ nghĩa.
  void orgId
  const { data, error } = await supabase
    // Hàm chỉ đọc gọi bằng GET (chủ nhà 29/10/2026) — bộ hẹn giờ coi là câu đọc (thử lại, không dặn "có thể đã ghi").
    .rpc("finance_pnl", { p_from: period.from, p_to: period.to }, { get: true })
    .maybeSingle()
  if (error) throw loiRpc("finance_pnl", error)

  const r = (data || {}) as Partial<Record<string, number>>
  const num = (k: string) => Number(r[k] ?? 0)

  const revenue = num("revenue")
  const cogs = num("cogs")
  /* ⚠ Chưa chạy mig 192 thì RPC chưa trả hai cột này: doanh thu lúc ấy là gộp. */
  const returnsValue = num("returns_value")
  const revenueGross = r["revenue_gross"] == null ? revenue : num("revenue_gross")
  const returnsCogs = num("returns_cogs")
  const orderCount = num("order_count")

  const expensesByBucket: Record<ExpenseBucket, number> = {
    cogs: num("exp_cogs"),
    operating: num("exp_operating"),
    hr: num("exp_hr"),
    financial: num("exp_financial"),
    tax: num("exp_tax"),
    other: num("exp_other"),
  }
  const totalExpenses = num("total_expenses")

  const grossProfit = revenue - cogs
  // Operating profit deducts operating + hr; other expenses roll into net profit
  const operatingExpenses = expensesByBucket.operating + expensesByBucket.hr
  const operatingProfit = grossProfit - operatingExpenses
  // Note: COGS-bucket expenses (stocktake shrinkage) are already included as
  // separate adjustments — adding them again would double-count. We keep them
  // visible in the breakdown but exclude from the net formula.
  const netProfit =
    operatingProfit -
    expensesByBucket.financial -
    expensesByBucket.tax -
    expensesByBucket.other

  return {
    revenue,
    revenueGross,
    returnsValue,
    cogs,
    returnsCogs,
    grossProfit,
    expensesByBucket,
    totalExpenses,
    operatingProfit,
    netProfit,
    orderCount,
  }
}

export interface BalanceSheetData {
  asOf: string
  assets: {
    cash: number
    accountsReceivable: number
    inventory: number
    /** Trả trước cho NCC (mig 243): tổng nợ ròng ÂM theo từng NCC — tiền NCC đang giữ của mình. */
    supplierPrepayments: number
    total: number
  }
  liabilities: {
    accountsPayable: number
    unpaidExpenses: number
    total: number
  }
  equity: {
    retainedEarnings: number
    total: number
  }
}

/**
 * Balance sheet as of a date. Very simplified — we model:
 *  - Cash = sum of received payments up to date − paid expenses − paid payables
 *  - AR   = open receivables amount - paid
 *  - Inventory = Σ batches.qty_on_hand × batches.unit_cost
 *  - AP   = nợ ròng DƯƠNG theo từng NCC; Trả trước cho NCC = nợ ròng ÂM theo từng NCC (mig 243 — chủ nhà 11/10/2026
 *         "thêm dòng trả trước cho NCC vào"). Sổ chưa chạy 243 → không có cột → 0, như cũ.
 *  - Unpaid expenses = sum of expenses not marked paid
 *  - Equity = assets - liabilities (plug)
 */
export async function fetchBalanceSheet(
  supabase: SupabaseClient,
  orgId: string,
  asOf: string
): Promise<BalanceSheetData> {
  // Cộng ở phía database (migration 093) — xem ghi chú ở fetchPnl.
  void orgId
  const { data, error } = await supabase
    .rpc("finance_balance_sheet", { p_as_of: asOf }, { get: true })
    .maybeSingle()
  if (error) throw loiRpc("finance_balance_sheet", error)

  const r = (data || {}) as Partial<Record<string, number>>
  const cash = Number(r.cash ?? 0)
  const accountsReceivable = Number(r.accounts_receivable ?? 0)
  const inventory = Number(r.inventory ?? 0)
  const accountsPayable = Number(r.accounts_payable ?? 0)
  const unpaidExpenses = Number(r.unpaid_expenses ?? 0)
  const supplierPrepayments = Number(r.supplier_prepayments ?? 0)

  const assetsTotal = cash + accountsReceivable + inventory + supplierPrepayments
  const liabilitiesTotal = accountsPayable + unpaidExpenses
  const retainedEarnings = assetsTotal - liabilitiesTotal

  return {
    asOf,
    assets: { cash, accountsReceivable, inventory, supplierPrepayments, total: assetsTotal },
    liabilities: { accountsPayable, unpaidExpenses, total: liabilitiesTotal },
    equity: { retainedEarnings, total: retainedEarnings },
  }
}

export interface CashFlowData {
  period: FinancePeriod
  operating: {
    cashFromCustomers: number
    cashToSuppliers: number
    cashToExpenses: number
    net: number
  }
  investing: {
    net: number
  }
  financing: {
    net: number
  }
  netChange: number
}

/**
 * Cash flow (operating-only, simplified).
 * Cash in from customers = payments recorded in period.
 * Cash out to suppliers = payable_payments in period.
 * Cash out to expenses = paid expenses in period.
 * Investing and financing are zero unless more modules are added.
 */
export async function fetchCashFlow(
  supabase: SupabaseClient,
  orgId: string,
  period: FinancePeriod
): Promise<CashFlowData> {
  // Cộng ở phía database (migration 093) — xem ghi chú ở fetchPnl.
  void orgId
  const { data, error } = await supabase
    .rpc("finance_cash_flow", { p_from: period.from, p_to: period.to }, { get: true })
    .maybeSingle()
  if (error) throw loiRpc("finance_cash_flow", error)

  const r = (data || {}) as Partial<Record<string, number>>
  const cashFromCustomers = Number(r.cash_from_customers ?? 0)
  const cashToSuppliers = Number(r.cash_to_suppliers ?? 0)
  const cashToExpenses = Number(r.cash_to_expenses ?? 0)

  const operatingNet = cashFromCustomers - cashToSuppliers - cashToExpenses

  return {
    period,
    operating: {
      cashFromCustomers,
      cashToSuppliers,
      cashToExpenses,
      net: operatingNet,
    },
    investing: { net: 0 },
    financing: { net: 0 },
    netChange: operatingNet,
  }
}
