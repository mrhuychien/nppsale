/**
 * Lớp màu Tailwind phải RA CSS — chủ nhà 11/12/2026 (việc "Định nghĩa màu warning-container cho Tailwind").
 *
 * Tailwind gặp lớp màu mà token chưa khai thì lặng lẽ KHÔNG SINH GÌ: build xanh, màn chạy, chỉ là thiếu màu. 19 khung cảnh
 * báo (chạm trần dòng, đọc hỏng một phần, "N mã hàng chưa có giá nhập"…) viết `bg-warning-container text-on-warning-container`
 * mà `tailwind.config.ts` chưa có hai token ấy → khung chỉ còn viền mờ trên nền trắng. Lớp viết ở tệp NGOÀI `content` của
 * Tailwind (src/lib, src/hooks…) cũng không sinh — cùng một kiểu hỏng.
 *
 * Bài này chạy CHÍNH Tailwind của dự án (cấu hình thật, quét đúng `content`) trên globals.css như lúc build — lớp tự viết trong
 * `@layer utilities` của globals.css (`bg-success-light`, `bg-gradient-primary`…) cũng là lớp có thật — rồi soát mọi lớp màu
 * viết trong src/ đều có CSS. "Lớp màu" = tiền tố màu (bg-, text-, border-, ring-…) + tên có chữ thuộc bảng màu của cấu hình
 * (hoặc vài chữ hay đặt tên màu: info, brand, light, dark) — lọc thế để chữ thường trong chuỗi CSS ("border-radius",
 * "text-align") không bị coi là lớp.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { readFileSync, readdirSync } from "fs"
import { join, relative, resolve } from "path"
import postcss from "postcss"
import tailwindcss from "tailwindcss"
import loadConfig from "tailwindcss/loadConfig"
import resolveConfig from "tailwindcss/resolveConfig"
import type { Config } from "tailwindcss"

const ROOT = resolve(__dirname, "..")
const CAU_HINH = join(ROOT, "tailwind.config.ts")

/** Lớp chưa sửa có chủ ý: lớp → tệp. */
const BO_QUA: Record<string, string> = {
  // Màn xuất kho cũ — đã chặn từ 22/09/2026 (`LEGACY_V2_HREFS`), đừng sửa thêm (CLAUDE.md).
  "border-l-error-container0": "src/app/(dashboard)/inventory/stock-out/collect/[entryId]/page.tsx",
}

const TIEN_TO_MAU =
  /^(?:bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|fill|stroke|from|via|to|outline|divide|placeholder|accent|caret|decoration|shadow)-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?:\/(?:\d+|\[[^\]]+\]))?$/

/** Tách biến thể theo ":" ở ngoài ngoặc vuông — `data-[state=open]:bg-accent` → ["data-[state=open]", "bg-accent"]. */
function tachBienThe(tu: string): string[] {
  const phan: string[] = []
  let sau = 0
  let cur = ""
  for (const c of tu) {
    if (c === "[") sau++
    if (c === "]") sau--
    if (c === ":" && sau === 0) {
      phan.push(cur)
      cur = ""
    } else cur += c
  }
  phan.push(cur)
  return phan
}

