-- KIỂM MIG 265 — giá vốn bình quân trên phần CÓ giá: bao_cao_so_ban trả thêm `sl_gia` (bỏ dòng bán vượt tồn chưa có giá)
-- (chủ nhà 10/12/2026: "Báo cáo > Bán hàng> Mối quan tâm: Lợi nhuận, cảm giác tính sai bét, hôm lại rất nhiều, hôm lỗ").
-- Dòng bán vượt tồn dựng bằng ĐÚNG hàm ghi sổ phiếu xuất (`post_stock_export`, cờ allow_oversell bật) — bài 1 soát dạng dòng
-- hàm ấy để lại là dạng migration lọc; phiếu bị loại (HĐ huỷ, "Đảo phiếu trả", sau kỳ) là dòng CÓ giá — lọt vào là sl_gia đội.
-- psql -f, BEGIN … ROLLBACK. Chạy dưới safeupdate:
--   PGOPTIONS="-c session_preload_libraries=safeupdate" psql -h /tmp/pgtest -p 55432 -U postgres -d npp_tong \
--     -f scripts/sql/thu-265-gia-von-binh-quan-co-gia.sql
\set ON_ERROR_STOP on
\o /dev/null
SELECT pg_advisory_lock(hashtext('npp-thu-sql'));
\o
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA auth TO authenticated;

BEGIN;
CREATE TEMP TABLE kq (buoc int, ten text, ok boolean, ghi text) ON COMMIT DROP;
GRANT ALL ON kq TO authenticated;
-- auth.uid() đúng bản Supabase: PostgREST ≥ v10 chỉ đặt request.jwt.claims (JSON).
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$
  SELECT coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$f$;
CREATE FUNCTION pg_temp.vao(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $f$;
CREATE FUNCTION pg_temp.ra() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN EXECUTE 'RESET ROLE'; END $f$;

-- "Trước": đưa hàm về ĐÚNG bản mig 256 (sổ thử có thể đã chạy 265 — trong giao dịch, ROLLBACK cuối tệp).
\o /dev/null
\ir ../../supabase/migrations/256_bao_cao_doc_nhanh.sql
\o

-- ---------------------------------------------------------------- Sổ thử (bỏ trigger nghiệp vụ khi nạp — chỉ để có dòng)
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id) VALUES ('d2650000-0000-4000-8000-0000000000b0');
INSERT INTO organizations (id, name, slug, allow_oversell) VALUES
  ('d2650000-0000-4000-8000-000000000001', 'NPP thử 265', 'npp-thu-265', true);
INSERT INTO users (id, org_id, full_name, role, is_active) VALUES
  ('d2650000-0000-4000-8000-0000000000b0', 'd2650000-0000-4000-8000-000000000001', 'Chủ 265', 'owner', true);
INSERT INTO customers (id, org_id, store_name, owner_name, phone, address) VALUES
  ('d2650000-0000-4000-8000-0000000000c1', 'd2650000-0000-4000-8000-000000000001', 'Tạp hoá 265', 'Cô Ba', '0900265001', 'HN');
-- A: lô 10 hộp × 15.000 (bán 4 → đủ; bán 10 → lấy 6, THIẾU 4; bán 5 + 2 thùng → không lô nào).
-- B: chưa từng nhập (mọi dòng chưa giá). C: dòng cũ không lô mà CÓ giá. D: lô hàng tặng nhập giá 0 (giá đã ghi = 0).
INSERT INTO products (id, org_id, sku, name, base_unit) VALUES
  ('d2650000-0000-4000-9300-0000000000a1', 'd2650000-0000-4000-8000-000000000001', 'P265-A', 'Sữa 265', 'hộp'),
  ('d2650000-0000-4000-9300-0000000000a2', 'd2650000-0000-4000-8000-000000000001', 'P265-B', 'Mì 265', 'gói'),
  ('d2650000-0000-4000-9300-0000000000a3', 'd2650000-0000-4000-8000-000000000001', 'P265-C', 'Kẹo 265', 'gói'),
  ('d2650000-0000-4000-9300-0000000000a4', 'd2650000-0000-4000-8000-000000000001', 'P265-D', 'Bánh 265', 'gói');
