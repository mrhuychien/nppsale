/**
 * "HÀNG BÁN THEO NHÂN VIÊN" (Báo cáo > Nhân viên) — phần cộng dồn thuần.
 *
 * ⚠ CHỦ NHÀ 24/09/2026 (SP001945 "Bánh lễ đậu xanh 100g (10h/khay x 6
 *   khay/th)"): SL bán 64 "hộp", niêm yết 844.800đ, doanh thu 8.640.000đ.
 *   64 là KHAY, 13.200đ là giá một HỘP → niêm yết hụt 10 lần, chênh lệch
 *   phồng. Luật (`./units`):
 *     - SL cộng dồn / hiện cạnh `base_unit` → quy về đơn vị cơ sở.
 *     - Niêm yết = SL dòng × giá niêm yết CỦA ĐÚNG ĐƠN VỊ DÒNG.
 *   SL của nhân viên gộp nhiều mặt hàng → `qtyTheoDv` (theo từng đơn vị cơ
 *   sở, `./sl-theo-don-vi`); `qty` chỉ để sắp xếp. Màn hiện phần tổng hợp
 *   bằng `hienTongSL(qtyTheoDv)` + chữ "đơn vị" (chủ nhà 03/11/2026).
 */
import { giaNiemYetDonVi, heSoQuyDoi, soLuongCoSo, type SanPhamQuyDoi } from "./units"
import { chenhDong, chenhThuan, chenhTraDong, giaBangCuaDong, thueLamTronNv, tongChenhLech } from "./chenh-lech"
import { congSL, type SLTheoDonVi } from "./sl-theo-don-vi"

export type SanPhamHangBan = SanPhamQuyDoi & { id: string; sku: string; name: string }

export interface DongBanHangBan {
  product_id: string
  /** Không còn dùng cho chênh (chủ nhà 01/10/2026: so với bảng giá) — giữ cho dữ liệu cũ. */
  line_discount?: number | null
  order_line_id?: string | null
  unit_name: string
  /** Hệ số chụp trên dòng hóa đơn — ưu tiên hơn danh mục. */
  conversion_factor?: number | null
  quantity: number
  unit_price?: number | null
  line_total: number
}

export interface DongTraHangBan {
  product_id: string
  unit_name?: string | null
  quantity: number
  line_total: number
  /** Đơn giá trước thuế — chênh trả. */
  unit_price?: number | null
}

/**
 * Một ĐƠN VỊ TÍNH của một mặt hàng trong "Hàng bán theo nhân viên" — chi tiết từng nhân viên.
 * ⚠ Chủ nhà 09/10/2026: "Xem chi tiết từng nhân viên: thêm cột bảng giá (theo đơn vị), giá bán (theo đơn vị), SL thực
 *   bán (sl bán - sl trả)". Giá chỉ so được trên CÙNG đơn vị tính (luật chênh 01/10/2026): bán thùng thì giá bảng /
 *   giá bán là của THÙNG — nên chi tiết tách theo đơn vị của dòng, SL không quy đổi.
 */
export interface HangBanDonVi {
  /** Đơn vị tính trên dòng (thùng, khay, hộp…); dòng không ghi đơn vị → đơn vị cơ sở. */
  unit: string
  /** Hệ số về đơn vị cơ sở (1 = chính đơn vị cơ sở). */
  heSo: number
  /** SL bán / SL trả theo ĐÚNG đơn vị này. */
  qty: number
  returnQty: number
  /** SL thực bán = SL bán − SL trả (cùng đơn vị). */
  netQty: number
  /** Giá bảng của đúng đơn vị (`giaBangCuaDong`); 0 = mặt hàng chưa có giá bảng. */
  giaBang: number
  /** Giá bán bình quân trên hoá đơn của đơn vị này (trước thuế) = Σ SL × đơn giá ÷ SL bán; null = không bán đơn vị này. */
  giaBan: number | null
  listed: number
  revenue: number
  diff: number
  returnValue: number
  returnListed: number
  diffReturn: number
  netRevenue: number
  diffNet: number
}