/** Các lớp màu trong một đoạn mã (kèm biến thể, như Tailwind thấy). */
function lopMauTrong(ma: string, tuMau: Set<string>): string[] {
  const ra: string[] = []
  for (const m of Array.from(ma.matchAll(/[^\s"'`{}(),;<>\\]+/g))) {
    const tu = m[0].replace(/[.:]+$/, "")
    const phan = tachBienThe(tu)
    const goc = phan[phan.length - 1].replace(/^!/, "").replace(/^-/, "")
    const khop = TIEN_TO_MAU.exec(goc)
    if (khop && khop[1].split("-").some((w) => tuMau.has(w))) ra.push(tu)
  }
  return ra
}

/** Lớp nào chưa có trong CSS đã sinh. */
function lopKhongCoCss(ma: string, tuMau: Set<string>, daSinh: Set<string>): string[] {
  return lopMauTrong(ma, tuMau).filter((l) => !daSinh.has(l))
}

function tepNguon(d: string, ra: string[] = []): string[] {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name)
    if (e.isDirectory()) tepNguon(p, ra)
    else if (/\.(tsx?|jsx?|mdx)$/.test(e.name)) ra.push(p)
  }
  return ra
}

let css = ""
const daSinh = new Set<string>()
/** Chữ của tên màu: mọi chữ trong tên màu của cấu hình + vài chữ hay dùng đặt token mới (chưa có màu nào mang). */
const tuMau = new Set<string>(["info", "brand", "light", "dark"])

beforeAll(async () => {
  const cauHinh = loadConfig(CAU_HINH) as Config
  // `content` của dự án là đường dẫn tương đối thư mục chạy build (gốc repo) — ghim về gốc repo cho chắc.
  expect(Array.isArray(cauHinh.content)).toBe(true)
  const content = (cauHinh.content as string[]).map((g) => join(ROOT, g))
  const globals = join(ROOT, "src/app/globals.css")
  const kq = await postcss([tailwindcss({ ...cauHinh, content })]).process(readFileSync(globals, "utf8"), { from: globals })
  css = kq.css
  for (const m of Array.from(css.matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)/g))) daSinh.add(m[1].replace(/\\(.)/g, "$1"))

  const duyet = (o: Record<string, unknown>, truoc = "") => {
    for (const [k, v] of Object.entries(o)) {
      const ten = k === "DEFAULT" ? truoc : truoc ? `${truoc}-${k}` : k
      if (v && typeof v === "object") duyet(v as Record<string, unknown>, ten)
      else for (const w of ten.split("-")) if (w && !/^\d+$/.test(w)) tuMau.add(w)
    }
  }
  duyet(resolveConfig(cauHinh).theme.colors as unknown as Record<string, unknown>)
}, 120_000)

describe("token màu khung cảnh báo", () => {
  const khoi = (lop: string) => new RegExp(`\\.${lop}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ""

  it("bg-warning-container: nền vàng nhạt #fffbeb (cùng tông bg-amber-50)", () => {
    expect(khoi("bg-warning-container")).toMatch(/background-color:\s*rgb\(255 251 235\b/)
  })
  it("text-on-warning-container: chữ nâu #78350f (cùng tông text-amber-900)", () => {
    expect(khoi("text-on-warning-container")).toMatch(/color:\s*rgb\(120 53 15\b/)
  })
  it("viền border-warning/40 (đi kèm khung) vẫn ra", () => {
    expect(daSinh.has("border-warning/40")).toBe(true)
  })
})

describe("mọi lớp màu viết trong src/ đều có CSS", () => {
  it("không lớp màu nào lặng lẽ không sinh (token chưa khai / tệp ngoài `content`)", () => {
    const thieu: string[] = []
    let dem = 0
    for (const f of tepNguon(join(ROOT, "src"))) {
      const tep = relative(ROOT, f)
      const ma = readFileSync(f, "utf8")
      dem += lopMauTrong(ma, tuMau).length
      for (const l of lopKhongCoCss(ma, tuMau, daSinh)) if (BO_QUA[l] !== tep) thieu.push(`${tep}: ${l}`)
    }
    // Bộ dò thật sự đi qua mã (không phải lọc sai mà xanh vì không thấy lớp nào).
    expect(dem).toBeGreaterThan(5000)
    expect(Array.from(new Set(thieu))).toEqual([])
  })

  it("bộ dò bắt được token chưa khai, lớp có biến thể, lớp ở tệp ngoài `content`; bỏ qua chuỗi CSS thường", () => {
    const ma = [
      `<div className="bg-warning-containr text-on-surface hover:bg-danger-container bg-info-container data-[state=open]:bg-accent" />`,
      `const s = "border-radius: 4px; text-align: left; border-left: 1px solid"`,
      "const t = `${x} bg-${mau}-100`",
    ].join("\n")
    expect(lopMauTrong(ma, tuMau)).toEqual([
      "bg-warning-containr",
      "text-on-surface",
      "hover:bg-danger-container",
      "bg-info-container",
      "data-[state=open]:bg-accent",
    ])
    expect(lopKhongCoCss(ma, tuMau, daSinh)).toEqual(["bg-warning-containr", "hover:bg-danger-container", "bg-info-container"])
    // Lớp hợp lệ nhưng chỉ viết ở tệp ngoài `content` (vd. src/lib) thì Tailwind không sinh → bộ dò báo thiếu.
    expect(daSinh.has("bg-fuchsia-950/35")).toBe(false)
    expect(lopKhongCoCss(`"bg-fuchsia-950/35"`, tuMau, daSinh)).toEqual(["bg-fuchsia-950/35"])
  })

  it("lớp tự viết trong globals.css (@layer utilities) tính là có thật", () => {
    expect(daSinh.has("bg-success-light")).toBe(true)
    expect(daSinh.has("bg-gradient-primary")).toBe(true)
  })
})
