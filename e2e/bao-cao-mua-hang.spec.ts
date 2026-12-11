import { test, expect, type Locator } from "@playwright/test"
import { dangNhap, FAKE } from "./helpers"
import { ORG, OWNER } from "./fixture.mjs"

/**
 * ⚠ CHỦ NHÀ 11/12/2026: "Viết thêm cho tao tab Mua hàng trong Báo cáo tổng quan * Doanh số nhập hàng NCC (ngày, tuần, tháng,
 *   năm ) * Doanh số hàng trả NCC * Đã thanh toán * Thưởng, hỗ trợ * Công nợ còn lại"; "Thưởng, hỗ trợ" là "chính là khoản
 *   chiết khấu trên đơn nhập của NCC" (giảm giá dòng + giảm giá cả phiếu nhập).
 * Sổ mẫu (tháng 9, hôm nay 30/09/2026), lọc đúng hai NCC của bài để dữ liệu bài khác không lẫn vào:
 *   NCC Mua Một — nợ đầu kỳ 1.000.000 đã trả 400.000 (không phiếu chi) · PN-MH0 15/07 nợ 800.000, thưởng dòng 40.000,
 *     trả thẳng 20/07 ·
 *     PN-MH1 05/09 nợ 2.000.000, thưởng 100.000 (dòng 30.000 + 20.000, cả phiếu 50.000) → nhập 2.100.000 ·
 *     phiếu chi PCNCC-MH1 10/09: 2.000.000 vào PN-MH1 + 500.000 trả trước, sau dời sang PN-MH2 (giữ ngày 10/09) ·
 *     PN-MH2 20/09 1.500.000 · trả NCC PTNCC-MH1 25/09 −300.000.
 *   NCC Mua Hai — phiếu nhập kho NK-MH1 (không qua phiếu nhập NCC) ghi sổ 15/09 giờ VN (khoản nợ tạo 16/09) 700.000 ·
 *     trả thẳng 28/09 200.000.
 *   → tháng 9: đầu kỳ 600.000 · nhập 4.300.000 · thưởng 100.000 · trả NCC 300.000 · đã thanh toán 2.700.000 · còn 1.800.000
 *     (= Σ còn phải trả của các khoản chưa xong — khớp màn Công nợ NCC).
 */
