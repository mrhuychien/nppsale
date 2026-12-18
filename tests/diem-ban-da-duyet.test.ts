/**
 * ĐIỂM BÁN CẦN CẬP NHẬT: CHỜ DUYỆT + ĐÃ DUYỆT CHO MỌI VAI — chủ nhà 18/12/2026: "Thêm chức năng: Trong Bán hàng> Điểm bán cần
 * cập nhật của nhân viên, thêm phần chờ duyệt và đã duyệt".
 * · Chờ duyệt: trước chỉ người duyệt thấy; nay mọi vai (NVBH: RLS chỉ còn khách mình) — hàm mig 253 / 264, không cần migration.
 * · Đã duyệt: `khach_da_duyet_anh` + `khach_da_duyet_theo_nv` (mig 267, SECURITY INVOKER). Sổ chưa chạy 267 → chỉ ẩn tab ấy.
 * Bộ thử SQL: scripts/sql/thu-267-diem-ban-da-duyet.sql; bấm thật: e2e/diem-ban-da-duyet.spec.ts.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { docTrangDaDuyet } from "@/app/(dashboard)/customers/missing-photos/rpc-thieu-anh"
import { CHUA_PHAN_CONG } from "@/lib/customers/diem-ban-theo-nv"

const ROOT = resolve(__dirname, "..")
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf-8")
const MIG = read("supabase/migrations/267_diem_ban_da_duyet.sql")
const PAGE = read("src/app/(dashboard)/customers/missing-photos/page.tsx")
const dem = (s: string, tu: string) => s.split(tu).length - 1

type Loi = { message?: string; code?: string } | null
function khachGia(tra: (fn: string) => { data: unknown; error: Loi }) {
  const goi: Array<{ fn: string; args: Record<string, unknown>; opts?: { get?: boolean } }> = []
  return {
    goi,
    sb: {
      rpc: async (fn: string, args: Record<string, unknown>, opts?: { get?: boolean }) => {
        goi.push({ fn, args, opts })
        return tra(fn)
      },
    },
  }
}

describe("docTrangDaDuyet — khach_da_duyet_anh (mig 267)", () => {
  it("gửi p_offset / p_limit (p_nv chỉ khi đang lọc); số dạng chuỗi đổi thành số; lúc + người duyệt; tổng từ total_count", async () => {
    const { sb, goi } = khachGia(() => ({
      data: [
        { id: "a", store_name: "A", address: "1 Lê Lợi", phone: "0911", gps_lat: "20.85", gps_lng: "106.68", photo_count: "2",
          so_yeu_cau: "1", duyet_luc: "2026-12-15T03:00:00+00:00", nguoi_duyet: " Chủ NPP ", total_count: "7" },
        { id: "b", store_name: "B", gps_lat: null, gps_lng: null, photo_count: 1, so_yeu_cau: 0, duyet_luc: "2026-12-01T03:00:00+00:00",
          nguoi_duyet: null, total_count: 7 },
      ],
      error: null,
    }))
    const kq = await docTrangDaDuyet(sb, 0)
    await docTrangDaDuyet(sb, 50, 50, "nv-a")
    await docTrangDaDuyet(sb, 0, 1, CHUA_PHAN_CONG)
    expect(goi.map((g) => [g.fn, g.args, g.opts])).toEqual([
      ["khach_da_duyet_anh", { p_offset: 0, p_limit: 50 }, undefined],
      ["khach_da_duyet_anh", { p_offset: 50, p_limit: 50, p_nv: "nv-a" }, undefined],
      ["khach_da_duyet_anh", { p_offset: 0, p_limit: 1, p_nv: "_none" }, undefined],
    ])
    expect(kq.tong).toBe(7)
    expect(kq.rows).toEqual([
      { id: "a", store_name: "A", address: "1 Lê Lợi", phone: "0911", gps_lat: 20.85, gps_lng: 106.68, photoCount: 2, soYeuCau: 1,
        duyetLuc: "2026-12-15T03:00:00+00:00", nguoiDuyet: "Chủ NPP" },
      { id: "b", store_name: "B", address: null, phone: null, gps_lat: null, gps_lng: null, photoCount: 1, soYeuCau: 0,
        duyetLuc: "2026-12-01T03:00:00+00:00", nguoiDuyet: null },
    ])
  })
  it("tên người duyệt trống / chỉ khoảng trắng → null (thẻ chỉ còn ngày); trang rỗng ở offset 0 → tổng 0, sau đó → null", async () => {
    const { sb } = khachGia(() => ({ data: [{ id: "x", store_name: "X", nguoi_duyet: "  ", duyet_luc: null, total_count: 1 }], error: null }))
    expect((await docTrangDaDuyet(sb, 0)).rows[0]).toMatchObject({ nguoiDuyet: null, duyetLuc: null })
    const { sb: rong } = khachGia(() => ({ data: [], error: null }))
    expect(await docTrangDaDuyet(rong, 0)).toEqual({ rows: [], tong: 0 })
    expect(await docTrangDaDuyet(rong, 50)).toEqual({ rows: [], tong: null })
  })
  it("sổ chưa chạy 267 → NÉM lỗi mang mã PGRST202 (nơi gọi tự bắt, ẩn tab); lỗi khác cũng ném nguyên mã", async () => {
    const { sb } = khachGia(() => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.khach_da_duyet_anh" } }))
    await expect(docTrangDaDuyet(sb, 0)).rejects.toMatchObject({ code: "PGRST202" })
    const { sb: sb2 } = khachGia(() => ({ data: null, error: { code: "42501", message: "permission denied for function khach_da_duyet_anh" } }))
    await expect(docTrangDaDuyet(sb2, 0)).rejects.toMatchObject({ code: "42501" })
  })
})

describe("màn Điểm bán cần cập nhật — Chờ duyệt + Đã duyệt", () => {
  it("tab Đã duyệt: nhãn + chỉ hiện ở đường RPC khi sổ có hàm 267", () => {
    expect(PAGE).toContain('approved: "Đã duyệt",')
    expect(PAGE).toContain('if (rpc === true && coDaDuyet) tabs.push("approved")')
    expect(PAGE).toContain("setCoDaDuyet(dd !== null)")
  })
  it("sổ chưa chạy 267: lỗi 'chưa có hàm' bắt NGAY trong docDaDuyet (null + thôi hỏi) — không rơi vào đường lùi cũ của mig 253", () => {
    expect(PAGE).toMatch(
      /const docDaDuyet = useCallback\(async \(offset: number, limit: number, nvLoc: LocNv\) => \{\s+if \(daDuyetCo\.current === false\) return null\s+try \{\s+const kq = await docTrangDaDuyet\(supabase, offset, limit, nvLoc\)\s+daDuyetCo\.current = true\s+return kq\s+\} catch \(err\) \{\s+if \(!chuaCoRpc\(err\)\) throw err\s+daDuyetCo\.current = false\s+return null/
    )
    // Đường lùi cũ vẫn chỉ cho sổ thiếu mig 253 (lần đầu, không lọc NV).
    expect(PAGE).toContain("if (cheDo.current === null && chuaCoRpc(err) && !nvLoc) {")
  })
  it("Chờ duyệt cho MỌI vai: không còn chặn theo quyền duyệt ở cả hai đường đọc", () => {
    expect(PAGE).not.toContain("if (canApprove) {")
    expect(PAGE).not.toMatch(/canApprove \? docTrangChoDuyet/)
    expect(PAGE).toContain('docTrangChoDuyet(supabase, 0, coTrang("approval"), nvLoc)')
    expect(PAGE).toContain('if (duyet) tabs.push("approval")')
    // Hai hàm tải (đường cũ + đường RPC) không được nhắc tới quyền duyệt — quyền chỉ đổi NÚT, không đổi thứ được đọc.
    const thanHam = (ten: string) => {
      const dau = PAGE.indexOf(`const ${ten} = useCallback(`)
      expect(dau, ten).toBeGreaterThanOrEqual(0)
      return PAGE.slice(dau, PAGE.indexOf("}, [", dau))
    }
    expect(thanHam("taiCachCu")).toContain("const d = await docDuyetAnh(supabase, null)")
    expect(thanHam("taiCachCu")).not.toContain("canApprove")
    expect(thanHam("taiRpc")).not.toContain("canApprove")
  })
  it("nút: người duyệt 'Mở để duyệt' ở Chờ duyệt (và ở Đã duyệt khi còn yêu cầu đổi); người khác 'Xem điểm bán'", () => {
    expect(PAGE).toContain('{duyet ? "Mở để duyệt" : "Xem điểm bán"}')
    expect(PAGE).toContain("<NutMoDiemBan id={r.id} duyet={canApprove} />")
    expect(PAGE).toContain("<NutMoDiemBan id={r.id} duyet={canApprove && r.soYeuCau > 0} />")
  })
  it("thẻ Đã duyệt: ngày + người duyệt như chi tiết khách; thiếu ảnh / vị trí, yêu cầu đổi; trống thì nói rõ", () => {
    expect(PAGE).toContain('Duyệt {formatDate(r.duyetLuc)}{r.nguoiDuyet ? ` · ${r.nguoiDuyet}` : ""}')
    expect(PAGE).toContain('{r.soYeuCau > 0 && <Badge variant="warning">{r.soYeuCau} yêu cầu đổi chờ duyệt</Badge>}')
    expect(PAGE).toContain('"Chưa có điểm bán nào được duyệt"')
    expect(PAGE).toContain('approved: "Mới duyệt trước. Thay ảnh, dời vị trí điểm bán đã duyệt phải chờ duyệt lại."')
  })
})

describe("mig 267", () => {
  it("VÌ SAO trích chủ nhà 18/12/2026; hai hàm SECURITY INVOKER + STABLE; không DEFINER; quyền gọi chỉ authenticated", () => {
    expect(MIG).toContain('VÌ SAO — chủ nhà 18/12/2026: "Thêm chức năng: Trong Bán hàng> Điểm bán cần cập nhật của nhân viên, thêm phần chờ duyệt')
    expect(MIG.match(/^SECURITY INVOKER$/gm)).toHaveLength(2)
    expect(MIG.match(/^STABLE$/gm)).toHaveLength(2)
    expect(MIG).not.toContain("SECURITY DEFINER")
    for (const f of ["khach_da_duyet_anh(integer, integer, text)", "khach_da_duyet_theo_nv()"]) {
      expect(MIG, f).toContain(`REVOKE EXECUTE ON FUNCTION public.${f} FROM PUBLIC, anon;`)
      expect(MIG, f).toContain(`GRANT EXECUTE ON FUNCTION public.${f} TO authenticated;`)
    }
  })
  it("KHÔNG đụng hàm mig 264 bản production đang gọi (preview + production chung sổ)", () => {
    const dungHam = (ten: string) => new RegExp(`(CREATE OR REPLACE|DROP|ALTER) FUNCTION (IF EXISTS )?(public\\.)?${ten}\\b`)
    for (const ten of ["khach_thieu_anh_theo_nv", "khach_thieu_anh", "khach_cho_duyet_anh"]) expect(MIG, ten).not.toMatch(dungHam(ten))
    expect(MIG).toMatch(dungHam("khach_da_duyet_anh"))
  })
  it("đã duyệt = photo_approved_at có, khách active; mới duyệt trước rồi tên + id; NV CHÍNH ĐANG LÀM như mig 264", () => {
    expect(dem(MIG, "WHERE c.status = 'active'")).toBe(2)
    expect(dem(MIG, "AND c.photo_approved_at IS NOT NULL")).toBe(2)
    expect(MIG).toContain("ORDER BY k.duyet_luc DESC, k.store_name, k.id")
    expect(MIG).toContain("OFFSET greatest(coalesce(p_offset, 0), 0)")
    expect(MIG).toContain("LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);")
    expect(MIG).toContain("count(*) OVER () AS total_count")
    expect(dem(MIG, "ca.role = 'primary' AND ca.status = 'active'")).toBe(3)
    expect(MIG).toContain("WHEN p_nv = '_none'")
    expect(MIG).toContain("(SELECT u.full_name FROM public.users u WHERE u.id = c.photo_approved_by) AS nguoi_duyet")
  })
  it("kết bằng NOTIFY + SELECT; khám sổ dòng 106; schema gộp; hàm giả ở e2e; luật ở CLAUDE.md", () => {
    expect(MIG).toContain("NOTIFY pgrst, 'reload schema';")
    expect(MIG.slice(MIG.lastIndexOf("NOTIFY pgrst, 'reload schema';"))).toMatch(/\nSELECT /)
    expect(read("scripts/sql/kham-so-that.sql")).toContain("SELECT 106, 'Mig 267 (Điểm bán cần cập nhật: tab Đã duyệt)'")
    const SCHEMA = read("supabase/schema_full.sql")
    expect(SCHEMA).toContain("CREATE OR REPLACE FUNCTION public.khach_da_duyet_anh(")
    expect(SCHEMA).toContain("CREATE OR REPLACE FUNCTION public.khach_da_duyet_theo_nv()")
    const FIX = read("e2e/fixture.mjs")
    expect(FIX).toContain("khach_da_duyet_anh: ({ p_offset, p_limit, p_nv }, { db, user }) =>")
    expect(FIX).toContain("khach_da_duyet_theo_nv: (_p, { db, user }) =>")
    expect(read("CLAUDE.md")).toContain("`khach_da_duyet_anh(p_offset, p_limit, p_nv)`")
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
const BO_THU = PG_THU ? chayBoThu("scripts/sql/thu-267-diem-ban-da-duyet.sql") : null
describe.skipIf(!PG_THU)("mig 267 trên Postgres thử", () => {
  it("12/12 dòng đạt (thứ tự mới duyệt trước, người duyệt, đếm theo NV = danh sách lọc cùng NV, phân trang, RLS NVBH, quyền)", () => {
    expect(BO_THU!.ok, `bộ thử chạy hỏng (migration ném lỗi?):\n${BO_THU!.out}`).toBe(true)
    const dong = BO_THU!.out.trim().split("\n")
    expect(dong.filter((d) => d.includes("|SAI|")), BO_THU!.out).toEqual([])
    expect(dong.at(-1), BO_THU!.out).toBe("13|13|0")
  })
})
