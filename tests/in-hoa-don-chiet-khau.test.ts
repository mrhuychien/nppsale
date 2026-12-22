/**
 * Chủ nhà 22/12/2026: "Kiểm tra mẫu in hóa đơn bán hàng. Tổng tiền hàng tính luôn tiền sau chiết khấu, tiền chiết khấu
 * tính = 0".
 *
 * Sổ lưu đơn giá SAU giảm (`unit_price`) + khoản giảm dòng để ghi nhớ (`line_discount`); bản cũ in "Tổng tiền hàng" = cột
 * Thành tiền cộng lại (đã trừ CK dòng) và dòng chiết khấu chỉ lấy giảm giá CẢ ĐƠN — chiết khấu dòng của NV không lên đó.
 * Nay (`tongTrenToIn`, một luật cho tờ in + Excel "như mẫu in"): Tổng tiền hàng = Σ Đ.giá × SL (TRƯỚC mọi chiết khấu),
 * Chiết khấu = Σ CK dòng + giảm giá đơn, Tổng cộng = total. Bấm thật: e2e/in-hoa-don-chiet-khau.spec.ts.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  grossUpLines, tongTrenToIn, SalesInvoice, type SalesInvoiceLine, type SalesInvoiceProps,
} from "@/components/printing/sales-invoice"
import { mauBanHang, type MauBanHang } from "@/lib/xuat-excel/mau-in"
import { giamCuaHoaDon } from "@/lib/pos/invoice-discount"

/** Dòng như sổ ghi: đơn giá SAU giảm, `line_discount` = SL × (giá bảng − đơn giá), `line_total` = SL × đơn giá. */
const dong = (id: string, sl: number, giaBang: number, giaBan: number): SalesInvoiceLine => ({
  id, name: id, unitName: "thùng", quantity: sl,
  unitPrice: giaBan, discount: sl * (giaBang - giaBan), lineTotal: sl * giaBan,
})
/** Đúng ca chủ nhà kêu: chỉ có chiết khấu DÒNG. Sữa 2 × 450.000 giảm còn 430.000; Mì 10 × 5.000 không giảm. */
const CK_DONG = [dong("Sữa", 2, 450_000, 430_000), dong("Mì", 10, 5_000, 5_000)]

/** Ba dòng tổng của tờ in đã dựng (HTML) — số ở ô cuối của hàng có nhãn ấy. */
const soCuaDong = (html: string, nhan: string): string => {
  const hang = html.split("<tr").find((h) => h.includes(`>${nhan}</td>`))
  if (!hang) throw new Error(`không thấy dòng ${nhan}`)
  const o = hang.match(/<td[^>]*>([^<]*)<\/td>/g) ?? []
  return (o[o.length - 1] ?? "").replace(/<[^>]+>/g, "")
}
const veTo = (p: Partial<SalesInvoiceProps>) =>
  renderToStaticMarkup(createElement(SalesInvoice, {
    org: { name: "NPP Thử" }, invoiceNumber: "HD-1", issuedAt: new Date("2026-12-22T12:00:00+07:00"), issuedHasTime: false,
    customerName: "Cô Ba", lines: CK_DONG, total: 910_000, ...p,
  }))
/** Excel "như mẫu in": số ở ô cuối của hàng có nhãn ấy. */
const soExcel = (p: Partial<MauBanHang>, nhan: string) => {
  const m = mauBanHang({
    ten: "HD-1", org: { name: "NPP Thử" }, tieuDe: "HÓA ĐƠN BÁN HÀNG", nhanSo: "Số HĐ", so: "HD-1", ngay: null, khach: "Cô Ba",
    lines: CK_DONG, total: 910_000, ...p,
  })
  const hang = m.dong.find((d) => d[0]?.v === nhan)
  if (!hang) throw new Error(`không thấy dòng ${nhan}`)
  return hang[hang.length - 1]?.v
}

