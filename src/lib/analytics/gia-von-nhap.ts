/**
 * GIÁ VỐN = GIÁ NHẬP — một luật cho MỌI màn có lợi nhuận.
 *
 * ⚠ CHỦ NHÀ 10/12/2026: "Lợi nhuận ko cần phức tạp vậy, lấy luôn giá bán - giá nhập (trường giá nhập trong sản phẩm hoặc giá
 *   trong phiếu nhập gần nhất (nếu có))" — hỏi lại, chốt: MỌI màn có lợi nhuận (cả hàm máy chủ), giá phiếu nhập gần nhất TRƯỚC.
 *
 * - Giá vốn một dòng = SL × giá nhập của ĐÚNG đơn vị dòng (`giaNhapDonVi`): bảng giá nhập (mig 234 — phiếu nhập hoàn thành gần
 *   nhất tự ghi, sửa tay ở màn Bảng giá nhập) của đúng đơn vị → giá đơn vị cơ sở × hệ số → đơn vị khác quy đổi →
 *   `products.cost_price` (ô "Giá vốn" của sản phẩm, mỗi đơn vị cơ sở) × hệ số → 0. Hệ số: số CHỤP trên dòng hoá đơn
 *   (`conversion_factor`), dòng trả tra danh mục — như `soLuongCoSo`.
 * - Bán: dòng hoá đơn đã ghi sổ (bỏ hàng đổi), vào ngày HĐ. Trả: dòng phiếu trả (bỏ hàng đổi), vào ngày trừ doanh số
 *   (`revenue_date`) — CÙNG ngày với tiền trả. Lãi gộp = doanh thu thuần − (giá vốn bán − giá vốn trả).
 * - Dùng GIÁ HIỆN TẠI của bảng giá nhập: giá nhập đổi thì lợi nhuận các kỳ đã qua đổi theo.
 * - KHÔNG đọc phiếu xuất kho / lô nữa: giá vốn bình quân, dòng bán vượt tồn chưa có giá, phiếu nhập hoàn thành muộn, phiếu xuất
 *   ghi sổ khác ngày HĐ, xuất trả NCC / xuất kho lẻ — không cái nào còn chạm được lợi nhuận.
 * - Máy chủ cùng luật: `_gia_nhap_don_vi` + `finance_pnl` (mig 266). Sửa một bên thì sửa cả hai — bộ thử
 *   `scripts/sql/thu-266-gia-von-theo-gia-nhap.sql` so từng bước với đáp án của hàm này.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { fetchAllForAggregate } from "@/lib/supabase/aggregate"
import { giaNhapDonVi, laChuaCoBang, type GiaNhap, type HangCoGiaNhap } from "@/lib/purchasing/bang-gia-nhap"
import { soLuongCoSo, heSoQuyDoi } from "@/lib/analytics/units"
import { phanTienQuaLoc } from "@/lib/analytics/hang-ban-nhan-vien"

/** Mặt hàng đủ để tính giá vốn: đơn vị cơ sở, đơn vị quy đổi, `cost_price`, giá nhập đã lưu (`gia_nhap`). */
export type HangGiaVon = HangCoGiaNhap

/** Dòng chứng từ đủ để tính giá vốn. `conversion_factor` chỉ dòng hoá đơn có (dòng trả tra danh mục). */
export interface DongGiaVon {
  product_id: string
  unit_name?: string | null
  quantity: number | string | null
  conversion_factor?: number | string | null
  is_exchange?: boolean | null
}

/** Giá nhập MỘT đơn vị của dòng (0 = mặt hàng chưa có giá nhập lẫn giá vốn mặc định). */
export function giaNhapCuaDong(l: Omit<DongGiaVon, "product_id" | "quantity">, hang: HangGiaVon | null | undefined): number {
  if (!hang) return 0
  return giaNhapDonVi(hang, l.unit_name || hang.base_unit, l.conversion_factor)
}

/** Giá vốn một dòng (bán hoặc trả) = SL × giá nhập của đúng đơn vị dòng. Dòng HÀNG ĐỔI = 0 (đổi đi / đổi về là cùng món). */
export function giaVonDong(l: DongGiaVon, hang: HangGiaVon | null | undefined): number {
  if (l.is_exchange) return 0
  return (Number(l.quantity) || 0) * giaNhapCuaDong(l, hang)
}

