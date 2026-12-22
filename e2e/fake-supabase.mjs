/**
 * SUPABASE GIẢ CHO CHỐT BẤM MÀN HÌNH (e2e/).
 *
 * ⚠ VÌ SAO GIẢ, KHÔNG CHẠY SUPABASE THẬT: môi trường chạy chốt không tải
 *   được PostgREST / GoTrue (proxy chặn GitHub releases và CDN của Docker
 *   Hub). Phần SQL, RLS và RPC đã có chốt chạy trên Postgres thật
 *   (/tmp/pgtest, scripts/sql). Chốt e2e nhắm vào chỗ NỐI GIAO DIỆN — nút
 *   bấm có gọi đúng phép tính không, và app gửi xuống máy chủ con số gì —
 *   đúng loại lỗi đã lọt qua 4.000 chốt đơn vị (đổi đơn vị không đổi giá).
 *
 * Nói tập con cú pháp PostgREST đủ cho các màn đang chốt: lọc eq / in / is /
 * ilike, `or=(…)` (nhiều `or` ghép bằng VÀ, như PostgREST),
 * order, limit / Range, Accept object, Prefer count, HEAD; ghi insert /
 * patch / delete vào bộ nhớ; RPC theo bảng xử lý; kho file (Storage) tải lên /
 * xoá / xem công khai, ghi vào bảng giả `storage_objects`. Mọi yêu cầu được ghi
 * vào `requests` — chốt đọc qua GET /__log.
 */
import { WebSocketServer } from "ws"
import http from "node:http"
import crypto from "node:crypto"

export const JWT_SECRET = "e2e-khong-phai-bi-mat-that-0123456789abcdef"

const b64u = (b) => Buffer.from(b).toString("base64url")
export function signJwt(payload) {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const p = b64u(JSON.stringify(payload))
  const s = crypto.createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url")
  return `${h}.${p}.${s}`
}
export const ANON_KEY = signJwt({ role: "anon", iss: "supabase", iat: 1700000000, exp: 4102444800 })

function parseVal(v) {
  if (v === "null") return null
  if (v === "true") return true
  if (v === "false") return false
  return v
}

/** Một điều kiện lọc PostgREST → hàm kiểm dòng. `null` = không hiểu, bỏ qua (có ghi log). */
function filterFn(col, expr) {
  const neg = expr.startsWith("not.")
  const e = neg ? expr.slice(4) : expr
  const dot = e.indexOf(".")
  const op = e.slice(0, dot)
  let raw = e.slice(dot + 1)
  // Giá trị trong ngoặc kép: `\"` / `\\` là ký tự thật.
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) raw = raw.slice(1, -1).replace(/\\(.)/g, "$1")
  // `a->>b` (JSON) và `bang.cot` (lọc theo bảng nhúng, như `customer.channel` của `!inner`).
  const get = (row) => col.split(/->>|\./).reduce((o, k) => (o == null ? undefined : o[k]), row)
  let f = null
  if (op === "eq") f = (r) => String(get(r)) === raw
  else if (op === "neq") f = (r) => String(get(r)) !== raw
  else if (op === "is") f = (r) => (get(r) ?? null) === parseVal(raw)
  else if (op === "in") {
    const set = new Set(raw.replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")))
    f = (r) => set.has(String(get(r)))
  } else if (op === "ilike" || op === "like") {
    // PostgREST: `%` (hoặc `*`) là ký tự đại diện; `\%` / `\_` là ký tự thật.
    let mau = ""
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]
      if (ch === "\\" && i + 1 < raw.length) { mau += raw[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); continue }
      if (ch === "%" || ch === "*") mau += ".*"
      else if (ch === "_") mau += "."
      else mau += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    }
    const re = new RegExp(`^${mau}$`, op === "ilike" ? "is" : "s")
    f = (r) => get(r) != null && re.test(String(get(r)))
  } else if (op === "gt") f = (r) => Number(get(r)) > Number(raw)
  /* Cột số so bằng SỐ (PostgREST ép kiểu theo cột); ngày/chuỗi so chuỗi ISO. */
  else if (op === "gte") f = (r) => (laSo(get(r)) && laSo(raw) ? Number(get(r)) >= Number(raw) : (get(r) ?? "") >= raw)
  else if (op === "lt") f = (r) => Number(get(r)) < Number(raw)
  else if (op === "lte") f = (r) => (laSo(get(r)) && laSo(raw) ? Number(get(r)) <= Number(raw) : (get(r) ?? "") <= raw)
  if (!f) return null
  return neg ? (r) => !f(r) : f
}