export interface HangBanSanPham {
  productId: string
  sku: string
  name: string
  /** Luôn là đơn vị cơ sở — SL bên cạnh đã quy đổi. */
  unit: string
  qty: number
  /** Một khoá (`unit`) — cùng số với `qty`. */
  qtyTheoDv: SLTheoDonVi
  listed: number
  revenue: number
  /** Chênh lệch BÁN — SL × (giá HĐ − giá bảng cùng đơn vị), trước thuế (`chenh-lech.ts`). */
  diff: number
  returnQty: number
  returnQtyTheoDv: SLTheoDonVi
  returnValue: number
  netRevenue: number
  /** Giá bảng của hàng trả · chênh trả (hàng trả tính ÂM — `chenhTra`, chủ nhà 03/11/2026) · chênh thuần ("Chênh lệch net")
   *  = diff + diffReturn (`chenhThuan`, chủ nhà 12/10/2026). */
  returnListed: number
  diffReturn: number
  diffNet: number
  /** SL thực bán theo đơn vị cơ sở = qty − returnQty. */
  netQty: number
  /** Tách theo đơn vị tính của dòng — đơn vị lớn trước (`HangBanDonVi`). */
  donVi: HangBanDonVi[]
}

export interface HangBanNhanVien {
  id: string
  /** Σ quy về đơn vị cơ sở (lẫn đơn vị) — để sắp xếp. Màn hiện `hienTongSL(qtyTheoDv)` + "đơn vị" (chủ nhà 03/11/2026). */
  qty: number
  qtyTheoDv: SLTheoDonVi
  listed: number
  revenue: number
  diff: number
  /** Như `qty`, của hàng trả — màn hiện `hienTongSL(returnQtyTheoDv)`. */
  returnQty: number
  returnQtyTheoDv: SLTheoDonVi
  returnValue: number
  netRevenue: number
  returnListed: number
  diffReturn: number
  diffNet: number
  /** Giảm giá cả đơn — cột RIÊNG theo hoá đơn, không trộn vào chênh (chủ nhà 30/09/2026). */
  docDiscount: number
  /** Tổng chênh lệch = chênh thuần − giảm giá đơn (chủ nhà 12/10/2026, `tongChenhLech`). Chỉ có ở cấp nhân viên —
   *  giảm giá cả đơn không chia được theo mặt hàng. */
  tongChenh: number
  /**
   * THUẾ + LÀM TRÒN của hoá đơn = tiền chứng từ − Σ `line_total` + giảm giá đơn (`thueLamTronNv`), chỉ ở cấp nhân viên sau
   * `chotTienChungTu`. Chủ nhà 29/10/2026 hỏi vì sao "Doanh thu − Theo bảng giá" không ra "Chênh lệch bán": Doanh thu dòng
   * nhân viên là tiền hoá đơn (gồm VAT, sau giảm giá cả đơn, làm tròn), chênh lệch tính trước thuế theo dòng. Cột này là
   * phần còn thiếu: Doanh thu − Theo bảng giá = Chênh lệch bán − Giảm giá đơn + Thuế + làm tròn.
   */
  thueLamTron: number
  products: HangBanSanPham[]
}

/**
 * Giá trị niêm yết của MỘT dòng hóa đơn = SL dòng × giá niêm yết của đơn vị dòng.
 * Mặt hàng chưa có giá niêm yết nào thì lấy đơn giá trên dòng (cùng đơn vị) —
 * chênh lệch 0 thay vì "chênh" cả doanh thu.
 */
export function giaTriNiemYetDong(l: DongBanHangBan, sp: SanPhamQuyDoi | null | undefined): number {
  const heSo = heSoQuyDoi(sp, l.unit_name, l.conversion_factor)
  const gia = giaNiemYetDonVi(sp, l.unit_name, heSo)
  const donGia = gia > 0 ? gia : Number(l.unit_price || 0)
  return (Number(l.quantity) || 0) * donGia
}

/**
 * Cộng dòng bán + dòng trả theo nhân viên → mặt hàng.
 * Dòng có mặt hàng không nằm trong `sanPham` (bị lọc / không đọc được) bị bỏ ở phía bán,
 * như bản cũ; phía trả vẫn cộng (tên "—").
 */
