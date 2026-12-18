"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "@/components/ui/link"
import { createClient } from "@/lib/supabase/client"
import { useAuth } from "@/hooks/use-auth"
import { useRoleGuard } from "@/hooks/use-role-guard"
import { PageHeader } from "@/components/ui/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/ui/empty-state"
import { SegmentedScroller } from "@/components/ui/segmented-scroller"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Camera, MapPin, Navigation, CheckCircle2, AlertTriangle, ShieldCheck, Eye } from "lucide-react"
import { MAX_PHOTOS, linkAnhDiemBan } from "@/lib/customers/photos"
import { truncationWarning } from "@/lib/supabase/aggregate"
import { errorMessage } from "@/lib/errors"
import { formatDate } from "@/lib/utils"
import { canDuyet, demAnhTheoKhach, docDuyetAnh, docKhachDangBan } from "./doc-anh"
import { canApprovePhotos, chuaCoDuyetAnh } from "@/lib/customers/photo-approval"
import {
  TAB_THIEU, TRANG_THIEU_ANH, chuaCoRpc, docDemTheoNv, docTrangChoDuyet, docTrangDaDuyet, docTrangThieuAnh, ghepTrang,
  type DongChoDuyet, type DongDaDuyet, type DongThieuAnh, type LocNv,
} from "./rpc-thieu-anh"
import {
  duongDanVoiNv, luaChonNhanVien, nvTuDuongDan, type DemNv, type NguoiNv, type TabDiemBan,
} from "@/lib/customers/diem-ban-theo-nv"

type Row = DongThieuAnh

type Tab = TabDiemBan

const TAB_LABEL: Record<Tab, string> = {
  all: "Còn thiếu",
  no_photo: "Chưa có ảnh",
  no_gps: "Chưa có vị trí",
  approval: "Chờ duyệt",
  approved: "Đã duyệt",
}

/** Một dòng nói tab duyệt chứa gì — NVBH cũng xem hai tab này (chủ nhà 18/12/2026). */
const GHI_CHU_TAB: Partial<Record<Tab, string>> = {
  approval: "Chưa duyệt ảnh + vị trí, hoặc có yêu cầu đổi đang chờ duyệt.",
  approved: "Mới duyệt trước. Thay ảnh, dời vị trí điểm bán đã duyệt phải chờ duyệt lại.",
}

/** Trạng thái duyệt ảnh (mig 244); null = máy chủ chưa có bước duyệt. */
type Duyet = { approved: Set<string>; pending: Map<string, number> }

/** Nút mở khối ảnh điểm bán: người duyệt "Mở để duyệt"; người khác (NVBH…) chỉ xem — duyệt là việc của người có quyền duyệt. */
function NutMoDiemBan({ id, duyet }: { id: string; duyet: boolean }) {
  return (
    <Button asChild variant={duyet ? "default" : "outline"} className="h-11 shrink-0 text-[12px]">
      <Link href={linkAnhDiemBan(id)}>
        {duyet ? <ShieldCheck className="mr-1 h-3.5 w-3.5" /> : <Eye className="mr-1 h-3.5 w-3.5" />}
        {duyet ? "Mở để duyệt" : "Xem điểm bán"}
      </Link>
    </Button>
  )
}

