import { describe, it, expect } from "vitest"
import {
  dungButToan,
  congKyMua,
  theoThoiGianMua,
  theoNccMua,
  chungTuKyMua,
  lechSoNo,
  locNccMua,
  phieuNhapTrongKy,
  phatSinh,
  type NoMuaTho,
  type SoMuaTho,
  type TraTienMuaTho,
} from "@/lib/bao-cao/nap-mua-hang"
import { chiaThoiGian } from "@/lib/bao-cao/ky"
import { tongNoNcc } from "@/lib/payables/so-no-ncc"

/**
 * ⚠ CHỦ NHÀ 11/12/2026: "Viết thêm cho tao tab Mua hàng trong Báo cáo tổng quan · Doanh số nhập hàng NCC (ngày, tuần, tháng,
 *   năm ) · Doanh số hàng trả NCC · Đã thanh toán · Thưởng, hỗ trợ · Công nợ còn lại" — "Thưởng, hỗ trợ" là "chính là khoản
 *   chiết khấu trên đơn nhập của NCC".
 */

const A = "ncc-a"
const B = "ncc-b"
const tr = (n: number) => n * 1_000_000
const no = (p: Partial<NoMuaTho> & { id: string }): NoMuaTho => ({
  supplier_id: A,
  amount: 0,
  paid: 0,
  status: "open",
  created_at: "2026-09-01T03:00:00Z",
  invoice_number: null,
  opening_balance: false,
  stock_entry_id: null,
  ...p,
})
const tra = (p: Partial<TraTienMuaTho> & { id: string; payable_id: string }): TraTienMuaTho => ({ amount: 0, paid_at: null, supplier_payment_id: null, ...p })

/**
 * Sổ mẫu (tháng 9/2026):
 *  NCC A · nợ đầu kỳ 5tr đã trả sẵn 2tr (không có lần trả nào) · PN-0001 ngày 01/09 3tr (giảm giá dòng 150k + 50k, cả phiếu 100k)
 *        · phiếu chi PCNCC-0001 05/09 10tr: 3tr vào PN-0001 + 7tr trả trước — đã dời sang PN-0002 (ngày nhập 20/09, 8tr)
 *        · trả hàng PTNCC-0001 25/09 −500k · trả thẳng 500k vào PN-0002 lúc 17h 28/09 (giờ VN)
 *  NCC B · phiếu nhập kho NK-0001 (không có phiếu nhập) ghi sổ 01h30 10/09 giờ VN 2tr · công nợ lập tay 02/10 1tr · trả 1tr 03/10
 */
function soMau(): SoMuaTho {
  return {
    no: [
      no({ id: "dk1", amount: tr(5), paid: tr(2), status: "partial", opening_balance: true, invoice_number: "Nợ cũ", created_at: "2026-08-15T03:00:00Z" }),
      no({ id: "pn1", amount: tr(3), paid: tr(3), status: "paid", invoice_number: "HD-NCC-1", created_at: "2026-09-02T03:00:00Z" }),
      no({ id: "pn2", amount: tr(8), paid: tr(7.5), status: "partial", invoice_number: "PN-0002", created_at: "2026-09-22T03:00:00Z" }),
      no({ id: "ptncc1", amount: -500_000, created_at: "2026-09-25T03:00:00Z" }),
      // Phiếu kho ghi lùi ngày (`post_stock_import` nhận `posted_at`) — khoản nợ ghi lúc bấm (12/09).
      no({ id: "nk1", supplier_id: B, amount: tr(2), paid: tr(1), status: "partial", stock_entry_id: "se1", created_at: "2026-09-12T03:00:00Z" }),
      no({ id: "lt1", supplier_id: B, amount: tr(1), invoice_number: "HD-NCC-77", created_at: "2026-10-02T02:00:00Z" }),
    ],
    traTien: [
      tra({ id: "p1", payable_id: "pn1", amount: tr(3), paid_at: "2026-09-05T02:00:00Z", supplier_payment_id: "sp1" }),
      tra({ id: "p2", payable_id: "pn2", amount: tr(7), paid_at: "2026-09-05T02:00:00Z", supplier_payment_id: "sp1" }),
      tra({ id: "p3", payable_id: "pn2", amount: 500_000, paid_at: "2026-09-28T10:00:00Z" }),
      tra({ id: "p4", payable_id: "nk1", amount: tr(1), paid_at: "2026-10-03T02:00:00Z" }),
      // Lần trả của khoản không đọc được (RLS / đã xoá) — bỏ.
      tra({ id: "p9", payable_id: "khong-co", amount: tr(9), paid_at: "2026-09-10T02:00:00Z" }),
    ],
    phieuNhap: [
      { id: "pi1", payable_id: "pn1", receipt_code: "PN-0001", invoice_number: "HD-NCC-1", invoice_date: "2026-09-01", discount: 100_000 },
      { id: "pi2", payable_id: "pn2", receipt_code: "PN-0002", invoice_number: null, invoice_date: "2026-09-20", discount: 0 },
    ],
    phieuTra: [{ id: "rt1", payable_credit_id: "ptncc1", return_code: "PTNCC-0001", return_date: "2026-09-25" }],
    phieuChi: [{ id: "sp1", code: "PCNCC-0001", prepay_payable_id: null }],
    phieuKho: [{ id: "se1", entry_code: "NK-0001", type: "import", posted_at: "2026-09-09T18:30:00Z" }],
    ckDong: new Map([["pi1", 200_000]]),
  }
}

