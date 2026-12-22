/**
 * Chủ nhà 22/12/2026 (mẫu in hoá đơn): "nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng % thì thể hiện %. VD giảm
 * giá 5% thì trên phiếu phần chiết khấu hiện 5% chứ ko hiện số tiền. Chiết khấu từng dòng thì hiện ở cột Chiết khấu còn chiết
 * khấu tổng đơn thì hiển thị ở dòng chiết khấu hóa đơn."
 *
 * Bản sáng cùng ngày cộng cả CK dòng vào dòng "Chiết khấu hóa đơn" — chủ nhà bảo KHÔNG phải ý ấy; đừng quay lại.
 * Một luật cho tờ in (`SalesInvoice`: hoá đơn POS / quản lý, đơn đặt hàng) và Excel "như mẫu in". Phần nhớ %:
 * tests/chiet-khau-pct.test.ts. Bấm thật: e2e/in-hoa-don-chiet-khau.spec.ts.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import * as XLSX from "xlsx"
import type { SupabaseClient } from "@supabase/supabase-js"
import { grossUpLines, SalesInvoice, type SalesInvoiceLine, type SalesInvoiceProps } from "@/components/printing/sales-invoice"
import { mauBanHang, type MauBanHang } from "@/lib/xuat-excel/mau-in"
import { xuatMotPhieu } from "@/lib/xuat-excel/mot-phieu"
import { nenXlsx } from "@/lib/xuat-excel/xlsx-dinh-dang"
import { giamCuaHoaDon } from "@/lib/pos/invoice-discount"

/** Dòng giảm bằng TIỀN như sổ ghi: đơn giá SAU giảm, `line_discount` = SL × (giá bảng − đơn giá), `line_total` = SL × đơn giá. */
const dong = (id: string, sl: number, giaBang: number, giaBan: number): SalesInvoiceLine => ({
  id, name: id, unitName: "thùng", quantity: sl,
  unitPrice: giaBan, discount: sl * (giaBang - giaBan), lineTotal: sl * giaBan,
})
/** Dòng gõ giảm theo %: thêm cặp (%, đơn giá trước giảm) đã soát với đơn giá. */
const dongPct = (id: string, sl: number, gia: number, pct: number): SalesInvoiceLine => {
  const ban = Math.round((sl * gia - Math.round((sl * gia * pct) / 100)) / sl)
  return { ...dong(id, sl, gia, ban), ckPct: { pct, gia } }
}
/** Sữa 2 × 450.000 giảm còn 430.000 (bằng tiền); Mì 10 × 5.000 không giảm. */
const CK_TIEN = [dong("Sữa", 2, 450_000, 430_000), dong("Mì", 10, 5_000, 5_000)]
/** Sữa 2 × 450.000 giảm 5% → 427.500; Mì 10 × 5.000 không giảm. */
const CK_PCT = [dongPct("Sữa", 2, 450_000, 5), dong("Mì", 10, 5_000, 5_000)]

const boThe = (s: string) => s.replace(/<[^>]+>/g, "")
/** Các ô của hàng có chữ ấy trên tờ in đã dựng (HTML). */
const oCuaHang = (html: string, chu: string): string[] => {
  const hang = html.split("<tr").find((h) => h.includes(`>${chu}`))
  if (!hang) throw new Error(`không thấy hàng ${chu}`)
  return (hang.match(/<td[^>]*>[\s\S]*?<\/td>/g) ?? []).map(boThe)
}
const soCuaDong = (html: string, nhan: string) => oCuaHang(html, `${nhan}</td>`).at(-1)
const veTo = (p: Partial<SalesInvoiceProps>) =>
  renderToStaticMarkup(createElement(SalesInvoice, {
    org: { name: "NPP Thử" }, invoiceNumber: "HD-1", issuedAt: new Date("2026-12-22T12:00:00+07:00"), issuedHasTime: false,
    customerName: "Cô Ba", lines: CK_TIEN, total: 910_000, ...p,
  }))