/**
 * Danh sách điểm bán còn thiếu ảnh hoặc vị trí.
 *
 * Đây là đích của thông báo nhắc nhở: mở ra là thấy ngay việc cần làm,
 * kèm nút chỉ đường tới nơi. Không có màn này thì thông báo "12 điểm bán
 * chưa có ảnh" chỉ là một lời trách, không phải một việc làm được.
 *
 * RLS tự lọc: NVBH chỉ thấy khách mình phụ trách, nên KHÔNG có ô lọc nhân viên.
 * Người khác (chủ / quản lý…) có ô "Nhân viên phụ trách" — chủ nhà 27/11/2026: "thêm lọc theo nhân viên bán hàng để xem nhân
 * viên bán hàng nào còn bao nhiêu điểm chưa cập nhật": mỗi NV kèm số điểm theo tab đang xem (máy chủ đếm, mig 264), chọn
 * một người thì danh sách + số trên tab chỉ còn điểm bán của người ấy (NV chính — như bộ lọc Nhân viên của danh sách khách).
 *
 * Chờ duyệt + Đã duyệt cho MỌI vai (chủ nhà 18/12/2026: "Trong Bán hàng> Điểm bán cần cập nhật của nhân viên, thêm phần chờ
 * duyệt và đã duyệt"): trước đó tab Chờ duyệt chỉ người duyệt mới thấy. NVBH xem điểm bán của mình (RLS) với nút "Xem điểm
 * bán"; người duyệt có "Mở để duyệt". Đã duyệt đọc qua `khach_da_duyet_anh` (mig 267) — sổ chưa chạy thì chỉ ẩn tab ấy.
 *
 * ⚠ HAI ĐƯỒNG ĐỌC (chủ nhà 23/10/2026 "tốc độ load trang chậm lắm"): sổ có RPC mig 253 thì máy chủ lọc + đếm + phân
 *   trang, máy chỉ nhận trang đang xem; sổ chưa có thì lùi về cách cũ (kéo cả sổ khách + cả bảng ảnh về lọc trên máy).
 */