INSERT INTO batches (id, org_id, product_id, batch_code, expires_at, qty_initial, qty_on_hand, unit_cost, warehouse_zone, received_at) VALUES
  ('d2650000-0000-4000-8000-0000000001a1', 'd2650000-0000-4000-8000-000000000001', 'd2650000-0000-4000-9300-0000000000a1',
   'LO-A', '2027-12-31', 10, 10, 15000, 'sale', '2026-09-01T01:00:00Z'),
  ('d2650000-0000-4000-8000-0000000001a4', 'd2650000-0000-4000-8000-000000000001', 'd2650000-0000-4000-9300-0000000000a4',
   'LO-D', '2027-12-31', 20, 20, 0, 'sale', '2026-09-01T01:00:00Z');
-- Phiếu NHÁP (giờ ghi sổ đặt sẵn — post_stock_export giữ posted_at có sẵn); dòng nháp chèn KHÔNG có giá như _wf2_export_order.
INSERT INTO stock_entries (id, org_id, entry_code, type, status, posted_at, notes) VALUES
  ('d2650000-0000-4000-8000-00000000e001', 'd2650000-0000-4000-8000-000000000001', 'XK265-1', 'export', 'draft', '2026-09-05T03:00:00Z', 'Xuất bán HD265-1'),
  ('d2650000-0000-4000-8000-00000000e002', 'd2650000-0000-4000-8000-000000000001', 'XK265-2', 'export', 'draft', '2026-09-06T03:00:00Z', 'Xuất bán HD265-2'),
  ('d2650000-0000-4000-8000-00000000e003', 'd2650000-0000-4000-8000-000000000001', 'XK265-3', 'export', 'draft', '2026-09-07T03:00:00Z', 'Xuất bán HD265-3');
INSERT INTO stock_entry_lines (id, entry_id, product_id, unit_name, quantity, qty_in_transaction_uom, qty_in_base_uom, transaction_uom, conversion_factor_snapshot) VALUES
  ('d2650000-0000-4000-8000-0000000d0011', 'd2650000-0000-4000-8000-00000000e001', 'd2650000-0000-4000-9300-0000000000a1', 'hộp', 4, 4, 4, 'hộp', 1),
  ('d2650000-0000-4000-8000-0000000d0012', 'd2650000-0000-4000-8000-00000000e001', 'd2650000-0000-4000-9300-0000000000a4', 'gói', 6, 6, 6, 'gói', 1),
  ('d2650000-0000-4000-8000-0000000d0021', 'd2650000-0000-4000-8000-00000000e002', 'd2650000-0000-4000-9300-0000000000a1', 'hộp', 10, 10, 10, 'hộp', 1),
  ('d2650000-0000-4000-8000-0000000d0031', 'd2650000-0000-4000-8000-00000000e003', 'd2650000-0000-4000-9300-0000000000a1', 'hộp', 5, 5, 5, 'hộp', 1),
  ('d2650000-0000-4000-8000-0000000d0032', 'd2650000-0000-4000-8000-00000000e003', 'd2650000-0000-4000-9300-0000000000a1', 'thùng', 2, 2, 24, 'thùng', 12),
  ('d2650000-0000-4000-8000-0000000d0033', 'd2650000-0000-4000-8000-00000000e003', 'd2650000-0000-4000-9300-0000000000a2', 'gói', 7, 7, 7, 'gói', 1);