/** Excel "như mẫu in": các ô của hàng có giá trị ấy. */
const hangExcel = (p: Partial<MauBanHang>, chu: string) => {
  const m = mauBanHang({
    ten: "HD-1", org: { name: "NPP Thử" }, tieuDe: "HÓA ĐƠN BÁN HÀNG", nhanSo: "Số HĐ", so: "HD-1", ngay: null, khach: "Cô Ba",
    lines: CK_TIEN, total: 910_000, ...p,
  })
  const hang = m.dong.find((d) => d.some((o) => o.v === chu || o.doan?.some((x) => x.t === chu)))
  if (!hang) throw new Error(`không thấy hàng ${chu}`)
  return hang.map((o) => o.v)
}
/** Cột của bảng hàng: STT · Tên · ĐVT · SL · Đ.giá · CK · Thành tiền. */
const GIA = 4, CK = 5, TIEN = 6

describe("chiết khấu DÒNG ở cột CK, chiết khấu CẢ ĐƠN ở dòng Chiết khấu hóa đơn", () => {
  it("chỉ giảm từng dòng bằng tiền: cột CK 40.000đ, dòng chiết khấu hóa đơn 0đ, Tổng tiền hàng = cột Thành tiền cộng lại", () => {
    const html = veTo({})
    const sua = oCuaHang(html, "Sữa")
    expect([sua[GIA], sua[CK], sua[TIEN]]).toEqual(["450.000đ", "40.000đ", "860.000đ"])
    expect(oCuaHang(html, "Mì")[CK]).toBe("0đ")
    expect(soCuaDong(html, "Tổng tiền hàng")).toBe("910.000đ")
    expect(soCuaDong(html, "Chiết khấu hóa đơn ( )"), "CK dòng không được cộng vào dòng chiết khấu hóa đơn").toBe("0đ")
    expect(soCuaDong(html, "Tổng cộng")).toBe("910.000đ")
  })
  it("giảm dòng + giảm cả đơn đều bằng tiền: mỗi khoản ở đúng chỗ của nó", () => {
    const html = veTo({ total: 890_000, invoiceDiscount: 20_000 })
    expect(oCuaHang(html, "Sữa")[CK]).toBe("40.000đ")
    expect(soCuaDong(html, "Tổng tiền hàng")).toBe("910.000đ")
    expect(soCuaDong(html, "Chiết khấu hóa đơn ( )")).toBe("−20.000đ")
    expect(soCuaDong(html, "Tổng cộng")).toBe("890.000đ")
  })
  it("giảm dòng 5%: cột CK in 5%, Đ.giá là giá TRƯỚC khoản giảm; không in số tiền giảm", () => {
    const html = veTo({ lines: CK_PCT, total: 905_000 })
    const sua = oCuaHang(html, "Sữa")
    expect([sua[GIA], sua[CK], sua[TIEN]]).toEqual(["450.000đ", "5%", "855.000đ"])
    expect(html).not.toContain("45.000đ")
    expect(soCuaDong(html, "Tổng tiền hàng")).toBe("905.000đ")
    expect(soCuaDong(html, "Chiết khấu hóa đơn ( )")).toBe("0đ")
  })
  it("giảm cả đơn 5%: dòng Chiết khấu hóa đơn in 5%, không in số tiền; Tổng cộng vẫn đã trừ", () => {
    // 910.000 − 5% (45.500) = 864.500.
    const html = veTo({ total: 864_500, invoiceDiscount: 45_500, invoiceDiscountPct: 5 })
    expect(soCuaDong(html, "Tổng tiền hàng")).toBe("910.000đ")
    expect(soCuaDong(html, "Chiết khấu hóa đơn ( )")).toBe("5%")
    expect(html).not.toContain("45.500")
    expect(soCuaDong(html, "Tổng cộng")).toBe("864.500đ")
    expect(html).toContain("Tám trăm sáu mươi bốn nghìn năm trăm đồng")
  })
  it("cả hai theo %: 5% ở cột CK, 7,5% ở dòng chiết khấu hóa đơn (số lẻ viết dấu phẩy)", () => {
    // Dòng 905.000, giảm đơn 7,5% = 67.875 → 837.125.
    const html = veTo({ lines: CK_PCT, total: 837_125, invoiceDiscount: 67_875, invoiceDiscountPct: 7.5 })
    expect(oCuaHang(html, "Sữa")[CK]).toBe("5%")
    expect(soCuaDong(html, "Chiết khấu hóa đơn ( )")).toBe("7,5%")
    expect(soCuaDong(html, "Tổng cộng")).toBe("837.125đ")
  })
  it("không giảm cả đơn thì in 0đ, kể cả khi % lọt xuống khuôn", () => {
    expect(soCuaDong(veTo({ invoiceDiscountPct: 5 }), "Chiết khấu hóa đơn ( )")).toBe("0đ")
  })
})