export function congHangBanNhanVien(input: {
  ban: ReadonlyArray<{ uid: string; line: DongBanHangBan }>
  tra: ReadonlyArray<{ uid: string; line: DongTraHangBan }>
  sanPham: ReadonlyMap<string, SanPhamHangBan>
  /** Giảm giá cả đơn theo hoá đơn — cộng riêng cho nhân viên của HĐ. */
  giamDon?: ReadonlyArray<{ uid: string; tien: number }>
}): HangBanNhanVien[] {
  const m = new Map<string, HangBanNhanVien & { _sp: Map<string, HangBanSanPham> }>()
  const dong = (uid: string) => {
    let r = m.get(uid)
    if (!r) {
      r = {
        id: uid, qty: 0, qtyTheoDv: {}, listed: 0, revenue: 0, diff: 0,
        returnQty: 0, returnQtyTheoDv: {}, returnValue: 0, netRevenue: 0, returnListed: 0, diffReturn: 0, diffNet: 0,
        docDiscount: 0, tongChenh: 0, thueLamTron: 0, products: [], _sp: new Map(),
      }
      m.set(uid, r)
    }
    return r
  }
  const dvCua = new Map<HangBanSanPham, Map<string, HangBanDonVi & { _tienBan: number }>>()
  const matHang = (r: ReturnType<typeof dong>, pid: string) => {
    let p = r._sp.get(pid)
    if (!p) {
      const sp = input.sanPham.get(pid)
      p = {
        productId: pid,
        sku: sp?.sku || "—",
        name: sp?.name || "—",
        unit: sp?.base_unit || "",
        qty: 0, qtyTheoDv: {}, listed: 0, revenue: 0, diff: 0,
        returnQty: 0, returnQtyTheoDv: {}, returnValue: 0, netRevenue: 0, returnListed: 0, diffReturn: 0, diffNet: 0,
        netQty: 0, donVi: [],
      }
      r._sp.set(pid, p)
      r.products.push(p)
      dvCua.set(p, new Map())
    }
    return p
  }
  /** Ô đơn vị tính của một mặt hàng — khoá theo tên đơn vị trên dòng. */
  const donVi = (p: HangBanSanPham, unit: string, heSo: number, giaBang: number) => {
    const m = dvCua.get(p)!
    let d = m.get(unit)
    if (!d) {
      d = {
        unit, heSo, qty: 0, returnQty: 0, netQty: 0, giaBang: 0, giaBan: null,
        listed: 0, revenue: 0, diff: 0, returnValue: 0, returnListed: 0, diffReturn: 0, netRevenue: 0, diffNet: 0, _tienBan: 0,
      }
      m.set(unit, d)
    }
    if (!(d.giaBang > 0) && giaBang > 0) d.giaBang = giaBang
    return d
  }

  for (const { uid, line } of input.ban) {
    const sp = input.sanPham.get(line.product_id)
    if (!sp) continue
    // SL quy về đơn vị cơ sở; chênh = SL × (giá trên HĐ − giá bảng cùng đơn vị) — `chenh-lech.ts`.
    const heSo = heSoQuyDoi(sp, line.unit_name, line.conversion_factor)
    const qty = soLuongCoSo(line.quantity, heSo)
    const c = chenhDong(line, sp)
    const revenue = Number(line.line_total || 0)
    const r = dong(uid)
    r.qty += qty
    congSL(r.qtyTheoDv, sp.base_unit, qty)
    r.listed += c.niemYet
    r.revenue += revenue
    r.diff += c.chenh
    const p = matHang(r, line.product_id)
    p.qty += qty
    congSL(p.qtyTheoDv, p.unit, qty)
    p.listed += c.niemYet
    p.revenue += revenue
    p.diff += c.chenh
    const d = donVi(p, line.unit_name || sp.base_unit || "", heSo, giaBangCuaDong(line, sp))
    d.qty += Number(line.quantity) || 0
    d._tienBan += c.tien
    d.listed += c.niemYet
    d.revenue += revenue
    d.diff += c.chenh
  }

  for (const { uid, line } of input.tra) {
    const sp = input.sanPham.get(line.product_id)
    // Dòng trả không có hệ số chụp → tra danh mục.
    const heSo = heSoQuyDoi(sp, line.unit_name || "")
    const qty = soLuongCoSo(line.quantity, heSo)
    const value = Number(line.line_total || 0)
    /* Chênh trả: hàng trả là hàng đi TÍNH ÂM — (−SL) × (giá phiếu trả − giá bảng cùng đơn vị) (chủ nhà 03/11/2026: "phải là
       giá trị âm"). Trả lại đúng giá đã bán trên bảng giá → âm, thu hồi phần chênh của số hàng ấy. */
    const c = chenhTraDong(line, sp)
    const r = dong(uid)
    r.returnQty += qty
    congSL(r.returnQtyTheoDv, sp?.base_unit, qty)
    r.returnValue += value
    r.returnListed += c.niemYet
    r.diffReturn += c.chenh
    const p = matHang(r, line.product_id)
    p.returnQty += qty
    congSL(p.returnQtyTheoDv, p.unit, qty)
    p.returnValue += value
    p.returnListed += c.niemYet
    p.diffReturn += c.chenh
    const d = donVi(p, line.unit_name || sp?.base_unit || "", heSo, giaBangCuaDong(line, sp))
    d.returnQty += Number(line.quantity) || 0
    d.returnValue += value
    d.returnListed += c.niemYet
    d.diffReturn += c.chenh
  }

  for (const g of input.giamDon ?? []) if (g.tien > 0) dong(g.uid).docDiscount += g.tien

  const out: HangBanNhanVien[] = []
  for (const r of Array.from(m.values())) {
    r.netRevenue = r.revenue - r.returnValue
    r.diffNet = chenhThuan(r.diff, r.diffReturn)
    r.tongChenh = tongChenhLech(r.diffNet, r.docDiscount)
    for (const p of r.products) {
      p.netRevenue = p.revenue - p.returnValue
      p.diffNet = chenhThuan(p.diff, p.diffReturn)
      p.netQty = p.qty - p.returnQty
      p.donVi = Array.from(dvCua.get(p)!.values())
        .map(({ _tienBan, ...d }) => ({
          ...d,
          netQty: d.qty - d.returnQty,
          giaBan: d.qty !== 0 ? _tienBan / d.qty : null,
          netRevenue: d.revenue - d.returnValue,
          diffNet: chenhThuan(d.diff, d.diffReturn),
        }))
        // Đơn vị lớn trước (thùng → hộp), cùng hệ số thì theo tên.
        .sort((a, b) => b.heSo - a.heSo || a.unit.localeCompare(b.unit, "vi"))
    }
    r.products.sort((a, b) => b.revenue - a.revenue)
    const { _sp, ...rest } = r
    void _sp
    out.push(rest)
  }
  return out.sort((a, b) => b.revenue - a.revenue)
}