-- Phiếu ĐÃ ghi sổ nạp thẳng:
--   E4 dòng cũ không lô mà có giá (C 5 gói × 3.000) — TÍNH;
--   E5 của HĐ ĐÃ HUỶ, E6 lúc 00:30 ngày 01/10 giờ VN (sau kỳ), E7 "Đảo phiếu trả" — dòng CÓ lô, CÓ giá của A: KHÔNG tính;
--   E8 "Nhập lại từ phiếu trả R1" (giá vốn hàng trả — gv_tra).
INSERT INTO stock_entries (id, org_id, entry_code, type, status, posted_at, notes) VALUES
  ('d2650000-0000-4000-8000-00000000e004', 'd2650000-0000-4000-8000-000000000001', 'XK265-4', 'export', 'posted', '2026-09-08T03:00:00Z', 'Xuất bán cũ'),
  ('d2650000-0000-4000-8000-00000000e005', 'd2650000-0000-4000-8000-000000000001', 'XK265-5', 'export', 'posted', '2026-09-09T03:00:00Z', 'Xuất bán HD265-9'),
  ('d2650000-0000-4000-8000-00000000e006', 'd2650000-0000-4000-8000-000000000001', 'XK265-6', 'export', 'posted', '2026-09-30T17:30:00Z', 'Xuất bán sau kỳ'),
  ('d2650000-0000-4000-8000-00000000e007', 'd2650000-0000-4000-8000-000000000001', 'XK265-7', 'export', 'posted', '2026-09-11T03:00:00Z', 'Đảo phiếu trả d2650000-0000-4000-8000-00000000a001'),
  ('d2650000-0000-4000-8000-00000000e008', 'd2650000-0000-4000-8000-000000000001', 'NK265-8', 'import', 'posted', '2026-09-10T03:00:00Z', 'Nhập lại từ phiếu trả d2650000-0000-4000-8000-00000000a001');
INSERT INTO stock_entry_lines (entry_id, product_id, batch_id, unit_name, quantity, unit_cost, qty_in_base_uom, conversion_factor_snapshot) VALUES
  ('d2650000-0000-4000-8000-00000000e004', 'd2650000-0000-4000-9300-0000000000a3', NULL, 'gói', 5, 3000, 5, 1),
  ('d2650000-0000-4000-8000-00000000e005', 'd2650000-0000-4000-9300-0000000000a1', 'd2650000-0000-4000-8000-0000000001a1', 'hộp', 3, 15000, 3, 1),
  ('d2650000-0000-4000-8000-00000000e006', 'd2650000-0000-4000-9300-0000000000a1', 'd2650000-0000-4000-8000-0000000001a1', 'hộp', 2, 15000, 2, 1),
  ('d2650000-0000-4000-8000-00000000e007', 'd2650000-0000-4000-9300-0000000000a1', 'd2650000-0000-4000-8000-0000000001a1', 'hộp', 1, 15000, 1, 1),
  ('d2650000-0000-4000-8000-00000000e008', 'd2650000-0000-4000-9300-0000000000a1', 'd2650000-0000-4000-8000-0000000001a1', 'hộp', 1, 15000, 1, 1);
-- HĐ: H1 ghi sổ (để so hd / dong_hd trước–sau); H9 ĐÃ HUỶ trỏ phiếu E5.
INSERT INTO sales_invoices (id, org_id, invoice_code, invoice_seq, order_id, customer_id, status, invoice_date, subtotal, vat, total, sales_user_id, stock_entry_id) VALUES
  ('d2650000-0000-4000-8000-00000000f001', 'd2650000-0000-4000-8000-000000000001', 'HD265-1', 1, gen_random_uuid(), 'd2650000-0000-4000-8000-0000000000c1', 'posted', '2026-09-05', 120000, 0, 120000, 'd2650000-0000-4000-8000-0000000000b0', 'd2650000-0000-4000-8000-00000000e001'),
  ('d2650000-0000-4000-8000-00000000f009', 'd2650000-0000-4000-8000-000000000001', 'HD265-9', 9, gen_random_uuid(), 'd2650000-0000-4000-8000-0000000000c1', 'cancelled', '2026-09-09', 60000, 0, 60000, 'd2650000-0000-4000-8000-0000000000b0', 'd2650000-0000-4000-8000-00000000e005');
