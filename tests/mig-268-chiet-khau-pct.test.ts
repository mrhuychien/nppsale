/**
 * Mig 268 — sổ nhớ chiết khấu gõ theo % + Xuất hàng giữ giảm giá cả đơn (chủ nhà 22/12/2026: "nếu mình giảm giá bằng tiền thì thể
 * hiện bằng tiền, nếu bằng % thì thể hiện %"). Phần app: tests/chiet-khau-pct.test.ts, tests/in-hoa-don-chiet-khau.test.ts.
 *
 * Preview và production chung một sổ: bộ thử SQL chạy cả tải trọng của bản app CŨ lẫn MỚI, trên thân hàm xuống dòng kiểu Windows.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"

const ROOT = resolve(__dirname, "..")
const read = (t: string) => readFileSync(resolve(ROOT, t), "utf-8")
const MIG = read("supabase/migrations/268_chiet_khau_theo_phan_tram.sql")
const KHAM = read("supabase/diagnostics/kham_giam_gia_don_bi_roi.sql")

/** Bỏ chú thích `--` và nội dung chuỗi '…' (giữ dấu nháy) — còn lại là phần câu lệnh thật. */
function boChuThichVaChuoi(src: string): string {
  return src.replace(/--[^\n]*|'(?:[^']|'')*'/g, (m) => (m.startsWith("--") ? "" : "''"))
}

describe("mig 268 — tệp", () => {
  it("có lời chủ nhà, chạy lại được, kết thúc bằng NOTIFY + một câu SELECT", () => {
    expect(MIG).toContain('"nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng % thì')
    expect(MIG.match(/ADD COLUMN IF NOT EXISTS/g)).toHaveLength(6)
    expect(MIG).not.toMatch(/ADD COLUMN (?!IF NOT EXISTS)/)
    expect(MIG.match(/IF position\('\(mig 268\)' IN v_def\) > 0 THEN/g)).toHaveLength(3)
    const sau = MIG.slice(MIG.lastIndexOf("NOTIFY pgrst, 'reload schema';"))
    expect((sau.match(/;\s*$/gm) ?? []).length).toBe(2)
  })
  it("mỗi chỗ vá đếm mốc bằng biểu thức chính quy rồi mới vá; thân hàm khác dự kiến thì DỪNG (sổ thật xuống dòng kiểu Windows)", () => {
    expect(MIG.match(/bản đang chạy khác dự kiến/g)).toHaveLength(3)
    expect(MIG).not.toMatch(/replace\(v_def, E'/)
  })
  it("ba hàm lấy mặc định từ đơn / tờ cũ không gọi thẳng được từ trình duyệt (luật mig 166)", () => {
    for (const h of ["_giam_don_xuat_mac_dinh(uuid, jsonb)", "_pct_dong_tu_don(jsonb)", "_pct_giam_to_cu(uuid, jsonb)"]) {
      expect(MIG).toContain(`REVOKE EXECUTE ON FUNCTION public.${h} FROM PUBLIC, anon, authenticated;`)
    }
  })
  it("bảng hoá đơn thêm cột → dựng lại view i.* trong cùng tệp, vẫn theo quyền người xem (luật mig 257)", () => {
    expect(MIG).toMatch(/DROP VIEW IF EXISTS public\.v_hoa_don_con_lai;\s*CREATE VIEW public\.v_hoa_don_con_lai WITH \(security_invoker = true\) AS\s*SELECT i\.\*/)
  })
  it("câu khám sổ thật có dòng 107; tệp gộp đã dựng lại", () => {
    expect(read("scripts/sql/kham-so-that.sql")).toContain("SELECT 107, 'Mig 268 (Sổ nhớ chiết khấu theo % + Xuất hàng giữ giảm giá cả đơn)'")
    expect(read("supabase/schema_full.sql")).toContain("CREATE OR REPLACE FUNCTION public._giam_don_xuat_mac_dinh(p_order uuid, p jsonb)")
  })
})

describe("kham_giam_gia_don_bi_roi.sql — chủ nhà dán vào SQL Editor", () => {
  const LENH = boChuThichVaChuoi(KHAM)
  it("đúng MỘT câu, chỉ đọc", () => {
    expect(LENH.split(";").length - 1).toBe(1)
    expect(LENH.trimEnd().endsWith(";")).toBe(true)
    expect(LENH).toMatch(/^\s*WITH\b/)
    expect(LENH).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|SET|RESET)\b/i)
  })
})

const KET_NOI = ["-h", process.env.PG_THU_HOST || "/tmp/pgtest", "-p", process.env.PG_THU_PORT || "55432", "-U", "postgres",
  "-d", process.env.PG_THU_DB || "npp_tong"]
/* ⚠ Chỉ bỏ qua khi máy không có Postgres thử — bộ thử chạy hỏng (migration ném lỗi) phải ĐỎ. */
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
const BO_THU = coPgThu() ? chayBoThu("scripts/sql/thu-268-chiet-khau-phan-tram.sql") : null
describe.skipIf(!BO_THU)("mig 268 trên Postgres thử", () => {
  it("22/22 dòng đạt (tái hiện 'Xuất đủ' rơi giảm giá trên bản cũ → chạy 268 hai lần → tạo đơn, xuất hàng, sửa HĐ giữ % và khoản giảm; app cũ lẫn mới)", () => {
    expect(BO_THU!.ok, `bộ thử chạy hỏng (migration ném lỗi?):\n${BO_THU!.out}`).toBe(true)
    const bang = BO_THU!.out.split("=== KHAM")[0].trim().split("\n")
    expect(bang.filter((d) => d.includes("|SAI|")), BO_THU!.out).toEqual([])
    expect(bang.at(-1)).toBe("22|22|0")
  })
  it("câu khám chỉ ra đúng hai tờ mất giảm giá cả đơn (tờ xuất bằng bản cũ + tờ người xuất tự bỏ giảm)", () => {
    const kham = BO_THU!.out.split("=== KHAM")[1].split("=== XONG")[0].trim().split("\n").map((d) => d.split("|"))
    expect(kham).toHaveLength(2)
    // Cột 7 = nên giảm: 10% của 390.000.
    expect(kham.map((d) => d[6])).toEqual(["39000", "39000"])
  })
})
