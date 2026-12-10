/**
 * LỢI NHUẬN THEO NGÀY — Báo cáo › Bán hàng › Lợi nhuận. Chủ nhà 10/12/2026 (gửi Excel tháng 11): "Kiểm tra lại Báo cáo >
 * Bán hàng> Mối quan tâm: Lợi nhuận, cảm giác tính sai bét, hôm lại rất nhiều, hôm lỗ." — rồi cùng ngày chốt luật: "Lợi nhuận ko
 * cần phức tạp vậy, lấy luôn giá bán - giá nhập (trường giá nhập trong sản phẩm hoặc giá trong phiếu nhập gần nhất (nếu có))".
 *
 * Gốc cũ: giá vốn = phiếu XUẤT theo NGÀY GHI SỔ PHIẾU (Sửa HĐ / HĐ lùi ngày dời giá vốn sang hôm khác), cộng cả phiếu xuất trả NCC
 * / xuất kho lẻ; bán vượt tồn để dòng giá 0 (giá chưa ghi). Nay: giá vốn = dòng HĐ × GIÁ NHẬP của đúng đơn vị, vào NGÀY HĐ; hàng
 * trả × giá nhập, vào ngày trừ doanh số — không đọc phiếu kho nữa (luật: `src/lib/analytics/gia-von-nhap.ts`, bài hàm:
 * tests/gia-von-nhap.test.ts). Mig 265 (bình quân trên phần có giá) app không đọc nữa — bài tệp giữ lại vì migration vẫn nằm
 * trong chuỗi. Bấm thật: e2e/loi-nhuan-theo-ngay-hd.spec.ts.
 */
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { congLoiNhuanTheoNgay, giaVonTraCuaPhieu } from "@/lib/analytics/hang-ban-nhan-vien"
import { giaVonBanTheoNgayHd, giaVonTraTheoPhieu, maChuaCoGiaNhap, type DongGiaVon, type HangGiaVon } from "@/lib/analytics/gia-von-nhap"

const ROOT = resolve(__dirname, "..")
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf-8")

type Dong = DongGiaVon & { id: string; invoice_id: string; line_total: number }
const dong = (id: string, hd: string, sp: string, sl: number, tien: number, x: Partial<Dong> = {}): Dong => ({
  id, invoice_id: hd, product_id: sp, unit_name: "gói", conversion_factor: 1, quantity: sl, line_total: tien, is_exchange: false, ...x,
})
const theoHd = (ls: Dong[]) => {
  const m = new Map<string, Dong[]>()
  for (const l of ls) m.set(l.invoice_id, [...(m.get(l.invoice_id) ?? []), l])
  return m
}

