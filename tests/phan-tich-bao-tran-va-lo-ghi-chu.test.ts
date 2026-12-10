import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

/**
 * HAI LỖI SỬA 03/10/2026.
 *
 * 1. Sáu màn Phân tích gọi `fetchRevenueInvoices` / `fetchReturnsRows` (bản trả mảng
 *    trần, chạm trần 20.000 dòng chỉ `console.warn`) và `setTruncated` chỉ soi danh
 *    mục — số THIẾU vẽ như số đủ, dải "Số liệu chưa đầy đủ" không bao giờ hiện. Nay
 *    gọi bản `…Du` và đưa MỌI cờ (hóa đơn, phiếu trả, giá vốn của cả hai kỳ) vào
 *    `setTruncated`.
 * 2. (Đã bỏ 10/12/2026) `fetchReturnCosts` khớp phiếu nhập theo câu ghi chú — giá vốn nay = giá nhập (chủ nhà: "lấy luôn
 *    giá bán - giá nhập"), không đọc phiếu nhập lại kho nữa; cờ chạm trần của bảng giá nhập (`giaNhap.truncated`) thay chỗ
 *    cờ giá vốn của hai kỳ.
 */

const ROOT = resolve(__dirname, "..")
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf-8")
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
/** Lời gọi bắt đầu ở `i` tới ĐÚNG dấu `)` đóng nó (viết một dòng hay nhiều dòng đều được). */
const loiGoi = (S: string, i: number) => {
  let sau = 0
  for (let j = S.indexOf("(", i); j < S.length; j++) {
    if (S[j] === "(") sau++
    else if (S[j] === ")" && --sau === 0) return S.slice(i, j + 1)
  }
  return S.slice(i)
}

const A = "src/app/(dashboard)/analytics"
const MAN: Array<[string, string[]]> = [
  ["business/overview", ["giaNhap.truncated"]],
  ["business/cost-profit", ["tranDanhMuc"]],
  ["customers/overview", []],
  ["customers/categories", []],
  ["products/overview", []],
  ["products/categories", []],
]

describe("màn Phân tích: chạm trần thì NÓI RA", () => {
  it.each(MAN)("%s", (ten, them) => {
    const S = code(read(`${A}/${ten}/page.tsx`))
    expect(S).not.toMatch(/\bfetch(RevenueInvoices|ReturnsRows|ReturnsValue|AllOrders)\(/)
    expect(S).toContain("fetchRevenueInvoicesDu(supabase, orgId, range)")
    expect(S).toContain("fetchRevenueInvoicesDu(supabase, orgId, prev)")
    expect(S).toContain("fetchReturnsRowsDu(supabase, orgId, range)")
    expect(S).toContain("fetchReturnsRowsDu(supabase, orgId, prev)")
    /* Đường một lượt (chủ nhà 03/11/2026: "chuyển nốt các báo cáo cũ đi em") đứng TRƯỚC đường đọc từng bảng: cờ chạm trần
       của đường đọc từng bảng nằm ở `setTruncated(` CUỐI, hoặc gom vào `tranSoBan = …` rồi `setTruncated(tranSoBan || …)`. */
    const gom = S.match(/(?<!let )tranSoBan =\s*([\s\S]*?)\n\s*\}/)
    const goiCuoi = loiGoi(S, S.lastIndexOf("setTruncated("))
    const khoi = gom ? `${gom[1]}\n${goiCuoi}` : goiCuoi
    if (gom) expect(goiCuoi, `${ten}: tranSoBan phải lên dải cảnh báo`).toMatch(/^setTruncated\(\s*tranSoBan \|\|/)
    for (const co of ["invRes.truncated", "prevInvRes.truncated", "retRes.truncated", "prevRetRes.truncated", ...them]) {
      expect(khoi, `${ten}: setTruncated thiếu ${co}`).toContain(co)
    }
    expect(S).toMatch(/\{truncated && <CanhBaoThieuDong \/>\}/)
  })

  it("business/cost-profit: cờ danh mục gồm cả bảng giá nhập (nguồn giá vốn); một `setTruncated` cho cả hai đường đọc", () => {
    const S = code(read(`${A}/business/cost-profit/page.tsx`))
    expect(S).toContain("const tranDanhMuc = hangRes.truncated || giaNhap.truncated")
    expect(S.match(/setTruncated\(/g)?.length).toBe(1)
  })

  it("bản cũ nuốt cờ đã bỏ khỏi lib", () => {
    const S = code(read("src/lib/analytics/sales.ts"))
    expect(S).not.toMatch(/export async function fetch(RevenueInvoices|ReturnsRows|ReturnsValue|AllOrders)\(/)
  })
})