describe("grossUpLines — dòng gõ theo %", () => {
  it("thuế 10%: Đ.giá = giá trước giảm × 1,1, Thành tiền = Đ.giá × SL − 5%; giảm đơn không nhân thuế", () => {
    /* Sổ: dòng 855.000 + 50.000 = 905.000, thuế 90.500 (trên giá dòng, trước giảm đơn), giảm đơn 20.000 → total 975.500. */
    const { rows, goodsTotal } = grossUpLines(CK_PCT, 975_500, 20_000)
    expect(goodsTotal).toBe(995_500)
    expect(rows[0].price).toBeCloseTo(495_000, 6)
    expect(rows[0].amount).toBe(940_500)
    expect(rows[0].price * 2 * 0.95).toBeCloseTo(rows[0].amount, 6)
    expect(rows[0].ck).toBe(49_500)
  })

  it("200 tờ ngẫu nhiên: Σ Thành tiền = Tổng tiền hàng; tiền hàng − giảm đơn = tổng cộng; mỗi dòng Đ.giá × SL − CK = Thành tiền; dòng % đọc ra đúng %", () => {
    let hat = 7
    const ngau = (n: number) => {
      hat = (hat * 48_271) % 2_147_483_647
      return hat % n
    }
    for (let lan = 0; lan < 200; lan++) {
      const lines = Array.from({ length: 1 + ngau(6) }, (_, i) => {
        const gia = 1_000 * (1 + ngau(500))
        const sl = 1 + ngau(30)
        return ngau(2) ? dongPct(`d${i}`, sl, gia, 1 + ngau(20)) : dong(`d${i}`, sl, gia, gia - 100 * ngau(10))
      })
      const tienDong = lines.reduce((s, l) => s + l.lineTotal, 0)
      const thue = ngau(2) ? Math.round(tienDong * 0.08) : 0
      const giamDon = ngau(3) ? 0 : Math.min(tienDong, 1_000 * ngau(50))
      const total = tienDong - giamDon + thue
      const { rows, goodsTotal } = grossUpLines(lines, total, giamDon)
      expect(goodsTotal - giamDon, `lần ${lan}`).toBe(total)
      expect(rows.reduce((s, r) => s + r.amount, 0), `lần ${lan}`).toBe(goodsTotal)
      for (const r of rows) {
        expect(Math.round(r.price * r.quantity) - r.ck, `lần ${lan} ${r.id}`).toBe(r.amount)
        /* Người đọc nhẩm "Đ.giá × SL − x%" phải ra Thành tiền: sai số tối đa phần làm tròn đơn giá (0,5đ mỗi đơn vị, có thuế). */
        if (r.ckPct) {
          const nham = r.price * r.quantity * (1 - r.ckPct.pct / 100)
          expect(Math.abs(nham - r.amount), `lần ${lan} ${r.id}`).toBeLessThanOrEqual(r.quantity * 1.08 + rows.length + 1)
        }
      }
    }
  })
})

describe("Excel “như mẫu in” cùng số, cùng chữ với tờ in", () => {
  it("giảm bằng tiền: ô CK và dòng chiết khấu là SỐ", () => {
    const p = { total: 890_000, giamDon: 20_000 }
    expect(hangExcel(p, "Sữa").slice(GIA)).toEqual([450_000, 40_000, 860_000])
    expect(hangExcel(p, "Tổng tiền hàng").at(-1)).toBe(910_000)
    expect(hangExcel(p, "Chiết khấu hóa đơn ( )").at(-1)).toBe(-20_000)
    expect(hangExcel(p, "Tổng cộng").at(-1)).toBe(890_000)
  })
  it("giảm theo %: ô CK và dòng chiết khấu là chữ “5%”", () => {
    // 905.000 − 5% (45.250) = 859.750.
    const p = { lines: CK_PCT, total: 859_750, giamDon: 45_250, giamDonPct: 5 }
    expect(hangExcel(p, "Sữa").slice(GIA)).toEqual([450_000, "5%", 855_000])
    expect(hangExcel(p, "Tổng tiền hàng").at(-1)).toBe(905_000)
    expect(hangExcel(p, "Chiết khấu hóa đơn ( )").at(-1)).toBe("5%")
  })
  it("chỉ giảm từng dòng / không giảm gì: dòng chiết khấu 0", () => {
    expect(hangExcel({}, "Chiết khấu hóa đơn ( )").at(-1)).toBe(0)
    expect(hangExcel({ giamDonPct: 5 }, "Chiết khấu hóa đơn ( )").at(-1)).toBe(0)
  })
})