INSERT INTO sales_invoice_lines (id, invoice_id, product_id, unit_name, conversion_factor, quantity, unit_price, line_total, is_exchange) VALUES
  ('d2650000-0000-4000-8000-0000000f0011', 'd2650000-0000-4000-8000-00000000f001', 'd2650000-0000-4000-9300-0000000000a1', 'hộp', 1, 4, 24000, 96000, false),
  ('d2650000-0000-4000-8000-0000000f0012', 'd2650000-0000-4000-8000-00000000f001', 'd2650000-0000-4000-9300-0000000000a4', 'gói', 1, 6, 4000, 24000, false);
INSERT INTO returns (id, org_id, customer_id, requested_by, status, credit_note_amount, invoice_id, sales_user_id, revenue_date, return_code, reason) VALUES
  ('d2650000-0000-4000-8000-00000000a001', 'd2650000-0000-4000-8000-000000000001', 'd2650000-0000-4000-8000-0000000000c1', 'd2650000-0000-4000-8000-0000000000b0', 'completed', 24000, 'd2650000-0000-4000-8000-00000000f001', 'd2650000-0000-4000-8000-0000000000b0', '2026-09-10', 'TH-265-1', 'damaged');
INSERT INTO return_lines (return_id, product_id, unit_name, quantity, unit_price, line_total, is_exchange) VALUES
  ('d2650000-0000-4000-8000-00000000a001', 'd2650000-0000-4000-9300-0000000000a1', 'hộp', 1, 24000, 24000, false);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------- Ghi sổ ba phiếu nháp bằng hàm thật (chủ NPP, qua RLS)
SELECT pg_temp.vao('d2650000-0000-4000-8000-0000000000b0');
CREATE TEMP TABLE ghi_so ON COMMIT DROP AS
  SELECT 1 AS thu_tu, p.* FROM public.post_stock_export('d2650000-0000-4000-8000-00000000e001') p
  UNION ALL SELECT 2, p.* FROM public.post_stock_export('d2650000-0000-4000-8000-00000000e002') p
  UNION ALL SELECT 3, p.* FROM public.post_stock_export('d2650000-0000-4000-8000-00000000e003') p;
CREATE TEMP TABLE so_256 ON COMMIT DROP AS SELECT public.bao_cao_so_ban('2026-09-01', '2026-09-30') AS j;
SELECT pg_temp.ra();

-- Chạy migration HAI lần: vẫn đúng một hàm.
\o /dev/null
\ir ../../supabase/migrations/265_gia_von_binh_quan_phan_co_gia.sql
\ir ../../supabase/migrations/265_gia_von_binh_quan_phan_co_gia.sql
\o

SELECT pg_temp.vao('d2650000-0000-4000-8000-0000000000b0');
CREATE TEMP TABLE so_265 ON COMMIT DROP AS SELECT public.bao_cao_so_ban('2026-09-01', '2026-09-30') AS j;
SET LOCAL jit = on;
SET LOCAL jit_above_cost = 0;
CREATE TEMP TABLE so_265_jit ON COMMIT DROP AS SELECT public.bao_cao_so_ban('2026-09-01', '2026-09-30') AS j;
RESET jit;
RESET jit_above_cost;
SELECT pg_temp.ra();
CREATE TEMP TABLE gv265 ON COMMIT DROP AS
  SELECT x ->> 'product_id' AS sp, (x ->> 'sl')::numeric AS sl, (x ->> 'tien')::numeric AS tien,
         (x ->> 'sl_gia')::numeric AS sl_gia, x ? 'sl_gia' AS co_khoa, jsonb_typeof(x -> 'sl_gia') AS kieu
    FROM so_265, jsonb_array_elements(j -> 'gv') x;

