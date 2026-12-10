/**
 * GIÁ VỐN = GIÁ NHẬP — chủ nhà 10/12/2026: "Lợi nhuận ko cần phức tạp vậy, lấy luôn giá bán - giá nhập (trường giá nhập trong
 * sản phẩm hoặc giá trong phiếu nhập gần nhất (nếu có))". Chốt: MỌI màn có lợi nhuận (cả `finance_pnl` ở máy chủ) MỘT luật; giá
 * phiếu nhập gần nhất (bảng giá nhập, mig 234) trước, không có mới lấy "Giá vốn" của sản phẩm.
 *
 * - `giaNhapDonVi` (TS) và `_gia_nhap_don_vi` (mig 266) phải ra CÙNG số: bài "bảng ca" chạy ĐÚNG bảng ca của bộ thử SQL
 *   (`scripts/sql/thu-266-gia-von-theo-gia-nhap.sql` — đọc thẳng từ tệp) qua hàm TS; bài "so ngẫu nhiên" dựng vài trăm ca trên
 *   Postgres thử rồi so từng số.
 * - Hàm cộng giá vốn (bán / trả / theo ngày HĐ / theo mặt hàng / mã chưa có giá nhập) — một luật cho mọi màn.
 */
import { describe, expect, it } from "vitest"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { giaNhapDonVi, heSo, tronDong, type GiaNhap } from "@/lib/purchasing/bang-gia-nhap"
import {
  COT_GIA_VON_SP,
  giaNhapCuaDong,
  giaVonBanTheoNgayHd,
  giaVonBanTheoSp,
  giaVonCacDong,
  giaVonDong,
  giaVonTraTheoPhieu,
  maChuaCoGiaNhap,
  soGiaVon,
  type DongGiaVon,
  type HangGiaVon,
} from "@/lib/analytics/gia-von-nhap"

const ROOT = resolve(__dirname, "..")
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf-8")

// Sữa: hộp; thùng 24, lốc 4; Giá vốn 9.000; giá nhập hộp 10.000, thùng 230.000.
const SUA: HangGiaVon = {
  base_unit: "hộp",
  units: [{ unit_name: "thùng", conversion: 24 }, { unit_name: "lốc", conversion: 4 }],
  cost_price: 9000,
  gia_nhap: [{ unit_name: "hộp", price: 10000 }, { unit_name: "thùng", price: 230000 }],
}