/* =====================================================================
 * DOANH SỐ THUẦN / LÃI GỘP THUẦN — dùng chung cho `reports/sales` và
 * `reports/employees`.
 *
 * ⚠ CHỦ NHÀ 25/09/2026 (mig 192): "Rà soát lại toàn bộ doanh số tính bằng
 *   số đi - số trả". Doanh thu = hóa đơn đã ghi sổ − hàng trả trừ trong kỳ
 *   (`fetchReturnsRowsDu`, cùng luật công nợ); giá vốn = dòng bán × giá nhập
 *   − dòng trả × giá nhập (`giaVonTraTheoPhieu`, `gia-von-nhap.ts` — chủ nhà
 *   10/12/2026). Trừ doanh thu mà không trừ giá vốn là lãi bị hạ oan; trừ
 *   giá vốn mà không trừ doanh thu là lãi phồng.
 * ===================================================================== */

export interface PhieuTraQuyNv {
  id: string
  customer_id: string
  sales_user_id: string | null
  invoice_id?: string | null
}
export interface HoaDonQuyNv {
  id: string
  customer_id: string
  sales_user_id: string
  invoice_date: string
}

/**
 * Nhân viên MỘT phiếu trả tính cho — một luật cho mọi bảng của cả hai màn:
 *   1. `returns.sales_user_id` (mig 160) — phiếu có ghi tên thì đọc tên;
 *   2. nhân viên của hóa đơn phiếu gắn (`invoice_id`);
 *   3. phiếu cũ chưa gán, không gắn HĐ (hoặc HĐ ngoài kỳ): nhân viên của hóa
 *      đơn GẦN NHẤT của cùng khách trong kỳ — đường đoán cũ, giữ để phiếu
 *      trước mig 160 không rơi khỏi sổ.
 * Không đoán được → không có trong Map (nơi gọi quyết định bỏ hay gom "Chưa gán").
 *
 * ⚠ HAI BẢNG LỆCH LUẬT LÀ HAI CON SỐ TRẢ HÀNG KHÁC NHAU TRÊN CÙNG MỘT TRANG.
 */
