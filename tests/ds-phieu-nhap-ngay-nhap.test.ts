import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"

/**
 * Chủ nhà 29/11/2026: "Phiếu nhập hàng NCC , danh sách phiếu tao muốn sắp xếp theo thứ tự ngày nhập chứ ko phải ngày hoàn
 * thành". Danh sách hiện cột "Ngày" = ngày nhập nhưng xếp theo lúc tạo phiếu. Bấm thật: e2e/ds-phieu-nhap-ngay-nhap.spec.ts.
 */
describe("danh sách Phiếu nhập: xếp theo NGÀY NHẬP", () => {
  const s = readFileSync("src/app/(dashboard)/purchasing/receipts/page.tsx", "utf8")

  it("máy chủ xếp: ngày nhập mới trước (thiếu ngày xuống cuối) → cùng ngày phiếu tạo sau trước → id", () => {
    expect(s).toMatch(
      /\.order\("invoice_date", \{ ascending: false, nullsFirst: false \}\)\s*\.order\("created_at", \{ ascending: false \}\)\s*\.order\("id"\)/
    )
  })

  it("cột Ngày của bảng, thẻ điện thoại và phép so khi bấm tiêu đề cột cùng là ngày nhập", () => {
    expect(s).toContain('date: (a, b) => (a.invoice_date ?? "").localeCompare(b.invoice_date ?? "")')
    expect(s).toContain('render: (r) => <DocCellDate date={r.invoice_date ? formatDate(r.invoice_date) : "—"} />')
    expect(s).toContain('meta: [r.invoice_date ? formatDate(r.invoice_date) : null, r.receipt_code || "(chưa cấp mã)"]')
  })
})