describe("giaNhapDonVi — bốn bước, mỗi bước làm tròn tới đồng", () => {
  it("1) giá của ĐÚNG đơn vị thắng mọi hệ số (thùng có giá thùng riêng — không lấy giá hộp × 24)", () => {
    expect(giaNhapDonVi(SUA, "thùng")).toBe(230000)
    expect(giaNhapDonVi(SUA, "thùng", 20)).toBe(230000)
    expect(giaNhapDonVi(SUA, "hộp")).toBe(10000)
  })
  it("2) giá đơn vị cơ sở × hệ số: hệ số CHỤP trên dòng (> 0) trước, không có thì danh mục; đơn vị lạ = 1", () => {
    expect(giaNhapDonVi(SUA, "lốc")).toBe(40000)
    expect(giaNhapDonVi(SUA, "lốc", 6)).toBe(60000)
    expect(giaNhapDonVi(SUA, "lốc", "6")).toBe(60000)
    for (const h of [0, -5, null, undefined, "abc"]) expect(giaNhapDonVi(SUA, "lốc", h)).toBe(40000)
    expect(giaNhapDonVi(SUA, "két")).toBe(10000)
    expect(giaNhapDonVi(SUA, "két", 6)).toBe(60000)
  })
  it("3) chỉ có giá một đơn vị khác → giá × hệ số / hệ số đơn vị ấy, NHÂN TRƯỚC rồi chia (7 × 45 / 10 = 31,5 → 32)", () => {
    const mi: HangGiaVon = { base_unit: "gói", units: [{ unit_name: "khay", conversion: 10 }, { unit_name: "thùng", conversion: 60 }], gia_nhap: [{ unit_name: "khay", price: 105000 }] }
    expect(giaNhapDonVi(mi, "gói")).toBe(10500)
    expect(giaNhapDonVi(mi, "thùng")).toBe(630000)
    expect(giaNhapDonVi(mi, "thùng", 30)).toBe(315000)
    const nuoc: HangGiaVon = { base_unit: "chai", units: [{ unit_name: "lốc", conversion: 10 }], gia_nhap: [{ unit_name: "lốc", price: 7 }] }
    expect(giaNhapDonVi(nuoc, "két", 45)).toBe(32)
    // Chia trước (7 / 10 × 45 = 31,499999999999996) ra 31 — lệch 1đ với máy chủ.
    expect(Math.round((7 / 10) * 45)).toBe(31)
  })
  it("3) đơn vị khác GẶP TRƯỚC trong bảng (máy chủ / màn đọc bảng xếp theo tên đơn vị); đơn vị không quy đổi được hoặc hệ số ≤ 0 thì bỏ", () => {
    const bia: HangGiaVon = {
      base_unit: "lon",
      units: [{ unit_name: "khay", conversion: 12 }, { unit_name: "lốc", conversion: 6 }, { unit_name: "két", conversion: 0 }],
      gia_nhap: [{ unit_name: "bịch", price: 1 }, { unit_name: "két", price: 2 }, { unit_name: "khay", price: 50000 }, { unit_name: "lốc", price: 30000 }],
    }
    expect(giaNhapDonVi(bia, "lon", 1)).toBe(4167)
    expect(giaNhapDonVi({ ...bia, gia_nhap: [...bia.gia_nhap!].reverse() }, "lon", 1)).toBe(5000)
  })
  it("4) không có giá nhập nào dùng được → \"Giá vốn\" sản phẩm × hệ số; không có gì → 0; giá 0 trong bảng không tính", () => {
    const keo: HangGiaVon = { base_unit: "gói", units: [{ unit_name: "thùng", conversion: 30 }], cost_price: "4000" }
    expect(giaNhapDonVi(keo, "gói")).toBe(4000)
    expect(giaNhapDonVi(keo, "thùng")).toBe(120000)
    expect(giaNhapDonVi(keo, "thùng", 25)).toBe(100000)
    expect(giaNhapDonVi({ base_unit: "cái" }, "cái")).toBe(0)
    const dau: HangGiaVon = { base_unit: "chai", units: [{ unit_name: "thùng", conversion: 12 }], cost_price: 3000, gia_nhap: [{ unit_name: "thùng", price: 0 }, { unit_name: "chai", price: 5000 }] }
    expect(giaNhapDonVi(dau, "thùng")).toBe(60000)
    expect(giaNhapDonVi({ ...dau, gia_nhap: [{ unit_name: "thùng", price: 0 }] }, "thùng")).toBe(36000)
  })
  it("tronDong khử sai số nhị phân như round(numeric): 1,005 × 100 = 100,5 → 101 (Math.round thẳng ra 100)", () => {
    expect(1.005 * 100).toBe(100.49999999999999)
    expect(Math.round(1.005 * 100)).toBe(100)
    expect(tronDong(1.005 * 100)).toBe(101)
    expect(giaNhapDonVi({ base_unit: "kg", gia_nhap: [{ unit_name: "kg", price: 1.005 }] }, "bao", 100)).toBe(101)
    expect(tronDong(2.5)).toBe(3)
    expect(tronDong(0.49999)).toBe(0)
  })
  it("heSo: đơn vị cơ sở luôn 1 (kể cả danh mục ghi khác), hệ số ≤ 0 / không có = 1", () => {
    const p = { base_unit: "gói", units: [{ unit_name: "gói", conversion: 5 }, { unit_name: "cây", conversion: 0 }, { unit_name: "thùng", conversion: "30" }] }
    expect(heSo(p, "gói")).toBe(1)
    expect(heSo(p, "cây")).toBe(1)
    expect(heSo(p, "thùng")).toBe(30)
    expect(heSo(p, "lạ")).toBe(1)
  })
})

/* ================================================================ BẢNG CA CỦA BỘ THỬ SQL — đọc thẳng từ tệp */