export function nhanVienPhieuTra(
  phieuTra: ReadonlyArray<PhieuTraQuyNv>,
  hoaDon: ReadonlyArray<HoaDonQuyNv>
): Map<string, string> {
  const nvHoaDon = new Map<string, string>()
  const ganNhatCuaKhach = new Map<string, HoaDonQuyNv>()
  for (const o of hoaDon) {
    if (o.sales_user_id) nvHoaDon.set(o.id, o.sales_user_id)
    const cu = ganNhatCuaKhach.get(o.customer_id)
    if (!cu || o.invoice_date > cu.invoice_date) ganNhatCuaKhach.set(o.customer_id, o)
  }
  const out = new Map<string, string>()
  for (const r of phieuTra) {
    const uid =
      r.sales_user_id ||
      (r.invoice_id ? nvHoaDon.get(r.invoice_id) : undefined) ||
      ganNhatCuaKhach.get(r.customer_id)?.sales_user_id
    if (uid) out.set(r.id, uid)
  }
  return out
}

/** Giá vốn hàng trả của một phiếu (dòng trả × giá nhập — `giaVonTraTheoPhieu`), lọc mặt hàng nếu có. */
export function giaVonTraCuaPhieu(
  gv: { total: number; byProduct: ReadonlyMap<string, number> } | undefined,
  matHangQua?: (productId: string) => boolean
): number {
  if (!gv) return 0
  if (!matHangQua) return gv.total
  let s = 0
  gv.byProduct.forEach((v, pid) => {
    if (matHangQua(pid)) s += v
  })
  return s
}

export interface LoiNhuanNhanVien {
  /** "" = phiếu trả không quy được về ai (nơi gọi quyết định bỏ hay hiện "Chưa gán"). */
  id: string
  orders: number
  /** Tiền hóa đơn đã ghi sổ (hàng đi). */
  grossRevenue: number
  /** Hàng trả trừ doanh số (`credit_note_amount`). */
  returnValue: number
  /** DOANH THU THUẦN = hàng đi − hàng trả. */
  revenue: number
  grossCogs: number
  /** Giá vốn hàng trả (dòng trả × giá nhập). */
  returnCost: number
  /** GIÁ VỐN THUẦN = giá vốn hàng bán − giá vốn hàng trả. */
  cogs: number
  profit: number
}

/**
 * Lãi gộp THUẦN theo nhân viên. `hoaDon` / `phieuTra` đã lọc sẵn theo bộ lọc
 * của màn; `giaVonHoaDon(id)` là giá vốn các dòng đã lọc của hóa đơn.
 */