describe("dungButToan — mỗi khoản nợ theo ngày chứng từ, mỗi lần trả theo ngày trả", () => {
  const bt = dungButToan(soMau())
  const cua = (ct: string) => bt.filter((x) => x.ct === ct)

  it("phiếu nhập: ngày nhập, Nhập = tiền phiếu + chiết khấu, Thưởng = giảm giá dòng + giảm giá cả phiếu", () => {
    expect(cua("no-pn1")).toEqual([
      expect.objectContaining({ ncc: A, ngay: "2026-09-01", loai: "nhap", no: tr(3), nhap: 3_300_000, ck: 300_000, kieu: "pn", ma: "PN-0001", href: "/purchasing/receipts/pi1", soHdNcc: "HD-NCC-1" }),
    ])
    // Không lấy ngày hoàn thành (22/09) — lấy ngày nhập 20/09.
    expect(cua("no-pn2")[0]).toMatchObject({ ngay: "2026-09-20", nhap: tr(8), ck: 0, soHdNcc: null })
  })

  it("phiếu nhập kho (không có phiếu nhập): nhập hàng theo NGÀY GHI SỔ giờ VN, không có chiết khấu", () => {
    expect(cua("no-nk1")).toEqual([expect.objectContaining({ ncc: B, ngay: "2026-09-10", loai: "nhap", nhap: tr(2), ck: 0, kieu: "nk", ma: "NK-0001", href: "/inventory/entries/se1" })])
  })

  it("trả hàng NCC: dòng nợ âm theo ngày trả", () => {
    expect(cua("no-ptncc1")).toEqual([expect.objectContaining({ ngay: "2026-09-25", loai: "tra", no: -500_000, kieu: "ptncc", ma: "PTNCC-0001", href: "/purchase-returns/rt1" })])
  })

  it("nợ đầu kỳ đứng ĐẦU SỔ; tiền đã trả không có lần trả nào → 'Đã thanh toán — không có phiếu chi' cùng chỗ", () => {
    expect(cua("no-dk1")).toEqual([expect.objectContaining({ ngay: "", loai: "khac", no: tr(5), kieu: "dau-ky" })])
    expect(cua("san-dk1")).toEqual([expect.objectContaining({ ngay: "", loai: "tt", no: -tr(2), kieu: "san" })])
  })

  it("các phần của MỘT phiếu chi chung một chứng từ; trả thẳng mỗi lần một chứng từ mang mã của khoản", () => {
    expect(cua("pc-sp1").map((x) => [x.ngay, x.no, x.ma, x.href])).toEqual([
      ["2026-09-05", -tr(3), "PCNCC-0001", "/finance/phieu-chi-ncc/sp1"],
      ["2026-09-05", -tr(7), "PCNCC-0001", "/finance/phieu-chi-ncc/sp1"],
    ])
    expect(cua("tt-p3")).toEqual([expect.objectContaining({ ngay: "2026-09-28", loai: "tt", no: -500_000, kieu: "tt", ma: "PN-0002", href: "/payables/pn2" })])
  })

  it("công nợ lập tay → Nợ khác; lần trả của khoản không đọc được thì bỏ", () => {
    expect(cua("no-lt1")).toEqual([expect.objectContaining({ ngay: "2026-10-02", loai: "khac", no: tr(1), kieu: "lap-tay", ma: "HD-NCC-77" })])
    expect(bt.some((x) => x.ct === "tt-p9")).toBe(false)
  })

  it("phiếu nhập thiếu ngày nhập → ngày ghi nợ (giờ VN); phiếu nhập 0đ (giảm hết) vẫn có Nhập + Thưởng", () => {
    const t = soMau()
    const x = dungButToan({
      ...t,
      no: [no({ id: "z", amount: 0, created_at: "2026-09-11T20:00:00Z" })],
      traTien: [],
      phieuNhap: [{ id: "piz", payable_id: "z", receipt_code: "PN-0009", invoice_number: null, invoice_date: null, discount: 0 }],
      ckDong: new Map([["piz", 400_000]]),
    })
    expect(x).toEqual([expect.objectContaining({ ngay: "2026-09-12", no: 0, nhap: 400_000, ck: 400_000 })])
  })

  it("dòng trả trước của phiếu chi (0đ) không là bút toán nợ; tiền của nó là lần trả của phiếu chi", () => {
    const x = dungButToan({
      ...soMau(),
      no: [no({ id: "pp", amount: 0, paid: tr(7), created_at: "2026-09-05T02:00:00Z" })],
      traTien: [tra({ id: "q", payable_id: "pp", amount: tr(7), paid_at: "2026-09-05T02:00:00Z", supplier_payment_id: "sp1" })],
      phieuChi: [{ id: "sp1", code: "PCNCC-0001", prepay_payable_id: "pp" }],
    })
    expect(x).toEqual([expect.objectContaining({ ngay: "2026-09-05", loai: "tt", no: -tr(7), ct: "pc-sp1", kieu: "pc" })])
  })
})