const THU_266 = "scripts/sql/thu-266-gia-von-theo-gia-nhap.sql"
const ORG_A = "d2660000-0000-4000-8000-000000000001"
/** Mã trong bảng ca → id mặt hàng (như `pg_temp.ma_sp` của bộ thử). */
const maSp = (sp: string) => `d2660000-0000-4000-9300-${sp === "10" ? "000000000a10" : `0000000000${sp}`}`
/** Khối `INSERT INTO <đầu> VALUES … ;` của bộ thử. */
function khoi(sql: string, dau: string): string {
  const i = sql.indexOf(`INSERT INTO ${dau} VALUES`)
  expect(i, `thiếu khối INSERT INTO ${dau}`).toBeGreaterThanOrEqual(0)
  return sql.slice(i, sql.indexOf(";\n", i))
}
const UUID = "([0-9a-f-]{36})"

interface CaSql {
  stt: number
  sp: string
  dv: string | null
  heSo: number | null
  chu: number
  nvbh: number
}
function docBoThu266() {
  const sql = read(THU_266)
  const hang = new Map<string, HangGiaVon & { org: string }>()
  for (const m of Array.from(khoi(sql, "products (id, org_id, sku, name, base_unit, cost_price)").matchAll(
    new RegExp(`\\('${UUID}', '${UUID}', '[^']*', '[^']*', '([^']*)', ([\\d.]+)\\)`, "g")
  )))
    hang.set(m[1], { org: m[2], base_unit: m[3], cost_price: Number(m[4]), units: [], gia_nhap: [] })
  for (const m of Array.from(khoi(sql, "product_units (product_id, unit_name, conversion)").matchAll(new RegExp(`\\('${UUID}', '([^']*)', (-?[\\d.]+)\\)`, "g"))))
    (hang.get(m[1])!.units as { unit_name: string; conversion: number }[]).push({ unit_name: m[2], conversion: Number(m[3]) })
  const gia: { sp: string; unit_name: string; price: number }[] = []
  for (const m of Array.from(khoi(sql, "purchase_price_lists (org_id, product_id, unit_name, price)").matchAll(new RegExp(`\\('${UUID}', '${UUID}', '([^']*)', ([\\d.]+)\\)`, "g"))))
    if (m[1] === ORG_A) gia.push({ sp: m[2], unit_name: m[3], price: Number(m[4]) })
  for (const m of Array.from(khoi(sql, "purchase_price_lists (id, org_id, product_id, unit_name, price)").matchAll(new RegExp(`\\('${UUID}', '${UUID}', '${UUID}', '([^']*)', ([\\d.]+)\\)`, "g"))))
    if (m[2] === ORG_A) gia.push({ sp: m[3], unit_name: m[4], price: Number(m[5]) })
  // Như màn đọc bảng (`docGiaNhapBaoCao`): theo mặt hàng → tên đơn vị (mỗi cặp một dòng — UNIQUE).
  gia.sort((a, b) => (a.sp < b.sp ? -1 : a.sp > b.sp ? 1 : a.unit_name < b.unit_name ? -1 : a.unit_name > b.unit_name ? 1 : 0))
  const bang = new Map<string, GiaNhap[]>()
  for (const g of gia) bang.set(g.sp, [...(bang.get(g.sp) ?? []), { unit_name: g.unit_name, price: g.price }])
  const ca: CaSql[] = []
  for (const m of Array.from(khoi(sql, "ca (stt, sp, dv, he_so, chu, nvbh, ghi)").matchAll(
    /\(\s*(\d+), '(\w+)', +(NULL|'[^']*'), +(NULL|-?[\d.]+), +(-?[\d.]+), +(-?[\d.]+), +'[^']*'\)/g
  )))
    ca.push({
      stt: Number(m[1]), sp: m[2], dv: m[3] === "NULL" ? null : m[3].slice(1, -1),
      heSo: m[4] === "NULL" ? null : Number(m[4]), chu: Number(m[5]), nvbh: Number(m[6]),
    })
  return { hang, bang, ca, soDongGia: gia.length }
}

describe("bảng ca của bộ thử SQL mig 266 — hàm TS ra ĐÚNG đáp án của hàm máy chủ", () => {
  const { hang, bang, ca, soDongGia } = docBoThu266()
  /** Danh mục của MỘT NPP như màn đọc (NPP khác không thấy — RLS). */
  const danhMuc = (org: string) => new Map(Array.from(hang).filter(([, p]) => p.org === org).map(([id, p]) => [id, { ...p, id }]))
  it("đọc được đủ: 35 ca, 11 mặt hàng, 13 dòng giá nhập của NPP thử (đổi bộ thử mà quên bài này thì đỏ)", () => {
    expect(ca.map((c) => c.stt)).toEqual(Array.from({ length: 35 }, (_, i) => i + 1))
    expect(hang.size).toBe(11)
    expect(soDongGia).toBe(13)
  })
  it("chủ NPP (đọc được bảng giá nhập): từng ca = cột `chu`", () => {
    const so = soGiaVon(danhMuc(ORG_A), bang)
    const sai = ca
      .map((c) => ({ c, ts: giaNhapCuaDong({ unit_name: c.dv, conversion_factor: c.heSo }, so.get(maSp(c.sp))) }))
      .filter(({ c, ts }) => ts !== c.chu)
      .map(({ c, ts }) => `${c.stt}: ${ts} ≠ ${c.chu}`)
    expect(sai).toEqual([])
  })
  it("NVBH (RLS: bảng giá nhập rỗng): từng ca = cột `nvbh`", () => {
    const so = soGiaVon(danhMuc(ORG_A), new Map())
    const sai = ca
      .map((c) => ({ c, ts: giaNhapCuaDong({ unit_name: c.dv, conversion_factor: c.heSo }, so.get(maSp(c.sp))) }))
      .filter(({ c, ts }) => ts !== c.nvbh)
      .map(({ c, ts }) => `${c.stt}: ${ts} ≠ ${c.nvbh}`)
    expect(sai).toEqual([])
  })
})

/* ================================================================ HÀM CỘNG GIÁ VỐN */

const KEO: HangGiaVon = { base_unit: "gói", units: [{ unit_name: "thùng", conversion: 30 }], cost_price: 4000 }
const SO = new Map<string, HangGiaVon>([["sua", SUA], ["keo", KEO], ["banh", { base_unit: "cái" }]])
const d = (product_id: string, quantity: number | string, x: Partial<DongGiaVon> = {}): DongGiaVon => ({ product_id, quantity, unit_name: null, ...x })

describe("giaVonDong / giaVonCacDong — SL × giá nhập của đúng đơn vị dòng", () => {
  it("SL × giá; SL dạng chuỗi; đơn vị trống = cơ sở; hàng đổi = 0; mặt hàng không có trong danh mục = 0", () => {
    expect(giaVonDong(d("sua", 2, { unit_name: "thùng", conversion_factor: 24 }), SUA)).toBe(460000)
    expect(giaVonDong(d("sua", "2.5", { unit_name: "lốc" }), SUA)).toBe(100000)
    expect(giaVonDong(d("sua", 3, { unit_name: "" }), SUA)).toBe(30000)
    expect(giaVonDong(d("sua", 3, { unit_name: "hộp", is_exchange: true }), SUA)).toBe(0)
    expect(giaVonDong(d("x", 3), undefined)).toBe(0)
    expect(giaVonDong(d("sua", null as never), SUA)).toBe(0)
  })
  it("giaVonCacDong cộng các dòng; đang lọc mặt hàng thì chỉ dòng qua lọc", () => {
    const ls = [d("sua", 1, { unit_name: "thùng" }), d("keo", 2, { unit_name: "thùng", conversion_factor: 25 }), d("banh", 9)]
    expect(giaVonCacDong(ls, SO)).toBe(230000 + 200000)
    expect(giaVonCacDong(ls, SO, (p) => p === "keo")).toBe(200000)
    expect(giaVonCacDong(undefined, SO)).toBe(0)
  })
})

describe("giaVonTraTheoPhieu — giá vốn hàng trả theo phiếu (mọi phiếu có ngày trừ doanh số, kể cả Chờ xử lý)", () => {
  it("gộp theo phiếu + theo mặt hàng; bỏ dòng hàng đổi; phiếu chỉ có hàng đổi không có mặt", () => {
    const m = giaVonTraTheoPhieu(
      [
        { return_id: "r1", ...d("sua", 1, { unit_name: "thùng" }) },
        { return_id: "r1", ...d("sua", 2, { unit_name: "hộp" }) },
        { return_id: "r1", ...d("keo", 1, { unit_name: "thùng" }) },
        { return_id: "r2", ...d("keo", 5, { is_exchange: true }) },
      ],
      SO
    )
    expect(Array.from(m.keys())).toEqual(["r1"])
    expect(m.get("r1")!.total).toBe(230000 + 20000 + 120000)
    expect(Object.fromEntries(m.get("r1")!.byProduct)).toEqual({ sua: 250000, keo: 120000 })
  })
})

describe("giaVonBanTheoSp / giaVonBanTheoNgayHd", () => {
  it("theo mặt hàng: cộng mọi dòng bán, bỏ hàng đổi", () => {
    const m = giaVonBanTheoSp([d("sua", 1, { unit_name: "thùng" }), d("sua", 1), d("keo", 1), d("keo", 7, { is_exchange: true })], SO)
    expect(Object.fromEntries(m)).toEqual({ sua: 240000, keo: 4000 })
  })
  it("theo NGÀY HĐ (cắt 10 ký tự), đang lọc mặt hàng thì chỉ dòng qua lọc; tờ không có dòng = 0", () => {
    const hoaDon = [{ id: "h1", invoice_date: "2026-09-14" }, { id: "h2", invoice_date: "2026-09-15T00:00:00" }, { id: "h3", invoice_date: "2026-09-16" }]
    const dongTheoHd = new Map([
      ["h1", [d("sua", 2, { unit_name: "thùng", conversion_factor: 24 }), d("keo", 1, { is_exchange: true })]],
      ["h2", [d("keo", 5), d("sua", 1)]],
    ])
    expect(giaVonBanTheoNgayHd({ hoaDon, dongTheoHd, so: SO })).toEqual([
      { ngay: "2026-09-14", giaVon: 460000 },
      { ngay: "2026-09-15", giaVon: 30000 },
      { ngay: "2026-09-16", giaVon: 0 },
    ])
    expect(giaVonBanTheoNgayHd({ hoaDon, dongTheoHd, so: SO, matHangQua: (p) => p === "keo" }).map((x) => x.giaVon)).toEqual([0, 20000, 0])
  })
})

describe("maChuaCoGiaNhap — mã đã bán chưa có giá nhập (lợi nhuận đang tính giá vốn 0)", () => {
  const dt = (id: string, sp: string, sl: number, tien: number, x: Partial<DongGiaVon> = {}) =>
    ({ ...d(sp, sl, { unit_name: "gói", conversion_factor: 1, ...x }), id, line_total: tien })
  const SP = new Map<string, HangGiaVon>([
    ["sua", { base_unit: "gói", gia_nhap: [{ unit_name: "gói", price: 15000 }] }],
    ["keo", { base_unit: "gói" }],
    ["banh", { base_unit: "gói", units: [{ unit_name: "thùng", conversion: 12 }] }],
    ["mi", { base_unit: "gói", cost_price: 3000 }],
  ])
  it("tiền = phần tiền GỐC của tờ chia theo line_total (một lần mỗi mặt hàng mỗi tờ); SL cơ sở; bỏ hàng đổi; tiền lớn trước", () => {
    const hoaDon = [{ id: "h1", total: 1100000 }, { id: "h2", total: 50000 }]
    const dongTheoHd = new Map([
      ["h1", [dt("a", "sua", 10, 600000), dt("b", "keo", 3, 300000), dt("c", "keo", 1, 100000), dt("d", "keo", 9, 0, { is_exchange: true })]],
      ["h2", [dt("e", "banh", 1, 50000, { unit_name: "thùng", conversion_factor: 12 })]],
    ])
    expect(maChuaCoGiaNhap({ hoaDon, dongTheoHd, so: SP })).toEqual([
      { sp: "keo", tien: 440000, sl: 4 },
      { sp: "banh", tien: 50000, sl: 12 },
    ])
  })
  it("có \"Giá vốn\" sản phẩm thì không báo; đang lọc: chỉ mặt hàng qua lọc", () => {
    const hoaDon = [{ id: "h1", total: 100000 }]
    const dongTheoHd = new Map([["h1", [dt("a", "mi", 1, 50000), dt("b", "keo", 1, 50000)]]])
    expect(maChuaCoGiaNhap({ hoaDon, dongTheoHd, so: SP })).toEqual([{ sp: "keo", tien: 50000, sl: 1 }])
    expect(maChuaCoGiaNhap({ hoaDon, dongTheoHd, so: SP, matHangQua: (p) => p === "mi" })).toEqual([])
  })
})

describe("soGiaVon — gắn bảng giá nhập vào danh mục", () => {
  it("nhận mảng hoặc Map; mặt hàng có giá → kèm gia_nhap, không có → giữ nguyên", () => {
    const ds = [{ id: "sua", base_unit: "hộp", cost_price: 9000 }, { id: "keo", base_unit: "gói" }]
    const bang = new Map([["sua", [{ unit_name: "hộp", price: 10000 }]]])
    for (const vao of [ds, new Map(ds.map((p) => [p.id, p]))]) {
      const so = soGiaVon(vao, bang)
      expect(so.get("sua")).toEqual({ id: "sua", base_unit: "hộp", cost_price: 9000, gia_nhap: [{ unit_name: "hộp", price: 10000 }] })
      expect(so.get("keo")).toBe(ds[1])
    }
    expect(COT_GIA_VON_SP).toBe("cost_price")
  })
})

/* ================================================================ TỆP MIGRATION */

describe("mig 266 — tệp", () => {
  const MIG = read("supabase/migrations/266_gia_von_theo_gia_nhap.sql")
  it("VÌ SAO trích lời chủ nhà; hàm giá nhập plpgsql STABLE INVOKER; finance_pnl jit = off; quyền; NOTIFY + câu tóm tắt; thẻ dollar ASCII", () => {
    expect(MIG).toContain('VÌ SAO — chủ nhà 10/12/2026 (sau mig 265 — giá vốn bình quân phiếu xuất trên phần có giá): "Lợi nhuận ko cần phức tạp vậy,')
    expect(MIG).toContain("LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $fn$")
    expect(MIG).not.toMatch(/SECURITY DEFINER/)
    expect(MIG).toMatch(/CREATE OR REPLACE FUNCTION public\.finance_pnl\(p_from date, p_to date\)[\s\S]*?STABLE\s+SET search_path = public\s+SET jit = off\s+AS \$fn\$/)
    expect(MIG).toContain("REVOKE ALL ON FUNCTION public._gia_nhap_don_vi(uuid, text, numeric) FROM PUBLIC, anon;")
    expect(MIG).toContain("GRANT EXECUTE ON FUNCTION public._gia_nhap_don_vi(uuid, text, numeric) TO authenticated, service_role;")
    expect(MIG).toContain("REVOKE ALL ON FUNCTION public.finance_pnl(date, date) FROM PUBLIC, anon;")
    expect(MIG).toContain("GRANT EXECUTE ON FUNCTION public.finance_pnl(date, date) TO authenticated, service_role;")
    expect(MIG).toContain("NOTIFY pgrst, 'reload schema';")
    expect(MIG.slice(MIG.lastIndexOf("NOTIFY pgrst, 'reload schema';"))).toMatch(/\nSELECT /)
    for (const the of MIG.match(/\$[^$\s]*\$/g) ?? []) expect(the).toMatch(/^\$[a-z]*\$$/)
  })
  it("finance_pnl giữ nguyên 13 cột trả về (app cũ ở production đọc cùng hàm) và không đọc phiếu kho nữa", () => {
    const than = MIG.slice(MIG.indexOf("CREATE OR REPLACE FUNCTION public.finance_pnl"))
    const cot = (s: string) => s.slice(s.indexOf("RETURNS TABLE ("), s.indexOf(")\nLANGUAGE sql")).replace(/\s+/g, " ")
    const cu = read("supabase/migrations/228_sua_loi_kho_bao_cao.sql")
    expect(cot(than)).toBe(cot(cu.slice(cu.indexOf("CREATE OR REPLACE FUNCTION public.finance_pnl"))))
    expect(than.slice(0, than.indexOf("$fn$;"))).not.toMatch(/stock_entr/)
  })
  it("khám sổ dòng 105; schema gộp có bản mới", () => {
    expect(read("scripts/sql/kham-so-that.sql")).toContain("SELECT 105, 'Mig 266 (Giá vốn = giá nhập")
    const gop = read("supabase/schema_full.sql")
    expect(gop).toContain("-- # 266_gia_von_theo_gia_nhap.sql")
    expect(gop).toContain("CREATE OR REPLACE FUNCTION public._gia_nhap_don_vi(p_product_id uuid, p_unit text, p_he_so numeric DEFAULT NULL)")
  })
})

/* ================================================================ POSTGRES THỬ */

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
function chayPsql(tep: string): { ok: boolean; out: string } {
  try {
    const out = execFileSync("psql", [...KET_NOI, "-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", tep], {
      encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 300000,
      env: { ...process.env, PGOPTIONS: "-c session_preload_libraries=safeupdate" },
    })
    return { ok: true, out }
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string; message?: string }
    return { ok: false, out: `${x.stdout ?? ""}\n${x.stderr ?? x.message ?? ""}` }
  }
}