export function congLoiNhuanNhanVien(input: {
  hoaDon: ReadonlyArray<{ id: string; sales_user_id: string; total: number | null }>
  giaVonHoaDon: (invoiceId: string) => number
  phieuTra: ReadonlyArray<{ id: string; credit_note_amount: number | null }>
  nvPhieuTra: ReadonlyMap<string, string>
  giaVonTra: ReadonlyMap<string, { total: number; byProduct: ReadonlyMap<string, number> }>
  /** Lọc mặt hàng phía giá vốn — cùng bộ lọc với dòng hóa đơn. */
  matHangQua?: (productId: string) => boolean
}): LoiNhuanNhanVien[] {
  const m = new Map<string, LoiNhuanNhanVien>()
  const dong = (uid: string) => {
    let r = m.get(uid)
    if (!r) {
      r = { id: uid, orders: 0, grossRevenue: 0, returnValue: 0, revenue: 0, grossCogs: 0, returnCost: 0, cogs: 0, profit: 0 }
      m.set(uid, r)
    }
    return r
  }
  for (const o of input.hoaDon) {
    const r = dong(o.sales_user_id)
    r.orders += 1
    r.grossRevenue += Number(o.total || 0)
    r.grossCogs += input.giaVonHoaDon(o.id)
  }
  for (const t of input.phieuTra) {
    const r = dong(input.nvPhieuTra.get(t.id) ?? "")
    r.returnValue += Number(t.credit_note_amount || 0)
    r.returnCost += giaVonTraCuaPhieu(input.giaVonTra.get(t.id), input.matHangQua)
  }
  return Array.from(m.values()).map((r) => {
    const revenue = r.grossRevenue - r.returnValue
    const cogs = r.grossCogs - r.returnCost
    return { ...r, revenue, cogs, profit: revenue - cogs }
  })
}

export interface LoiNhuanNgay {
  date: string
  label: string
  grossRevenue: number
  returnValue: number
  /** DOANH THU THUẦN của ngày. */
  revenue: number
  grossCogs: number
  returnCost: number
  /** GIÁ VỐN THUẦN của ngày. */
  cogs: number
  profit: number
  margin: number
}

/**
 * Lãi gộp THUẦN theo ngày. Hóa đơn theo `invoice_date`, hàng trả theo ngày trừ
 * doanh số (`created_at` của `fetchReturnsRowsDu` = `revenue_date`), giá vốn hàng
 * bán (`giaVonXuat` — tên cũ; nay là dòng HĐ × giá nhập theo ngày HĐ,
 * `giaVonBanTheoNgayHd`) / giá vốn hàng trả theo ngày nơi gọi đã xếp (giờ VN).
 */