/** Giá vốn các dòng của MỘT chứng từ (đang lọc mặt hàng thì chỉ dòng qua lọc). */
export function giaVonCacDong(
  ls: ReadonlyArray<DongGiaVon> | undefined,
  so: ReadonlyMap<string, HangGiaVon>,
  matHangQua?: (productId: string) => boolean
): number {
  let s = 0
  for (const l of ls || []) {
    if (matHangQua && !matHangQua(l.product_id)) continue
    s += giaVonDong(l, so.get(l.product_id))
  }
  return s
}

/**
 * Giá vốn hàng trả THEO PHIẾU — cùng dạng `{ total, byProduct }` của `fetchReturnCosts` cũ (giá vốn hàng trả đã nhập lại kho), để
 * các hàm cộng (`congLoiNhuanNhanVien`, `giaVonTraCuaPhieu`) giữ nguyên. Khác cũ: phiếu chưa nhập kho (tự sinh Chờ xử lý) cũng
 * trừ — tiền của nó đã trừ doanh số từ ngày HĐ.
 */
export function giaVonTraTheoPhieu(
  dongTra: ReadonlyArray<DongGiaVon & { return_id: string }>,
  so: ReadonlyMap<string, HangGiaVon>
): Map<string, { total: number; byProduct: Map<string, number> }> {
  const out = new Map<string, { total: number; byProduct: Map<string, number> }>()
  for (const l of dongTra) {
    if (l.is_exchange) continue
    const gv = giaVonDong(l, so.get(l.product_id))
    const o = out.get(l.return_id) ?? { total: 0, byProduct: new Map<string, number>() }
    o.total += gv
    o.byProduct.set(l.product_id, (o.byProduct.get(l.product_id) ?? 0) + gv)
    out.set(l.return_id, o)
  }
  return out
}

/** Giá vốn bán theo MẶT HÀNG (dòng hoá đơn, bỏ hàng đổi) — Hàng hoá › Lợi nhuận. */
export function giaVonBanTheoSp(dongHd: ReadonlyArray<DongGiaVon>, so: ReadonlyMap<string, HangGiaVon>): Map<string, number> {
  const m = new Map<string, number>()
  for (const l of dongHd) {
    if (l.is_exchange) continue
    m.set(l.product_id, (m.get(l.product_id) ?? 0) + giaVonDong(l, so.get(l.product_id)))
  }
  return m
}

/** Giá vốn bán của từng hoá đơn, ghi vào NGÀY HĐ — cùng ngày với doanh thu của chính tờ ấy (tab Lợi nhuận theo ngày). */
export function giaVonBanTheoNgayHd(p: {
  hoaDon: ReadonlyArray<{ id: string; invoice_date: string }>
  dongTheoHd: ReadonlyMap<string, ReadonlyArray<DongGiaVon>>
  so: ReadonlyMap<string, HangGiaVon>
  matHangQua?: (productId: string) => boolean
}): { ngay: string; giaVon: number }[] {
  return p.hoaDon.map((o) => ({
    ngay: String(o.invoice_date).slice(0, 10),
    giaVon: giaVonCacDong(p.dongTheoHd.get(o.id), p.so, p.matHangQua),
  }))
}

export interface MaChuaCoGiaNhap {
  sp: string
  /** Phần tiền hoá đơn của mặt hàng (chia theo `line_total`, như `phanTienQuaLoc` / Báo cáo tổng hợp). */
  tien: number
  /** SL đơn vị cơ sở đã bán. */
  sl: number
}

/**
 * Mặt hàng ĐÃ BÁN trong kỳ mà chưa có giá nhập ở đơn vị đã bán (không bảng giá nhập, không "Giá vốn" ở sản phẩm) — lợi nhuận
 * đang tính giá vốn 0 cho chúng (chủ nhà 27/09/2026: "một số mã hàng chưa có giá vốn, phần Lãi gộp hãy chỉ ra các mã này").
 * Tiền DT lớn trước. ⚠ `hoaDon` mang TIỀN GỐC của tờ (chưa cắt theo lọc NCC): phần của một mặt hàng chia từ tiền cả tờ.
 */