/** Số giả ngẫu nhiên có hạt (lặp lại được khi đỏ). */
function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface CaNgauNhien {
  n: number
  sp: string
  dv: string | null
  heSo: number | null
}
/** Vài trăm mặt hàng / ca ngẫu nhiên — giá lẻ thập phân, hệ số chụp lẻ / 0 / âm, hệ số danh mục 0 / âm, đơn vị lạ / trống. */
function dungNgauNhien(hat: number) {
  const r = mulberry32(hat)
  const chon = <T,>(ds: readonly T[]) => ds[Math.floor(r() * ds.length)]
  const ORG = "d2669999-0000-4000-8000-000000000001"
  const hang: { id: string; base: string; cost: number; units: { ten: string; conv: number }[]; gia: { ten: string; gia: number }[] }[] = []
  const ca: CaNgauNhien[] = []
  for (let i = 1; i <= 160; i++) {
    const id = `d2669999-0000-4000-9300-${String(i).padStart(12, "0")}`
    const base = chon(["cái", "hộp", "gói", "chai", "lon", "kg"])
    const tenKhac = ["thùng", "lốc", "khay", "bao", "két", "bịch", "vỉ", "hộp6"].filter((u) => u !== base)
    const units: { ten: string; conv: number }[] = []
    for (const ten of tenKhac) if (r() < 0.3) units.push({ ten, conv: chon([0, -1, 1, 2, 3, 4, 6, 7, 10, 12, 24, 30, 45, 60]) })
    const gia: { ten: string; gia: number }[] = []
    for (const ten of [base, ...units.map((u) => u.ten), "lẻ"])
      if (r() < 0.45) gia.push({ ten, gia: chon([0, 1, 3, 7, 10, 1.005, 2.5, 0.335, 105000, 230000, 50000, 30000, 9999, 1234.5]) })
    hang.push({ id, base, cost: chon([0, 0, 0, 4000, 9000, 1.5, 2.5, 3.335, 105000, 12.5]), units, gia })
    // "lẻ" có thể có giá mà không có trong đơn vị quy đổi; "lạ" không có gì.
    for (const dv of [base, ...units.map((u) => u.ten), "lẻ", "lạ", "", null])
      for (const h of [null, chon([0, -2, 1, 1.5, 0.375, 2.25, 12, 24, 45, 7])]) ca.push({ n: ca.length + 1, sp: id, dv, heSo: h })
  }
  const q = (s: string | null) => (s === null ? "NULL" : `'${s}'`)
  const sql = [
    "\\set ON_ERROR_STOP on",
    "\\o /dev/null",
    "SELECT pg_advisory_lock(hashtext('npp-thu-sql'));",
    "\\o",
    "BEGIN;",
    "\\o /dev/null",
    `\\i ${resolve(ROOT, "supabase/migrations/266_gia_von_theo_gia_nhap.sql")}`,
    "\\o",
    "SET LOCAL session_replication_role = replica;",
    `INSERT INTO organizations (id, name, slug) VALUES ('${ORG}', 'NPP so ngẫu nhiên 266', 'npp-so-ngau-nhien-266');`,
    "INSERT INTO products (id, org_id, sku, name, base_unit, cost_price) VALUES",
    hang.map((p, i) => `  ('${p.id}', '${ORG}', 'R266-${i}', 'Hàng ${i}', '${p.base}', ${p.cost})`).join(",\n") + ";",
    "INSERT INTO product_units (product_id, unit_name, conversion) VALUES",
    hang.flatMap((p) => p.units.map((u) => `  ('${p.id}', '${u.ten}', ${u.conv})`)).join(",\n") + ";",
    "INSERT INTO purchase_price_lists (org_id, product_id, unit_name, price) VALUES",
    hang.flatMap((p) => p.gia.map((g) => `  ('${ORG}', '${p.id}', '${g.ten}', ${g.gia})`)).join(",\n") + ";",
    // Bảng giá đúng thứ tự màn đọc (`docGiaNhapBaoCao`: mặt hàng → đơn vị → id) — TS dựng lại từ CHÍNH dòng này.
    `SELECT 'G|' || product_id || '|' || unit_name || '|' || price FROM purchase_price_lists WHERE org_id = '${ORG}' ORDER BY product_id, unit_name, id;`,
    "SELECT 'K|' || n || '|' || public._gia_nhap_don_vi(p, u, h) FROM (VALUES",
    ca.map((c) => `  (${c.n}, '${c.sp}'::uuid, ${q(c.dv)}::text, ${c.heSo === null ? "NULL" : c.heSo}::numeric)`).join(",\n"),
    ") v(n, p, u, h) ORDER BY n;",
    "ROLLBACK;",
  ].join("\n")
  return { hang, ca, sql }
}

