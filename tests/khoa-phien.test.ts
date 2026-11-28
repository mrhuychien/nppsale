import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { navigatorLock } from "@supabase/supabase-js"
import { khoaPhien } from "@/lib/supabase/khoa-phien"

/**
 * CHỦ NHÀ 28/11/2026: "Sao hay bị lỗi này" — "Không tải được danh sách đơn hàng — AbortError: Lock broken by another request
 * with the 'steal' option." auth-js giật khoá phiên sau 5 giây chờ; cả chùm câu chờ cùng lúc thì giật của nhau, câu bị giật
 * giữa lúc làm mới phiên ném lỗi. `khoaPhien`: việc đã chạy mà bị giật → chờ chính việc ấy xong. Bộ khoá giả dưới đây làm
 * đúng luật Web Locks (giữ độc quyền, xếp hàng, `ifAvailable`, `signal`, `steal` — bên bị giật bị từ chối bằng AbortError
 * còn hàm vẫn chạy tiếp). Trình duyệt thật: e2e/khoa-phien-bi-giat.spec.ts.
 */

type Giu = { dut: boolean; tuChoi: (e: unknown) => void }
type ChoHang = { cap: () => void; huy: () => void }

class KhoaGia {
  private giu = new Map<string, Giu>()
  private hang = new Map<string, ChoHang[]>()

  request<T>(
    ten: string,
    tuyChon: { mode?: string; ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal },
    goiLai: (khoa: { name: string; mode: string } | null) => Promise<T>
  ): Promise<T> {
    return new Promise<T>((ok, hong) => {
      const cap = () => {
        const g: Giu = { dut: false, tuChoi: hong }
        this.giu.set(ten, g)
        Promise.resolve()
          .then(() => goiLai({ name: ten, mode: "exclusive" }))
          .then(
            (v) => { if (!g.dut) ok(v) },
            (e) => { if (!g.dut) hong(e) }
          )
          .finally(() => {
            if (this.giu.get(ten) !== g) return
            this.giu.delete(ten)
            this.hang.get(ten)?.shift()?.cap()
          })
      }
      const ds = this.hang.get(ten) ?? []
      this.hang.set(ten, ds)
      if (tuyChon.steal) {
        const cu = this.giu.get(ten)
        if (cu) {
          cu.dut = true
          this.giu.delete(ten)
          cu.tuChoi(new DOMException("Lock broken by another request with the 'steal' option.", "AbortError"))
        }
        return cap()
      }
      const ban = this.giu.has(ten) || ds.length > 0
      if (tuyChon.ifAvailable) {
        if (ban) return void Promise.resolve().then(() => goiLai(null)).then(ok, hong)
        return cap()
      }
      if (!ban) return cap()
      const muc: ChoHang = {
        cap,
        huy: () => {
          const i = ds.indexOf(muc)
          if (i >= 0) ds.splice(i, 1)
          hong(new DOMException("signal is aborted without reason", "AbortError"))
        },
      }
      ds.push(muc)
      tuyChon.signal?.addEventListener("abort", () => muc.huy())
    })
  }
}

const KHOA = "lock:sb-thu-auth-token"
const ngu = (ms: number) => new Promise((r) => setTimeout(r, ms))
type KetQua = { ok: true; v: unknown } | { ok: false; loi: string }
const ghi = (p: Promise<unknown>): Promise<KetQua> =>
  p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, loi: `${(e as Error).name}: ${(e as Error).message}` }))