/* ------------------------------------------------------- Từ SỔ tới tệp Excel */

type Dong = Record<string, unknown>
/** Sổ giả; `thieuCot` = sổ chưa chạy mig 268: câu chọn `discount_pct` / `gross_unit_price` bị từ chối 42703. */
function soGia(bang: Record<string, Dong[]>, thieuCot = false) {
  const chon: Array<{ bang: string; chon: string }> = []
  const from = (ten: string) => {
    const loc: Array<(r: Dong) => boolean> = []
    let tu = 0, den = Infinity, sel = ""
    const ketQua = () => {
      const cot = /\b(discount_pct|gross_unit_price)\b/.exec(sel)?.[1]
      if (thieuCot && cot) return { data: null, error: { code: "42703", message: `column ${ten}.${cot} does not exist` }, count: null }
      const rows = (bang[ten] ?? []).filter((r) => loc.every((f) => f(r)))
      return { data: rows.slice(tu, den + 1), error: null, count: rows.length }
    }
    const q = {
      select: (s: string) => { sel = s; chon.push({ bang: ten, chon: s }); return q },
      eq: (c: string, v: unknown) => { loc.push((r) => r[c] === v); return q },
      neq: (c: string, v: unknown) => { loc.push((r) => r[c] !== v); return q },
      in: (c: string, v: unknown[]) => { loc.push((r) => v.includes(r[c])); return q },
      order: () => q,
      limit: () => q,
      range: (a: number, b: number) => { tu = a; den = b; return q },
      maybeSingle: async () => { const k = ketQua(); return { data: k.data?.[0] ?? null, error: k.error } },
      then: (ok: (v: unknown) => unknown, sai?: (e: unknown) => unknown) => Promise.resolve(ketQua()).then(ok, sai),
    }
    return q
  }
  return { sb: { from } as unknown as SupabaseClient, chon }
}

