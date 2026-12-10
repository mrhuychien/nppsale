/**
 * LỢI NHUẬN THEO NGÀY — Báo cáo › Bán hàng › Lợi nhuận. Chủ nhà 10/12/2026 (gửi Excel tháng 11): "Kiểm tra lại Báo cáo >
 * Bán hàng> Mối quan tâm: Lợi nhuận, cảm giác tính sai bét, hôm lại rất nhiều, hôm lỗ."
 * Hai gốc:
 *  A. Bản cũ (không lọc) lấy giá vốn = phiếu XUẤT theo NGÀY GHI SỔ PHIẾU, doanh thu theo NGÀY HĐ (Sửa HĐ giữ ngày tờ cũ, HĐ lùi
 *     ngày) — và cộng cả phiếu xuất trả NCC / xuất kho hỏng-biếu. Nay: dòng HĐ × giá vốn bình quân của kỳ, theo ngày HĐ.
 *  B. Bán vượt tồn: phần không lấy được lô nào nằm trên phiếu xuất với lô null + giá 0 — giá CHƯA GHI, không phải giá 0. Giá vốn
 *     bình quân cộng SL ấy vào mẫu → tụt (lãi phồng). Nay bình quân trên phần CÓ giá (mig 265 `sl_gia`, `dongXuatChuaCoGia`).
 * SQL thật: scripts/sql/thu-265-gia-von-binh-quan-co-gia.sql · bấm thật: e2e/loi-nhuan-theo-ngay-hd.spec.ts.
 */
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { giaVonXuatTheoNgayHd, maThieuGiaVonKy } from "@/lib/analytics/loi-nhuan-ngay"
import { dongXuatChuaCoGia, giaVonBinhQuanCoSo, type InvoiceLineRow } from "@/lib/analytics/sales"
import { congLoiNhuanTheoNgay } from "@/lib/analytics/hang-ban-nhan-vien"
import { tuMotLuot } from "@/lib/bao-cao/nap-ban-hang"
import type { SanPhamQuyDoi } from "@/lib/analytics/units"

const ROOT = resolve(__dirname, "..")
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf-8")

const dong = (id: string, hd: string, sp: string, sl: number, tien: number, x: Partial<InvoiceLineRow> = {}): InvoiceLineRow => ({
  id, invoice_id: hd, product_id: sp, unit_name: "gói", conversion_factor: 1, quantity: sl, unit_price: sl ? tien / sl : 0,
  line_total: tien, is_exchange: false, ...x,
})
const SP = new Map<string, SanPhamQuyDoi>([
  ["banh", { base_unit: "gói", units: [{ unit_name: "thùng", conversion: 12 }] }],
  ["keo", { base_unit: "gói" }],
  ["sua", { base_unit: "hộp" }],
])
const theoHd = (ls: InvoiceLineRow[]) => {
  const m = new Map<string, InvoiceLineRow[]>()
  for (const l of ls) m.set(l.invoice_id, [...(m.get(l.invoice_id) ?? []), l])
  return m
}

describe("dongXuatChuaCoGia — dòng bán vượt tồn chưa có giá (cùng luật sl_gia của mig 265)", () => {
  it("không lô + giá 0 → chưa có giá; có lô (kể cả lô giá 0) hoặc có giá → giá đã ghi", () => {
    expect(dongXuatChuaCoGia({ batch_id: null, unit_cost: 0 })).toBe(true)
    expect(dongXuatChuaCoGia({ batch_id: undefined, unit_cost: null })).toBe(true)
    expect(dongXuatChuaCoGia({ batch_id: null, unit_cost: 3000 })).toBe(false)
    expect(dongXuatChuaCoGia({ batch_id: "lo-0", unit_cost: 0 })).toBe(false)
    expect(dongXuatChuaCoGia({ batch_id: "lo-1", unit_cost: 15000 })).toBe(false)
  })
})

