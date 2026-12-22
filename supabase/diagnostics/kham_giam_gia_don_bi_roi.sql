-- ====================================================================
-- KHÁM GIẢM GIÁ CẢ ĐƠN BỊ RƠI KHI XUẤT HÀNG — đi kèm mig 268 (chủ nhà 22/12/2026, mẫu in: "tiền chiết khấu tính = 0").
--   "Xuất đủ" ở danh sách đơn và màn Xuất hàng trên điện thoại từng không mang giảm giá CẢ ĐƠN sang hoá đơn: đơn giảm 5% mà
--   hoá đơn (và công nợ của khách) ghi đủ tiền hàng, dòng "Chiết khấu hóa đơn" trên tờ in ra 0. Câu này tìm những tờ như vậy.
--   Giảm giá TỪNG DÒNG không dính lỗi này.
--
-- CÁCH DÙNG: dán cả tệp vào Supabase → SQL Editor → Run. CHỈ ĐỌC, một câu duy nhất. Gửi lại cả bảng: nút "Export" → CSV.
--   · Mỗi dòng là một hoá đơn CÒN HIỆU LỰC mà đơn có giảm giá cả đơn nhưng tờ không trừ đồng nào.
--   · "nen_giam" = khoản giảm của đơn (giao thiếu thì theo tỉ lệ hàng đã xuất) = số tiền khách đang bị ghi nợ thừa.
--   · Tờ nào NPP CỐ Ý bỏ giảm lúc xuất ở POS cũng hiện ra đây — sổ không phân biệt được, phải nhớ lại.
--   Sửa: mở hoá đơn trên máy tính (POS) → Sửa → gõ Giảm giá đơn → Lập lại. Tờ đã thu đủ tiền thì khách đã trả thừa đúng
--   khoản ấy — sửa xong là thành dư có của khách.
-- ====================================================================
WITH
don AS (  -- giảm giá cả đơn của ĐƠN = Σ(SL × đơn giá sau giảm dòng) − tạm tính (bỏ lệch làm tròn: mỗi dòng tối đa 1 đồng)
  SELECT so.id, so.order_code, x.hang,
         CASE WHEN round(x.hang) - round(coalesce(so.subtotal, 0)) > greatest(1, x.n)
              THEN round(x.hang) - round(coalesce(so.subtotal, 0)) ELSE 0 END AS giam
    FROM sales_orders so
    JOIN (SELECT l.order_id, sum(l.quantity * l.unit_price) AS hang, count(*) AS n
            FROM sales_order_lines l WHERE l.quantity > 0 GROUP BY l.order_id) x ON x.order_id = so.id
),
hd AS (
  SELECT si.id, si.org_id, si.order_id, si.invoice_code, si.invoice_date, si.customer_id, si.sales_user_id, si.total,
         si.subtotal, y.hang, y.n
    FROM sales_invoices si
    JOIN (SELECT l.invoice_id, sum(l.line_total) AS hang, count(*) AS n FROM sales_invoice_lines l GROUP BY l.invoice_id) y
      ON y.invoice_id = si.id
   WHERE si.status = 'posted'
)
SELECT to_char(hd.invoice_date, 'DD/MM/YYYY')                                            AS ngay_hd,
       hd.invoice_code                                                                   AS hoa_don,
       don.order_code                                                                    AS don,
       coalesce(c.store_name, '(không rõ khách)')                                        AS khach,
       coalesce(u.full_name, 'NPP')                                                      AS nhan_vien,
       round(hd.hang)                                                                    AS tien_hang,
       g.nen_giam,
       hd.total                                                                          AS tong_dang_ghi,
       greatest(0, hd.total - g.nen_giam)                                                AS tong_neu_giam,
       coalesce((SELECT sum(r.amount - coalesce(r.paid, 0)) FROM receivables r WHERE r.invoice_id = hd.id), 0) AS con_no,
       sum(g.nen_giam) OVER ()                                                           AS tong_cong_nen_giam
  FROM hd
  JOIN don ON don.id = hd.order_id AND don.giam > 0
 CROSS JOIN LATERAL (SELECT CASE WHEN don.hang > 0 AND hd.hang < don.hang
                                 THEN round(don.giam * hd.hang / don.hang) ELSE don.giam END AS nen_giam) g
  LEFT JOIN customers c ON c.id = hd.customer_id
  LEFT JOIN users u ON u.id = hd.sales_user_id
 WHERE round(hd.hang) - round(coalesce(hd.subtotal, 0)) <= greatest(1, hd.n)  -- tờ không trừ đồng giảm giá nào
   AND g.nen_giam > 0
 ORDER BY hd.invoice_date DESC, hd.invoice_code DESC;