const PG_THU = coPgThu()
const BO_THU = PG_THU ? chayPsql(resolve(ROOT, THU_266)) : null

describe.skipIf(!PG_THU)("mig 266 trên Postgres thử", () => {
  it("bộ thử SQL: 11/11 dòng đạt (35 ca giá nhập theo chủ / NVBH, lãi lỗ một kỳ tính tay, mép kỳ, NPP khác, JIT, quyền)", () => {
    expect(BO_THU!.ok, `bộ thử chạy hỏng (migration ném lỗi?):\n${BO_THU!.out}`).toBe(true)
    expect(BO_THU!.out.trim().split("\n").at(-1), BO_THU!.out).toBe("11|11|0")
  })
  it("so ngẫu nhiên: _gia_nhap_don_vi = giaNhapDonVi ở MỌI ca (hai hạt × 160 mặt hàng)", () => {
    for (const hat of [266, 20261210]) {
      const { hang, ca, sql } = dungNgauNhien(hat)
      const thu = mkdtempSync(join(tmpdir(), "gia-von-nhap-"))
      try {
        const tep = join(thu, "so.sql")
        writeFileSync(tep, sql)
        const kq = chayPsql(tep)
        expect(kq.ok, kq.out).toBe(true)
        const bang = new Map<string, GiaNhap[]>()
        const may = new Map<number, number>()
        for (const dong of kq.out.trim().split("\n")) {
          const [loai, a, b, c] = dong.split("|")
          if (loai === "G") bang.set(a, [...(bang.get(a) ?? []), { unit_name: b, price: Number(c) }])
          else if (loai === "K") may.set(Number(a), Number(b))
        }
        expect(may.size).toBe(ca.length)
        const so = soGiaVon(
          hang.map((p) => ({ id: p.id, base_unit: p.base, cost_price: p.cost, units: p.units.map((u) => ({ unit_name: u.ten, conversion: u.conv })) })),
          bang
        )
        const sai = ca
          .map((c) => ({ c, ts: giaNhapCuaDong({ unit_name: c.dv, conversion_factor: c.heSo }, so.get(c.sp)), sv: may.get(c.n) }))
          .filter((x) => x.ts !== x.sv)
          .map((x) => `hạt ${hat} ca ${x.c.n} (${x.c.sp.slice(-4)} ${x.c.dv} × ${x.c.heSo}): TS ${x.ts} ≠ máy chủ ${x.sv}`)
        expect(sai).toEqual([])
        // Phép so có nghĩa: đủ ca mỗi bước (có giá đúng đơn vị / quy đổi / Giá vốn / 0).
        expect(Array.from(may.values()).filter((v) => v === 0).length).toBeGreaterThan(50)
        expect(Array.from(may.values()).filter((v) => v > 0).length).toBeGreaterThan(300)
      } finally {
        rmSync(thu, { recursive: true, force: true })
      }
    }
  })
})
