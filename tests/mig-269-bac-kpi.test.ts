/**
 * Mig 269 — nhân viên chỉ xem bậc KPI / thưởng số đơn của chính mình (chủ nhà 24/12/2026: "không xem được").
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"

const ROOT = resolve(__dirname, "..")
const read = (t: string) => readFileSync(resolve(ROOT, t), "utf-8")
const MIG = read("supabase/migrations/269_nvbh_khong_xem_bac_kpi_nguoi_khac.sql")

describe("mig 269 — tệp", () => {
  it("chạy lại được, hai bảng cùng một luật, hàm quyền tính một lần mỗi câu", () => {
    expect(MIG.match(/DROP POLICY IF EXISTS/g)).toHaveLength(2)
    expect(MIG.match(/user_id = \(SELECT auth\.uid\(\)\)/g)).toHaveLength(2)
    expect(MIG.match(/\(SELECT public\.user_role\(\)\) IN \('owner', 'manager', 'accountant'\)/g)).toHaveLength(2)
    expect(MIG).toContain("NOTIFY pgrst, 'reload schema';")
  })
  it("câu khám có dòng 108; tệp gộp đã dựng lại", () => {
    expect(read("scripts/sql/kham-so-that.sql")).toContain("SELECT 108, 'Mig 269")
    expect(read("supabase/schema_full.sql")).toContain("# 269_nvbh_khong_xem_bac_kpi_nguoi_khac.sql")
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
    })
    return { ok: true, out }
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string; message?: string }
    return { ok: false, out: `${x.stdout ?? ""}\n${x.stderr ?? x.message ?? ""}` }
  }
}
const BO_THU = coPgThu() ? chayBoThu("scripts/sql/thu-269-bac-kpi-chi-cua-minh.sql") : null
describe.skipIf(!BO_THU)("mig 269 trên Postgres thử", () => {
  it("8/8 dòng đạt (tái hiện lỗi trên chính sách cũ → chạy 269 hai lần → từng vai thấy đúng)", () => {
    expect(BO_THU!.ok, `bộ thử chạy hỏng:\n${BO_THU!.out}`).toBe(true)
    expect(BO_THU!.out.trim().split("\n").at(-1), BO_THU!.out).toBe("8|8|0")
  })
})