describe("congKyMua — Cuối kỳ = Đầu kỳ + Nhập − Thưởng − Trả − Đã thanh toán + Nợ khác", () => {
  const t = soMau()
  const bt = dungButToan(t)

  it("tháng 9: đúng từng ô", () => {
    expect(congKyMua(bt, "2026-09-01", "2026-09-30")).toEqual({
      dau: tr(3),
      nhap: 13_300_000,
      ck: 300_000,
      tra: 500_000,
      tt: 10_500_000,
      khac: 0,
      cuoi: tr(5),
      nNhap: 3,
      nTra: 1,
      nTt: 2,
    })
  })

  it("Cuối kỳ của mọi kỳ = Σ(amount − paid) tính ngược từ sổ tại ngày ấy; tới nay = tongNoNcc (màn Công nợ NCC)", () => {
    expect(congKyMua(bt, "2026-09-01", "2099-12-31").cuoi).toBe(tongNoNcc(t.no.map((r) => ({ amount: Number(r.amount), paid: Number(r.paid), status: r.status || "" }))))
    expect(lechSoNo(t, bt)).toBe(0)
    // Ngày 10/09: A = 3 (đầu kỳ) + 3 (PN-0001) − 10 (phiếu chi) = −4 (trả trước 7tr, PN-0002 chưa nhập) · B = 2 (nhập kho).
    expect(congKyMua(bt, "2026-09-11", "2026-09-11").dau).toBe(-tr(2))
    for (const [a, b] of [["2026-08-01", "2026-08-31"], ["2026-09-06", "2026-09-19"], ["2026-10-01", "2026-10-31"], ["2025-01-01", "2026-12-31"]]) {
      const s = congKyMua(bt, a, b)
      expect(s.cuoi).toBe(s.dau + phatSinh(s))
    }
  })

  it("phiếu chi trả trước dời sang khoản nhập SAU không đổi dư nợ ngày cũ (không tính lùi theo từng khoản)", () => {
    // Trước khi dời: 7tr nằm ở dòng trả trước 0đ của phiếu chi, PN-0002 chưa có.
    const truoc = dungButToan({
      ...t,
      no: [
        ...t.no.filter((r) => r.id !== "pn2" && r.id !== "ptncc1"),
        no({ id: "pp", amount: 0, paid: tr(7), created_at: "2026-09-05T02:00:00Z" }),
      ],
      traTien: [
        ...t.traTien.filter((x) => x.payable_id !== "pn2"),
        tra({ id: "p2", payable_id: "pp", amount: tr(7), paid_at: "2026-09-05T02:00:00Z", supplier_payment_id: "sp1" }),
      ],
      phieuChi: [{ id: "sp1", code: "PCNCC-0001", prepay_payable_id: "pp" }],
    })
    const loc = locNccMua([A])
    for (const ngay of ["2026-09-05", "2026-09-06", "2026-09-19"]) {
      expect(congKyMua(truoc, ngay, ngay, loc).cuoi).toBe(congKyMua(bt, ngay, ngay, loc).cuoi)
    }
    expect(congKyMua(bt, "2026-09-06", "2026-09-06", loc).cuoi).toBe(-tr(4))
    // Phiếu chi vẫn là MỘT chứng từ 10tr trước lẫn sau.
    expect(chungTuKyMua(truoc, "2026-09-01", "2026-09-30").find((c) => c.ct === "pc-sp1")?.tt).toBe(tr(10))
    expect(chungTuKyMua(bt, "2026-09-01", "2026-09-30").find((c) => c.ct === "pc-sp1")?.tt).toBe(tr(10))
  })

  it("lọc NCC: chỉ bút toán của NCC ấy", () => {
    expect(congKyMua(bt, "2026-09-01", "2026-09-30", locNccMua([B]))).toMatchObject({ dau: 0, nhap: tr(2), ck: 0, tra: 0, tt: 0, cuoi: tr(2), nNhap: 1 })
    expect(congKyMua(bt, "2026-10-01", "2026-10-31", locNccMua([B]))).toMatchObject({ dau: tr(2), khac: tr(1), tt: tr(1), cuoi: tr(2) })
    expect(congKyMua(bt, "2026-09-01", "2026-09-30", locNccMua([]))).toEqual(congKyMua(bt, "2026-09-01", "2026-09-30"))
  })

  it("khoản đã tất toán mà tiền trả khác tiền nợ (dữ liệu cũ) → lechSoNo ≠ 0 để màn báo", () => {
    const x: SoMuaTho = { ...soMau(), no: [no({ id: "x", amount: tr(1), paid: 900_000, status: "paid" })], traTien: [tra({ id: "y", payable_id: "x", amount: 900_000, paid_at: "2026-09-03T02:00:00Z" })], phieuNhap: [], phieuTra: [], ckDong: new Map() }
    expect(lechSoNo(x, dungButToan(x))).toBe(-100_000)
  })
})

