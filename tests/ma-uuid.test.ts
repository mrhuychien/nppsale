/**
 * Mã chống gửi trùng phải là uuid ở MỌI trình duyệt — iPhone dưới iOS 15.4 / trang HTTP không có `crypto.randomUUID`, bản cũ lùi về
 * chuỗi "giờ-ngẫu nhiên" → máy chủ trả 22P02, đơn không gửi được (diễn tập máy chủ 24/12/2026).
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { sinhUuid } from "@/lib/ma-uuid"
import { sinhMaChongLap } from "@/lib/sell/request-id"

const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const that = globalThis.crypto
afterEach(() => vi.unstubAllGlobals())

describe("sinhUuid", () => {
  it("không có randomUUID vẫn ra uuid v4, không trùng", () => {
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array) => that.getRandomValues(a) })
    const ds = Array.from({ length: 300 }, () => sinhUuid())
    for (const x of ds) expect(x).toMatch(UUID4)
    expect(new Set(ds).size).toBe(300)
    expect(sinhMaChongLap()).toMatch(UUID4)
  })
  it("có randomUUID thì dùng của trình duyệt", () => {
    expect(sinhUuid()).toMatch(UUID4)
  })
  it("màn hình không gọi thẳng crypto.randomUUID — chỉ qua sinhUuid", () => {
    const goc = resolve(__dirname, "../src")
    const sai = (readdirSync(goc, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && f !== join("lib", "ma-uuid.ts") && !f.startsWith(join("lib", "misa")))
      .filter((f) => readFileSync(join(goc, f), "utf-8").includes("crypto.randomUUID"))
    expect(sai).toEqual([])
  })
})
