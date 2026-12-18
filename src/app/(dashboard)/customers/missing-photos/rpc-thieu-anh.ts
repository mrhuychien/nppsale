/**
 * ĐỌC "ĐIỂM BÁN CÒN THIẾU ẢNH / VỊ TRÍ" QUA RPC (mig 253) — máy chủ lọc + đếm ảnh + phân trang.
 *
 * ⚠ CHỦ NHÀ 23/10/2026 "tốc độ load trang chậm lắm" → rà soát lại: màn này kéo CẢ sổ khách (≈570 KB với 3.000 khách)
 *   + cả bảng ảnh về rồi lọc trên máy, vẽ hết — đo điện thoại 4G: 5,9 giây. Nay chỉ nhận trang đang xem kèm tổng số.
 * ⚠ Sổ chưa chạy mig 253 → PostgREST báo không có hàm (`chuaCoRpc`) → màn lùi về cách cũ (`doc-anh.ts`), không báo lỗi.
 * Tách khỏi `page.tsx` để chốt chạy được bằng một client giả.
 */
import { chuaCoRpc } from "@/lib/supabase/chua-co-rpc"
import { ghepTrang } from "@/lib/list/ghep-trang"
import { bangDemNv, type DemNv } from "@/lib/customers/diem-ban-theo-nv"

export { chuaCoRpc, ghepTrang }

export const TRANG_THIEU_ANH = 50

export type TabThieu = "all" | "no_photo" | "no_gps"
export const TAB_THIEU: TabThieu[] = ["all", "no_photo", "no_gps"]

export interface DongThieuAnh {
  id: string
  store_name: string
  address: string | null
  phone: string | null
  gps_lat: number | null
  gps_lng: number | null
  photoCount: number
}
export interface DongChoDuyet extends DongThieuAnh {
  daDuyet: boolean
  soYeuCau: number
}
/** Một điểm bán ĐÃ DUYỆT ảnh + vị trí (mig 267). */
export interface DongDaDuyet extends DongThieuAnh {
  /** Yêu cầu đổi ảnh / vị trí đang chờ — điểm ấy nằm ở cả tab Chờ duyệt. */
  soYeuCau: number
  /** `photo_approved_at` (ISO). */
  duyetLuc: string | null
  /** Tên người duyệt; người đã bị xoá → null. */
  nguoiDuyet: string | null
}

type LoiRpc = { message?: string; code?: string } | null
type Rpc = {
  rpc: (fn: string, args: Record<string, unknown>, opts?: { get?: boolean }) => PromiseLike<{ data: unknown; error: LoiRpc }>
}
type DongTho = {
  id: string
  store_name: string
  address?: string | null
  phone?: string | null
  gps_lat?: number | string | null
  gps_lng?: number | string | null
  photo_count?: number | string | null
  total_count?: number | string | null
  da_duyet?: boolean | null
  so_yeu_cau?: number | string | null
  duyet_luc?: string | null
  nguoi_duyet?: string | null
}

const so =(x: number | string | null | undefined) => (x == null || x === "" ? null : Number(x))

function dongChung(r: DongTho): DongThieuAnh {
  return {
    id: r.id,
    store_name: r.store_name,
    address: r.address ?? null,
    phone: r.phone ?? null,
    gps_lat: so(r.gps_lat),
    gps_lng: so(r.gps_lng),
    photoCount: Number(r.photo_count) || 0,
  }
}

function dong(r: DongTho): DongChoDuyet {
  return { ...dongChung(r), daDuyet: !!r.da_duyet, soYeuCau: Number(r.so_yeu_cau) || 0 }
}

function dongDaDuyet(r: DongTho): DongDaDuyet {
  return {
    ...dongChung(r),
    soYeuCau: Number(r.so_yeu_cau) || 0,
    duyetLuc: r.duyet_luc ?? null,
    nguoiDuyet: r.nguoi_duyet?.trim() || null,
  }
}

async function goi<T>(
  sb: Rpc, fn: string, args: Record<string, unknown>, doi: (r: DongTho) => T
): Promise<{ rows: T[]; tong: number | null }> {
  const { data, error } = await sb.rpc(fn, args)
  if (error) throw Object.assign(new Error(error.message || fn), { code: error.code })
  const ds = (Array.isArray(data) ? data : []) as DongTho[]
  /* `total_count` giống nhau ở mọi dòng; trang rỗng (offset vượt) thì không biết tổng → null, nơi gọi giữ số cũ. */
  return { rows: ds.map(doi), tong: ds.length > 0 ? Number(ds[0].total_count) || ds.length : args.p_offset === 0 ? 0 : null }
}