function laSo(v) {
  return typeof v === "number" || (typeof v === "string" && v.trim() !== "" && /^-?\d+(\.\d+)?$/.test(v))
}

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"])

/** Tách `a.eq.1,b.in.(x,y)` ở dấu phẩy NGOÀI ngoặc. */
function tachOr(v) {
  const out = []
  let sau = 0, dau = 0
  let trongNhay = false
  for (let i = 0; i < v.length; i++) {
    if (trongNhay) {
      if (v[i] === "\\") i++
      else if (v[i] === '"') trongNhay = false
      continue
    }
    if (v[i] === '"') trongNhay = true
    else if (v[i] === "(") sau++
    else if (v[i] === ")") sau--
    else if (v[i] === "," && sau === 0) { out.push(v.slice(dau, i)); dau = i + 1 }
  }
  out.push(v.slice(dau))
  return out.filter(Boolean)
}
/**
 * Một phần tử logic: `a.eq.1`, `and(…)`, `or(…)` (lồng tuỳ ý, như PostgREST —
 * ô tìm từng từ gửi `and(or(…),or(…))`, mig 205). `null` = không hiểu.
 */
function phanTuFn(dk) {
  for (const [tien, moi] of [["and(", "every"], ["or(", "some"], ["not.and(", "every"], ["not.or(", "some"]]) {
    if (dk.startsWith(tien) && dk.endsWith(")")) {
      const con = tachOr(dk.slice(tien.length, -1)).map(phanTuFn)
      if (con.some((c) => !c)) return null
      const f = (r) => con[moi]((c) => c(r))
      return tien.startsWith("not.") ? (r) => !f(r) : f
    }
  }
  const i = dk.indexOf(".")
  return filterFn(dk.slice(0, i), dk.slice(i + 1))
}

/** `or=(a.eq.1,b.ilike.%x%)` → hàm kiểm dòng; điều kiện lạ thì `null` (ghi log). */
function orFn(v, moi = "some") {
  const trong = v.replace(/^\(/, "").replace(/\)$/, "")
  const fs = []
  for (const dk of tachOr(trong)) {
    const f = phanTuFn(dk)
    if (!f) return null
    fs.push(f)
  }
  return (r) => fs[moi]((f) => f(r))
}

/**
 * Khoá `tim_kd`, chép từ `viValueKey` (src/lib/search.ts) / `khoa_tim()` (mig 205):
 * bảng → cột ghép. Ba bảng đầu là cột thật (mig 177/203), còn lại là cột tính
 * `tim_kd(<bảng>)` của mig 205. ⚠ Chốt tests/tim-chung.test.ts so hàm này với
 * `viValueKey` trên cùng bộ mẫu.
 */
