/**
 * Câu khám lợi nhuận theo ngày — chủ nhà 10/12/2026 (Excel Báo cáo › Bán hàng › Lợi nhuận tháng 11): "cảm giác tính sai bét, hôm
 * lại rất nhiều, hôm lỗ". Chủ nhà dán vào SQL Editor của Supabase rồi gửi lại bảng — nên câu phải MỘT câu (SQL Editor chỉ hiện
 * kết quả câu cuối) và CHỈ ĐỌC. Bộ thử SQL: scripts/sql/thu-kham-loi-nhuan-ngay.sql (một giao dịch, ROLLBACK) — chạy trên Postgres
 * thử nếu có.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"

const ROOT = resolve(__dirname, "..")
const SQL = readFileSync(resolve(ROOT, "supabase/diagnostics/kham_loi_nhuan_ngay.sql"), "utf-8")

/** Bỏ chú thích `--`; `giuChuoi` = false thì bỏ cả nội dung chuỗi '…' (giữ dấu nháy) — còn lại là phần câu lệnh thật. */
function boChuThichVaChuoi(src: string, giuChuoi = false): string {
  let ra = ""
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === "-" && src[i + 1] === "-") {
      while (i < src.length && src[i] !== "\n") i++
      continue
    }
    if (c === "'") {
      const dau = i
      i++
      while (i < src.length) {
        if (src[i] === "'" && src[i + 1] === "'") i += 2
        else if (src[i] === "'") break
        else i++
      }
      i++
      ra += giuChuoi ? src.slice(dau, i) : "''"
      continue
    }
    ra += c
    i++
  }
  return ra
}
const LENH = boChuThichVaChuoi(SQL)
/** Câu lệnh (giữ chuỗi), bỏ chú thích, gộp khoảng trắng — để ghim đúng luật. */
const GON = boChuThichVaChuoi(SQL, true).replace(/\s+/g, " ")

describe("kham_loi_nhuan_ngay.sql — một câu, chỉ đọc", () => {
  it("đúng MỘT câu: một dấu chấm phẩy, ở cuối", () => {
    expect(LENH.split(";").length - 1).toBe(1)
    expect(LENH.trimEnd().endsWith(";")).toBe(true)
  })

  it("chỉ đọc: không có lệnh ghi / đổi cấu trúc / đổi cài đặt", () => {
    expect(LENH).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|SET|RESET)\b/i)
    expect(LENH).toMatch(/^\s*WITH\b/)
  })

  it("đủ 8 phần, xếp theo SỐ phần", () => {
    for (const p of [
      "0. CÀI ĐẶT",
      "1. TỔNG KỲ",
      "2. THEO NGÀY",
      "3. HĐ XUẤT KHO KHÁC NGÀY HĐ",
      "4. BÁN VƯỢT TỒN CHƯA GIÁ",
      "5. LẤY TỪ LÔ GIÁ 0",
      "6. PHIẾU NHẬP HOÀN THÀNH MUỘN",
      "7. PHIẾU XUẤT KHÔNG PHẢI BÁN",
    ]) {
      expect(SQL).toContain(`'${p}'::text AS phan`)
    }
    expect(SQL).toContain("ORDER BY split_part(phan, '.', 1)::int, hang;")
  })

  it("cách cũ = đúng tập phiếu xuất của fetchCogsForRange / bao_cao_so_ban (mig 228: bỏ phiếu đảo + phiếu của HĐ huỷ)", () => {
    expect(GON).toContain("CASE WHEN coalesce(e.notes, '') LIKE 'Đảo phiếu trả %' THEN 'dao' WHEN hx.co_huy THEN 'hd_huy'")
    expect(GON).toContain("WHERE x.loai NOT IN ('dao', 'hd_huy')")
    expect(GON).toContain("e.org_id = org.org_id AND e.type = 'export' AND e.status = 'posted'")
  })

  it("cách mới = luật mig 265 (bình quân trên phần CÓ giá) × dòng HĐ không gồm hàng đổi, theo NGÀY HĐ", () => {
    expect(GON).toContain("coalesce(sum(sl) FILTER (WHERE NOT (batch_id IS NULL AND gia = 0)), 0) AS sl_gia")
    expect(GON).toContain("CASE WHEN b.sl_gia > 0 THEN b.tien / b.sl_gia ELSE 0 END AS bq_moi")
    expect(GON).toContain("WHERE coalesce(l.is_exchange, false) = false")
    expect(GON).toContain("SELECT h.id AS invoice_id, h.invoice_date AS ngay")
  })
})

const KET_NOI = ["-h", process.env.PG_THU_HOST || "/tmp/pgtest", "-p", process.env.PG_THU_PORT || "55432", "-U", "postgres",
  "-d", process.env.PG_THU_DB || "npp_tong"]
function coPgThu(): boolean {
  try {
    execFileSync("psql", [...KET_NOI, "-At", "-c", "SELECT to_regclass('public.sales_invoices') IS NOT NULL"], { stdio: ["ignore", "pipe", "pipe"], timeout: 20000 })
    return true
  } catch {
    return false
  }
}