/**
 * Lọc theo NV CHÍNH (mig 264): `null` = mọi khách người xem thấy; `CHUA_PHAN_CONG` = chưa có NV chính; còn lại = mã NV.
 * ⚠ Chỉ gửi `p_nv` khi ĐANG lọc: không lọc thì câu gọi y như bản mig 253 — sổ chưa chạy 264 vẫn chạy được.
 */
export type LocNv = string | null
const theoNv = (nv: LocNv) => (nv ? { p_nv: nv } : {})

/** Một trang điểm bán còn thiếu của một tab. */
export function docTrangThieuAnh(sb: Rpc, tab: TabThieu, offset: number, limit = TRANG_THIEU_ANH, nv: LocNv = null) {
  return goi(sb, "khach_thieu_anh", { p_tab: tab, p_offset: offset, p_limit: limit, ...theoNv(nv) }, dong)
}

/** Một trang điểm bán chờ duyệt (mig 244) — kèm `daDuyet`, `soYeuCau`. */
export function docTrangChoDuyet(sb: Rpc, offset: number, limit = TRANG_THIEU_ANH, nv: LocNv = null) {
  return goi(sb, "khach_cho_duyet_anh", { p_offset: offset, p_limit: limit, ...theoNv(nv) }, dong)
}

/**
 * Một trang điểm bán ĐÃ DUYỆT (mig 267 — chủ nhà 18/12/2026: "thêm phần chờ duyệt và đã duyệt"), duyệt mới trước — kèm lúc
 * duyệt, người duyệt, yêu cầu đổi đang chờ. Sổ chưa chạy 267 thì NÉM lỗi `chuaCoRpc` như mọi hàm khác — nơi gọi phải tự bắt
 * (ẩn tab Đã duyệt), đừng để lỗi ấy rơi vào đường lùi cũ của mig 253.
 */
export function docTrangDaDuyet(sb: Rpc, offset: number, limit = TRANG_THIEU_ANH, nv: LocNv = null) {
  return goi(sb, "khach_da_duyet_anh", { p_offset: offset, p_limit: limit, ...theoNv(nv) }, dongDaDuyet)
}

/** Ném lỗi của câu đếm (mã giữ nguyên — `chuaCoRpc` / `errorMessage` đọc được). */
function nem(error: NonNullable<LoiRpc>, fn: string): never {
  throw Object.assign(new Error(error.message || fn), { code: error.code })
}

/**
 * Số điểm bán theo NV chính — `khach_thieu_anh_theo_nv` (mig 264: còn thiếu + chờ duyệt) và `khach_da_duyet_theo_nv` (mig 267:
 * đã duyệt), cùng luật lọc các hàm danh sách, gọi CÙNG LÚC. `null` = sổ chưa chạy 264 (màn ẩn ô Nhân viên, không phải lỗi); sổ
 * chưa chạy 267 thì số Đã duyệt là 0 (tab ấy cũng ẩn). Lỗi khác thì NÉM. Hàm STABLE → gọi GET (hết giờ được thử lại, không bị
 * coi là câu ghi).
 */
export async function docDemTheoNv(sb: Rpc): Promise<Map<string, DemNv> | null> {
  const [thieu, daDuyet] = await Promise.all([
    sb.rpc("khach_thieu_anh_theo_nv", {}, { get: true }),
    sb.rpc("khach_da_duyet_theo_nv", {}, { get: true }),
  ])
  if (thieu.error) {
    if (chuaCoRpc(thieu.error)) return null
    nem(thieu.error, "khach_thieu_anh_theo_nv")
  }
  if (daDuyet.error && !chuaCoRpc(daDuyet.error)) nem(daDuyet.error, "khach_da_duyet_theo_nv")
  const mang = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
  return bangDemNv(
    mang(thieu.data) as Parameters<typeof bangDemNv>[0],
    daDuyet.error ? [] : (mang(daDuyet.data) as NonNullable<Parameters<typeof bangDemNv>[1]>)
  )
}