const TIM_KD = {
  products: ["sku", "name", "barcode"],
  customers: ["store_name", "owner_name", "phone", "tax_code", "address", "ward", "district", "province"],
  suppliers: ["name", "code", "phone", "tax_code"],
  sales_orders: ["order_code"],
  sales_invoices: ["invoice_code"],
  returns: ["return_code"],
  stock_entries: ["entry_code"],
  batches: ["batch_code"],
  payables: ["invoice_number"],
  cash_receipts: ["receipt_code", "notes"],
  users: ["full_name", "phone"],
  invoices: ["invoice_number", "customer_name", "misa_inv_no", "misa_invoice_id"],
}
const khongDau = (v) => String(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim()
export function khoaTim(v) {
  if (v === null || v === undefined) return ""
  const tu = khongDau(v).split(/[^a-z0-9]+/).filter(Boolean)
  if (!tu.length) return ""
  const lien = tu.join("")
  const out = [tu.join(" ")]
  if (tu.length > 1) out.push(lien)
  const lien0 = tu.map((w) => w.replace(/(^|[a-z])0+(?=[0-9])/g, "$1")).join("")
  if (lien0 !== lien) out.push(lien0)
  return out.join(" ")
}
function ganTimKd(table, row) {
  const cot = TIM_KD[table]
  if (cot && row && typeof row === "object") row.tim_kd = cot.map((c) => khoaTim(row[c])).filter(Boolean).join(" ")
  return row
}

/* View `v_hoa_don_con_lai` (mig 257): hoá đơn + `con_lai` = total − hàng trả đã trừ, ĐÚNG luật `creditCounted` (phiếu đi
   cùng HĐ: submitted / completed; phiếu độc lập: completed; max(0, credit_note_amount)). Dựng lại MỖI CÂU từ bảng thật — ghi
   gì vào hoá đơn / phiếu trả là view thấy ngay, như Postgres. */
function hoaDonConLai(db) {
  const tru = new Map()
  for (const r of db.returns || []) {
    if (!r.invoice_id) continue
    const tinh = r.credit_with_invoice === true ? r.status === "submitted" || r.status === "completed" : r.status === "completed"
    if (tinh) tru.set(r.invoice_id, (tru.get(r.invoice_id) || 0) + Math.max(0, Number(r.credit_note_amount) || 0))
  }
  return (db.sales_invoices || []).map((i) => ({ ...i, con_lai: (Number(i.total) || 0) - (tru.get(i.id) || 0) }))
}
const VIEW_GIA = { v_hoa_don_con_lai: hoaDonConLai }

/* Ràng buộc UNIQUE như sổ thật — chỉ những cái bài e2e cần. Chèn vi phạm là CẢ câu hỏng, không dòng nào vào (409 + 23505 như
   PostgREST). Thiếu nó thì "mã NCC tự đánh trùng mã đã có" (chủ nhà 22/11/2026, `@/lib/suppliers/ma-ncc`) lọt mọi bài thử. NULL
   không trùng nhau (như Postgres). */
const KHOA_DUY_NHAT = {
  suppliers: [{ ten: "suppliers_org_id_code_key", cot: ["org_id", "code"] }],
}
function viPhamKhoa(table, rows, input, upsert) {
  for (const k of KHOA_DUY_NHAT[table] ?? []) {
    const da = new Set(rows.map((r) => JSON.stringify(k.cot.map((c) => r[c] ?? null))))
    for (const r of input) {
      if (upsert && r.id && rows.some((x) => x.id === r.id)) continue
      const v = k.cot.map((c) => r[c] ?? null)
      if (v.some((x) => x == null)) continue
      const khoa = JSON.stringify(v)
      if (da.has(khoa)) {
        return { code: "23505", details: `Key (${k.cot.join(", ")})=(${v.join(", ")}) already exists.`, hint: null, message: `duplicate key value violates unique constraint "${k.ten}"` }
      }
      da.add(khoa)
    }
  }
  return null
}

/* Bảng DÒNG của chứng từ → khoá ngoại về `id` chứng từ. Câu nhúng `loc_sp:<bảng dòng>!inner(cột)` (bộ lọc sản phẩm của
   danh sách — `@/lib/list/loc-san-pham`, chủ nhà 15/11/2026) trên bảng chứng từ thì NỐI THẬT sang bảng dòng như PostgREST
   (dữ liệu mẫu không dựng sẵn mảng dòng trong từng chứng từ).
   ⚠ CHỈ các tên nhúng trong `NHUNG_THAT` (`loc_sp`; `pct_dong` — % chiết khấu của dòng đơn, mig 268): các màn khác nhúng
   `lines:return_lines(…, product:products(…))` (lồng) và bài e2e của chúng dựng sẵn mảng trong dòng mẫu — nối thật cho mọi
   nhúng là đổi kết quả của cả loạt bài không liên quan. */
const NHUNG_THAT = new Set(["loc_sp", "pct_dong"])
const DONG_CUA = {
  sales_orders: { sales_order_lines: "order_id" },
  sales_invoices: { sales_invoice_lines: "invoice_id" },
  v_hoa_don_con_lai: { sales_invoice_lines: "invoice_id" },
  returns: { return_lines: "return_id" },
  purchase_invoices: { purchase_invoice_lines: "invoice_id" },
  supplier_returns: { supplier_return_lines: "return_id" },
}
/** Dòng chứng từ kèm mảng dòng nhúng (bản sao — không đụng sổ); câu không nhúng bảng dòng nào thì trả nguyên mảng. */
function noiDong(db, table, sel, rows) {
  const can = []
  for (const m of sel.matchAll(/(\w+):(\w+)(?:!inner|!left)?\(([^)]*)\)/g)) {
    if (!NHUNG_THAT.has(m[1])) continue
    const fk = DONG_CUA[table]?.[m[2]]
    if (fk) can.push({ alias: m[1], bang: m[2], fk, cot: m[3].split(",").map((c) => c.trim()).filter(Boolean) })
  }
  if (!can.length) return rows
  return rows.map((r) => {
    const o = { ...r }
    for (const n of can) {
      if (Object.hasOwn(r, n.alias)) continue
      o[n.alias] = (db[n.bang] ?? []).filter((l) => l[n.fk] === r.id).map((l) => (n.cot.length ? Object.fromEntries(n.cot.map((c) => [c, l[c] ?? null])) : {}))
    }
    return o
  })
}