export default function MissingPhotosPage() {
  const { user } = useAuth()
  const { loading: authLoading } = useRoleGuard("customers")
  const supabase = createClient()

  const [rows, setRows] = useState<Row[]>([])
  /** Đường cũ: mọi điểm bán đang hoạt động (kể cả đã đủ ảnh) — tab "Chờ duyệt" cần cả những điểm bán ấy. */
  const [allRows, setAllRows] = useState<Row[]>([])
  const [duyet, setDuyet] = useState<Duyet | null>(null)
  const canApprove = canApprovePhotos(user?.role)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>("all")
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** `true` = đường RPC (máy chủ phân trang); `false` = đường cũ; `null` = chưa biết. */
  const [rpc, setRpc] = useState<boolean | null>(null)
  const cheDo = useRef<"rpc" | "cu" | null>(null)
  /** Tổng số dòng khớp từng tab (đường RPC) — số trên tab + nút Tải thêm. */
  const [tong, setTong] = useState<Partial<Record<Tab, number>>>({})
  const [choDuyetRpc, setChoDuyetRpc] = useState<DongChoDuyet[]>([])
  const [daDuyetRpc, setDaDuyetRpc] = useState<DongDaDuyet[]>([])
  /**
   * Tab Đã duyệt (mig 267): `false` = sổ chưa có hàm → ẩn tab, thôi hỏi. Ref cho `taiRpc` đọc mà không phải tạo lại hàm (tạo
   * lại `taiRpc` là `load` đổi → tải lại cả màn); state cho lúc vẽ.
   */
  const daDuyetCo = useRef<boolean | null>(null)
  const [coDaDuyet, setCoDaDuyet] = useState(false)
  const [dangThem, setDangThem] = useState(false)

  /* ---------------- Lọc theo nhân viên (mig 264) — không cho NVBH (RLS: chỉ thấy khách mình) ---------------- */
  const laNvbh = user?.role === "sales"
  /** NV đang lọc (`null` = tất cả). Ghi trên đường dẫn `?nv=` — mở hồ sơ khách rồi lùi về vẫn giữ người đang xem. */
  const [nv, setNv] = useState<LocNv>(() => (typeof window === "undefined" ? null : nvTuDuongDan(window.location.search)))
  /** Số điểm bán theo NV; `null` = sổ chưa chạy 264 hoặc chưa đọc được → ẩn ô. */
  const [demNv, setDemNv] = useState<Map<string, DemNv> | null>(null)
  const [nguoiNv, setNguoiNv] = useState<NguoiNv[]>([])
  const [loiNv, setLoiNv] = useState<string | null>(null)
  const [lanDocNv, setLanDocNv] = useState(0)
  const chonNv = (v: LocNv) => {
    setNv(v)
    try {
      window.history.replaceState(window.history.state, "", duongDanVoiNv(window.location.href, v))
    } catch {
      /* không ghi được đường dẫn thì thôi — lọc vẫn chạy */
    }
  }
  const chonNvRef = useRef(chonNv)
  chonNvRef.current = chonNv
  useEffect(() => {
    if (!user?.org_id || laNvbh) return
    let bo = false
    ;(async () => {
      try {
        const [dem, nguoi] = await Promise.all([
          docDemTheoNv(supabase),
          supabase.from("users").select("id, full_name, role, is_active").order("full_name"),
        ])
        if (bo) return
        if (nguoi.error) throw nguoi.error
        setNguoiNv((nguoi.data as NguoiNv[]) || [])
        setDemNv(dem)
        setLoiNv(null)
        /* Sổ chưa chạy 264: bỏ lọc cũ trên đường dẫn — gửi p_nv lên hàm cũ là lỗi. */
        if (!dem) chonNvRef.current(null)
      } catch (err) {
        if (!bo) setLoiNv(errorMessage(err))
      }
    })()
    return () => { bo = true }
  }, [user?.org_id, laNvbh, lanDocNv]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- Đường cũ: sổ chưa có RPC mig 253 ---------------- */
  const taiCachCu = useCallback(async () => {
    // Hai truy vấn rồi ghép ở máy khách, KHÔNG dùng anti-join qua embed:
    // PostgREST không diễn đạt được "khách CHƯA có ảnh nào" một cách
    // chắc chắn, và một embed hiểu sai sẽ trả ra danh sách rỗng trông y
    // như "đã làm xong hết".
    //
    // ⚠ ĐỌC ĐỦ CẢ HAI BẢNG (xem `doc-anh.ts`) — `.limit(CAP)` cũ bị trần
    //   1.000 dòng cắt, khách đã có ảnh bị đếm 0 ảnh.
    let customers: Array<Omit<Row, "photoCount">> = []
    let counts = new Map<string, number>()
    try {
      const [custRes, photoRes] = await Promise.all([
        docKhachDangBan<Omit<Row, "photoCount">>(supabase, "id, store_name, address, phone, gps_lat, gps_lng", null),
        demAnhTheoKhach(supabase, null),
      ])
      customers = custRes.rows
      counts = photoRes.counts
      // ⚠ Bảng ảnh chạm trần thì "0 ảnh" có thể là SAI — cũng phải nói ra.
      setTruncated(custRes.truncated || photoRes.truncated)
    } catch (err) {
      setError(errorMessage(err))
      setRows([])
      return
    }
    const all = customers.map((c) => ({ ...c, photoCount: counts.get(c.id) ?? 0 }))
    setAllRows(all)
    setRows(all.filter((c) => c.photoCount === 0 || c.gps_lat == null || c.gps_lng == null))
    // Chờ duyệt (mig 244) — mọi vai (chủ nhà 18/12/2026; NVBH: RLS chỉ còn khách mình). Máy chủ chưa chạy migration thì ẩn
    // tab, không làm hỏng cả màn. Đường này không có tab Đã duyệt (cần mig 267 — sổ đã có 267 thì có cả 253).
    try {
      const d = await docDuyetAnh(supabase, null)
      setDuyet({ approved: d.approved, pending: d.pending })
      if (d.truncated) setTruncated(true)
    } catch (err) {
      setDuyet(null)
      if (!chuaCoDuyetAnh(err)) setError(errorMessage(err))
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Một trang Đã duyệt (mig 267). Sổ chưa chạy 267 → `null` + ẩn tab. Bắt NGAY ở đây: lỗi "chưa có hàm" rơi ra ngoài là `load`
   * tưởng sổ thiếu mig 253, lùi cả màn về cách cũ.
   */
  const docDaDuyet = useCallback(async (offset: number, limit: number, nvLoc: LocNv) => {
    if (daDuyetCo.current === false) return null
    try {
      const kq = await docTrangDaDuyet(supabase, offset, limit, nvLoc)
      daDuyetCo.current = true
      return kq
    } catch (err) {
      if (!chuaCoRpc(err)) throw err
      daDuyetCo.current = false
      return null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- Đường RPC: trang đầu của tab đang xem + tổng của các tab còn lại (1 dòng mỗi câu) ---------------- */
  const taiRpc = useCallback(async (t: Tab, nvLoc: LocNv, conHieuLuc: () => boolean) => {
    const coTrang = (k: Tab) => (k === t ? TRANG_THIEU_ANH : 1)
    const [thieu, cd, dd] = await Promise.all([
      Promise.all(TAB_THIEU.map((k) => docTrangThieuAnh(supabase, k, 0, coTrang(k), nvLoc))),
      docTrangChoDuyet(supabase, 0, coTrang("approval"), nvLoc),
      docDaDuyet(0, coTrang("approved"), nvLoc),
    ])
    if (!conHieuLuc()) return
    const i = TAB_THIEU.findIndex((k) => k === t)
    if (i >= 0) setRows(thieu[i].rows)
    if (t === "approval") {
      setChoDuyetRpc(cd.rows)
      setDuyet({ approved: new Set(cd.rows.filter((r) => r.daDuyet).map((r) => r.id)), pending: new Map(cd.rows.map((r) => [r.id, r.soYeuCau])) })
    } else {
      /* Tab Chờ duyệt hiện ra; danh sách của nó đọc khi bấm vào. */
      setDuyet((cu) => cu ?? { approved: new Set(), pending: new Map() })
    }
    if (t === "approved") {
      if (dd) setDaDuyetRpc(dd.rows)
      else setTab("all") // tab vừa ẩn (sổ không còn hàm) — đừng đứng trên tab không có trên thanh
    }
    setCoDaDuyet(dd !== null)
    const tongMoi: Partial<Record<Tab, number>> = { approval: cd.tong ?? 0 }
    TAB_THIEU.forEach((k, j) => { tongMoi[k] = thieu[j].tong ?? 0 })
    if (dd) tongMoi.approved = dd.tong ?? 0
    setTong(tongMoi)
  }, [docDaDuyet]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Lượt tải mới nhất — đổi tab / người lọc giữa chừng thì kết quả lượt cũ bỏ đi, không đè lên lượt mới. */
  const luotTai = useRef(0)
  const load = useCallback(async (t: Tab, nvLoc: LocNv) => {
    if (!user?.org_id) return
    /* Đường cũ đã tải đủ một lần — đổi tab chỉ lọc trên máy. */
    if (cheDo.current === "cu") return
    const luot = ++luotTai.current
    const conHieuLuc = () => luot === luotTai.current
    setLoading(true)
    setError(null)
    try {
      await taiRpc(t, nvLoc, conHieuLuc)
      cheDo.current = "rpc"
      setRpc(true)
    } catch (err) {
      if (!conHieuLuc()) return
      if (cheDo.current === null && chuaCoRpc(err) && !nvLoc) {
        cheDo.current = "cu"
        setRpc(false)
        await taiCachCu()
      } else {
        setError(errorMessage(err))
      }
    }
    if (conHieuLuc()) setLoading(false)
  }, [user?.org_id, taiRpc, taiCachCu])

  /* NVBH không lọc theo người (RLS đã chỉ còn khách mình) — `?nv=` dán từ máy khác cũng bỏ qua. */
  const nvDangLoc: LocNv = laNvbh ? null : nv
  useEffect(() => { load(tab, nvDangLoc) }, [load, tab, nvDangLoc])

  const choDuyet: Row[] = rpc ? choDuyetRpc : duyet ? canDuyet(allRows, duyet) : []
  const shown: Row[] =
    tab === "approval"
      ? choDuyet
      : tab === "approved"
        ? daDuyetRpc
        : rpc
          ? rows
          : rows.filter((r) => {
              if (tab === "no_photo") return r.photoCount === 0
              if (tab === "no_gps") return r.gps_lat == null || r.gps_lng == null
              return true
            })
  const tabs: Tab[] = ["all", "no_photo", "no_gps"]
  if (duyet) tabs.push("approval")
  if (rpc === true && coDaDuyet) tabs.push("approved")
  const demTab = (t: Tab): number | undefined =>
    rpc
      ? tong[t]
      : t === "approval"
        ? choDuyet.length
        : rows.filter((r) => (t === "no_photo" ? r.photoCount === 0 : t === "no_gps" ? r.gps_lat == null || r.gps_lng == null : true)).length
  /* Còn dòng chưa tải (đường RPC) → nút Tải thêm. */
  const conThem = rpc === true && (tong[tab] ?? 0) > shown.length

  const themTrang = useCallback(async () => {
    setDangThem(true)
    try {
      if (tab === "approval") {
        const kq = await docTrangChoDuyet(supabase, choDuyetRpc.length, TRANG_THIEU_ANH, nvDangLoc)
        setChoDuyetRpc((cu) => ghepTrang(cu, kq.rows))
        setDuyet((cu) => ({
          approved: new Set([...Array.from(cu?.approved ?? []), ...kq.rows.filter((r) => r.daDuyet).map((r) => r.id)]),
          pending: new Map([...Array.from(cu?.pending ?? []), ...kq.rows.map((r) => [r.id, r.soYeuCau] as const)]),
        }))
        if (kq.tong != null) setTong((cu) => ({ ...cu, approval: kq.tong ?? 0 }))
      } else if (tab === "approved") {
        const kq = await docTrangDaDuyet(supabase, daDuyetRpc.length, TRANG_THIEU_ANH, nvDangLoc)
        setDaDuyetRpc((cu) => ghepTrang(cu, kq.rows))
        if (kq.tong != null) setTong((cu) => ({ ...cu, approved: kq.tong ?? 0 }))
      } else {
        const kq = await docTrangThieuAnh(supabase, tab, rows.length, TRANG_THIEU_ANH, nvDangLoc)
        setRows((cu) => ghepTrang(cu, kq.rows))
        if (kq.tong != null) setTong((cu) => ({ ...cu, [tab]: kq.tong ?? 0 }))
      }
    } catch (err) {
      setError(errorMessage(err))
    }
    setDangThem(false)
  }, [tab, rows.length, choDuyetRpc.length, daDuyetRpc.length, nvDangLoc]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Lựa chọn của ô Nhân viên — số theo tab đang xem, nhiều trước. */
  const luaChonNv = useMemo(() => (demNv ? luaChonNhanVien(demNv, nguoiNv, tab) : []), [demNv, nguoiNv, tab])
  const coLocNv = !laNvbh && rpc === true && demNv !== null
  const tenNvDangLoc = nvDangLoc ? luaChonNv.find((o) => o.id === nvDangLoc)?.ten ?? null : null

  if (authLoading) return <Skeleton className="h-96" />

  return (
    <div className="space-y-4 pb-nav lg:pb-0">
      <PageHeader
        title="Điểm bán cần cập nhật"
        description="Tạo danh sách trước, chụp ảnh và lấy vị trí khi tới nơi."
        backHref="/customers"
      />

      {coLocNv && (
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3" data-testid="loc-nv-diem-ban">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Nhân viên phụ trách</span>
          <Select value={nvDangLoc ?? "all"} onValueChange={(v) => chonNv(v === "all" ? null : v)}>
            <SelectTrigger aria-label="Nhân viên phụ trách" className="h-11 w-full rounded-xl font-semibold sm:w-80">
              <SelectValue placeholder="Tất cả nhân viên" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả nhân viên</SelectItem>
              {luaChonNv.map((o) => (
                <SelectItem key={o.id} value={o.id}>{o.nhan}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {!laNvbh && loiNv && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-error" data-testid="loi-nv-diem-ban">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> Chưa đọc được số điểm bán theo nhân viên: {loiNv}
          <Button variant="outline" size="sm" className="h-8" onClick={() => setLanDocNv((n) => n + 1)}>Thử lại</Button>
        </p>
      )}

      <SegmentedScroller
        segments={tabs.map((t) => ({ key: t, label: TAB_LABEL[t], count: demTab(t) }))}
        value={tab}
        onChange={(t) => t && setTab(t as Tab)}
        ariaLabel="Lọc điểm bán còn thiếu"
      />
      {GHI_CHU_TAB[tab] && (
        <p className="text-xs text-on-surface-variant" data-testid="ghi-chu-tab-duyet">{GHI_CHU_TAB[tab]}</p>
      )}

      {error && (
        <p className="flex items-start gap-1.5 text-sm font-semibold text-error">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      {truncated && (
        <p className="flex items-start gap-1.5 text-xs font-semibold text-error">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Danh sách chạm trần nạp — còn nữa nhưng chưa nạp hết. {truncationWarning()}
        </p>
      )}

      {loading ? (
        <Skeleton className="h-64" />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={
            tab === "approved"
              ? <ShieldCheck className="h-8 w-8 text-on-surface-variant" />
              : <CheckCircle2 className="h-8 w-8 text-tertiary" />
          }
          title={
            (tab === "approval"
              ? "Không có điểm bán nào chờ duyệt"
              : tab === "approved"
                ? "Chưa có điểm bán nào được duyệt"
                : "Không còn điểm bán nào thiếu") +
            (tenNvDangLoc ? ` — ${tenNvDangLoc}` : "")
          }
          description={
            tab === "approval"
              ? "Ảnh + vị trí của mọi điểm bán đã được duyệt, không có yêu cầu đổi nào đang chờ."
              : tab === "approved"
                ? "Điểm bán được duyệt ảnh + vị trí sẽ hiện ở đây."
                : "Mọi điểm bán đang hoạt động đều đã có ảnh và vị trí."
          }
        />
      ) : tab === "approval" && duyet ? (
        <div className="space-y-2" data-testid="ds-cho-duyet-anh">
          {shown.map((r) => {
            const soYeuCau = duyet.pending.get(r.id) ?? 0
            const chuaDuyet = !duyet.approved.has(r.id)
            return (
              <div key={r.id} className="flex items-center justify-between gap-2 rounded-xl border border-outline-variant p-3">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-bold">{r.store_name}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {chuaDuyet && <Badge variant="warning">Chưa duyệt ảnh + vị trí</Badge>}
                    {soYeuCau > 0 && <Badge variant="warning">{soYeuCau} yêu cầu đổi chờ duyệt</Badge>}
                    <Badge variant="secondary">{r.photoCount}/{MAX_PHOTOS} ảnh</Badge>
                  </div>
                </div>
                <NutMoDiemBan id={r.id} duyet={canApprove} />
              </div>
            )
          })}
        </div>
      ) : tab === "approved" ? (
        <div className="space-y-2" data-testid="ds-da-duyet-anh">
          {daDuyetRpc.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 rounded-xl border border-outline-variant p-3">
              <div className="min-w-0">
                <p className="truncate text-[15px] font-bold">{r.store_name}</p>
                <p className="truncate text-xs text-on-surface-variant">{r.address || "Chưa có địa chỉ"}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <Badge variant="success">
                    <ShieldCheck className="mr-1 h-3 w-3" /> Đã duyệt
                  </Badge>
                  {r.photoCount === 0 ? (
                    <Badge variant="warning">Chưa có ảnh</Badge>
                  ) : (
                    <Badge variant="secondary">{r.photoCount}/{MAX_PHOTOS} ảnh</Badge>
                  )}
                  {(r.gps_lat == null || r.gps_lng == null) && <Badge variant="warning">Chưa có vị trí</Badge>}
                  {r.soYeuCau > 0 && <Badge variant="warning">{r.soYeuCau} yêu cầu đổi chờ duyệt</Badge>}
                </div>
                {r.duyetLuc && (
                  <p className="mt-1 text-xs text-on-surface-variant" data-testid="duyet-luc">
                    Duyệt {formatDate(r.duyetLuc)}{r.nguoiDuyet ? ` · ${r.nguoiDuyet}` : ""}
                  </p>
                )}
              </div>
              {/* Điểm đã duyệt mà đang có yêu cầu đổi thì người duyệt vẫn còn việc ở đó. */}
              <NutMoDiemBan id={r.id} duyet={canApprove && r.soYeuCau > 0} />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map((r) => {
            const noPhoto = r.photoCount === 0
            const noGps = r.gps_lat == null || r.gps_lng == null
            return (
              <div key={r.id} className="rounded-xl border border-outline-variant p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-bold">{r.store_name}</p>
                    <p className="truncate text-xs text-on-surface-variant">
                      {r.address || "Chưa có địa chỉ"}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {noPhoto ? (
                      <Badge variant="warning">Chưa có ảnh</Badge>
                    ) : (
                      <Badge variant="secondary">{r.photoCount}/{MAX_PHOTOS} ảnh</Badge>
                    )}
                    {noGps && <Badge variant="warning">Chưa có vị trí</Badge>}
                  </div>
                </div>

                <div className="mt-2 grid grid-cols-2 gap-2">
                  {/* Chỉ đường CHỈ khi thật sự có toạ độ. Điểm bán chưa
                      ghim mà vẫn hiện nút là dẫn người ta đi lạc. */}
                  {!noGps ? (
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&destination=${r.gps_lat},${r.gps_lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tap flex h-11 items-center justify-center gap-1 rounded-lg border border-outline-variant text-[12px] font-semibold"
                    >
                      <Navigation className="h-3.5 w-3.5" /> Chỉ đường
                    </a>
                  ) : r.address ? (
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(r.address)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tap flex h-11 items-center justify-center gap-1 rounded-lg border border-dashed border-outline-variant text-[12px] font-semibold"
                    >
                      <MapPin className="h-3.5 w-3.5" /> Theo địa chỉ
                    </a>
                  ) : (
                    <span className="flex h-11 items-center justify-center rounded-lg border border-dashed border-outline-variant text-[12px] text-on-surface-variant">
                      Không có địa chỉ
                    </span>
                  )}
                  {/* Mở thẳng khối ảnh điểm bán, không phải cuộn xuống tìm (chủ nhà 20/10/2026). */}
                  <Button asChild className="h-11 text-[12px]">
                    <Link href={linkAnhDiemBan(r.id)}>
                      <Camera className="mr-1 h-3.5 w-3.5" /> Mở để chụp
                    </Link>
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {!loading && conThem && (
        <div className="flex flex-col items-center gap-1 pt-1">
          <p className="text-xs text-on-surface-variant">Đã hiển thị {shown.length} / {tong[tab] ?? 0} điểm bán</p>
          <Button variant="outline" className="h-11 w-full sm:w-auto" onClick={themTrang} disabled={dangThem}>
            {dangThem ? "Đang tải…" : `Tải thêm ${Math.min(50, (tong[tab] ?? 0) - shown.length)} điểm bán`}
          </Button>
        </div>
      )}
    </div>
  )
}