describe("tongTrenToIn — tiền hàng TRƯỚC chiết khấu, chiết khấu = CK dòng + giảm đơn", () => {
  it("chỉ chiết khấu dòng (ca chủ nhà kêu): tiền hàng 950.000, chiết khấu 40.000, tổng 910.000", () => {
    const { rows, goodsTotal } = grossUpLines(CK_DONG, 910_000)
    const t = tongTrenToIn(rows, goodsTotal)
    expect(t).toEqual({ tienHang: 950_000, chietKhau: 40_000 })
    expect(t.tienHang - t.chietKhau).toBe(910_000)
  })

  it("chỉ giảm giá cả đơn: tiền hàng = các dòng, chiết khấu = giảm đơn", () => {
    const lines = [dong("Sữa", 2, 450_000, 450_000)]
    const { rows, goodsTotal } = grossUpLines(lines, 850_000, 50_000)
    expect(tongTrenToIn(rows, goodsTotal, 50_000)).toEqual({ tienHang: 900_000, chietKhau: 50_000 })
  })

  it("CK dòng + giảm đơn + thuế 10%: các dòng gồm thuế, giảm đơn không nhân thuế, tiền hàng − chiết khấu = tổng cộng", () => {
    /* Sổ: dòng 860.000 + 50.000, thuế 91.000 (trên giá dòng, trước giảm đơn), giảm đơn 20.000 → total 981.000. */
    const { rows, goodsTotal } = grossUpLines(CK_DONG, 981_000, 20_000)
    const t = tongTrenToIn(rows, goodsTotal, 20_000)
    // CK dòng 40.000 × 1,1 = 44.000 (cùng thang với đơn giá gồm thuế); Sữa in 495.000 × 2, Mì 5.500 × 10.
    expect(rows.map((r) => r.ck)).toEqual([44_000, 0])
    expect(t).toEqual({ tienHang: 1_045_000, chietKhau: 64_000 })
    expect(t.tienHang - t.chietKhau).toBe(981_000)
  })

  it("Tổng tiền hàng = Σ Đ.giá × SL in trên tờ; Σ Thành tiền = tiền hàng − CK dòng", () => {
    let hat = 7
    const ngauNhien = (n: number) => {
      hat = (hat * 48_271) % 2_147_483_647
      return hat % n
    }
    for (let lan = 0; lan < 200; lan++) {
      const lines = Array.from({ length: 1 + ngauNhien(6) }, (_, i) => {
        const giaBang = 1_000 * (1 + ngauNhien(500))
        return dong(`d${i}`, 1 + ngauNhien(30), giaBang, giaBang - 100 * ngauNhien(10))
      })
      const tienDong = lines.reduce((s, l) => s + l.lineTotal, 0)
      const thue = ngauNhien(2) ? Math.round(tienDong * 0.08) : 0
      const giamDon = ngauNhien(3) ? 0 : Math.min(tienDong, 1_000 * ngauNhien(50))
      const total = tienDong - giamDon + thue
      const { rows, goodsTotal } = grossUpLines(lines, total, giamDon)
      const t = tongTrenToIn(rows, goodsTotal, giamDon)
      const ckDong = rows.reduce((s, r) => s + r.ck, 0)
      expect(t.tienHang - t.chietKhau, `lần ${lan}`).toBe(total)
      expect(t.chietKhau, `lần ${lan}`).toBe(ckDong + giamDon)
      expect(rows.reduce((s, r) => s + r.amount, 0), `lần ${lan}`).toBe(t.tienHang - ckDong)
      expect(Math.round(rows.reduce((s, r) => s + r.price * r.quantity, 0)), `lần ${lan}`).toBe(t.tienHang)
    }
  })

  it("không chiết khấu gì: như cũ — tiền hàng = tổng cộng, chiết khấu 0", () => {
    const lines = [dong("Sữa", 2, 450_000, 450_000)]
    const { rows, goodsTotal } = grossUpLines(lines, 900_000)
    expect(tongTrenToIn(rows, goodsTotal)).toEqual({ tienHang: 900_000, chietKhau: 0 })
  })
})