/** Tách `select` ở cấp ngoài cùng (dấu phẩy trong ngoặc của bảng nhúng không tính). */
function tachSelect(sel) {
  const out = []
  let sau = 0, dau = 0
  for (let i = 0; i < sel.length; i++) {
    if (sel[i] === "(") sau++
    else if (sel[i] === ")") sau--
    else if (sel[i] === "," && sau === 0) { out.push(sel.slice(dau, i).trim()); dau = i + 1 }
  }
  out.push(sel.slice(dau).trim())
  return out.filter(Boolean)
}

/* Câu GỘP của PostgREST (mig 206 / 257): `count()`, `<cột>.sum()`, nhóm theo cột thường và cột của bảng nhúng to-one
   (`customer:customers!inner(channel)` → `{ customer: { channel } }`). Không có cột nhóm thì luôn một dòng (`sum` null khi
   không dòng nào khớp, như Postgres); có cột nhóm mà không dòng nào khớp thì mảng rỗng. */
function gopDong(sel, ds) {
  const phan = tachSelect(sel)
  const coDem = phan.includes("count()")
  const cotTong = phan.map((x) => /^([\w.]+)\.sum\(\)$/.exec(x)?.[1]).filter(Boolean)
  const thuong = phan.filter((x) => !x.includes("(") && !x.includes(":"))
  const nhung = phan.map((x) => /^(\w+):\w+(?:!\w+)?\(([^)]*)\)$/.exec(x)).filter(Boolean).map((m) => ({ alias: m[1], cot: m[2].split(",").map((c) => c.trim()).filter(Boolean) }))
  const nhom = new Map()
  for (const r of ds) {
    const g = {}
    for (const c of thuong) g[c] = r[c] ?? null
    for (const n of nhung) {
      const v = Array.isArray(r[n.alias]) ? r[n.alias][0] : r[n.alias]
      g[n.alias] = v == null ? null : Object.fromEntries(n.cot.map((c) => [c, v[c] ?? null]))
    }
    const k = JSON.stringify(g)
    const o = nhom.get(k) || { ...g, ...(coDem ? { count: 0 } : {}), ...(cotTong.length ? { sum: null } : {}) }
    if (coDem) o.count++
    for (const c of cotTong) if (r[c] != null) o.sum = (o.sum ?? 0) + Number(r[c])
    nhom.set(k, o)
  }
  if (nhom.size === 0 && !thuong.length && !nhung.length) return [{ ...(coDem ? { count: 0 } : {}), ...(cotTong.length ? { sum: null } : {}) }]
  return Array.from(nhom.values())
}