describe("tình huống của chủ nhà — HĐ 14/09 xuất kho 15/09, bán vượt tồn, phiếu xuất trả NCC, hàng trả", () => {
  // Bánh: giá nhập 6.000 / gói (phiếu nhập gần nhất), thùng 12; HĐ 14/09 100 gói 1.000.000 (phiếu xuất ghi sổ 15/09); HĐ 15/09 50
  // gói 500.000 (bán vượt tồn — phiếu xuất giá 0); Kẹo chưa có giá nhập lẫn "Giá vốn": HĐ 15/09 5 gói 100.000; 15/09 còn phiếu
  // xuất trả NCC 40 gói Bánh — không phải hàng bán. Phiếu kho KHÔNG còn là đầu vào: ba điều ấy không chạm được lợi nhuận.
  // Phiếu trả (tự sinh, Chờ xử lý — chưa nhập kho) trừ doanh số 16/09: 1 thùng Bánh, 120.000.
  const so = new Map<string, HangGiaVon>([
    ["banh", { base_unit: "gói", units: [{ unit_name: "thùng", conversion: 12 }], gia_nhap: [{ unit_name: "gói", price: 6000 }] }],
    ["keo", { base_unit: "gói" }],
  ])
  const hoaDon = [
    { id: "h1", invoice_date: "2026-09-14", total: 1000000 },
    { id: "h2", invoice_date: "2026-09-15", total: 500000 },
    { id: "h3", invoice_date: "2026-09-15", total: 100000 },
  ]
  const dongTheoHd = theoHd([dong("l1", "h1", "banh", 100, 1000000), dong("l2", "h2", "banh", 50, 500000), dong("l3", "h3", "keo", 5, 100000)])
  const phieuTra = [{ id: "r1", created_at: "2026-09-16", credit_note_amount: 120000 }]
  const dongTra = [{ return_id: "r1", product_id: "banh", unit_name: "thùng", quantity: 1, is_exchange: false }]

  it("14/09 lãi 400.000 (40%), 15/09 lãi 300.000 (50%), 16/09 hàng trả −120.000 / giá vốn −72.000 — không còn 100% rồi lỗ", () => {
    const gvTra = giaVonTraTheoPhieu(dongTra, so)
    const ngay = congLoiNhuanTheoNgay({
      hoaDon,
      phieuTra,
      giaVonXuat: giaVonBanTheoNgayHd({ hoaDon, dongTheoHd, so }),
      giaVonTra: phieuTra.map((r) => ({ ngay: r.created_at, giaVon: giaVonTraCuaPhieu(gvTra.get(r.id)) })),
    })
    expect(ngay.map((d) => [d.date, d.revenue, d.cogs, d.profit, d.margin])).toEqual([
      ["2026-09-14", 1000000, 600000, 400000, 40],
      ["2026-09-15", 600000, 300000, 300000, 50],
      ["2026-09-16", -120000, -72000, -48000, 0],
    ])
  })
  it("Kẹo bị báo chưa có giá nhập (lợi nhuận đang tính giá vốn 0)", () => {
    expect(maChuaCoGiaNhap({ hoaDon, dongTheoHd, so })).toEqual([{ sp: "keo", tien: 100000, sl: 5 }])
  })
  it("đang lọc mặt hàng (NCC): chỉ dòng / phần giá vốn trả của mặt hàng qua lọc", () => {
    const qua = (p: string) => p === "keo"
    expect(giaVonBanTheoNgayHd({ hoaDon, dongTheoHd, so, matHangQua: qua }).map((x) => x.giaVon)).toEqual([0, 0, 0])
    expect(giaVonTraCuaPhieu(giaVonTraTheoPhieu(dongTra, so).get("r1"), qua)).toBe(0)
    expect(giaVonTraCuaPhieu(giaVonTraTheoPhieu(dongTra, so).get("r1"), (p) => p === "banh")).toBe(72000)
  })
})

describe("màn Bán hàng › Lợi nhuận — một đường, không còn đọc phiếu kho", () => {
  const PAGE = read("src/app/(dashboard)/reports/sales/page.tsx")
  it("giá vốn theo ngày HĐ × giá nhập, hàng trả theo ngày trừ doanh số; báo mã chưa có giá nhập", () => {
    expect(PAGE).toContain("const giaVonXuat = giaVonBanTheoNgayHd({ hoaDon: filteredInvoices, dongTheoHd, so: soGv, matHangQua: supplierPasses })")
    expect(PAGE).toContain("giaVon: giaVonTraCuaPhieu(giaVonTra.get(r.id), supplierPasses),")
    expect(PAGE).toContain("const giaVonTra = useMemo(() => giaVonTraTheoPhieu(returnLines, soGv), [returnLines, soGv])")
    expect(PAGE).toContain("return maChuaCoGiaNhap({")
    expect(PAGE).not.toMatch(/fetchStockEntryLines|giaVonBinhQuanCoSo|fetchCogsForRange|stock_entr/)
  })
})

