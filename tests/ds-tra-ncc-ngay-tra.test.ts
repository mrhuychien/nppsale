import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"

/**
 * Chủ nhà 29/11/2026: "sửa luôn danh sách trả" — danh sách Trả NCC cùng luật danh sách Phiếu nhập ("sắp xếp theo thứ tự ngày
 * nhập chứ ko phải ngày hoàn thành"). Bấm thật: e2e/ds-tra-ncc-ngay-tra.spec.ts.
 */
describe("danh sách Trả NCC: xếp theo NGÀY TRẢ", () => {
  const s = readFileSync("src/app/(dashboard)/purchase-returns/page.tsx", "utf8")

  it("máy chủ xếp: ngày trả mới trước (thiếu ngày xuống cuối) → cùng ngày phiếu tạo sau trước → id", () => {
    expect(s).toMatch(
      /\.order\("return_date", \{ ascending: false, nullsFirst: false \}\)\s*\.order\("created_at", \{ ascending: false \}\)\s*\.order\("id"\)/
    )
    expect(s).not.toMatch(/\.eq\("org_id", user\.org_id\)\s*\.order\("created_at"/)
  })

  it("cột Ngày, đầu nhóm ngày của thẻ điện thoại và phép so khi bấm tiêu đề cột cùng là ngày trả", () => {
    expect(s).toContain('date: (a, b) => (a.return_date ?? "").localeCompare(b.return_date ?? "")')
    expect(s).toContain("getDate={(r) => r.return_date}")
  })
})