describe("theoThoiGianMua — dư nợ chạy qua các cột", () => {
  const bt = dungButToan(soMau())

  it("theo tuần: đầu kỳ dòng sau = cuối kỳ dòng trước, dòng cuối = cả tháng", () => {
    const d = theoThoiGianMua(bt, chiaThoiGian("2026-09-01", "2026-09-30", "week"), "week")
    expect(d.map((x) => [x.r[0], x.dau, x.nhap, x.ck, x.tra, x.tt, x.cuoi])).toEqual([
      ["2026-09-01", tr(3), 3_300_000, 300_000, 0, tr(10), -tr(4)],
      ["2026-09-07", -tr(4), tr(2), 0, 0, 0, -tr(2)],
      ["2026-09-14", -tr(2), tr(8), 0, 0, 0, tr(6)],
      ["2026-09-21", tr(6), 0, 0, 500_000, 0, 5_500_000],
      ["2026-09-28", 5_500_000, 0, 0, 0, 500_000, tr(5)],
    ])
    expect(d[d.length - 1].cuoi).toBe(congKyMua(bt, "2026-09-01", "2026-09-30").cuoi)
  })

  it("theo năm: cột 'Năm 2025' (từ đầu kỳ) và 'Năm 2026'", () => {
    const cot = chiaThoiGian("2025-06-01", "2026-12-31", "year")
    expect(cot.map((c) => [c.k, c.label, c.r])).toEqual([
      ["2025", "Năm 2025", ["2025-06-01", "2025-12-31"]],
      ["2026", "Năm 2026", ["2026-01-01", "2026-12-31"]],
    ])
    const d = theoThoiGianMua(bt, cot, "year")
    expect(d.map((x) => [x.k, x.dau, x.cuoi])).toEqual([
      ["2025", tr(3), tr(3)],
      ["2026", tr(3), tr(5)],
    ])
    expect(d[1]).toMatchObject({ nhap: 13_300_000, ck: 300_000, tra: 500_000, tt: 11_500_000, khac: tr(1) })
  })

  it("theo ngày: ngày không phát sinh vẫn có dòng, giữ dư nợ", () => {
    const d = theoThoiGianMua(bt, chiaThoiGian("2026-09-04", "2026-09-06", "day"), "day")
    // Trước 04/09: nợ đầu kỳ còn 3tr + PN-0001 3tr.
    expect(d.map((x) => [x.k, x.dau, x.tt, x.cuoi])).toEqual([
      ["2026-09-04", tr(6), 0, tr(6)],
      ["2026-09-05", tr(6), tr(10), -tr(4)],
      ["2026-09-06", -tr(4), 0, -tr(4)],
    ])
  })
})