describe("tờ in SalesInvoice (hoá đơn + đơn đặt hàng) in đúng ba dòng tổng", () => {
  it("chiết khấu dòng: Tổng tiền hàng TRƯỚC chiết khấu, dòng chiết khấu không còn 0", () => {
    const html = veTo({})
    expect(soCuaDong(html, "Tổng tiền hàng")).toBe("950.000đ")
    expect(soCuaDong(html, "Chiết khấu hóa đơn ( )")).toBe("−40.000đ")
    expect(soCuaDong(html, "Tổng cộng")).toBe("910.000đ")
    // Cột CK của dòng Sữa vẫn in khoản giảm của dòng.
    expect(html).toContain(">40.000đ</td>")
  })

  it("chiết khấu dòng + giảm giá đơn: chiết khấu cộng cả hai", () => {
    const html = veTo({ total: 890_000, invoiceDiscount: 20_000 })
    expect(soCuaDong(html, "Tổng tiền hàng")).toBe("950.000đ")
    expect(soCuaDong(html, "Chiết khấu hóa đơn ( )")).toBe("−60.000đ")
    expect(soCuaDong(html, "Tổng cộng")).toBe("890.000đ")
  })

  it("không chiết khấu: chiết khấu in 0 như mẫu", () => {
    const html = veTo({ lines: [dong("Sữa", 2, 450_000, 450_000)], total: 900_000 })
    expect(soCuaDong(html, "Tổng tiền hàng")).toBe("900.000đ")
    expect(soCuaDong(html, "Chiết khấu hóa đơn ( )")).toBe("0đ")
  })
})

describe("Excel “như mẫu in” cùng ba con số với tờ in", () => {
  it("chiết khấu dòng + giảm đơn", () => {
    expect(soExcel({ total: 890_000, giamDon: 20_000 }, "Tổng tiền hàng")).toBe(950_000)
    expect(soExcel({ total: 890_000, giamDon: 20_000 }, "Chiết khấu hóa đơn ( )")).toBe(-60_000)
    expect(soExcel({ total: 890_000, giamDon: 20_000 }, "Tổng cộng")).toBe(890_000)
  })
  it("không chiết khấu: 0", () => {
    expect(soExcel({ lines: [dong("Sữa", 2, 450_000, 450_000)], total: 900_000 }, "Chiết khấu hóa đơn ( )")).toBe(0)
  })
})

describe("màn in đưa đủ chiết khấu dòng + giảm đơn xuống khuôn", () => {
  const HD = readFileSync("src/app/(dashboard)/sales-invoices/[id]/print/page.tsx", "utf8")
  const DON = readFileSync("src/app/(dashboard)/orders/[id]/print/page.tsx", "utf8")
  const EXCEL = readFileSync("src/lib/xuat-excel/mot-phieu.ts", "utf8")
  it("dòng mang `line_discount` (cột CK), đầu chứng từ mang giảm giá đơn", () => {
    for (const [ten, src] of [["hoá đơn", HD], ["đơn hàng", DON]] as const) {
      expect(src, ten).toContain("discount: Number(l.line_discount) || 0,")
      expect(src, ten).toMatch(/invoiceDiscount=\{/)
    }
    expect(EXCEL).toContain("discount: so(l.line_discount),")
    expect(EXCEL).toContain("giamDon: p.subtotal == null ? 0 : giamCuaHoaDon(lines as never, p.subtotal as number),")
  })
  it("giảm giá đơn suy từ dòng sổ (đơn giá SAU giảm dòng) — không đếm CK dòng hai lần", () => {
    // Hai dòng như sổ ghi: Σ SL × đơn giá = 910.000; subtotal sau giảm đơn 20.000 = 890.000.
    const so = CK_DONG.map((l) => ({ quantity: l.quantity, unit_price: l.unitPrice }))
    expect(giamCuaHoaDon(so, 890_000)).toBe(20_000)
    expect(giamCuaHoaDon(so, 910_000)).toBe(0)
  })
})