export function createFakeSupabase({ tables, rpc = {}, users }) {
  const db = structuredClone(tables)
  for (const t of Object.keys(TIM_KD)) for (const r of db[t] ?? []) ganTimKd(t, r)
  const requests = []
  /* RPC "chưa có trên sổ" giả — chốt đường lùi của màn khi chủ nhà chưa chạy migration: POST /__tat_rpc { fn: ["ten_ham", …] }
     (mảng rỗng = mở lại) → gọi hàm ấy trả 404 PGRST202 đúng như PostgREST khi hàm không có trong schema cache. */
  const rpcTat = new Set()
  /** Lỗi 25P02 đang tiêm — POST /__loi_25p02. */
  const loi25p02 = []
  /* Trigger giả của mig 254: ghi vào sổ khách / nhóm khách / phân công / quyền xem khách (qua bảng hay qua RPC) là số phiên
     sổ khách `danh_muc_ban_phien.phien_khach` tăng — như trigger mức câu lệnh trên sổ thật; POS / bán hàng so số này để
     biết có dùng lại sổ khách trong bản lưu không. */
  const KHACH_BANG = new Set(["customers", "customer_groups", "customer_assignments", "user_permission_overrides", "role_permissions"])
  const dauKhach = () => JSON.stringify(Array.from(KHACH_BANG, (t) => db[t] ?? []))
  const tangPhienKhach = () => {
    const d = (db.danh_muc_ban_phien || [])[0]
    if (d) d.phien_khach = (Number(d.phien_khach) || 1) + 1
  }
  let seq = 1
  const newId = () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
      "access-control-expose-headers": "content-range",
      ...headers,
    })
    res.end(body === undefined ? "" : JSON.stringify(body))
  }

  const userFromAuth = (req) => {
    const tok = (req.headers.authorization || "").replace(/^Bearer /, "")
    try {
      const p = JSON.parse(Buffer.from(tok.split(".")[1], "base64url").toString())
      return users.find((u) => u.id === p.sub) ?? null
    } catch { return null }
  }

  const session = (u) => {
    const now = Math.floor(Date.now() / 1000)
    const authUser = { id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" }
    return {
      access_token: signJwt({ sub: u.id, role: "authenticated", aud: "authenticated", email: u.email, iat: now, exp: now + 3600 }),
      token_type: "bearer", expires_in: 3600, expires_at: now + 3600,
      refresh_token: `rt-${u.id}`, user: authUser,
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x")
    let body = ""
    for await (const c of req) body += c
    const json = body ? (() => { try { return JSON.parse(body) } catch { return body } })() : undefined
    if (req.method === "OPTIONS") return send(res, 204)
    if (url.pathname === "/__log") return send(res, 200, requests)
    if (url.pathname === "/__db") return send(res, 200, db)
    if (url.pathname === "/__tat_rpc") {
      rpcTat.clear()
      for (const f of Array.isArray(json?.fn) ? json.fn : []) rpcTat.add(String(f))
      return send(res, 200, Array.from(rpcTat))
    }
    /* Tiêm lỗi 25P02 như PostgREST thật (chủ nhà 29/10/2026: "current transaction is aborted…" ở Báo cáo nhân viên):
       POST /__loi_25p02 { path: "/rest/v1/stock_entry_lines", chua?: "<chuỗi trong query>", lan: n } → n câu khớp kế tiếp
       trả 500 + mã 25P02 (giao dịch hỏng, không ghi gì). GET xem còn / đã dùng; DELETE gỡ hết. */
    if (url.pathname === "/__loi_25p02") {
      if (req.method === "DELETE") loi25p02.length = 0
      else if (req.method === "POST") loi25p02.push({ path: String(json?.path ?? ""), chua: String(json?.chua ?? ""), con: Number(json?.lan ?? 1), daDung: 0 })
      return send(res, 200, loi25p02)
    }
    {
      const q = (() => { try { return decodeURIComponent(url.search) } catch { return url.search } })()
      const tiem = loi25p02.find((t) => t.con > 0 && url.pathname === t.path && q.includes(t.chua))
      if (tiem) {
        tiem.con -= 1
        tiem.daDung += 1
        requests.push({ method: req.method, path: url.pathname, query: url.search, body: json, loi: "25P02" })
        return send(res, 500, { code: "25P02", details: null, hint: null, message: "current transaction is aborted, commands ignored until end of transaction block" })
      }
    }
    /* `client`: máy chủ Next (createServerClient) hay trình duyệt (createBrowserClient) — @supabase/ssr ghi ở
       X-Client-Info; chốt đếm lượt gọi của trình duyệt dựa vào đây (hồ sơ do máy chủ đọc thì không tính). */
    const entry = { method: req.method, path: url.pathname, query: url.search, body: json, prefer: req.headers.prefer, client: String(req.headers["x-client-info"] ?? "") }
    requests.push(entry)

    // ---- auth ----
    if (url.pathname.startsWith("/auth/v1")) {
      const p = url.pathname.slice(8)
      if (p === "/token") {
        const u = url.searchParams.get("grant_type") === "refresh_token"
          ? users.find((x) => `rt-${x.id}` === json?.refresh_token)
          : users.find((x) => x.email === json?.email && x.password === json?.password)
        if (!u) return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" })
        return send(res, 200, session(u))
      }
      if (p === "/user") {
        const u = userFromAuth(req)
        return u ? send(res, 200, session(u).user) : send(res, 401, { msg: "invalid JWT" })
      }
      if (p === "/logout") return send(res, 204)
      return send(res, 200, {})
    }

    // ---- rpc ----
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice(13)
      if (rpcTat.has(fn)) {
        return send(res, 404, { code: "PGRST202", message: `Could not find the function public.${fn} in the schema cache`, details: null, hint: null })
      }
      const h = rpc[fn]
      if (!h) { entry.unhandled = true; return send(res, 200, null) }
      try {
        const truoc = dauKhach()
        /* Hàm chỉ đọc gọi bằng GET (`rpc(fn, args, { get: true })`, chủ nhà 29/10/2026) — tham số nằm trên URL như PostgREST. */
        const thamSo = req.method === "GET" || req.method === "HEAD" ? Object.fromEntries(url.searchParams) : (json ?? {})
        const out = await h(thamSo, { db, newId, user: userFromAuth(req) })
        if (dauKhach() !== truoc) tangPhienKhach()
        return send(res, 200, out ?? null)
      } catch (e) {
        return send(res, 400, { code: e.code ?? "P0001", message: String(e.message ?? e) })
      }
    }

    // ---- kho file (Storage) — đủ cho ảnh điểm bán: tải lên, xoá, xem bằng URL công khai ----
    /* File ghi vào bảng giả `storage_objects` (bucket_id, name) như `storage.objects` thật — chốt đọc qua /__db.
       Nội dung file không giữ (chốt chỉ cần biết file có / không). */
    if (url.pathname.startsWith("/storage/v1/object/")) {
      const kho = db.storage_objects ?? (db.storage_objects = [])
      const sau = decodeURIComponent(url.pathname.slice("/storage/v1/object/".length))
      if (req.method === "GET" || req.method === "HEAD") {
        const [bucket, ...ten] = sau.replace(/^(public|authenticated)\//, "").split("/")
        const co = kho.some((o) => o.bucket_id === bucket && o.name === ten.join("/"))
        if (!co) return send(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" })
        res.writeHead(200, { "content-type": "image/svg+xml", "access-control-allow-origin": "*" })
        return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#888"/></svg>')
      }
      if (req.method === "POST" || req.method === "PUT") {
        const [bucket, ...ten] = sau.split("/")
        const name = ten.join("/")
        const cu = kho.find((o) => o.bucket_id === bucket && o.name === name)
        if (cu && req.method === "POST" && req.headers["x-upsert"] !== "true") {
          return send(res, 400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" })
        }
        const obj = cu ?? { id: newId(), bucket_id: bucket, name, created_at: new Date().toISOString() }
        if (!cu) kho.push(obj)
        return send(res, 200, { Id: obj.id, Key: `${bucket}/${name}` })
      }
      if (req.method === "DELETE") {
        const bucket = sau.split("/")[0]
        const ten = new Set(Array.isArray(json?.prefixes) ? json.prefixes : [])
        const xoa = kho.filter((o) => o.bucket_id === bucket && ten.has(o.name))
        db.storage_objects = kho.filter((o) => !xoa.includes(o))
        return send(res, 200, xoa)
      }
      return send(res, 400, { message: "storage giả: phương thức chưa hỗ trợ" })
    }

    // ---- bảng ----
    if (!url.pathname.startsWith("/rest/v1/")) return send(res, 404, { message: "not found" })
    const table = url.pathname.slice(9)
    /* View giả (mig 257). `POST /__tat_rpc { fn: ["v_hoa_don_con_lai"] }` = sổ chưa chạy 257 → 404 như PostgREST. */
    const laView = Object.hasOwn(VIEW_GIA, table)
    if (laView && rpcTat.has(table)) return send(res, 404, { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache`, details: null, hint: null })
    if (!laView && !db[table]) { db[table] = []; entry.unknownTable = true }
    const rows = laView ? VIEW_GIA[table](db) : db[table]
    const filters = []
    /* Bảng NHÚNG trong select (`alias:bang!inner(...)` / `!left`): lọc `alias.cot` áp lên các dòng nhúng (mảng
       hoặc một đối tượng); `!inner` thì dòng cha phải còn ít nhất một dòng nhúng khớp; `alias=is.null` = phép
       loại (anti-join) như PostgREST — vd khách "Chưa phân công" (customers × customer_assignments). */
    const nhung = new Map()
    for (const m of (url.searchParams.get("select") || "").matchAll(/(\w+):\w+(!inner|!left)?\(/g)) nhung.set(m[1], { inner: m[2] === "!inner", loc: [], rong: null })
    /* Như PostgREST thật: lọc theo bảng nhúng mà `select` không nhúng nó → 400 PGRST108 (màn quên `kemLocSp` ở một câu là
       câu ấy hỏng — đừng để sổ giả lặng lẽ bỏ qua). Chỉ chốt tên nhúng của bộ lọc sản phẩm. */
    for (const k of url.searchParams.keys()) {
      if (k.startsWith("loc_sp.") && !nhung.has("loc_sp")) {
        return send(res, 400, { code: "PGRST108", details: null, hint: "Verify that 'loc_sp' is included in the 'select' query parameter.", message: "'loc_sp' is not an embedded resource in this request" })
      }
    }
    for (const [k, v] of url.searchParams) {
      if (RESERVED.has(k)) continue
      const cham = k.indexOf(".")
      if (cham > 0 && !k.includes("->>") && nhung.has(k.slice(0, cham))) {
        const f = filterFn(k.slice(cham + 1), v)
        if (f) nhung.get(k.slice(0, cham)).loc.push(f)
        else entry.ignored = [...(entry.ignored ?? []), `${k}=${v}`]
        continue
      }
      if (nhung.has(k) && (v === "is.null" || v === "not.is.null")) {
        nhung.get(k).rong = v === "is.null"
        continue
      }
      if (k === "or") {
        const f = orFn(v)
        if (f) filters.push(f)
        else entry.ignored = [...(entry.ignored ?? []), `${k}=${v}`]
        continue
      }
      if (k === "and") {
        const f = orFn(v, "every")
        if (f) filters.push(f)
        else entry.ignored = [...(entry.ignored ?? []), `${k}=${v}`]
        continue
      }
      const f = filterFn(k, v)
      if (f) filters.push(f)
      else entry.ignored = [...(entry.ignored ?? []), `${k}=${v}`]
    }
    const quaNhung = (r) => {
      for (const [alias, n] of nhung) {
        if (!n.loc.length && n.rong === null) continue
        const v = r[alias]
        const ds = (Array.isArray(v) ? v : v == null ? [] : [v]).filter((e) => n.loc.every((f) => f(e)))
        if (n.inner && ds.length === 0) return false
        if (n.rong === true && ds.length > 0) return false
        if (n.rong === false && ds.length === 0) return false
      }
      return true
    }
    const match = (r) => filters.every((f) => f(r)) && quaNhung(r)

    if (KHACH_BANG.has(table) && (req.method === "POST" || req.method === "PATCH" || req.method === "DELETE")) tangPhienKhach()
    if (req.method === "POST") {
      const input = Array.isArray(json) ? json : [json]
      const upsert = (req.headers.prefer || "").includes("resolution=merge-duplicates")
      const trung = viPhamKhoa(table, rows, input, upsert)
      if (trung) return send(res, 409, trung)
      const out = input.map((r) => {
        if (upsert && r.id) {
          const i = rows.findIndex((x) => x.id === r.id)
          if (i >= 0) { rows[i] = ganTimKd(table, { ...rows[i], ...r }); return rows[i] }
        }
        const row = ganTimKd(table, { id: newId(), created_at: new Date().toISOString(), ...r })
        rows.push(row)
        return row
      })
      const wantObj = (req.headers.accept || "").includes("vnd.pgrst.object")
      return send(res, 201, wantObj ? out[0] : out)
    }
    if (req.method === "PATCH") {
      const hit = rows.filter(match)
      for (const r of hit) ganTimKd(table, Object.assign(r, json))
      const wantObj = (req.headers.accept || "").includes("vnd.pgrst.object")
      return send(res, 200, wantObj ? hit[0] ?? null : hit)
    }
    if (req.method === "DELETE") {
      const hit = rows.filter(match)
      db[table] = rows.filter((r) => !match(r))
      return send(res, 200, hit)
    }

    /* Đọc: nối bảng dòng nhúng (nếu câu có) rồi mới lọc / gộp — `quaNhung` xét mảng dòng thật. */
    const rowsDoc = noiDong(db, table, url.searchParams.get("select") || "", rows)
    let out = rowsDoc.filter(match)
    const order = url.searchParams.get("order")
    if (order) {
      /* Xếp theo ĐỦ các khoá như PostgREST (`a.desc.nullslast,b.desc,id.asc`) — chỉ xét khoá đầu thì các dòng
         cùng ngày xếp lộn, danh sách giả khác danh sách thật. Khoá nhúng (`customer(store_name)`) bỏ qua. */
      const khoa = order.split(",").filter((k) => !k.includes("(")).map((k) => {
        const [col, ...mo] = k.split(".")
        const desc = mo.includes("desc")
        return { col, desc, nullsFirst: mo.includes("nullsfirst") ? true : mo.includes("nullslast") ? false : desc }
      })
      out = [...out].sort((a, b) => {
        for (const { col, desc, nullsFirst } of khoa) {
          const x = a[col], y = b[col]
          if (x == null && y == null) continue
          if (x == null) return nullsFirst ? -1 : 1
          if (y == null) return nullsFirst ? 1 : -1
          const c = x > y ? 1 : x < y ? -1 : 0
          if (c) return desc ? -c : c
        }
        return 0
      })
    }
    const total = out.length
    const range = req.headers.range || req.headers["range"]
    let from = Number(url.searchParams.get("offset") || 0)
    let to = url.searchParams.get("limit") ? from + Number(url.searchParams.get("limit")) - 1 : total - 1
    if (range) { const m = /(\d+)-(\d+)/.exec(range); if (m) { from = +m[1]; to = +m[2] } }
    out = out.slice(from, to + 1)
    const headers = { "content-range": `${total ? from : "*"}-${total ? from + out.length - 1 : ""}/${total}` }
    if (req.method === "HEAD") return send(res, 200, undefined, headers)
    /* Câu gộp: `select=status,count()` (mig 206), `total.sum()`, nhóm theo cột bảng nhúng (mig 257) — xem `gopDong`. */
    const sel = url.searchParams.get("select") || ""
    if (tachSelect(sel).some((x) => x === "count()" || /\.sum\(\)$/.test(x))) {
      /* Như PostgREST 12 thật: bảng nhúng RỖNG (`customer:customers!inner()`) đi cùng câu gộp → 400 42703 — màn từng lặng lẽ
         lùi về đếm từng trạng thái mỗi khi lọc tuyến (chủ nhà 01/11/2026). Nhóm theo tuyến thì nhúng `(channel)`. */
      const rong = tachSelect(sel).map((x) => /^(\w+):\w+(?:!\w+)?\(\s*\)$/.exec(x)?.[1]).find(Boolean)
      if (rong) return send(res, 400, { code: "42703", message: `column "${rong}" does not exist`, details: null, hint: null })
      return send(res, 200, gopDong(sel, rowsDoc.filter(match)))
    }
    if ((req.headers.accept || "").includes("vnd.pgrst.object")) {
      if (out.length !== 1) return send(res, 406, { code: "PGRST116", message: `JSON object requested, ${out.length} rows returned` }, headers)
      return send(res, 200, out[0], headers)
    }
    return send(res, 200, out, headers)
  })

  /**
   * ⚠ REALTIME GIẢ (Phoenix vsn 2.0.0). Không có nó thì kênh không bao giờ vào trạng thái
   *   "đã join", nên lỗi "cannot add postgres_changes callbacks after subscribe()" (chuông gắn
   *   lại kênh cũ chưa rời xong — trắng màn /dashboard trên production 26/09/2026) không hiện
   *   ra được trong chốt. Rời kênh trả lời trễ như mạng thật.
   */
  const wss = new WebSocketServer({ noServer: true })
  server.on("upgrade", (req, socket, head) => {
    if (!req.url.startsWith("/realtime/v1/websocket")) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on("message", (raw) => {
        let m
        try { m = JSON.parse(String(raw)) } catch { return }
        const [joinRef, ref, topic, event] = m
        const reply = (response = {}) => ws.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response }]))
        if (event === "phx_join") reply({ postgres_changes: [] })
        else if (event === "phx_leave") setTimeout(() => { if (ws.readyState === 1) reply() }, 800)
        else reply()
      })
    })
  })

  return { server, requests, db }
}