describe("xuatMotPhieu đọc % từ sổ", () => {
  /** Sữa 2 × 450.000 − 5% = 855.000; Mì 10 × 5.000; giảm đơn 10% của 905.000 = 90.500 → 814.500. */
  const dongSo = (khoa: string, id: string, pct: Dong = { discount_pct: 5, gross_unit_price: 450000 }) => [
    { id: "a", [khoa]: id, sort_order: 0, unit_name: "thùng", quantity: 2, unit_price: 427500, line_discount: 45000, line_total: 855000, product: { name: "Sữa" }, ...pct },
    { id: "b", [khoa]: id, sort_order: 1, unit_name: "gói", quantity: 10, unit_price: 5000, line_discount: 0, line_total: 50000, product: { name: "Mì" } },
  ]
  const SO = {
    sales_invoices: [{ id: "hd", invoice_code: "HD-1", invoice_date: "2026-12-22", status: "posted", subtotal: 814500, total: 814500, discount_pct: 10 }],
    sales_invoice_lines: dongSo("invoice_id", "hd"),
    sales_orders: [{ id: "d", order_code: "DH-1", order_date: "2026-12-22", status: "confirmed", subtotal: 814500, vat: 0, total: 814500, discount_pct: 10 }],
    sales_order_lines: dongSo("order_id", "d"),
  }
  /** Hàng có chữ ấy trong tệp, đọc lại như Excel mở. */
  const hangCua = async (sb: SupabaseClient, loai: "hoa-don" | "don", id: string, chu: string) => {
    const wb = XLSX.read(nenXlsx(XLSX, (await xuatMotPhieu(sb, loai, id)).sheets))
    const g = XLSX.utils.sheet_to_json<Array<string | number>>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" })
    return g.find((r) => r.some((x) => x === chu)) ?? []
  }

  it.each([["hoa-don", "hd"], ["don", "d"]] as const)("%s: cột CK “5%%”, dòng chiết khấu hóa đơn “10%%”", async (loai, id) => {
    const { sb, chon } = soGia(SO)
    expect((await hangCua(sb, loai, id, "Sữa")).slice(GIA, TIEN + 1)).toEqual([450000, "5%", 855000])
    expect((await hangCua(sb, loai, id, "Chiết khấu hóa đơn ( )")).at(-1)).toBe("10%")
    expect(chon.filter((c) => c.chon.includes("discount_pct")).length, "không chọn cột %").toBeGreaterThan(0)
  })
  it.each([["hoa-don", "hd"], ["don", "d"]] as const)("%s: sổ CHƯA chạy mig 268 vẫn xuất được, hiện số tiền", async (loai, id) => {
    const { sb } = soGia({
      ...SO,
      sales_invoices: [{ ...SO.sales_invoices[0], discount_pct: undefined }],
      sales_orders: [{ ...SO.sales_orders[0], discount_pct: undefined }],
      sales_invoice_lines: dongSo("invoice_id", "hd", {}),
      sales_order_lines: dongSo("order_id", "d", {}),
    }, true)
    expect((await hangCua(sb, loai, id, "Sữa")).slice(GIA, TIEN + 1)).toEqual([450000, 45000, 855000])
    expect((await hangCua(sb, loai, id, "Chiết khấu hóa đơn ( )")).at(-1)).toBe(-90500)
  })
  it("% trong sổ đã cũ (bản app cũ sửa giá mà không biết cột này) → hiện số tiền, không in 5% sai", async () => {
    // Đơn giá nay là 430.000: không còn là 450.000 − 5%.
    const lines = dongSo("invoice_id", "hd")
    lines[0] = { ...lines[0], unit_price: 430000, line_discount: 40000, line_total: 860000 } as (typeof lines)[0]
    const { sb } = soGia({
      ...SO, sales_invoice_lines: lines,
      sales_invoices: [{ ...SO.sales_invoices[0], subtotal: 890000, total: 890000, discount_pct: 10 }],
    })
    expect((await hangCua(sb, "hoa-don", "hd", "Sữa")).slice(GIA, TIEN + 1)).toEqual([450000, 40000, 860000])
    expect((await hangCua(sb, "hoa-don", "hd", "Chiết khấu hóa đơn ( )")).at(-1)).toBe(-20000)
  })
})

describe("màn in đưa đủ chiết khấu dòng + giảm đơn xuống khuôn", () => {
  const HD = readFileSync("src/app/(dashboard)/sales-invoices/[id]/print/page.tsx", "utf8")
  const DON = readFileSync("src/app/(dashboard)/orders/[id]/print/page.tsx", "utf8")
  it("dòng mang `line_discount` + cặp %, đầu chứng từ mang giảm giá đơn + %; cột mới đọc qua `docKemCotMoi`", () => {
    for (const [ten, src] of [["hoá đơn", HD], ["đơn hàng", DON]] as const) {
      expect(src, ten).toContain("discount: Number(l.line_discount) || 0,")
      expect(src, ten).toContain("...ckPctCuaDongSo(l),")
      expect(src, ten).toMatch(/invoiceDiscount=\{/)
      expect(src, ten).toMatch(/invoiceDiscountPct=\{pctDonTuSo\((inv|order), lines\)\}/)
      expect(src.match(/docKemCotMoi\(\(moi\) =>/g), ten).toHaveLength(2)
      expect(src, ten).toMatch(/moi \? COT_PCT_DAU : ""/)
      expect(src, ten).toMatch(/moi \? COT_PCT_DONG : ""/)
    }
  })
  it("giảm giá đơn suy từ dòng sổ (đơn giá SAU giảm dòng) — không đếm CK dòng hai lần", () => {
    // Hai dòng như sổ ghi: Σ SL × đơn giá = 910.000; subtotal sau giảm đơn 20.000 = 890.000.
    const so = CK_TIEN.map((l) => ({ quantity: l.quantity, unit_price: l.unitPrice }))
    expect(giamCuaHoaDon(so, 890_000)).toBe(20_000)
    expect(giamCuaHoaDon(so, 910_000)).toBe(0)
  })
})