let khoa: KhoaGia
beforeEach(() => {
  vi.useFakeTimers()
  khoa = new KhoaGia()
  vi.stubGlobal("navigator", { locks: khoa })
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Một tab khác giữ khoá 7 giây (đang làm mới phiên, máy chủ chậm); ba câu của màn cùng chờ, mỗi việc mất 4 giây. */
async function chumCau(lay: typeof navigatorLock) {
  void khoa.request(KHOA, { mode: "exclusive" }, () => ngu(7000)).catch(() => {})
  const soLan = [0, 0, 0]
  const cau = [0, 1, 2].map((i) =>
    ghi(lay(KHOA, 5000, async () => {
      soLan[i]++
      await ngu(4000)
      return `kq-${i}`
    }))
  )
  await vi.advanceTimersByTimeAsync(20_000)
  return { kq: await Promise.all(cau), soLan }
}

describe("khoá phiên bị giật — luật của auth-js (tái hiện lỗi trong ảnh)", () => {
  it("dùng thẳng navigatorLock: câu giật được rồi bị câu sau giật → AbortError 'Lock broken…', chỉ câu cuối có kết quả", async () => {
    const { kq } = await chumCau(navigatorLock)
    const hong = kq.filter((x) => !x.ok)
    expect(hong.length).toBeGreaterThan(0)
    expect(hong.map((x) => (x.ok ? "" : x.loi))).toContain("AbortError: Lock broken by another request with the 'steal' option.")
    expect(kq.at(-1)).toEqual({ ok: true, v: "kq-2" })
  })
})

describe("khoaPhien — bị giật thì chờ việc đang chạy", () => {
  it("cả chùm câu đều có kết quả của chính mình; mỗi việc chạy ĐÚNG MỘT lần (không chạy lại → không làm mới phiên hai lần)", async () => {
    const { kq, soLan } = await chumCau(khoaPhien)
    expect(kq).toEqual([
      { ok: true, v: "kq-0" },
      { ok: true, v: "kq-1" },
      { ok: true, v: "kq-2" },
    ])
    expect(soLan).toEqual([1, 1, 1])
  })

  it("không ai tranh khoá: chạy như thường, trả kết quả", async () => {
    const p = ghi(khoaPhien(KHOA, 5000, async () => "phiên"))
    await vi.advanceTimersByTimeAsync(10)
    expect(await p).toEqual({ ok: true, v: "phiên" })
  })

  it("lỗi của CHÍNH việc (làm mới phiên hỏng…) vẫn ném nguyên văn — không bị nuốt", async () => {
    const p = ghi(khoaPhien(KHOA, 5000, async () => { throw new Error("làm mới phiên hỏng") }))
    await vi.advanceTimersByTimeAsync(10)
    expect(await p).toEqual({ ok: false, loi: "Error: làm mới phiên hỏng" })
  })

  it("bị giật rồi việc hỏng → người gọi nhận lỗi của việc, không phải lỗi khoá", async () => {
    const dau = ghi(khoaPhien(KHOA, 5000, async () => {
      await ngu(3000)
      throw new Error("máy chủ Auth trả 500")
    }))
    await vi.advanceTimersByTimeAsync(10)
    void khoa.request(KHOA, { steal: true }, () => ngu(10)).catch(() => {})
    await vi.advanceTimersByTimeAsync(5000)
    expect(await dau).toEqual({ ok: false, loi: "Error: máy chủ Auth trả 500" })
  })

  it("khoá đang bận mà hỏi 'lấy ngay hoặc thôi' (acquireTimeout 0 — bộ tự làm mới 30 giây của auth-js) → lỗi hết giờ như cũ, việc không chạy", async () => {
    void khoa.request(KHOA, { mode: "exclusive" }, () => ngu(1000)).catch(() => {})
    let chay = 0
    const p = khoaPhien(KHOA, 0, async () => { chay++ })
    const loi = await p.then(() => null, (e: unknown) => e as { isAcquireTimeout?: boolean })
    expect(loi?.isAcquireTimeout).toBe(true)
    expect(chay).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
  })

  it("trình duyệt không có Web Locks / chạy ở máy chủ → chạy thẳng việc (như auth-js tự làm)", async () => {
    vi.stubGlobal("navigator", {})
    expect(await khoaPhien(KHOA, 5000, async () => "thẳng")).toBe("thẳng")
    vi.stubGlobal("navigator", undefined)
    expect(await khoaPhien(KHOA, 5000, async () => "máy chủ")).toBe("máy chủ")
  })
})

describe("nơi dùng", () => {
  const doc = (p: string) => readFileSync(p, "utf8")
  it("client trình duyệt dùng khoaPhien làm khoá phiên", () => {
    expect(doc("src/lib/supabase/client.ts")).toMatch(/lock:\s*khoaPhien\b/)
  })
  it("AuthProvider không tự ép làm mới phiên khi quay lại tab (auth-js đã tự làm; ép thêm = làm mới hai lần, giữ khoá lâu)", () => {
    const src = doc("src/hooks/use-auth.tsx").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")
    expect(src).not.toMatch(/refreshSession\s*\(/)
    expect(src).not.toMatch(/addEventListener\(\s*["']visibilitychange["']/)
  })
})