export function maChuaCoGiaNhap(p: {
  hoaDon: ReadonlyArray<{ id: string; total: number | null }>
  dongTheoHd: ReadonlyMap<string, ReadonlyArray<DongGiaVon & { line_total: number | null }>>
  so: ReadonlyMap<string, HangGiaVon>
  matHangQua?: (productId: string) => boolean
}): MaChuaCoGiaNhap[] {
  const m = new Map<string, MaChuaCoGiaNhap>()
  for (const o of p.hoaDon) {
    const ls = p.dongTheoHd.get(o.id) || []
    const thieu = new Set<string>()
    for (const l of ls) {
      if (l.is_exchange) continue
      if (p.matHangQua && !p.matHangQua(l.product_id)) continue
      const hang = p.so.get(l.product_id)
      if (giaNhapCuaDong(l, hang) > 0) continue
      const sl = soLuongCoSo(l.quantity, heSoQuyDoi(hangQuyDoi(hang), l.unit_name || "", l.conversion_factor))
      if (!(sl > 0)) continue
      const e = m.get(l.product_id) ?? { sp: l.product_id, tien: 0, sl: 0 }
      e.sl += sl
      m.set(l.product_id, e)
      thieu.add(l.product_id)
    }
    // Tiền: một lần cho mỗi mặt hàng của tờ (hai dòng cùng mặt hàng không cộng hai lần).
    for (const sp of Array.from(thieu)) {
      const e = m.get(sp)!
      e.tien += phanTienQuaLoc(Number(o.total || 0), ls, (pid) => pid === sp)
    }
  }
  return Array.from(m.values()).sort((a, b) => b.tien - a.tien || b.sl - a.sl)
}

/** Mặt hàng → dạng `heSoQuyDoi` đọc (bỏ hệ số null). */
function hangQuyDoi(hang: HangGiaVon | null | undefined) {
  if (!hang) return null
  return {
    base_unit: hang.base_unit,
    units: (hang.units ?? []).map((u) => ({ unit_name: u.unit_name, conversion: u.conversion ?? 0 })),
  }
}

/** Cột `products` cần cho giá vốn (cộng vào câu đọc mặt hàng sẵn có của màn — đã có `base_unit` + `units`). */
export const COT_GIA_VON_SP = "cost_price"

/**
 * Đọc BẢNG GIÁ NHẬP cho báo cáo — chỉ ba cột (màn Bảng giá nhập đọc thêm ngày / phiếu nguồn: `napBangGiaNhap`).
 * Xếp theo mặt hàng → đơn vị → id: bước 3 của `giaNhapDonVi` lấy đơn vị khác GẶP TRƯỚC, hàm máy chủ xếp cùng thứ tự.
 * ⚠ Sổ chưa chạy mig 234 → bảng rỗng (giá vốn theo "Giá vốn" của sản phẩm). Lỗi khác thì NÉM — giá vốn 0 là lãi 100% giả.
 * ⚠ RLS: chỉ Chủ / Quản lý / Kế toán / Thủ kho đọc được (mig 234) — vai khác nhận bảng rỗng, như hàm máy chủ.
 */
export async function docGiaNhapBaoCao(sb: SupabaseClient): Promise<{ bang: Map<string, GiaNhap[]>; truncated: boolean }> {
  const res = await fetchAllForAggregate<{ product_id: string; unit_name: string; price: number | string }>((from, to) =>
    sb
      .from("purchase_price_lists")
      .select("product_id, unit_name, price", { count: "exact" })
      .order("product_id")
      .order("unit_name")
      .order("id")
      .range(from, to)
  )
  const bang = new Map<string, GiaNhap[]>()
  if (res.error) {
    if (laChuaCoBang(res.error)) return { bang, truncated: false }
    throw new Error(`đọc bảng giá nhập: ${res.error}`)
  }
  for (const r of res.rows) {
    const g = { unit_name: r.unit_name, price: Number(r.price) || 0 }
    const ds = bang.get(r.product_id)
    if (ds) ds.push(g)
    else bang.set(r.product_id, [g])
  }
  return { bang, truncated: res.truncated }
}

/** Danh mục mặt hàng của màn → bản kèm giá nhập (`gia_nhap`) — Map theo id, dùng làm `so` của các hàm trên. */
export function soGiaVon(
  hang: ReadonlyArray<{ id: string } & HangGiaVon> | ReadonlyMap<string, { id: string } & HangGiaVon>,
  bang: ReadonlyMap<string, GiaNhap[]>
): Map<string, HangGiaVon> {
  const m = new Map<string, HangGiaVon>()
  const ds = Array.isArray(hang)
    ? (hang as ReadonlyArray<{ id: string } & HangGiaVon>)
    : Array.from((hang as ReadonlyMap<string, { id: string } & HangGiaVon>).values())
  for (const p of ds) {
    const g = bang.get(p.id)
    m.set(p.id, g ? { ...p, gia_nhap: g } : p)
  }
  return m
}