describe("giaVonBinhQuanCoSo — bình quân trên phần CÓ giá", () => {
  const kho = (sp: string, sl: number, gia: number, lo: string | null, x: Record<string, unknown> = {}) =>
    ({ product_id: sp, quantity: sl, qty_in_base_uom: sl, conversion_factor_snapshot: 1, unit_cost: gia, batch_id: lo, ...x })
  it("dòng chưa giá không vào tử lẫn mẫu: (4 + 10) × 15.000 / 14 = 15.000 — không phải 210.000 / 43", () => {
    const m = giaVonBinhQuanCoSo([
      kho("sua", 4, 15000, "lo"), kho("sua", 10, 15000, "lo"), kho("sua", 5, 0, null), kho("sua", 24, 0, null, { quantity: 2, conversion_factor_snapshot: 12 }),
    ])
    expect(m.get("sua")).toBe(15000)
  })
  it("mặt hàng chỉ có dòng chưa giá vẫn có mặt, giá 0 (nơi gọi báo \"chưa có giá vốn\"); dòng không lô có giá / lô giá 0 vẫn tính", () => {
    const m = giaVonBinhQuanCoSo([
      kho("keo", 7, 0, null),
      kho("banh", 6, 0, "lo-tang"), kho("banh", 6, 4000, "lo"),
      kho("sua", 5, 3000, null),
    ])
    expect(m.has("keo")).toBe(true)
    expect(m.get("keo")).toBe(0)
    expect(m.get("banh")).toBe(2000)
    expect(m.get("sua")).toBe(3000)
  })
})

describe("tuMotLuot — bình quân = tiền / sl_gia (mig 265); sổ chưa chạy 265 thì tiền / sl", () => {
  const mot = (gv: unknown[]) => tuMotLuot({ hd: [], dong_hd: [], tra: [], dong_tra: [], gv, gv_tra: [] } as never)
  it("có sl_gia → chia sl_gia; sl_gia = 0 → 0 (KHÔNG lùi về sl); không có / null → chia sl như cũ", () => {
    const x = mot([
      { product_id: "sua", sl: 43, tien: 210000, sl_gia: 14 },
      { product_id: "keo", sl: 7, tien: 0, sl_gia: 0 },
      { product_id: "banh", sl: 10, tien: 50000 },
      { product_id: "mi", sl: 8, tien: 40000, sl_gia: null },
    ])
    expect(x.giaVonCoSo.get("sua")).toBe(15000)
    expect(x.giaVonCoSo.get("keo")).toBe(0)
    expect(x.giaVonCoSo.get("banh")).toBe(5000)
    expect(x.giaVonCoSo.get("mi")).toBe(5000)
    // Giá vốn xuất cả kỳ (màn Tài chính) không đổi: Σ tiền.
    expect(x.giaVonXuat).toBe(300000)
  })
})

describe("giaVonXuatTheoNgayHd — giá vốn ghi vào NGÀY HOÁ ĐƠN", () => {
  const hd = [{ id: "h1", invoice_date: "2026-09-14" }, { id: "h2", invoice_date: "2026-09-15T00:00:00" }]
  const ls = theoHd([
    dong("l1", "h1", "banh", 2, 200000, { unit_name: "thùng", conversion_factor: 12 }),
    dong("l2", "h1", "banh", 1, 0, { is_exchange: true }),
    dong("l3", "h2", "keo", 5, 100000),
    dong("l4", "h2", "sua", 3, 90000),
  ])
  const gia = new Map([["banh", 6000], ["sua", 20000]])
  it("SL cơ sở (2 thùng × 12) × bình quân; bỏ hàng đổi; mặt hàng chưa có giá tính 0", () => {
    expect(giaVonXuatTheoNgayHd({ hoaDon: hd, dongTheoHd: ls, giaVonCoSo: gia, sanPham: SP })).toEqual([
      { ngay: "2026-09-14", giaVon: 144000 },
      { ngay: "2026-09-15", giaVon: 60000 },
    ])
  })
  it("đang lọc mặt hàng: chỉ dòng qua lọc", () => {
    expect(giaVonXuatTheoNgayHd({ hoaDon: hd, dongTheoHd: ls, giaVonCoSo: gia, sanPham: SP, matHangQua: (p) => p === "sua" }))
      .toEqual([{ ngay: "2026-09-14", giaVon: 0 }, { ngay: "2026-09-15", giaVon: 60000 }])
  })
})