describe.skipIf(!coPgThu())("kham_loi_nhuan_ngay.sql trên Postgres thử", () => {
  it("ra đúng tổng kỳ, từng ngày cũ / mới và từng nguồn lệch", () => {
    const ra = execFileSync("psql", [...KET_NOI, "-q", "-At", "-F", " | ", "-f", resolve(ROOT, "scripts/sql/thu-kham-loi-nhuan-ngay.sql")], {
      encoding: "utf-8", timeout: 60000,
    })
    const dong = ra.split("\n").filter((l) => /^\d\. /.test(l))
    expect(dong).toEqual([
      "0. CÀI ĐẶT | 1 | NPP thử khám LN · ĐANG BẬT \"Cho phép bán vượt tồn kho\" | 01/11/2026–30/11/2026 | 5 | 10 | 2 |  | phiếu xuất theo loại: ban 5 · dao 1 · hd_huy 1 · tra_ncc 1 · xuat_le 2",
      "1. TỔNG KỲ | 1 | cả kỳ |  | 1896000 | 912000 | 960000 | 340000 | biên cũ 51.9% · biên mới 49.4% · giá vốn cũ gồm: xuất bán 672000, xuất trả NCC 240000, xuất lẻ/khác 12000 · giá vốn hàng trả nhập lại 12000",
      "2. THEO NGÀY | 1 |  | 14/11/2026 | 1000000 | 0 | 600000 | 400000 | LN cũ 1000000 (100.0%) · LN mới 400000 (40.0%)",
      "2. THEO NGÀY | 2 |  | 15/11/2026 | 600000 | 840000 | 300000 | 300000 | LN cũ -240000 (-40.0%) · LN mới 300000 (50.0%) · xuất trả NCC 240000",
      "2. THEO NGÀY | 3 |  | 20/11/2026 | 296000 | 60000 | 60000 | 236000 | LN cũ 236000 (79.7%) · LN mới 236000 (79.7%)",
      "2. THEO NGÀY | 4 |  | 21/11/2026 | 0 | 12000 | 0 | 0 | LN cũ -12000 · LN mới 0 · xuất lẻ/khác 12000",
      "3. HĐ XUẤT KHO KHÁC NGÀY HĐ | 0 | tổng: 1 HĐ |  | 1000000 | 600000 |  | 1 | cách cũ ghi giá vốn của các HĐ này vào ngày xuất kho, không phải ngày HĐ; so_4 = số HĐ là tờ sửa lại",
      "3. HĐ XUẤT KHO KHÁC NGÀY HĐ | 1 | HD-LN-1 | 14/11/2026 → xuất 15/11/2026 | 1000000 | 600000 | 1 | 1 | ",
      "4. BÁN VƯỢT TỒN CHƯA GIÁ | 0 | tổng: 2 mã, 2 dòng |  | 55 |  |  | 340000 | dòng phiếu xuất không lấy được lô nào (lô trống, giá 0) — giá vốn chưa từng được ghi; ước = SL × bình quân mới (không có thì giá lô gần nhất)",
      "4. BÁN VƯỢT TỒN CHƯA GIÁ | 1 | KLN-BANH · Bánh khám |  | 50 | 4529.41 | 6000.00 | 300000 | 1 dòng · tổng SL xuất 204 gói",
      "4. BÁN VƯỢT TỒN CHƯA GIÁ | 2 | KLN-KEO · Kẹo khám |  | 5 | 0.00 | 0.00 | 40000 | 1 dòng · tổng SL xuất 5 gói · CHƯA CÓ GIÁ VỐN TRONG KỲ",
      "5. LẤY TỪ LÔ GIÁ 0 | 0 | tổng: 1 mã |  | 11 | 2 |  |  | lô nhập giá 0 (hàng tặng / phiếu nhập thiếu giá) — giá vốn ghi là 0, vẫn tính vào bình quân",
      "5. LẤY TỪ LÔ GIÁ 0 | 1 | KLN-SUA · Sữa khám |  | 11 | 2 |  |  | lô: LO-TANG",
      "6. PHIẾU NHẬP HOÀN THÀNH MUỘN | 0 | tổng: 1 phiếu |  | 3000000 |  |  |  | hoàn thành (nhập kho) sau ngày nhập — hàng bán trước lúc ấy là bán vượt tồn, giá vốn không được ghi lại",
      "6. PHIẾU NHẬP HOÀN THÀNH MUỘN | 1 | PN-LN-1 · Cty Bánh Kẹo | 12/11/2026 → xong 28/11/2026 | 3000000 | 16 |  |  | ",
      "7. PHIẾU XUẤT KHÔNG PHẢI BÁN | 0 | tổng: 3 phiếu |  | 252000 | 43 |  |  | xuất trả NCC 240000 · xuất lẻ 12000 · khác 0",
      "7. PHIẾU XUẤT KHÔNG PHẢI BÁN | 1 | XK-LN-6 | 15/11/2026 | 240000 | 40 |  |  | tra_ncc · Xuất kho trả NCC — phiếu PTNCC-1 (kho: sale)",
      "7. PHIẾU XUẤT KHÔNG PHẢI BÁN | 2 | XK-LN-7 | 21/11/2026 | 12000 | 2 |  |  | xuat_le · Hàng vỡ",
      "7. PHIẾU XUẤT KHÔNG PHẢI BÁN | 3 | XK-LN-10 | 01/11/2026 | 0 | 1 |  |  | xuat_le · Hàng mẫu",
    ])
    expect(ra).toContain("=== XONG")
  })
})