describe("theoNccMua + chungTuKyMua", () => {
  const bt = dungButToan(soMau())

  it("mỗi NCC: đầu kỳ, phát sinh, cuối kỳ; NCC không có gì thì không có dòng", () => {
    const m = theoNccMua(bt, "2026-09-01", "2026-09-30")
    expect(m.get(A)).toEqual({ dau: tr(3), nhap: 11_300_000, ck: 300_000, tra: 500_000, tt: 10_500_000, khac: 0, cuoi: tr(3), nNhap: 2, nTra: 1, nTt: 2 })
    expect(m.get(B)).toMatchObject({ dau: 0, nhap: tr(2), cuoi: tr(2), nNhap: 1 })
    expect(theoNccMua(bt, "2026-08-01", "2026-08-31").has(B)).toBe(false)
  })

  it("chứng từ trong kỳ, mới trước — phiếu chi nhiều phần là một dòng", () => {
    const ds = chungTuKyMua(bt, "2026-09-01", "2026-09-30")
    expect(ds.map((c) => [c.ngay, c.ma, c.nhap, c.ck, c.tra, c.tt])).toEqual([
      ["2026-09-28", "PN-0002", 0, 0, 0, 500_000],
      ["2026-09-25", "PTNCC-0001", 0, 0, 500_000, 0],
      ["2026-09-20", "PN-0002", tr(8), 0, 0, 0],
      ["2026-09-10", "NK-0001", tr(2), 0, 0, 0],
      ["2026-09-05", "PCNCC-0001", 0, 0, 0, tr(10)],
      ["2026-09-01", "PN-0001", 3_300_000, 300_000, 0, 0],
    ])
    // Nợ đầu kỳ (đầu sổ) không là chứng từ của kỳ nào.
    expect(chungTuKyMua(bt, "2000-01-01", "2099-12-31").some((c) => c.kieu === "dau-ky" || c.kieu === "san")).toBe(false)
  })
})

describe("phieuNhapTrongKy — phiếu cần đọc giảm giá dòng", () => {
  it("chỉ phiếu có ngày nhập trong cửa sổ", () => {
    expect(phieuNhapTrongKy(soMau().phieuNhap, "2026-09-02", "2026-09-30")).toEqual(["pi2"])
    expect(phieuNhapTrongKy(soMau().phieuNhap, "2026-09-01", "2026-09-30")).toEqual(["pi1", "pi2"])
  })
  it("phiếu không có ngày nhập (đứng theo ngày ghi nợ) luôn được đọc", () => {
    const pn = [...soMau().phieuNhap, { id: "pi-trong", payable_id: "x", receipt_code: "PN-T", invoice_number: null, invoice_date: null, discount: 0 }]
    expect(phieuNhapTrongKy(pn, "2026-10-01", "2026-10-31")).toEqual(["pi-trong"])
  })
})