describe("maThieuGiaVonKy — mã bán trong kỳ chưa có giá vốn", () => {
  it("tiền = phần tiền GỐC của tờ chia theo line_total (một lần mỗi mặt hàng mỗi tờ); SL cơ sở; bỏ hàng đổi; DT lớn trước", () => {
    const hd = [{ id: "h1", total: 1100000 }, { id: "h2", total: 50000 }]
    const ls = theoHd([
      dong("a", "h1", "sua", 10, 600000),
      dong("b", "h1", "keo", 3, 300000),
      dong("c", "h1", "keo", 1, 100000),
      dong("d", "h1", "keo", 9, 0, { is_exchange: true }),
      dong("e", "h2", "banh", 1, 50000, { unit_name: "thùng", conversion_factor: 12 }),
    ])
    const r = maThieuGiaVonKy({ hoaDon: hd, dongTheoHd: ls, giaVonCoSo: new Map([["sua", 15000]]), sanPham: SP })
    expect(r).toEqual([
      { sp: "keo", tien: 440000, sl: 4 },
      { sp: "banh", tien: 50000, sl: 12 },
    ])
  })
  it("đang lọc: chỉ mặt hàng qua lọc; bình quân > 0 thì không báo", () => {
    const hd = [{ id: "h1", total: 100000 }]
    const ls = theoHd([dong("a", "h1", "sua", 1, 50000), dong("b", "h1", "keo", 1, 50000)])
    expect(maThieuGiaVonKy({ hoaDon: hd, dongTheoHd: ls, giaVonCoSo: new Map(), sanPham: SP, matHangQua: (p) => p === "sua" }))
      .toEqual([{ sp: "sua", tien: 50000, sl: 1 }])
    expect(maThieuGiaVonKy({ hoaDon: hd, dongTheoHd: ls, giaVonCoSo: new Map([["sua", 1], ["keo", 1]]), sanPham: SP })).toEqual([])
  })
})

describe("tình huống của chủ nhà — HĐ 14/09 xuất kho 15/09, bán vượt tồn, phiếu xuất trả NCC", () => {
  // Bánh: HĐ 14/09 100 gói 1.000.000 (phiếu xuất ghi sổ 15/09, lô 6.000); HĐ 15/09 50 gói 500.000 bán vượt tồn (không lô, giá 0);
  // Kẹo: HĐ 15/09 5 gói 100.000 bán vượt tồn; phiếu xuất trả NCC 15/09 40 gói Bánh × 6.000.
  const hoaDon = [
    { id: "h1", invoice_date: "2026-09-14", total: 1000000 },
    { id: "h2", invoice_date: "2026-09-15", total: 500000 },
    { id: "h3", invoice_date: "2026-09-15", total: 100000 },
  ]
  const ls = theoHd([dong("l1", "h1", "banh", 100, 1000000), dong("l2", "h2", "banh", 50, 500000), dong("l3", "h3", "keo", 5, 100000)])
  const kho = [
    { product_id: "banh", quantity: 100, qty_in_base_uom: 100, conversion_factor_snapshot: 1, unit_cost: 6000, batch_id: "lo" },
    { product_id: "banh", quantity: 50, qty_in_base_uom: 50, conversion_factor_snapshot: 1, unit_cost: 0, batch_id: null },
    { product_id: "keo", quantity: 5, qty_in_base_uom: 5, conversion_factor_snapshot: 1, unit_cost: 0, batch_id: null },
    { product_id: "banh", quantity: 40, qty_in_base_uom: 40, conversion_factor_snapshot: 1, unit_cost: 6000, batch_id: "lo" },
  ]
  it("mới: 14/09 lãi 400.000 (40%), 15/09 lãi 300.000 (50%) — không còn 100% rồi lỗ −240.000; Kẹo bị báo chưa có giá vốn", () => {
    const gia = giaVonBinhQuanCoSo(kho)
    expect(gia.get("banh")).toBe(6000)
    const ngay = congLoiNhuanTheoNgay({
      hoaDon: hoaDon.map((h) => ({ invoice_date: h.invoice_date, total: h.total })),
      phieuTra: [],
      giaVonXuat: giaVonXuatTheoNgayHd({ hoaDon, dongTheoHd: ls, giaVonCoSo: gia, sanPham: SP }),
      giaVonTra: [],
    })
    expect(ngay.map((d) => [d.date, d.revenue, d.cogs, d.profit, d.margin])).toEqual([
      ["2026-09-14", 1000000, 600000, 400000, 40],
      ["2026-09-15", 600000, 300000, 300000, 50],
    ])
    expect(maThieuGiaVonKy({ hoaDon, dongTheoHd: ls, giaVonCoSo: gia, sanPham: SP })).toEqual([{ sp: "keo", tien: 100000, sl: 5 }])
  })
})