INSERT INTO kq SELECT 1, 'post_stock_export (bán vượt tồn bật): lấy đủ → lô + 15.000; lấy 6/10 → lô + 15.000 cả dòng; không lô nào → batch_id NULL + giá 0 (dạng migration lọc); lô giá 0 → có lô, giá 0',
  (SELECT bool_and(CASE id
     WHEN 'd2650000-0000-4000-8000-0000000d0011' THEN batch_id = 'd2650000-0000-4000-8000-0000000001a1' AND unit_cost = 15000
     WHEN 'd2650000-0000-4000-8000-0000000d0021' THEN batch_id = 'd2650000-0000-4000-8000-0000000001a1' AND unit_cost = 15000
     WHEN 'd2650000-0000-4000-8000-0000000d0012' THEN batch_id = 'd2650000-0000-4000-8000-0000000001a4' AND unit_cost = 0
     ELSE batch_id IS NULL AND unit_cost = 0 END)
     FROM stock_entry_lines WHERE entry_id IN ('d2650000-0000-4000-8000-00000000e001', 'd2650000-0000-4000-8000-00000000e002', 'd2650000-0000-4000-8000-00000000e003'))
    AND (SELECT array_agg(short_qty ORDER BY thu_tu) FROM ghi_so) = ARRAY[0, 4, 36]::numeric[]
    AND (SELECT bool_and(status = 'posted') FROM stock_entries WHERE id IN ('d2650000-0000-4000-8000-00000000e001', 'd2650000-0000-4000-8000-00000000e002', 'd2650000-0000-4000-8000-00000000e003')),
  (SELECT string_agg(left(id::text, 4) || right(id::text, 4) || ':' || coalesce(right(batch_id::text, 4), 'NULL') || '/' || unit_cost, ' ' ORDER BY id)
     FROM stock_entry_lines WHERE entry_id IN ('d2650000-0000-4000-8000-00000000e001', 'd2650000-0000-4000-8000-00000000e002', 'd2650000-0000-4000-8000-00000000e003'));
INSERT INTO kq SELECT 2, 'Sữa (A): sl 43 (4 + 10 + 5 + 2 thùng × 12), tiền 210.000 như cũ; sl_gia 14 → bình quân 15.000 (cũ 210.000 / 43 ≈ 4.884); phiếu HĐ huỷ / sau kỳ / đảo phiếu trả (dòng CÓ giá) không lọt',
  (SELECT sl = 43 AND tien = 210000 AND sl_gia = 14 FROM gv265 WHERE sp = 'd2650000-0000-4000-9300-0000000000a1'),
  (SELECT sl || '/' || tien || '/' || sl_gia FROM gv265 WHERE sp = 'd2650000-0000-4000-9300-0000000000a1');
INSERT INTO kq SELECT 3, 'Mì (B) chỉ có dòng chưa giá: sl 7, tiền 0, sl_gia = 0 là SỐ (không NULL — NULL thì app tưởng sổ chưa chạy 265)',
  (SELECT sl = 7 AND tien = 0 AND sl_gia = 0 AND co_khoa AND kieu = 'number' FROM gv265 WHERE sp = 'd2650000-0000-4000-9300-0000000000a2'),
  (SELECT sl || '/' || tien || '/' || coalesce(sl_gia::text, 'NULL') || ' ' || kieu FROM gv265 WHERE sp = 'd2650000-0000-4000-9300-0000000000a2');
INSERT INTO kq SELECT 4, 'Kẹo (C) dòng không lô mà CÓ giá 3.000: vẫn tính (sl_gia 5); Bánh (D) lấy từ lô giá 0: vẫn tính (sl_gia 6 — giá đã ghi là 0)',
  (SELECT sl = 5 AND tien = 15000 AND sl_gia = 5 FROM gv265 WHERE sp = 'd2650000-0000-4000-9300-0000000000a3')
    AND (SELECT sl = 6 AND tien = 0 AND sl_gia = 6 FROM gv265 WHERE sp = 'd2650000-0000-4000-9300-0000000000a4'),
  (SELECT string_agg(right(sp, 2) || ':' || sl || '/' || tien || '/' || sl_gia, ' ' ORDER BY sp) FROM gv265);