const api = (p: string, method: string, body?: unknown) =>
  fetch(`${FAKE}/rest/v1/${p}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
const doiVai = (role: string) => api(`users?id=eq.${OWNER}`, "PATCH", { role })

const M1 = "00000000-0000-4000-8000-0000000006a1"
const M2 = "00000000-0000-4000-8000-0000000006a2"
const LOC = `l_ncc=${M1},${M2}`
const THANG9 = `ky=custom&ca=2026-09-01&cb=2026-09-30&${LOC}`

const no = (id: string, ncc: string, amount: number, paid: number, created_at: string, x: Record<string, unknown> = {}) => ({
  id, org_id: ORG, supplier_id: ncc, invoice_number: null, amount, paid, status: Math.abs(amount - paid) < 0.01 ? "paid" : paid ? "partial" : "open",
  opening_balance: false, stock_entry_id: null, due_date: null, notes: null, created_at, ...x,
})
const NO = [
  no("pay-mh-dk", M1, 1000000, 400000, "2026-08-10T03:00:00Z", { opening_balance: true, notes: "Nợ đầu kỳ" }),
  no("pay-mh-pn0", M1, 800000, 800000, "2026-07-15T03:00:00Z", { invoice_number: "HD-MH0" }),
  no("pay-mh-pn1", M1, 2000000, 2000000, "2026-09-06T03:00:00Z", { invoice_number: "HD-MH1" }),
  no("pay-mh-pn2", M1, 1500000, 500000, "2026-09-20T03:00:00Z", { invoice_number: "HD-MH2" }),
  no("pay-mh-tn", M1, -300000, 0, "2026-09-25T03:00:00Z"),
  no("pay-mh-nk", M2, 700000, 200000, "2026-09-16T03:00:00Z", { stock_entry_id: "se-mh1" }),
]
const TRA = [
  { id: "pp-mh0", payable_id: "pay-mh-pn0", amount: 800000, method: "cash", paid_at: "2026-07-20T03:00:00Z", supplier_payment_id: null },
  { id: "pp-mh1a", payable_id: "pay-mh-pn1", amount: 2000000, method: "transfer", paid_at: "2026-09-10T05:00:00Z", supplier_payment_id: "sp-mh1" },
  // Phần trả trước của phiếu chi đã dời sang PN-MH2 (mig 242) — vẫn là tiền trả ngày 10/09.
  { id: "pp-mh1b", payable_id: "pay-mh-pn2", amount: 500000, method: "transfer", paid_at: "2026-09-10T05:00:00Z", supplier_payment_id: "sp-mh1" },
  { id: "pp-mh2", payable_id: "pay-mh-nk", amount: 200000, method: "cash", paid_at: "2026-09-28T03:00:00Z", supplier_payment_id: null },
]
const pn = (id: string, code: string, hd: string, ngay: string, payable: string, discount: number, total: number) => ({
  id, org_id: ORG, supplier_id: M1, receipt_code: code, invoice_number: hd, invoice_date: ngay, status: "completed", warehouse_zone: "sale",
  subtotal: total + discount, vat: 0, discount, total, payable_id: payable, completed_at: `${ngay}T09:00:00Z`, created_at: `${ngay}T02:00:00Z`,
})

test.beforeAll(async () => {
  await api("suppliers", "POST", [
    { id: M1, org_id: ORG, code: "NCC-MH1", name: "NCC Mua Một", status: "active", is_active: true },
    { id: M2, org_id: ORG, code: "NCC-MH2", name: "NCC Mua Hai", status: "active", is_active: true },
  ])
  await api("payables", "POST", NO)
  await api("payable_payments", "POST", TRA)
  await api("purchase_invoices", "POST", [
    pn("pi-mh0", "PN-MH0", "HD-MH0", "2026-07-15", "pay-mh-pn0", 0, 800000),
    pn("pi-mh1", "PN-MH1", "HD-MH1", "2026-09-05", "pay-mh-pn1", 50000, 2000000),
    pn("pi-mh2", "PN-MH2", "HD-MH2", "2026-09-20", "pay-mh-pn2", 0, 1500000),
  ])
  await api("purchase_invoice_lines", "POST", [
    { id: "pil-mh1a", invoice_id: "pi-mh1", product_id: null, quantity: 10, unit_price: 100000, line_discount: 30000, line_total: 970000 },
    { id: "pil-mh1b", invoice_id: "pi-mh1", product_id: null, quantity: 10, unit_price: 100000, line_discount: 20000, line_total: 980000 },
    { id: "pil-mh1c", invoice_id: "pi-mh1", product_id: null, quantity: 1, unit_price: 100000, line_discount: 0, line_total: 100000 },
    // Thưởng dòng của phiếu tháng 7 — ngoài cả tháng 9 lẫn kỳ so sánh (tháng 8): chỉ đọc khi đổi sang Năm nay.
    { id: "pil-mh0", invoice_id: "pi-mh0", product_id: null, quantity: 1, unit_price: 840000, line_discount: 40000, line_total: 800000 },
  ])
  await api("supplier_returns", "POST", [{
    id: "sr-mh1", org_id: ORG, supplier_id: M1, return_code: "PTNCC-MH1", status: "completed", payable_credit_id: "pay-mh-tn",
    total: 300000, return_date: "2026-09-25", created_at: "2026-09-25T03:00:00Z",
  }])
  await api("supplier_payments", "POST", [{
    id: "sp-mh1", org_id: ORG, seq: 911, code: "PCNCC-MH1", supplier_id: M1, paid_date: "2026-09-10", amount: 2500000, method: "transfer",
    reference_code: null, notes: null, status: "posted", prepay_payable_id: null, created_by: null, created_at: "2026-09-10T05:00:00Z",
    cancelled_at: null, cancel_reason: null,
  }])
  await api("stock_entries", "POST", [{
    id: "se-mh1", org_id: ORG, entry_code: "NK-MH1", type: "import", status: "posted", supplier_id: M2,
    posted_at: "2026-09-14T20:00:00Z", created_at: "2026-09-14T19:00:00Z",
  }])
})
test.afterAll(async () => {
  await api("payable_payments?id=in.(pp-mh0,pp-mh1a,pp-mh1b,pp-mh2,pp-mh-cu)", "DELETE")
  await api("payables?id=in.(pay-mh-dk,pay-mh-pn0,pay-mh-pn1,pay-mh-pn2,pay-mh-tn,pay-mh-nk,pay-mh-cu)", "DELETE")
  await api("purchase_invoice_lines?id=in.(pil-mh1a,pil-mh1b,pil-mh1c,pil-mh0)", "DELETE")
  await api("purchase_invoices?id=in.(pi-mh0,pi-mh1,pi-mh2)", "DELETE")
  await api("supplier_returns?id=eq.sr-mh1", "DELETE")
  await api("supplier_payments?id=eq.sp-mh1", "DELETE")
  await api("stock_entries?id=eq.se-mh1", "DELETE")
  await api(`suppliers?id=in.(${M1},${M2})`, "DELETE")
})

/** Các ô số của một dòng (bỏ ô tên). Cột mặc định: Đầu kỳ · Nhập hàng · Thưởng, hỗ trợ · Trả NCC · Đã thanh toán · Công nợ còn lại. */
const oSo = (dong: Locator) => dong.locator("td:not(:first-child)")

test("Mua hàng theo ngày: 5 thẻ số, dư nợ chạy từng ngày, dòng Tổng; phiếu chi một dòng dù trả cho hai khoản", async ({ page }) => {
  await dangNhap(page)
  await page.goto(`/bao-cao/mua-hang?${THANG9}`)
  await expect(page.getByRole("heading", { name: "Mua hàng", level: 1 })).toBeVisible()
  await expect(page.getByTestId("bc-kpi-nhap")).toContainText("4,3 tr")
  await expect(page.getByTestId("bc-kpi-nhap")).toContainText("3 phiếu nhập")
  await expect(page.getByTestId("bc-kpi-tra")).toContainText("300.000")
  await expect(page.getByTestId("bc-kpi-tra")).toContainText("1 phiếu trả")
  await expect(page.getByTestId("bc-kpi-tt")).toContainText("2,7 tr")
  await expect(page.getByTestId("bc-kpi-tt")).toContainText("2 lần trả")
  await expect(page.getByTestId("bc-kpi-ck")).toContainText("100.000")
  await expect(page.getByTestId("bc-kpi-ck")).toContainText("2,3% giá trị nhập")
  await expect(page.getByTestId("bc-kpi-no")).toContainText("1,8 tr")
  await expect(page.getByTestId("bc-kpi-no")).toContainText("Đầu kỳ 600.000")
  await expect(page.getByTestId("mua-lech-so")).toHaveCount(0)

  const bang = page.getByTestId("bc-bang")
  await expect(bang).toContainText("Theo ngày")
  await expect(bang).toContainText("6 ngày có phát sinh")
  await expect(oSo(bang.getByTestId("bc-dong-tong"))).toHaveText(["600.000", "4.300.000", "100.000", "300.000", "2.700.000", "1.800.000"])
  const ngay = (d: string) => bang.locator("tbody tr").filter({ hasText: d })
  await expect(bang.locator("tbody tr")).toHaveCount(6)
  await expect(oSo(ngay("05/09"))).toHaveText(["600.000", "2.100.000", "100.000", "0", "0", "2.600.000"])
  await expect(oSo(ngay("10/09"))).toHaveText(["2.600.000", "0", "0", "0", "2.500.000", "100.000"])
  // Phiếu nhập kho ghi sổ 14/09 20:00 UTC = 15/09 giờ VN (khoản nợ tạo 16/09 — không theo lúc tạo khoản).
  await expect(oSo(ngay("15/09"))).toHaveText(["100.000", "700.000", "0", "0", "0", "800.000"])
  await expect(oSo(ngay("20/09"))).toHaveText(["800.000", "1.500.000", "0", "0", "0", "2.300.000"])
  await expect(oSo(ngay("25/09"))).toHaveText(["2.300.000", "0", "0", "300.000", "0", "2.000.000"])
  await expect(oSo(ngay("28/09"))).toHaveText(["2.000.000", "0", "0", "0", "200.000", "1.800.000"])

  // Chứng từ: phiếu chi PCNCC-MH1 là MỘT dòng 2.500.000 (trả PN-MH1 + phần trả trước đã dời sang PN-MH2).
  await page.getByTestId("bc-xem-theo").getByRole("button", { name: "Chứng từ" }).click()
  await expect(bang).toContainText("6 chứng từ")
  const ct = bang.locator("tbody tr")
  await expect(ct).toHaveCount(6)
  await expect(ct.filter({ hasText: "PCNCC-MH1" })).toHaveCount(1)
  await expect(ct.filter({ hasText: "PCNCC-MH1" })).toContainText("2.500.000")
  await expect(ct.filter({ hasText: "PN-MH1" })).toContainText("Phiếu nhập · HĐ NCC HD-MH1 · NCC Mua Một")
  await expect(oSo(ct.filter({ hasText: "PN-MH1" }))).toHaveText(["05/09/2026", "2.100.000", "100.000", "—", "—", "2.000.000"])
  await expect(ct.filter({ hasText: "Phiếu nhập kho" })).toContainText("NK-MH1")
  await expect(ct.filter({ hasText: "Trả tiền NCC" })).toContainText("200.000")
  // Tổng của chứng từ: tăng / giảm nợ = 4.300.000 − 100.000 − 300.000 − 2.700.000.
  await expect(bang.getByTestId("bc-dong-tong")).toContainText("1.200.000")
})

test("Đào sâu: ngày → nhà cung cấp → chứng từ → mở phiếu nhập; thẻ Trả NCC ra đúng phiếu trả; thẻ Công nợ → theo NCC", async ({ page }) => {
  await dangNhap(page)
  await page.goto(`/bao-cao/mua-hang?${THANG9}`)
  const bang = page.getByTestId("bc-bang")
  await bang.locator("tbody tr").filter({ hasText: "05/09" }).click()
  await expect(page.getByTestId("bc-duong-dao")).toContainText("05/09")
  // Một ngày, hai NCC đang lọc: NCC Mua Hai chưa có gì tới 05/09 → không có dòng.
  await expect(bang.locator("tbody tr")).toHaveCount(1)
  await expect(oSo(bang.locator("tbody tr").filter({ hasText: "NCC Mua Một" }))).toHaveText(["600.000", "2.100.000", "100.000", "0", "0", "2.600.000"])
  await bang.locator("tbody tr").filter({ hasText: "NCC Mua Một" }).click()
  await expect(page.getByTestId("bc-duong-dao")).toContainText("NCC Mua Một")
  await expect(bang.locator("tbody tr")).toHaveCount(1)
  await bang.locator("tbody tr").filter({ hasText: "PN-MH1" }).click()
  await expect(page).toHaveURL(/\/purchasing\/receipts\/pi-mh1$/)

  await page.goto(`/bao-cao/mua-hang?${THANG9}`)
  await page.getByTestId("bc-kpi-tra").click()
  await expect(page.getByTestId("bc-duong-dao")).toContainText("Trả hàng NCC")
  await expect(bang.locator("tbody tr")).toHaveCount(1)
  await expect(bang.locator("tbody tr")).toContainText("PTNCC-MH1")

  await page.getByTestId("bc-duong-dao").getByRole("button", { name: "Về trạng thái ban đầu" }).click()
  await page.getByTestId("bc-kpi-no").click()
  await expect(bang).toContainText("Theo nhà cung cấp")
  await expect(oSo(bang.locator("tbody tr").filter({ hasText: "NCC Mua Một" }))).toHaveText(["600.000", "3.600.000", "100.000", "300.000", "2.500.000", "1.300.000"])
  await expect(oSo(bang.locator("tbody tr").filter({ hasText: "NCC Mua Hai" }))).toHaveText(["0", "700.000", "0", "0", "200.000", "500.000"])
})

test("đổi kỳ sang Năm nay rồi xem theo Tháng / Năm: dư nợ nối từ tháng 7 sang tháng 9, thưởng dòng của tháng 7 được đọc; Năm giữ trên đường dẫn", async ({ page }) => {
  await dangNhap(page)
  await page.goto(`/bao-cao/mua-hang?${THANG9}`)
  await expect(page.getByTestId("bc-kpi-ck")).toContainText("100.000")
  // Đổi kỳ ngay trên màn (không tải lại trang): sổ nợ dùng lại, thưởng dòng phải đọc theo CỬA SỔ KỲ MỚI — PN-MH0 (15/07)
  // nằm ngoài tháng 9 lẫn kỳ so sánh, đọc theo cửa sổ cũ là mất 40.000.
  await page.getByTestId("bc-nut-ky").first().click()
  await page.getByTestId("bc-chon-ky").getByRole("button", { name: /^Năm nay/ }).click()
  await expect(page.getByTestId("bc-kpi-ck")).toContainText("140.000")
  const bang = page.getByTestId("bc-bang")
  const chon = page.getByTestId("bc-xem-theo")
  await chon.getByRole("button", { name: "Tháng", exact: true }).click()
  await expect(bang).toContainText("Theo tháng")
  await expect(bang.locator("tbody tr")).toHaveCount(2)
  await expect(oSo(bang.locator("tbody tr").filter({ hasText: "Tháng 7" }))).toHaveText(["600.000", "840.000", "40.000", "0", "800.000", "600.000"])
  await expect(oSo(bang.locator("tbody tr").filter({ hasText: "Tháng 9" }))).toHaveText(["600.000", "4.300.000", "100.000", "300.000", "2.700.000", "1.800.000"])

  await chon.getByRole("button", { name: "Năm", exact: true }).click()
  await expect(page).toHaveURL(/hat=year/)
  await expect(bang).toContainText("Theo năm")
  await expect(bang.locator("tbody tr")).toHaveCount(1)
  await expect(oSo(bang.locator("tbody tr").filter({ hasText: "Năm 2026" }))).toHaveText(["600.000", "5.140.000", "140.000", "300.000", "3.500.000", "1.800.000"])
  await page.reload()
  await expect(chon.getByRole("button", { name: "Năm", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(bang.locator("tbody tr").filter({ hasText: "Năm 2026" })).toBeVisible()
})

test("khoản đã tất toán mà tiền trả khác tiền nợ (dữ liệu cũ) → khung vàng báo lệch với Công nợ NCC", async ({ page }) => {
  await api("payables", "POST", [no("pay-mh-cu", M2, 100000, 90000, "2026-09-12T03:00:00Z", { status: "paid", invoice_number: "CN-CU" })])
  await api("payable_payments", "POST", [{ id: "pp-mh-cu", payable_id: "pay-mh-cu", amount: 90000, method: "cash", paid_at: "2026-09-12T04:00:00Z", supplier_payment_id: null }])
  try {
    await dangNhap(page)
    await page.goto(`/bao-cao/mua-hang?${THANG9}`)
    await expect(page.getByTestId("mua-lech-so")).toContainText("lệch 10.000")
    // Lọc riêng NCC Mua Một (không có khoản lệch) → không báo.
    await page.goto(`/bao-cao/mua-hang?ky=custom&ca=2026-09-01&cb=2026-09-30&l_ncc=${M1}`)
    await expect(page.getByTestId("bc-kpi-no")).toContainText("1,3 tr")
    await expect(page.getByTestId("mua-lech-so")).toHaveCount(0)
  } finally {
    await api("payable_payments?id=eq.pp-mh-cu", "DELETE")
    await api("payables?id=eq.pay-mh-cu", "DELETE")
  }
})

test("thủ kho không vào được Mua hàng (ô quyền Báo cáo nhà cung cấp)", async ({ page }) => {
  await dangNhap(page)
  await doiVai("warehouse")
  try {
    await page.goto(`/bao-cao/mua-hang?${THANG9}`)
    await expect(page).toHaveURL(/\/home$/)
  } finally {
    await doiVai("owner")
  }
})

test("điện thoại: thẻ từng ngày ghi số phát sinh khác 0 + công nợ còn lại (ngày chỉ thanh toán vẫn thấy tiền trả); không tràn ngang", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await dangNhap(page)
  await page.goto(`/bao-cao/mua-hang?${THANG9}`)
  await expect(page.getByTestId("bc-kpi-no")).toContainText("1,8 tr")
  const the = (d: string) => page.getByTestId("bc-bang").getByRole("button").filter({ hasText: d })
  await expect(the("10/09")).toContainText("Đã thanh toán 2.500.000 · Công nợ còn lại 100.000")
  await expect(the("10/09")).not.toContainText("Trả NCC 0")
  await expect(the("05/09")).toContainText("Thưởng, hỗ trợ 100.000 · Công nợ còn lại 2.600.000")
  const tran = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(tran).toBeLessThanOrEqual(0)

  await page.getByTestId("bc-xem-theo").getByRole("button", { name: "Nhà cung cấp" }).click()
  await expect(page.getByTestId("bc-bang").getByRole("button").filter({ hasText: "NCC Mua Hai" })).toContainText("Đầu kỳ 0 · Nhập hàng 700.000 · Đã thanh toán 200.000")
  await page.getByTestId("bc-xem-theo").getByRole("button", { name: "Chứng từ" }).click()
  await expect(page.getByTestId("bc-bang").getByRole("button").filter({ hasText: "PTNCC-MH1" })).toContainText("25/09/2026 · Trả NCC 300.000")
})
