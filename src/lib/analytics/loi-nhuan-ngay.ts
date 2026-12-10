import { soLuongCoSoDongHd, type InvoiceLineRow, type RevenueInvoiceRow } from "@/lib/analytics/sales"
import { phanTienQuaLoc } from "@/lib/analytics/hang-ban-nhan-vien"
import type { SanPhamQuyDoi } from "@/lib/analytics/units"

/**
 * GIÁ VỐN XUẤT THEO NGÀY HOÁ ĐƠN — tab Lợi nhuận của Báo cáo › Bán hàng.
 *
 * ⚠ CHỦ NHÀ 10/12/2026 (gửi Excel lợi nhuận tháng 11): "Kiểm tra lại Báo cáo > Bán hàng> Mối quan tâm: Lợi nhuận, cảm giác
 *   tính sai bét, hôm lại rất nhiều, hôm lỗ." Bản cũ (khi không lọc) lấy giá vốn = phiếu XUẤT ghi sổ theo ngày GHI SỔ PHIẾU,
 *   doanh thu theo ngày HOÁ ĐƠN — hai cái lệch ngày: Sửa HĐ giữ ngày tờ cũ mà phiếu xuất của tờ mới ghi lúc sửa; HĐ chọn
 *   "Ngày hóa đơn" lùi ngày. Ngày có HĐ mà phiếu xuất sang hôm khác thì lãi ~100%, hôm nhận phiếu thì lỗ. Phiếu xuất KHÔNG phải
 *   bán (xuất trả NCC, phiếu xuất kho hỏng / biếu / hội chợ) cũng cộng vào giá vốn của ngày ghi.
 *   Nay mỗi hoá đơn: Σ dòng (không gồm hàng đổi) SL cơ sở × giá vốn bình quân cơ sở của kỳ, ghi vào `invoice_date` — cùng ngày
 *   với doanh thu của chính hoá đơn ấy. Một luật với Báo cáo tổng hợp (`dungDongBan`) và tab Nhân viên.
 */
export function giaVonXuatTheoNgayHd(p: {
  hoaDon: ReadonlyArray<Pick<RevenueInvoiceRow, "id" | "invoice_date">>
  dongTheoHd: ReadonlyMap<string, ReadonlyArray<InvoiceLineRow>>
  /** Giá vốn bình quân MỖI ĐƠN VỊ CƠ SỞ của kỳ, theo mặt hàng. */
  giaVonCoSo: ReadonlyMap<string, number>
  sanPham: ReadonlyMap<string, SanPhamQuyDoi>
  /** Đang lọc mặt hàng (NCC): chỉ dòng của hàng qua lọc. */
  matHangQua?: (productId: string) => boolean
}): { ngay: string; giaVon: number }[] {
  return p.hoaDon.map((o) => {
    let giaVon = 0
    for (const l of p.dongTheoHd.get(o.id) || []) {
      if (l.is_exchange) continue
      if (p.matHangQua && !p.matHangQua(l.product_id)) continue
      giaVon += soLuongCoSoDongHd(l, p.sanPham.get(l.product_id)) * (p.giaVonCoSo.get(l.product_id) || 0)
    }
    return { ngay: String(o.invoice_date).slice(0, 10), giaVon }
  })
}

export interface MaThieuGiaVonKy {
  sp: string
  /** Phần tiền hoá đơn của mặt hàng (chia theo `line_total`, như `phanTienQuaLoc` / Báo cáo tổng hợp). */
  tien: number
  /** SL đơn vị cơ sở đã bán. */
  sl: number
}

/**
 * Mặt hàng ĐÃ BÁN trong kỳ mà giá vốn bình quân của kỳ không > 0 — lợi nhuận đang tính giá vốn 0 cho chúng (như
 * `maChuaCoGiaVon` của Báo cáo tổng hợp; chủ nhà 27/09/2026: "một số mã hàng chưa có giá vốn, phần Lãi gộp hãy chỉ ra các mã
 * này"). Tiền DT lớn trước.
 *
 * ⚠ `hoaDon` mang TIỀN GỐC của tờ (chưa cắt theo lọc NCC): phần của một mặt hàng chia từ tiền cả tờ theo `line_total`.
 */
export function maThieuGiaVonKy(p: {
  hoaDon: ReadonlyArray<Pick<RevenueInvoiceRow, "id" | "total">>
  dongTheoHd: ReadonlyMap<string, ReadonlyArray<InvoiceLineRow>>
  giaVonCoSo: ReadonlyMap<string, number>
  sanPham: ReadonlyMap<string, SanPhamQuyDoi>
  matHangQua?: (productId: string) => boolean
}): MaThieuGiaVonKy[] {
  const m = new Map<string, MaThieuGiaVonKy>()
  for (const o of p.hoaDon) {
    const ls = p.dongTheoHd.get(o.id) || []
    const thieu = new Set<string>()
    for (const l of ls) {
      if (l.is_exchange) continue
      if (p.matHangQua && !p.matHangQua(l.product_id)) continue
      if ((p.giaVonCoSo.get(l.product_id) || 0) > 0) continue
      const sl = soLuongCoSoDongHd(l, p.sanPham.get(l.product_id))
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