INSERT INTO kq SELECT 5, 'Chỉ thêm sl_gia: từng phần tử gv bỏ sl_gia = đúng bản mig 256; hd / dong_hd / tra / dong_tra / gv_tra y hệt',
  (SELECT (a.j - 'gv') = (b.j - 'gv') FROM so_256 a, so_265 b)
    AND (SELECT array_agg(x - 'sl_gia' ORDER BY x ->> 'product_id') FROM so_265, jsonb_array_elements(j -> 'gv') x)
        = (SELECT array_agg(x ORDER BY x ->> 'product_id') FROM so_256, jsonb_array_elements(j -> 'gv') x)
    AND (SELECT bool_and(NOT (x ? 'sl_gia')) FROM so_256, jsonb_array_elements(j -> 'gv') x)
    AND (SELECT jsonb_array_length(j -> 'hd') = 1 AND jsonb_array_length(j -> 'dong_hd') = 2 AND jsonb_array_length(j -> 'tra') = 1
                AND jsonb_array_length(j -> 'dong_tra') = 1 AND jsonb_array_length(j -> 'gv_tra') = 1 AND jsonb_array_length(j -> 'gv') = 4
           FROM so_265),
  (SELECT string_agg(k || ':' || jsonb_array_length(j -> k), ' ' ORDER BY k) FROM so_265, jsonb_object_keys(j) k);
INSERT INTO kq SELECT 6, 'Mọi phần tử gv đều có khoá sl_gia, kiểu số',
  (SELECT count(*) = 4 AND bool_and(co_khoa AND kieu = 'number') FROM gv265), '';
INSERT INTO kq SELECT 7, 'Phiên bật JIT (ngưỡng 0) ra ĐÚNG cùng kết quả',
  (SELECT a.j = b.j FROM so_265 a, so_265_jit b), '';
INSERT INTO kq SELECT 8, 'bao_cao_so_ban: STABLE, không definer, search_path + jit=off trên hàm (một lần); authenticated gọi được, anon không; chạy hai lần vẫn một hàm',
  (SELECT provolatile = 's' AND NOT prosecdef AND proconfig @> ARRAY['search_path=public', 'jit=off']
          AND cardinality(array_positions(proconfig, 'jit=off')) = 1
     FROM pg_proc WHERE oid = 'public.bao_cao_so_ban(date, date)'::regprocedure)
    AND (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'bao_cao_so_ban') = 1
    AND has_function_privilege('authenticated', 'public.bao_cao_so_ban(date, date)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.bao_cao_so_ban(date, date)', 'EXECUTE'),
  (SELECT array_to_string(proconfig, ',') FROM pg_proc WHERE oid = 'public.bao_cao_so_ban(date, date)'::regprocedure);
INSERT INTO kq SELECT 9, 'Thân hàm có ''sl_gia'' (điều khám sổ dòng 104 dò)',
  (SELECT position('''sl_gia''' IN pg_get_functiondef('public.bao_cao_so_ban(date, date)'::regprocedure)) > 0), '';

INSERT INTO kq SELECT 99, 'Đủ 9 dòng kiểm', count(*) = 9, count(*) || ' dòng' FROM kq;
SELECT buoc, CASE WHEN ok THEN 'ĐẠT' ELSE 'SAI' END AS kq, ten, ghi FROM kq ORDER BY buoc;
SELECT count(*) AS tong, count(*) FILTER (WHERE ok) AS dat, count(*) FILTER (WHERE NOT ok OR ok IS NULL) AS loi FROM kq;
ROLLBACK;