describe("mig 265 — tệp (app không đọc sl_gia nữa; migration vẫn nằm trong chuỗi)", () => {
  const MIG = read("supabase/migrations/265_gia_von_binh_quan_phan_co_gia.sql")
  /** Cột sl_gia sau khi gộp khoảng trắng: CÙNG biểu thức SL cơ sở với `sl`, chỉ lọc dòng chưa có giá. */
  const LOC =
    "COALESCE(sum(CASE WHEN l.qty_in_base_uom IS NOT NULL THEN abs(l.qty_in_base_uom) ELSE abs(COALESCE(l.quantity, 0)) * " +
    "CASE WHEN l.conversion_factor_snapshot > 0 THEN l.conversion_factor_snapshot ELSE 1 END END) " +
    "FILTER (WHERE NOT (l.batch_id IS NULL AND COALESCE(l.unit_cost, 0) = 0)), 0) AS sl_gia"
  /** Thân `$fn$ … $fn$` của bao_cao_so_ban; bỏ chú thích + gộp khoảng trắng. */
  const than = (sql: string) => {
    const dau = sql.indexOf("CREATE OR REPLACE FUNCTION public.bao_cao_so_ban(p_tu date, p_den date)")
    expect(dau).toBeGreaterThanOrEqual(0)
    const mo = sql.indexOf("$fn$", dau) + 4
    return sql.slice(mo, sql.indexOf("$fn$", mo)).replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim()
  }
  it("VÌ SAO trích lời chủ nhà; STABLE SECURITY INVOKER + jit = off; REVOKE anon; NOTIFY + câu tóm tắt; thẻ dollar ASCII", () => {
    expect(MIG).toContain('VÌ SAO — chủ nhà 10/12/2026 (gửi Excel Báo cáo › Bán hàng › Lợi nhuận tháng 11): "Kiểm tra lại Báo cáo > Bán hàng> Mối')
    expect(MIG).toContain("LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public SET jit = off AS $fn$")
    expect(MIG).not.toMatch(/SECURITY DEFINER\s*(SET|AS|$)/m)
    expect(MIG).toContain("REVOKE ALL ON FUNCTION public.bao_cao_so_ban(date, date) FROM PUBLIC, anon;")
    expect(MIG).toContain("GRANT EXECUTE ON FUNCTION public.bao_cao_so_ban(date, date) TO authenticated;")
    expect(MIG).toContain("NOTIFY pgrst, 'reload schema';")
    expect(MIG.slice(MIG.lastIndexOf("NOTIFY pgrst, 'reload schema';"))).toMatch(/\nSELECT /)
    for (const the of MIG.match(/\$[^$\s]*\$/g) ?? []) expect(the).toMatch(/^\$[a-z]*\$$/)
  })
  it("thân = mig 256 + ĐÚNG phần sl_gia (app cũ ở production đọc gv / gv_tra như cũ)", () => {
    const moi = than(MIG)
    expect(moi).toContain(LOC)
    expect(moi).toContain("'tien', g.tien, 'sl_gia', g.sl_gia)")
    expect(moi.replace(`, ${LOC}`, "").replace(", 'sl_gia', g.sl_gia", "")).toBe(than(read("supabase/migrations/256_bao_cao_doc_nhanh.sql")))
  })
  it("khám sổ dòng 104: không còn cần (OK cả khi chưa chạy), chỉ soát SECURITY INVOKER; schema gộp có bản 265", () => {
    const kham = read("scripts/sql/kham-so-that.sql")
    const d104 = kham.slice(kham.indexOf("SELECT 104, "), kham.indexOf("UNION ALL", kham.indexOf("SELECT 104, ")))
    expect(d104).toContain("'Mig 265 (Giá vốn bình quân trên phần có giá — không còn cần từ mig 266)'")
    expect(d104).not.toContain("CHƯA — chạy migration 265")
    expect(d104).toContain("LỆCH — bao_cao_so_ban thành SECURITY DEFINER")
    const gop = read("supabase/schema_full.sql")
    expect(gop).toContain("-- # 265_gia_von_binh_quan_phan_co_gia.sql")
    expect(gop.replace(/\s+/g, " ")).toContain(LOC)
  })
})

const KET_NOI = ["-h", process.env.PG_THU_HOST || "/tmp/pgtest", "-p", process.env.PG_THU_PORT || "55432", "-U", "postgres",
  "-d", process.env.PG_THU_DB || "npp_tong"]
/** CHỈ bỏ qua khi máy không có Postgres thử — bộ thử ném lỗi (migration hỏng) phải ĐỎ, không lặng lẽ bỏ qua. */
function coPgThu(): boolean {
  try {
    execFileSync("psql", [...KET_NOI, "-At", "-c", "select 1"], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 20000 })
    return true
  } catch {
    return false
  }
}
function chayBoThu(tep: string): { ok: boolean; out: string } {
  try {
    const out = execFileSync("psql", [...KET_NOI, "-q", "-At", "-f", resolve(ROOT, tep)], {
      encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 300000,
      env: { ...process.env, PGOPTIONS: "-c session_preload_libraries=safeupdate" },
    })
    return { ok: true, out }
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string; message?: string }
    return { ok: false, out: `${x.stdout ?? ""}\n${x.stderr ?? x.message ?? ""}` }
  }
}
const PG_THU = coPgThu()
const BO_THU = PG_THU ? chayBoThu("scripts/sql/thu-265-gia-von-binh-quan-co-gia.sql") : null
describe.skipIf(!PG_THU)("mig 265 trên Postgres thử", () => {
  it("10/10 dòng đạt (post_stock_export thật: lấy đủ / thiếu một phần / không lô nào / lô giá 0; sl_gia; các phần khác y hệt 256)", () => {
    expect(BO_THU!.ok, `bộ thử chạy hỏng (migration ném lỗi?):\n${BO_THU!.out}`).toBe(true)
    const dong = BO_THU!.out.trim().split("\n")
    expect(dong.at(-1), BO_THU!.out).toBe("10|10|0")
  })
})