describe("tệp nguồn — một luật cho đường một lượt, đường đọc từng bảng, sổ giả e2e", () => {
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
  it("mig 265: VÌ SAO trích lời chủ nhà; STABLE SECURITY INVOKER + jit = off; REVOKE anon; NOTIFY + câu tóm tắt; thẻ dollar ASCII", () => {
    expect(MIG).toContain('VÌ SAO — chủ nhà 10/12/2026 (gửi Excel Báo cáo › Bán hàng › Lợi nhuận tháng 11): "Kiểm tra lại Báo cáo > Bán hàng> Mối')
    expect(MIG).toContain("LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public SET jit = off AS $fn$")
    expect(MIG).not.toMatch(/SECURITY DEFINER\s*(SET|AS|$)/m)
    expect(MIG).toContain("REVOKE ALL ON FUNCTION public.bao_cao_so_ban(date, date) FROM PUBLIC, anon;")
    expect(MIG).toContain("GRANT EXECUTE ON FUNCTION public.bao_cao_so_ban(date, date) TO authenticated;")
    expect(MIG).toContain("NOTIFY pgrst, 'reload schema';")
    expect(MIG.slice(MIG.lastIndexOf("NOTIFY pgrst, 'reload schema';"))).toMatch(/\nSELECT /)
    for (const the of MIG.match(/\$[^$\s]*\$/g) ?? []) expect(the).toMatch(/^\$[a-z]*\$$/)
  })
  it("thân = mig 256 + ĐÚNG phần sl_gia (không đổi phần nào khác app đọc)", () => {
    const moi = than(MIG)
    expect(moi).toContain(LOC)
    expect(moi).toContain("'tien', g.tien, 'sl_gia', g.sl_gia)")
    expect(moi.replace(`, ${LOC}`, "").replace(", 'sl_gia', g.sl_gia", "")).toBe(than(read("supabase/migrations/256_bao_cao_doc_nhanh.sql")))
  })
  it("đường đọc từng bảng đọc batch_id (thiếu cột là mọi dòng giá 0 đều bị coi là chưa có giá); sổ giả e2e cùng luật", () => {
    expect(read("src/lib/analytics/sales.ts")).toContain(
      'const COT_DONG_KHO = "entry_id, product_id, quantity, qty_in_base_uom, conversion_factor_snapshot, unit_cost, batch_id"'
    )
    expect(read("src/lib/analytics/sales.ts")).toContain("return l.batch_id == null && !(Number(l.unit_cost) || 0)")
    expect(read("src/lib/analytics/sales.ts")).toContain("batch_id: l.batch_id ?? null,")
    expect(read("e2e/fixture.mjs")).toContain("if (!(l.batch_id == null && !Number(l.unit_cost || 0))) g.sl_gia += slKho(l)")
  })
  it("khám sổ dòng 104; schema gộp có bản mới", () => {
    expect(read("scripts/sql/kham-so-that.sql")).toContain("SELECT 104, 'Mig 265 (Giá vốn bình quân trên phần có giá")
    const gop = read("supabase/schema_full.sql")
    expect(gop).toContain("-- # 265_gia_von_binh_quan_phan_co_gia.sql")
    expect(gop.replace(/\s+/g, " ")).toContain(LOC)
    expect(gop).toContain("'tien', g.tien, 'sl_gia', g.sl_gia)")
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
