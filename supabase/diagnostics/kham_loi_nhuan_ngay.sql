-- ====================================================================
-- KHÁM LỢI NHUẬN THEO NGÀY — chủ nhà 10/12/2026 (Excel Báo cáo › Bán hàng › Lợi nhuận tháng 11): "cảm giác tính sai bét, hôm
--   lại rất nhiều, hôm lỗ". So CÁCH CŨ (giá vốn = phiếu xuất theo NGÀY GHI SỔ PHIẾU, bình quân cộng cả dòng bán vượt tồn giá 0)
--   với CÁCH MỚI (dòng HĐ × giá vốn bình quân trên phần CÓ giá, theo NGÀY HĐ — mig 265) trên sổ thật, và đo từng nguồn lệch.
--
-- CÁCH DÙNG: sửa kỳ ở dòng `ky` nếu cần (mặc định 01/11–30/11/2026), dán cả tệp vào Supabase → SQL Editor → Run. CHỈ ĐỌC.
--   ⚠ MỘT câu duy nhất (SQL Editor chỉ hiện kết quả câu cuối). Gửi lại cả bảng: nút "Export" → JSON. Không có khoá / mật khẩu
--   nào trong kết quả. Đơn vị = NPP có nhiều HĐ ghi sổ nhất trong kỳ.
--   Cột số so_1…so_4 theo từng phần:
--   0. CÀI ĐẶT              — so_1 số HĐ ghi sổ · so_2 số phiếu xuất ghi sổ · so_3 số dòng bán vượt tồn chưa giá · so_4 —
--   1. TỔNG KỲ              — so_1 DT thuần · so_2 giá vốn thuần CÁCH CŨ · so_3 giá vốn thuần CÁCH MỚI · so_4 giá vốn chưa ghi (ước)
--   2. THEO NGÀY            — so_1 DT thuần · so_2 giá vốn thuần cũ · so_3 giá vốn thuần mới · so_4 lợi nhuận mới
--   3. HĐ XUẤT KHO KHÁC NGÀY — so_1 tiền HĐ · so_2 giá trị phiếu xuất · so_3 số ngày lệch (xuất − HĐ) · so_4 lần sửa HĐ
--   4. BÁN VƯỢT TỒN CHƯA GIÁ — so_1 SL chưa có giá · so_2 bình quân cũ · so_3 bình quân mới · so_4 giá vốn chưa ghi (ước)
--   5. LẤY TỪ LÔ GIÁ 0      — so_1 SL · so_2 số dòng · so_3 — · so_4 —
--   6. PHIẾU NHẬP HOÀN THÀNH MUỘN — so_1 tiền phiếu · so_2 số ngày muộn · so_3 — · so_4 —
--   7. PHIẾU XUẤT KHÔNG PHẢI BÁN — so_1 giá trị · so_2 SL · so_3 — · so_4 — (cách cũ tính là giá vốn bán hàng)
--   Dòng `hang` = 0 của phần 3–7 là dòng tổng của phần ấy; phần 3–7 hiện tối đa 50 dòng, lớn trước.
-- ====================================================================
WITH
ky AS (SELECT date '2026-11-01' AS tu, date '2026-11-30' AS den),
org AS (
  SELECT i.org_id
    FROM sales_invoices i, ky
   WHERE i.status = 'posted' AND i.invoice_date BETWEEN ky.tu AND ky.den
   GROUP BY i.org_id
   ORDER BY count(*) DESC, i.org_id
   LIMIT 1
),
-- Phiếu xuất của hoá đơn (một lượt quét — cột stock_entry_id không có chỉ mục).
hd_xuat AS (
  SELECT si.stock_entry_id AS id, bool_or(si.status = 'cancelled') AS co_huy
    FROM sales_invoices si, org
   WHERE si.org_id = org.org_id AND si.stock_entry_id IS NOT NULL
   GROUP BY si.stock_entry_id
),
-- Phiếu xuất ghi sổ trong kỳ theo giờ VN, xếp loại. Cách cũ (fetchCogsForRange) lấy MỌI loại trừ 'dao' + 'hd_huy'.
xuat AS (
  SELECT e.id, e.entry_code, e.notes, (e.posted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS ngay,
         CASE WHEN coalesce(e.notes, '') LIKE 'Đảo phiếu trả %' THEN 'dao'
              WHEN hx.co_huy THEN 'hd_huy'
              WHEN coalesce(e.notes, '') LIKE 'Xuất kho trả NCC%' THEN 'tra_ncc'
              WHEN e.issue_reason IS NOT NULL THEN 'xuat_le'
              WHEN hx.id IS NOT NULL THEN 'ban'
              ELSE 'khac' END AS loai
    FROM stock_entries e
    LEFT JOIN hd_xuat hx ON hx.id = e.id, ky, org
   WHERE e.org_id = org.org_id AND e.type = 'export' AND e.status = 'posted'
     AND e.posted_at >= (ky.tu::text || 'T00:00:00+07:00')::timestamptz
     AND e.posted_at <= (ky.den::text || 'T23:59:59.999+07:00')::timestamptz
),
dx AS (
  SELECT x.id AS entry_id, x.ngay, x.loai, l.product_id, l.batch_id, coalesce(l.unit_cost, 0) AS gia,
         -- trim_scale: cột SL lưu 6 số lẻ — bỏ phần ,000000 cho bảng dễ đọc (không đổi giá trị).
         trim_scale(abs(coalesce(l.qty_in_base_uom, coalesce(l.quantity, 0) * coalesce(nullif(l.conversion_factor_snapshot, 0), 1)))) AS sl
    FROM xuat x
    JOIN stock_entry_lines l ON l.entry_id = x.id
   WHERE x.loai NOT IN ('dao', 'hd_huy')
),
-- Giá vốn bình quân mỗi đơn vị cơ sở của kỳ: cũ = Σ tiền / Σ SL mọi dòng; mới = Σ tiền / Σ SL phần CÓ giá (mig 265).
bq AS (
  SELECT product_id,
         sum(sl * gia) AS tien,
         sum(sl) AS sl,
         coalesce(sum(sl) FILTER (WHERE NOT (batch_id IS NULL AND gia = 0)), 0) AS sl_gia,
         coalesce(sum(sl) FILTER (WHERE batch_id IS NULL AND gia = 0), 0) AS sl_chua_gia,
         count(*) FILTER (WHERE batch_id IS NULL AND gia = 0) AS dong_chua_gia
    FROM dx
   GROUP BY product_id
),
bq2 AS (
  SELECT b.*,
         CASE WHEN b.sl > 0 THEN b.tien / b.sl ELSE 0 END AS bq_cu,
         CASE WHEN b.sl_gia > 0 THEN b.tien / b.sl_gia ELSE 0 END AS bq_moi,
         -- Ước giá của phần chưa ghi: bình quân mới, không có thì giá lô có giá gần nhất của mặt hàng.
         coalesce(nullif(CASE WHEN b.sl_gia > 0 THEN b.tien / b.sl_gia ELSE 0 END, 0),
                  (SELECT bt.unit_cost FROM batches bt WHERE bt.product_id = b.product_id AND bt.unit_cost > 0
                    ORDER BY bt.received_at DESC LIMIT 1), 0) AS gia_uoc
    FROM bq b
),
hd AS (
  SELECT i.id, i.invoice_code, i.invoice_date, coalesce(i.total, 0) AS total, i.stock_entry_id, coalesce(i.reissue_no, 0) AS lan_sua
    FROM sales_invoices i, ky, org
   WHERE i.org_id = org.org_id AND i.status = 'posted' AND i.invoice_date BETWEEN ky.tu AND ky.den
),
-- Dòng bán (không gồm hàng đổi), SL cơ sở như soLuongCoSoDongHd: hệ số chụp > 0, không thì danh mục, không thì 1.
dhd AS (
  SELECT h.id AS invoice_id, h.invoice_date AS ngay, l.product_id,
         coalesce(l.quantity, 0) * coalesce(nullif(l.conversion_factor, 0),
           (SELECT nullif(pu.conversion, 0) FROM product_units pu JOIN products p ON p.id = pu.product_id
             WHERE pu.product_id = l.product_id AND pu.unit_name = l.unit_name AND pu.unit_name <> p.base_unit LIMIT 1), 1) AS sl
    FROM hd h
    JOIN sales_invoice_lines l ON l.invoice_id = h.id
   WHERE coalesce(l.is_exchange, false) = false
),
tra AS (
  SELECT r.id, r.revenue_date AS ngay, coalesce(r.credit_note_amount, 0) AS tien
    FROM returns r, ky, org
   WHERE r.org_id = org.org_id AND r.revenue_date BETWEEN ky.tu AND ky.den
),
gv_tra AS (
  SELECT t.ngay, sum(abs(coalesce(l.qty_in_base_uom, coalesce(l.quantity, 0) * coalesce(nullif(l.conversion_factor_snapshot, 0), 1)))
                     * coalesce(l.unit_cost, 0)) AS tien
    FROM tra t
    JOIN stock_entries e ON e.type = 'import' AND e.status = 'posted' AND e.notes = 'Nhập lại từ phiếu trả ' || t.id::text
    JOIN stock_entry_lines l ON l.entry_id = e.id
   GROUP BY t.ngay
),
ngay AS (
  SELECT d::date AS ngay FROM ky, generate_series(ky.tu, ky.den, interval '1 day') d
),
theo_ngay AS (
  SELECT n.ngay,
         coalesce((SELECT sum(h.total) FROM hd h WHERE h.invoice_date = n.ngay), 0)
           - coalesce((SELECT sum(t.tien) FROM tra t WHERE t.ngay = n.ngay), 0) AS dt,
         coalesce((SELECT sum(x.sl * x.gia) FROM dx x WHERE x.ngay = n.ngay), 0) AS gv_xuat_cu,
         coalesce((SELECT sum(d.sl * b.bq_moi) FROM dhd d JOIN bq2 b ON b.product_id = d.product_id WHERE d.ngay = n.ngay), 0) AS gv_xuat_moi,
         coalesce((SELECT g.tien FROM gv_tra g WHERE g.ngay = n.ngay), 0) AS gv_tra,
         coalesce((SELECT sum(x.sl * x.gia) FROM dx x WHERE x.ngay = n.ngay AND x.loai = 'tra_ncc'), 0) AS gv_tra_ncc,
         coalesce((SELECT sum(x.sl * x.gia) FROM dx x WHERE x.ngay = n.ngay AND x.loai IN ('xuat_le', 'khac')), 0) AS gv_xuat_khac
    FROM ngay n
),
p0 AS (
  SELECT '0. CÀI ĐẶT'::text AS phan, 1 AS hang,
         o.name || CASE WHEN o.allow_oversell THEN ' · ĐANG BẬT "Cho phép bán vượt tồn kho"' ELSE ' · không cho bán vượt tồn' END AS khoa,
         to_char(ky.tu, 'DD/MM/YYYY') || '–' || to_char(ky.den, 'DD/MM/YYYY') AS ngay,
         (SELECT count(*) FROM hd)::numeric AS so_1,
         (SELECT count(*) FROM xuat)::numeric AS so_2,
         (SELECT coalesce(sum(dong_chua_gia), 0) FROM bq)::numeric AS so_3,
         NULL::numeric AS so_4,
         'phiếu xuất theo loại: ' || coalesce((SELECT string_agg(loai || ' ' || so, ' · ' ORDER BY loai)
                                                 FROM (SELECT loai, count(*) AS so FROM xuat GROUP BY loai) k), '—') AS ghi_chu
    FROM org JOIN organizations o ON o.id = org.org_id, ky
),
p1 AS (
  SELECT '1. TỔNG KỲ'::text AS phan, 1 AS hang, 'cả kỳ'::text AS khoa, ''::text AS ngay,
         round(sum(dt)) AS so_1,
         round(sum(gv_xuat_cu) - sum(gv_tra)) AS so_2,
         round(sum(gv_xuat_moi) - sum(gv_tra)) AS so_3,
         (SELECT round(sum(sl_chua_gia * gia_uoc)) FROM bq2) AS so_4,
         'biên cũ ' || CASE WHEN sum(dt) > 0 THEN round((sum(dt) - sum(gv_xuat_cu) + sum(gv_tra)) / sum(dt) * 100, 1)::text ELSE '—' END
           || '% · biên mới ' || CASE WHEN sum(dt) > 0 THEN round((sum(dt) - sum(gv_xuat_moi) + sum(gv_tra)) / sum(dt) * 100, 1)::text ELSE '—' END
           || '% · giá vốn cũ gồm: xuất bán ' || round(sum(gv_xuat_cu) - sum(gv_tra_ncc) - sum(gv_xuat_khac))
           || ', xuất trả NCC ' || round(sum(gv_tra_ncc)) || ', xuất lẻ/khác ' || round(sum(gv_xuat_khac))
           || ' · giá vốn hàng trả nhập lại ' || round(sum(gv_tra)) AS ghi_chu
    FROM theo_ngay
),
p2 AS (
  SELECT '2. THEO NGÀY'::text AS phan, row_number() OVER (ORDER BY ngay)::int AS hang, ''::text AS khoa,
         to_char(ngay, 'DD/MM/YYYY') AS ngay,
         round(dt) AS so_1, round(gv_xuat_cu - gv_tra) AS so_2, round(gv_xuat_moi - gv_tra) AS so_3, round(dt - gv_xuat_moi + gv_tra) AS so_4,
         'LN cũ ' || round(dt - gv_xuat_cu + gv_tra)
           || CASE WHEN dt > 0 THEN ' (' || round((dt - gv_xuat_cu + gv_tra) / dt * 100, 1) || '%) · LN mới '
                     || round(dt - gv_xuat_moi + gv_tra) || ' (' || round((dt - gv_xuat_moi + gv_tra) / dt * 100, 1) || '%)'
                   ELSE ' · LN mới ' || round(dt - gv_xuat_moi + gv_tra) END
           || CASE WHEN gv_tra_ncc > 0 THEN ' · xuất trả NCC ' || round(gv_tra_ncc) ELSE '' END
           || CASE WHEN gv_xuat_khac > 0 THEN ' · xuất lẻ/khác ' || round(gv_xuat_khac) ELSE '' END AS ghi_chu
    FROM theo_ngay
   WHERE dt <> 0 OR gv_xuat_cu <> 0 OR gv_xuat_moi <> 0 OR gv_tra <> 0
),
lech AS (
  SELECT h.invoice_code, h.invoice_date, h.total, h.lan_sua,
         (e.posted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS ngay_xuat,
         (SELECT coalesce(sum(abs(coalesce(l.qty_in_base_uom, coalesce(l.quantity, 0) * coalesce(nullif(l.conversion_factor_snapshot, 0), 1)))
                              * coalesce(l.unit_cost, 0)), 0)
            FROM stock_entry_lines l WHERE l.entry_id = e.id) AS gia_tri
    FROM hd h
    JOIN stock_entries e ON e.id = h.stock_entry_id AND e.status = 'posted'
   WHERE (e.posted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date <> h.invoice_date
),
p3 AS (
  SELECT '3. HĐ XUẤT KHO KHÁC NGÀY HĐ'::text AS phan, 0 AS hang, 'tổng: ' || count(*) || ' HĐ' AS khoa, ''::text AS ngay,
         round(coalesce(sum(total), 0)) AS so_1, round(coalesce(sum(gia_tri), 0)) AS so_2, NULL::numeric AS so_3,
         count(*) FILTER (WHERE lan_sua > 0)::numeric AS so_4,
         'cách cũ ghi giá vốn của các HĐ này vào ngày xuất kho, không phải ngày HĐ; so_4 = số HĐ là tờ sửa lại' AS ghi_chu
    FROM lech
  UNION ALL
  SELECT '3. HĐ XUẤT KHO KHÁC NGÀY HĐ', row_number() OVER (ORDER BY gia_tri DESC, invoice_code)::int, invoice_code,
         to_char(invoice_date, 'DD/MM/YYYY') || ' → xuất ' || to_char(ngay_xuat, 'DD/MM/YYYY'),
         round(total), round(gia_tri), (ngay_xuat - invoice_date)::numeric, lan_sua::numeric, ''
    FROM lech
),
p4 AS (
  SELECT '4. BÁN VƯỢT TỒN CHƯA GIÁ'::text AS phan, 0 AS hang,
         'tổng: ' || count(*) || ' mã, ' || coalesce(sum(dong_chua_gia), 0) || ' dòng' AS khoa, ''::text AS ngay,
         coalesce(sum(sl_chua_gia), 0) AS so_1, NULL::numeric AS so_2, NULL::numeric AS so_3, round(coalesce(sum(sl_chua_gia * gia_uoc), 0)) AS so_4,
         'dòng phiếu xuất không lấy được lô nào (lô trống, giá 0) — giá vốn chưa từng được ghi; ước = SL × bình quân mới (không có thì giá lô gần nhất)' AS ghi_chu
    FROM bq2 WHERE sl_chua_gia > 0
  UNION ALL
  SELECT '4. BÁN VƯỢT TỒN CHƯA GIÁ', row_number() OVER (ORDER BY b.sl_chua_gia * b.gia_uoc DESC, b.sl_chua_gia DESC, b.product_id)::int,
         coalesce(p.sku || ' · ', '') || coalesce(p.name, b.product_id::text), '',
         b.sl_chua_gia, round(b.bq_cu, 2), round(b.bq_moi, 2), round(b.sl_chua_gia * b.gia_uoc),
         b.dong_chua_gia || ' dòng · tổng SL xuất ' || b.sl || ' ' || coalesce(p.base_unit, '')
           || CASE WHEN b.bq_moi = 0 THEN ' · CHƯA CÓ GIÁ VỐN TRONG KỲ' ELSE '' END
    FROM bq2 b LEFT JOIN products p ON p.id = b.product_id
   WHERE b.sl_chua_gia > 0
),
lo0 AS (
  SELECT x.product_id, sum(x.sl) AS sl, count(*) AS dong,
         string_agg(DISTINCT coalesce(bt.batch_code, left(x.batch_id::text, 8)), ', ') AS lo
    FROM dx x LEFT JOIN batches bt ON bt.id = x.batch_id
   WHERE x.batch_id IS NOT NULL AND x.gia = 0
   GROUP BY x.product_id
),
p5 AS (
  SELECT '5. LẤY TỪ LÔ GIÁ 0'::text AS phan, 0 AS hang, 'tổng: ' || count(*) || ' mã' AS khoa, ''::text AS ngay,
         coalesce(sum(sl), 0) AS so_1, coalesce(sum(dong), 0)::numeric AS so_2, NULL::numeric AS so_3, NULL::numeric AS so_4,
         'lô nhập giá 0 (hàng tặng / phiếu nhập thiếu giá) — giá vốn ghi là 0, vẫn tính vào bình quân' AS ghi_chu
    FROM lo0
  UNION ALL
  SELECT '5. LẤY TỪ LÔ GIÁ 0', row_number() OVER (ORDER BY l.sl DESC, l.product_id)::int,
         coalesce(p.sku || ' · ', '') || coalesce(p.name, l.product_id::text), '', l.sl, l.dong::numeric, NULL, NULL, 'lô: ' || l.lo
    FROM lo0 l LEFT JOIN products p ON p.id = l.product_id
),
muon AS (
  SELECT pi.receipt_code, pi.invoice_number, pi.invoice_date, coalesce(pi.total, 0) AS total,
         (pi.completed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS ngay_xong, s.name AS ncc
    FROM purchase_invoices pi
    LEFT JOIN suppliers s ON s.id = pi.supplier_id, ky, org
   WHERE pi.org_id = org.org_id AND pi.status = 'completed' AND pi.completed_at IS NOT NULL
     AND (pi.completed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date > pi.invoice_date
     AND ((pi.completed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN ky.tu AND ky.den + 31 OR pi.invoice_date BETWEEN ky.tu AND ky.den)
),
p6 AS (
  SELECT '6. PHIẾU NHẬP HOÀN THÀNH MUỘN'::text AS phan, 0 AS hang, 'tổng: ' || count(*) || ' phiếu' AS khoa, ''::text AS ngay,
         round(coalesce(sum(total), 0)) AS so_1, NULL::numeric AS so_2, NULL::numeric AS so_3, NULL::numeric AS so_4,
         'hoàn thành (nhập kho) sau ngày nhập — hàng bán trước lúc ấy là bán vượt tồn, giá vốn không được ghi lại' AS ghi_chu
    FROM muon
  UNION ALL
  SELECT '6. PHIẾU NHẬP HOÀN THÀNH MUỘN', row_number() OVER (ORDER BY ngay_xong - invoice_date DESC, total DESC, receipt_code)::int,
         coalesce(receipt_code, invoice_number, '—') || coalesce(' · ' || ncc, ''),
         to_char(invoice_date, 'DD/MM/YYYY') || ' → xong ' || to_char(ngay_xong, 'DD/MM/YYYY'),
         round(total), (ngay_xong - invoice_date)::numeric, NULL, NULL, ''
    FROM muon
),
khong_ban AS (
  SELECT x.entry_code, x.ngay, x.loai, x.notes, sum(d.sl * d.gia) AS gia_tri, sum(d.sl) AS sl
    FROM xuat x JOIN dx d ON d.entry_id = x.id
   WHERE x.loai IN ('tra_ncc', 'xuat_le', 'khac')
   GROUP BY x.id, x.entry_code, x.ngay, x.loai, x.notes
),
p7 AS (
  SELECT '7. PHIẾU XUẤT KHÔNG PHẢI BÁN'::text AS phan, 0 AS hang, 'tổng: ' || count(*) || ' phiếu' AS khoa, ''::text AS ngay,
         round(coalesce(sum(gia_tri), 0)) AS so_1, coalesce(sum(sl), 0) AS so_2, NULL::numeric AS so_3, NULL::numeric AS so_4,
         'xuất trả NCC ' || round(coalesce(sum(gia_tri) FILTER (WHERE loai = 'tra_ncc'), 0))
           || ' · xuất lẻ ' || round(coalesce(sum(gia_tri) FILTER (WHERE loai = 'xuat_le'), 0))
           || ' · khác ' || round(coalesce(sum(gia_tri) FILTER (WHERE loai = 'khac'), 0)) AS ghi_chu
    FROM khong_ban
  UNION ALL
  SELECT '7. PHIẾU XUẤT KHÔNG PHẢI BÁN', row_number() OVER (ORDER BY gia_tri DESC, entry_code)::int, entry_code,
         to_char(ngay, 'DD/MM/YYYY'), round(gia_tri), sl, NULL, NULL, loai || ' · ' || left(coalesce(notes, ''), 120)
    FROM khong_ban
)
SELECT phan, hang, khoa, ngay, so_1, so_2, so_3, so_4, ghi_chu
  FROM (
    SELECT * FROM p0
    UNION ALL SELECT * FROM p1
    UNION ALL SELECT * FROM p2
    UNION ALL SELECT * FROM p3 WHERE hang <= 50
    UNION ALL SELECT * FROM p4 WHERE hang <= 50
    UNION ALL SELECT * FROM p5 WHERE hang <= 50
    UNION ALL SELECT * FROM p6 WHERE hang <= 50
    UNION ALL SELECT * FROM p7 WHERE hang <= 50
  ) k
 ORDER BY split_part(phan, '.', 1)::int, hang;