export function congLoiNhuanTheoNgay(input: {
  hoaDon: ReadonlyArray<{ invoice_date: string; total: number | null }>
  phieuTra: ReadonlyArray<{ created_at: string; credit_note_amount: number | null }>
  giaVonXuat: ReadonlyArray<{ ngay: string; giaVon: number }>
  giaVonTra: ReadonlyArray<{ ngay: string; giaVon: number }>
}): LoiNhuanNgay[] {
  const m = new Map<string, LoiNhuanNgay>()
  const ngay = (raw: string) => {
    const d = String(raw).slice(0, 10)
    let e = m.get(d)
    if (!e) {
      const dd = d.split("-")
      e = {
        date: d, label: `${dd[2]}/${dd[1]}/${dd[0]}`,
        grossRevenue: 0, returnValue: 0, revenue: 0, grossCogs: 0, returnCost: 0, cogs: 0, profit: 0, margin: 0,
      }
      m.set(d, e)
    }
    return e
  }
  for (const o of input.hoaDon) ngay(o.invoice_date).grossRevenue += Number(o.total || 0)
  for (const r of input.phieuTra) ngay(r.created_at).returnValue += Number(r.credit_note_amount || 0)
  for (const x of input.giaVonXuat) ngay(x.ngay).grossCogs += x.giaVon
  for (const x of input.giaVonTra) ngay(x.ngay).returnCost += x.giaVon
  return Array.from(m.values())
    .map((e) => {
      const revenue = e.grossRevenue - e.returnValue
      const cogs = e.grossCogs - e.returnCost
      const profit = revenue - cogs
      return { ...e, revenue, cogs, profit, margin: revenue > 0 ? (profit / revenue) * 100 : 0 }
    })
    .sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * PHẦN TIỀN CHỨNG TỪ CỦA CÁC DÒNG QUA BỘ LỌC HÀNG — lọc Hàng hoá / NCC ở báo cáo Nhân viên (chủ nhà 09/10/2026: "bộ lọc
 * thương hiệu thay bằng NCC").
 *
 * ⚠ CÙNG LUẬT PHÂN BỔ VỚI BÁO CÁO TỔNG HỢP (`dungDongBan`, lib/bao-cao/nap-ban-hang.ts): tiền chứng từ (HĐ `total` —
 *   gồm VAT, sau giảm giá cả đơn; phiếu trả `credit_note_amount`; giảm giá cả đơn) chia cho các dòng THEO TỈ LỆ
 *   `line_total`, dòng cuối nhận phần dư → Σ mọi dòng đúng bằng tiền chứng từ. Dòng hàng đổi không nhận phần. Không có
 *   dòng / Σ dòng ≤ 0: cả tiền về dòng đầu (không dòng nào → không mặt hàng nào → không qua lọc).
 * ⚠ Cộng NGUYÊN tiền hoá đơn khi đang lọc hàng là doanh thu của cả những hàng không được lọc; cộng `line_total` thô là
 *   tiền trước thuế, trước giảm giá — lệch gốc với tiền chứng từ lúc không lọc.
 */
export function phanTienQuaLoc(
  tong: number,
  dong: ReadonlyArray<{ product_id: string; line_total: number | null; is_exchange?: boolean | null }>,
  qua: (productId: string) => boolean
): number {
  const ls = dong.filter((l) => !l.is_exchange)
  const S = ls.reduce((s, l) => s + Number(l.line_total || 0), 0)
  if (!ls.length || S <= 0) return ls.length && qua(ls[0].product_id) ? tong : 0
  let conLai = tong
  let phan = 0
  ls.forEach((l, i) => {
    const tien = i === ls.length - 1 ? conLai : Math.round((Number(l.line_total || 0) / S) * tong)
    conLai -= tien
    if (qua(l.product_id)) phan += tien
  })
  return phan
}

/** Có dòng (không phải hàng đổi) nào qua bộ lọc hàng không — chứng từ không có thì không tính vào số liệu khi lọc. */
export function coDongQuaLoc(
  dong: ReadonlyArray<{ product_id: string; is_exchange?: boolean | null }>,
  qua: (productId: string) => boolean
): boolean {
  return dong.some((l) => !l.is_exchange && qua(l.product_id))
}

/**
 * Cấp NHÂN VIÊN lấy TIỀN CHỨNG TỪ thay cho tiền cộng dòng.
 *
 * ⚠ CHỦ NHÀ 26/09/2026: "sao doanh thu thuần trong báo cáo bán hàng vẫn lệch so với công nợ".
 *   Cộng dòng (Σ `line_total` HĐ − Σ `line_total` dòng trả) bỏ mất giảm giá cả đơn, VAT, làm
 *   tròn của hóa đơn, và chênh giữa dòng trả với `credit_note_amount` của phiếu. Công nợ thì
 *   là `sales_invoices.total − credit_note_amount`. Không lọc hàng hóa → dòng nhân viên dùng
 *   đúng hai số ấy (khớp công nợ); mặt hàng bên trong vẫn cộng dòng. Có lọc hàng hóa / NCC thì
 *   nơi gọi đưa PHẦN PHÂN BỔ của chứng từ cho các dòng qua lọc (`phanTienQuaLoc`, 09/10/2026).
 */
export function chotTienChungTu<T extends HangBanNhanVien>(
  rows: readonly T[],
  tienHoaDon: ReadonlyMap<string, number>,
  tienTra: ReadonlyMap<string, number>
): T[] {
  return rows.map((r) => {
    const revenue = tienHoaDon.get(r.id) ?? 0
    const returnValue = tienTra.get(r.id) ?? 0
    /* ⚠ KHÔNG tính lại `diff` từ tiền chứng từ — tiền HĐ gồm VAT; chênh lệch là trước thuế (30/09/2026). Phần VAT + làm
       tròn ấy hiện ở cột riêng (chủ nhà 29/10/2026): `r.revenue` lúc này còn là Σ dòng. */
    return { ...r, revenue, returnValue, netRevenue: revenue - returnValue, thueLamTron: thueLamTronNv(revenue, r.revenue, r.docDiscount) }
  })
}

