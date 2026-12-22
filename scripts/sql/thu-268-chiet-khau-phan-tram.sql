-- KIỂM MIG 268 — sổ nhớ chiết khấu nhập theo % (chủ nhà 22/12/2026: "nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng %
-- thì thể hiện %"). psql -f, BEGIN … ROLLBACK. Chạy dưới safeupdate (như API thật):
--   PGOPTIONS="-c session_preload_libraries=safeupdate" psql -h /tmp/pgtest -p 55432 -U postgres -d npp_tong \
--     -f scripts/sql/thu-268-chiet-khau-phan-tram.sql
--
-- Bước 0 đưa ba hàm về ĐÚNG bản trước mig 268 (gỡ các đoạn vá nếu sổ đã chạy) và tái hiện lỗi "Xuất đủ" làm rơi giảm giá cả đơn.
-- Rồi chạy migration HAI lần và kiểm luồng THẬT: tạo đơn → Xuất hàng → Sửa HĐ, cả tải trọng app CŨ (không biết hai khoá mới)
-- lẫn app MỚI. Bước cuối chạy lại migration trên thân hàm xuống dòng kiểu Windows (\r\n — như sổ thật).
\set ON_ERROR_STOP on
\o /dev/null
SELECT pg_advisory_lock(hashtext('npp-thu-sql'));
\o
GRANT USAGE ON SCHEMA public, auth TO authenticated;
BEGIN;
CREATE TEMP TABLE kq (buoc int, ten text, ok boolean, ghi text) ON COMMIT DROP;
CREATE TEMP TABLE ctx (k text PRIMARY KEY, v uuid) ON COMMIT DROP;
GRANT ALL ON ctx TO authenticated;
CREATE TEMP TABLE ham_cu (ten text PRIMARY KEY, def text, thuoc_tinh text) ON COMMIT DROP;

CREATE FUNCTION pg_temp.c(p_k text) RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT v FROM ctx WHERE k = p_k $f$;
CREATE FUNCTION pg_temp.la(p uuid) RETURNS void LANGUAGE sql AS
  $f$ SELECT set_config('request.jwt.claim.sub', p::text, true) $f$;
CREATE FUNCTION pg_temp.thu(q text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN EXECUTE q; RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN split_part(SQLERRM, ':', 1); END $f$;
CREATE FUNCTION pg_temp.thuoc_tinh(p_oid oid) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT concat_ws(' · ', p.prosecdef, p.provolatile, p.proparallel, p.proisstrict, p.proconfig::text, p.proacl::text,
                   pg_get_function_result(p.oid), pg_get_function_identity_arguments(p.oid), p.proowner::regrole)
    FROM pg_proc p WHERE p.oid = p_oid
$f$;
-- Gỡ các đoạn mig 268 vá vào thân hàm → bản đang chạy trước mig 268.
CREATE FUNCTION pg_temp.go_va(d text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  d := regexp_replace(d, '-- \(mig 268\) Vắng khoá[^\n]*\n\s*p := public\._giam_don_xuat_mac_dinh\(v_order, p\);\s*v_lines := public\._pct_dong_tu_don\(v_lines\);\s*', '');
  d := regexp_replace(d, 'discount_pct = CASE WHEN public\._giam_gia_don\(p, v_sub_raw\) > 0[^\n]*\(mig 268\)\s*', '');
  d := regexp_replace(d, 'v_out := public\._pct_giam_to_cu\(p_invoice_id, v_out\); -- \(mig 268\)\s*', '');
  d := regexp_replace(d, ',\s*-- \(mig 268\) % đã gõ[^\n]*\n\s*public\._pct_hop_le\(l->>''discount_pct''\)', ', public._pct_hop_le(l->>''discount_pct'')');
  d := regexp_replace(d, ',\s*public\._pct_hop_le\(l->>''discount_pct''\),\s*CASE WHEN public\._pct_hop_le\(l->>''discount_pct''\) IS NOT NULL THEN public\._gia_hop_le\(l->>''gross_unit_price''\) END', '');
  d := regexp_replace(d, ',\s*public\._pct_hop_le\(o->>''discount_pct''\)', '');
  d := regexp_replace(d, ', discount_pct, gross_unit_price( /\* \(mig 268\) \*/)?', '');
  d := regexp_replace(d, ', discount_pct /\* \(mig 268\) \*/', '');
  RETURN d;
END $f$;
CREATE FUNCTION pg_temp.ba_ham() RETURNS TABLE (ten text, oid oid) LANGUAGE sql AS $f$
  SELECT x.ten, x.ten::regprocedure::oid FROM (VALUES ('public.create_order_with_lines(jsonb)'), ('public.post_invoice(jsonb)'),
    ('public._mac_dinh_lap_lai(uuid,jsonb)')) x(ten)
$f$;

-- Tạo đơn dưới vai authenticated (hàm chạy bằng quyền người gọi — như PostgREST). p_o: khoá thêm của đơn.
CREATE FUNCTION pg_temp.don(p_nguoi uuid, p_dong jsonb, p_o jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r uuid;
BEGIN
  PERFORM pg_temp.la(p_nguoi);
  PERFORM set_config('role', 'authenticated', true);
  SELECT order_id INTO r FROM create_order_with_lines(jsonb_build_object('client_request_id', gen_random_uuid(),
    'order', jsonb_build_object('customer_id', 'c2680000-0000-0000-0000-000000000001', 'status', 'submitted', 'payment_terms', 'NET30') || p_o,
    'lines', p_dong));
  PERFORM set_config('role', 'none', true);
  RETURN r;
END $f$;
-- Dòng gửi lên lúc Xuất hàng. p_moi = true: app mới, kèm % của dòng; false: app cũ, không biết hai khoá.
CREATE FUNCTION pg_temp.dong_don(o uuid, p_moi boolean DEFAULT false) RETURNS jsonb LANGUAGE sql STABLE AS $f$
  SELECT jsonb_agg(jsonb_build_object('order_line_id', l.id, 'product_id', l.product_id, 'unit_name', l.unit_name,
           'conversion_factor', l.conversion_factor, 'quantity', l.quantity, 'unit_price', l.unit_price,
           'line_discount', l.line_discount, 'vat_rate', l.vat_rate)
         || CASE WHEN p_moi THEN jsonb_build_object('discount_pct', to_jsonb(l)->'discount_pct',
                                                    'gross_unit_price', to_jsonb(l)->'gross_unit_price') ELSE '{}'::jsonb END
         ORDER BY l.unit_price DESC, l.id)
    FROM sales_order_lines l WHERE l.order_id = o
$f$;
CREATE FUNCTION pg_temp.dong_hd(h uuid, p_moi boolean DEFAULT false) RETURNS jsonb LANGUAGE sql STABLE AS $f$
  SELECT jsonb_agg(jsonb_build_object('order_line_id', l.order_line_id, 'product_id', l.product_id, 'unit_name', l.unit_name,
           'conversion_factor', l.conversion_factor, 'quantity', l.quantity, 'unit_price', l.unit_price,
           'line_discount', l.line_discount, 'vat_rate', l.vat_rate, 'is_exchange', l.is_exchange)
         || CASE WHEN p_moi THEN jsonb_build_object('discount_pct', to_jsonb(l)->'discount_pct',
                                                    'gross_unit_price', to_jsonb(l)->'gross_unit_price') ELSE '{}'::jsonb END
         ORDER BY l.sort_order)
    FROM sales_invoice_lines l WHERE l.invoice_id = h
$f$;
CREATE FUNCTION pg_temp.xuat(o uuid, p_dong jsonb, p_them jsonb DEFAULT '{}'::jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE h uuid;
BEGIN
  PERFORM pg_temp.la('e0000000-0000-0000-0000-000000000001');
  PERFORM set_config('role', 'authenticated', true);
  SELECT invoice_id INTO h FROM post_invoice(jsonb_build_object('order_id', o, 'allow_oversell', true, 'lines', p_dong) || p_them);
  PERFORM set_config('role', 'none', true);
  RETURN h;
END $f$;
CREATE FUNCTION pg_temp.sua(h0 uuid, p_dong jsonb, p_them jsonb DEFAULT '{}'::jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE h uuid;
BEGIN
  PERFORM pg_temp.la('e0000000-0000-0000-0000-000000000001');
  PERFORM set_config('role', 'authenticated', true);
  SELECT invoice_id INTO h FROM reissue_invoice(h0, jsonb_build_object('allow_oversell', true, 'lines', p_dong) || p_them);
  PERFORM set_config('role', 'none', true);
  RETURN h;
END $f$;
-- Tiền của một tờ: tạm tính / thuế / tổng / công nợ.
CREATE FUNCTION pg_temp.tien(h uuid) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT concat_ws('/', trim_scale(si.subtotal), trim_scale(si.vat), trim_scale(si.total),
                   (SELECT trim_scale(r.amount) FROM receivables r WHERE r.invoice_id = si.id))
    FROM sales_invoices si WHERE si.id = h
$f$;
-- % của tờ: cả hoá đơn | từng dòng (%@giá trước giảm), theo thứ tự dòng. Đọc qua to_jsonb để chạy được cả khi chưa có cột.
CREATE FUNCTION pg_temp.pct(h uuid) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT COALESCE(to_jsonb(si)->>'discount_pct', '-') || '|' || (
           SELECT string_agg(COALESCE((to_jsonb(l)->>'discount_pct') || '@' || trim_scale((to_jsonb(l)->>'gross_unit_price')::numeric), '-'), ' '
                             ORDER BY l.sort_order)
             FROM sales_invoice_lines l WHERE l.invoice_id = si.id)
    FROM sales_invoices si WHERE si.id = h
$f$;
CREATE FUNCTION pg_temp.pct_don(o uuid) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT COALESCE(to_jsonb(so)->>'discount_pct', '-') || '|' || (
           SELECT string_agg(COALESCE((to_jsonb(l)->>'discount_pct') || '@' || COALESCE(trim_scale((to_jsonb(l)->>'gross_unit_price')::numeric)::text, '?'), '-'), ' '
                             ORDER BY l.unit_price DESC, l.id)
             FROM sales_order_lines l WHERE l.order_id = so.id)
    FROM sales_orders so WHERE so.id = o
$f$;

\set ORG '''a0000000-0000-0000-0000-000000000001'''
\set CHU '''e0000000-0000-0000-0000-000000000001'''
\set NV '''e2680000-0000-0000-0000-00000000000a'''
\set P1 '''c0000000-0000-0000-0000-000000000001'''
\set P3 '''c0000000-0000-0000-0000-000000000008'''
\set K1 '''c2680000-0000-0000-0000-000000000001'''

-- ===================================== 0. BẢN TRƯỚC MIG 268 + TÁI HIỆN LỖI =====================================
DO $go$
DECLARE h record; d text;
BEGIN
  FOR h IN SELECT * FROM pg_temp.ba_ham() LOOP
    d := pg_get_functiondef(h.oid);
    IF position('(mig 268)' IN d) > 0 THEN
      EXECUTE pg_temp.go_va(d);
    END IF;
    INSERT INTO ham_cu VALUES (h.ten, pg_get_functiondef(h.oid), pg_temp.thuoc_tinh(h.oid));
  END LOOP;
END $go$;

INSERT INTO auth.users (id, email) VALUES (:NV, 'nv268@x.vn');
INSERT INTO users (id, org_id, full_name, role, allow_discount, discount_max_type, discount_max_value) VALUES
  (:NV, :ORG, 'NV 268', 'sales', true, 'pct', 10);
INSERT INTO batches (org_id, product_id, batch_code, expires_at, qty_initial, qty_on_hand, unit_cost, warehouse_zone, received_at)
SELECT :ORG, p, 'LO-268-' || right(p::text, 2), current_date + 300, 100000, 100000, 3000, 'sale', now()
  FROM unnest(ARRAY[:P1, :P3]::uuid[]) p;
INSERT INTO customers (id, org_id, store_name, owner_name, phone, address, channel) VALUES
  (:K1, :ORG, 'Thử268 K1', 'Một', '0912680001', '1 Thử268', 'GT');
INSERT INTO customer_assignments (customer_id, user_id, role, status) VALUES (:K1, :NV, 'primary', 'active');

-- Đơn mẫu "HAI DÒNG + GIẢM CẢ ĐƠN": 2 thùng 100.000 (sau 5% còn 95.000) + 4 chai 50.000 = 390.000, giảm đơn 39.000 (10%).
\set DONG '''[{"product_id":"c0000000-0000-0000-0000-000000000001","unit_name":"Thung 24","conversion_factor":24,"quantity":2,"unit_price":95000,"line_discount":10000,"line_total":190000,"vat_rate":0},{"product_id":"c0000000-0000-0000-0000-000000000008","unit_name":"chai","conversion_factor":1,"quantity":4,"unit_price":50000,"line_discount":0,"line_total":200000,"vat_rate":0}]'''
\set DONGPCT '''[{"product_id":"c0000000-0000-0000-0000-000000000001","unit_name":"Thung 24","conversion_factor":24,"quantity":2,"unit_price":95000,"line_discount":10000,"line_total":190000,"vat_rate":0,"discount_pct":5,"gross_unit_price":100000},{"product_id":"c0000000-0000-0000-0000-000000000008","unit_name":"chai","conversion_factor":1,"quantity":4,"unit_price":50000,"line_discount":0,"line_total":200000,"vat_rate":0}]'''
INSERT INTO ctx VALUES ('d0', pg_temp.don(:CHU, :DONG, '{"subtotal": 351000, "vat": 0, "total": 351000}'));
INSERT INTO ctx VALUES ('h0', pg_temp.xuat(pg_temp.c('d0'), pg_temp.dong_don(pg_temp.c('d0'))));
INSERT INTO kq SELECT 0, 'BẢN CŨ: "Xuất đủ" (không gửi khoá discount) làm rơi giảm giá cả đơn — đơn 351.000 ra hoá đơn + công nợ 390.000',
  pg_temp.tien(pg_temp.c('h0')) = '390000/0/390000/390000'
    AND (SELECT bool_and(position('discount_pct' IN def) = 0) FROM ham_cu),
  pg_temp.tien(pg_temp.c('h0'));

-- ===================================== CHẠY MIGRATION HAI LẦN =====================================
-- Chốt giảm giá đơn là trigger hoãn tới cuối giao dịch: chạy hết trước khi ALTER TABLE (sổ thật thì migration là giao dịch riêng).
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
\o /dev/null
\ir ../../supabase/migrations/268_chiet_khau_theo_phan_tram.sql
\ir ../../supabase/migrations/268_chiet_khau_theo_phan_tram.sql
\o

INSERT INTO kq SELECT 1, 'Vá đúng một lần mỗi chỗ, chạy lại không vá thêm; quyền gọi / thuộc tính ba hàm không đổi',
  (SELECT count(*) FROM regexp_matches(pg_get_functiondef('public.create_order_with_lines(jsonb)'::regprocedure), '\(mig 268\)', 'g')) = 2
    AND (SELECT count(*) FROM regexp_matches(pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure), '\(mig 268\)', 'g')) = 3
    AND (SELECT count(*) FROM regexp_matches(pg_get_functiondef('public._mac_dinh_lap_lai(uuid, jsonb)'::regprocedure), '\(mig 268\)', 'g')) = 1
    AND (SELECT bool_and(c.thuoc_tinh = pg_temp.thuoc_tinh(h.oid)) FROM pg_temp.ba_ham() h JOIN ham_cu c USING (ten)),
  (SELECT string_agg(split_part(ten, '(', 1), ' ') FROM (SELECT h.ten FROM pg_temp.ba_ham() h JOIN ham_cu c USING (ten)
     WHERE c.thuoc_tinh IS DISTINCT FROM pg_temp.thuoc_tinh(h.oid)) x);

-- ===================================== 1. TẠO ĐƠN =====================================
INSERT INTO ctx VALUES ('d1', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO kq SELECT 2, 'App mới: đơn nhớ 10%, dòng gõ 5% nhớ 5% + giá trước giảm 100.000, dòng không giảm để trống; tiền y như gửi',
  pg_temp.pct_don(pg_temp.c('d1')) = '10.00|5.00@100000 -'
    AND (SELECT subtotal = 351000 AND total = 351000 FROM sales_orders WHERE id = pg_temp.c('d1'))
    AND (SELECT sum(line_total) = 390000 AND sum(line_discount) = 10000 FROM sales_order_lines WHERE order_id = pg_temp.c('d1')),
  pg_temp.pct_don(pg_temp.c('d1'));
INSERT INTO ctx VALUES ('d2', pg_temp.don(:CHU, :DONG, '{"subtotal": 351000, "vat": 0, "total": 351000}'));
INSERT INTO kq SELECT 3, 'App cũ (không gửi hai khoá): đơn lưu như cũ, % để trống',
  pg_temp.pct_don(pg_temp.c('d2')) = '-|- -' AND (SELECT subtotal = 351000 FROM sales_orders WHERE id = pg_temp.c('d2')),
  pg_temp.pct_don(pg_temp.c('d2'));
INSERT INTO ctx VALUES ('dsai', pg_temp.don(:CHU,
  jsonb_set(jsonb_set(:DONGPCT::jsonb, '{0,discount_pct}', '"4.1667"'), '{1,discount_pct}', '250'),
  '{"subtotal": 390000, "vat": 0, "total": 390000, "discount_pct": "abc"}'));
INSERT INTO kq SELECT 4, '% sai dạng / ngoài 0–100 / quá 2 số lẻ → coi như giảm bằng tiền (NULL), KHÔNG chặn lưu đơn',
  bool_and(public._pct_hop_le(v) IS NULL) AND public._pct_hop_le('7.5') = 7.5 AND public._pct_hop_le('100') = 100
    AND public._pct_hop_le('5.0000') = 5 AND public._pct_hop_le(' 0.25 ') = 0.25
    AND pg_temp.pct_don(pg_temp.c('dsai')) = '-|- -',
  string_agg(COALESCE(public._pct_hop_le(v)::text, 'NULL'), ' ')
  FROM unnest(ARRAY['4.1667', '0', '-5', '100.01', '101', 'abc', '', ' ', '1e2', '5%', NULL]) v;
CREATE TEMP TABLE loi5 ON COMMIT DROP AS SELECT x.i, pg_temp.thu(format(x.q, pg_temp.c(x.k))) AS loi FROM (VALUES
  (1, 'd2', 'UPDATE sales_order_lines SET discount_pct = 0 WHERE order_id = %L'),
  (2, 'd2', 'UPDATE sales_order_lines SET discount_pct = 101 WHERE order_id = %L'),
  (3, 'd2', 'UPDATE sales_orders SET discount_pct = 0 WHERE id = %L'),
  (4, 'h0', 'UPDATE sales_invoices SET discount_pct = 101 WHERE id = %L'),
  (5, 'h0', 'UPDATE sales_invoice_lines SET discount_pct = 0 WHERE invoice_id = %L'),
  (6, 'd2', 'UPDATE sales_order_lines SET gross_unit_price = -1 WHERE order_id = %L')) x(i, k, q);
SET LOCAL ROLE authenticated;
UPDATE sales_order_lines SET discount_pct = 3, gross_unit_price = 97938 WHERE order_id = pg_temp.c('d2') AND unit_price = 95000;
UPDATE sales_orders SET discount_pct = 7 WHERE id = pg_temp.c('d2');
RESET ROLE;
INSERT INTO kq SELECT 5, 'Sửa đơn ghi thẳng bảng (vai authenticated): đổi % của dòng / của đơn được; 0%, 101%, giá âm bị chặn ở cả bốn bảng',
  (SELECT count(*) = 6 AND bool_and(COALESCE(loi, 'được') ~ 'discount_pct_check') FROM loi5)
    AND pg_temp.pct_don(pg_temp.c('d2')) = '7.00|3.00@97938 -',
  pg_temp.pct_don(pg_temp.c('d2')) || ' · ' || (SELECT string_agg(COALESCE(loi, 'được'), ' ; ' ORDER BY i) FROM loi5);
UPDATE sales_order_lines SET discount_pct = NULL, gross_unit_price = NULL WHERE order_id = pg_temp.c('d2');
UPDATE sales_orders SET discount_pct = NULL WHERE id = pg_temp.c('d2');

-- ===================================== 2. XUẤT HÀNG LẦN ĐẦU =====================================
INSERT INTO ctx VALUES ('h1', pg_temp.xuat(pg_temp.c('d1'), pg_temp.dong_don(pg_temp.c('d1'), true), '{"discount": 39000, "discount_pct": 10}'));
INSERT INTO kq SELECT 6, 'App mới: hoá đơn nhớ % của tờ + từng dòng; tiền = đơn (351.000), công nợ 351.000',
  pg_temp.pct(pg_temp.c('h1')) = '10.00|5.00@100000 -' AND pg_temp.tien(pg_temp.c('h1')) = '351000/0/351000/351000',
  pg_temp.pct(pg_temp.c('h1')) || ' · ' || pg_temp.tien(pg_temp.c('h1'));
-- "Xuất đủ" của app cũ trên đơn có %: không khoá nào.
INSERT INTO ctx VALUES ('d3', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h3', pg_temp.xuat(pg_temp.c('d3'), pg_temp.dong_don(pg_temp.c('d3'))));
INSERT INTO kq SELECT 7, 'App cũ "Xuất đủ" (vắng khoá): GIỮ giảm giá cả đơn 39.000 + % của đơn, % dòng theo dòng đơn; công nợ 351.000',
  pg_temp.tien(pg_temp.c('h3')) = '351000/0/351000/351000' AND pg_temp.pct(pg_temp.c('h3')) = '10.00|5.00@100000 -',
  pg_temp.pct(pg_temp.c('h3')) || ' · ' || pg_temp.tien(pg_temp.c('h3'));
INSERT INTO ctx VALUES ('h2', pg_temp.xuat(pg_temp.c('d2'), pg_temp.dong_don(pg_temp.c('d2'))));
INSERT INTO kq SELECT 8, 'Đơn giảm bằng TIỀN, vắng khoá: vẫn giữ 39.000, % để trống',
  pg_temp.tien(pg_temp.c('h2')) = '351000/0/351000/351000' AND pg_temp.pct(pg_temp.c('h2')) = '-|- -',
  pg_temp.pct(pg_temp.c('h2')) || ' · ' || pg_temp.tien(pg_temp.c('h2'));
INSERT INTO ctx VALUES ('d4', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h4', pg_temp.xuat(pg_temp.c('d4'), pg_temp.dong_don(pg_temp.c('d4')), '{"discount": 0}'));
INSERT INTO kq SELECT 9, 'Bỏ giảm giá lúc xuất (discount: 0): 390.000, KHÔNG lấy lại của đơn, % cả đơn để trống',
  pg_temp.tien(pg_temp.c('h4')) = '390000/0/390000/390000' AND pg_temp.pct(pg_temp.c('h4')) = '-|5.00@100000 -',
  pg_temp.pct(pg_temp.c('h4')) || ' · ' || pg_temp.tien(pg_temp.c('h4'));
INSERT INTO ctx VALUES ('d5', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h5', pg_temp.xuat(pg_temp.c('d5'), pg_temp.dong_don(pg_temp.c('d5')), '{"discount": 39000}'));
INSERT INTO ctx VALUES ('d6', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h6', pg_temp.xuat(pg_temp.c('d6'), jsonb_set(pg_temp.dong_don(pg_temp.c('d6')), '{0,unit_price}', '90000'), '{"discount": 20000}'));
INSERT INTO kq SELECT 10, 'App cũ gửi số tiền: đúng số của đơn thì theo % của đơn; đổi số / đổi giá dòng thì % để trống',
  pg_temp.pct(pg_temp.c('h5')) = '10.00|5.00@100000 -' AND pg_temp.tien(pg_temp.c('h5')) = '351000/0/351000/351000'
    AND pg_temp.pct(pg_temp.c('h6')) = '-|- -' AND pg_temp.tien(pg_temp.c('h6')) = '360000/0/360000/360000',
  pg_temp.pct(pg_temp.c('h5')) || ' ; ' || pg_temp.pct(pg_temp.c('h6')) || ' · ' || pg_temp.tien(pg_temp.c('h6'));
INSERT INTO ctx VALUES ('d7', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h7', pg_temp.xuat(pg_temp.c('d7'),
  jsonb_set(pg_temp.dong_don(pg_temp.c('d7'), true), '{0,discount_pct}', 'null'), '{"discount": 39000, "discount_pct": null}'));
INSERT INTO ctx VALUES ('d12', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h12', pg_temp.xuat(pg_temp.c('d12'), pg_temp.dong_don(pg_temp.c('d12')), '{"discount_pct": null}'));
INSERT INTO kq SELECT 11, 'App mới gửi khoá % là null (đổi sang giảm bằng tiền): để trống, KHÔNG lấy lại % của đơn — kể cả khi vắng khoá số tiền',
  pg_temp.pct(pg_temp.c('h7')) = '-|- -' AND pg_temp.tien(pg_temp.c('h7')) = '351000/0/351000/351000'
    AND pg_temp.pct(pg_temp.c('h12')) = '-|5.00@100000 -' AND pg_temp.tien(pg_temp.c('h12')) = '351000/0/351000/351000',
  pg_temp.pct(pg_temp.c('h7')) || ' · ' || pg_temp.tien(pg_temp.c('h7')) || ' ; ' || pg_temp.pct(pg_temp.c('h12'));

INSERT INTO ctx VALUES ('d10', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h10', pg_temp.xuat(pg_temp.c('d10'), (SELECT jsonb_agg(x) FROM jsonb_array_elements(pg_temp.dong_don(pg_temp.c('d10'))) x
                                                                WHERE x->>'unit_name' = 'Thung 24')));
INSERT INTO ctx VALUES ('d11', pg_temp.don(:CHU, :DONG, '{"subtotal": 351000, "vat": 0, "total": 351000}'));
INSERT INTO ctx VALUES ('h11', pg_temp.xuat(pg_temp.c('d11'), pg_temp.dong_don(pg_temp.c('d11')) || jsonb_build_array(jsonb_build_object(
  'product_id', 'c0000000-0000-0000-0000-000000000008', 'unit_name', 'chai', 'quantity', 2, 'unit_price', 50000, 'vat_rate', 0))));
INSERT INTO kq SELECT 20, 'Giao THIẾU, vắng khoá: giảm theo tỉ lệ hàng xuất (190.000 → giảm 19.000, vẫn 10%); xuất THÊM hàng thì giữ đúng 39.000',
  pg_temp.tien(pg_temp.c('h10')) = '171000/0/171000/171000' AND pg_temp.pct(pg_temp.c('h10')) = '10.00|5.00@100000'
    AND pg_temp.tien(pg_temp.c('h11')) = '451000/0/451000/451000',
  pg_temp.tien(pg_temp.c('h10')) || ' ' || pg_temp.pct(pg_temp.c('h10')) || ' ; ' || pg_temp.tien(pg_temp.c('h11'));

-- ===================================== 3. SỬA HOÁ ĐƠN =====================================
INSERT INTO ctx VALUES ('s1', pg_temp.sua(pg_temp.c('h1'), pg_temp.dong_hd(pg_temp.c('h1'))));
INSERT INTO kq SELECT 12, 'Sửa HĐ không gửi khoá nào (điện thoại cũ): giữ giảm 39.000 + 10% của tờ cũ, dòng giữ 5%',
  pg_temp.pct(pg_temp.c('s1')) = '10.00|5.00@100000 -' AND pg_temp.tien(pg_temp.c('s1')) = '351000/0/351000/351000',
  pg_temp.pct(pg_temp.c('s1')) || ' · ' || pg_temp.tien(pg_temp.c('s1'));
INSERT INTO ctx VALUES ('s4', pg_temp.sua(pg_temp.c('h4'), pg_temp.dong_hd(pg_temp.c('h4'))));
CREATE TEMP TABLE t4 ON COMMIT DROP AS SELECT pg_temp.pct(pg_temp.c('s4')) AS pct, pg_temp.tien(pg_temp.c('s4')) AS tien;
INSERT INTO ctx VALUES ('s4b', pg_temp.sua(pg_temp.c('s4'), pg_temp.dong_hd(pg_temp.c('s4')), '{"discount": 0, "discount_pct": 10}'));
INSERT INTO kq SELECT 13, 'Tờ đã BỎ giảm giá: sửa lại không gửi khoá thì vẫn không giảm (không lấy lại của đơn); giảm 0đ kèm "10%" thì không ghi 10%',
  t4.tien = '390000/0/390000/390000' AND split_part(t4.pct, '|', 1) = '-'
    AND pg_temp.tien(pg_temp.c('s4b')) = '390000/0/390000/390000' AND split_part(pg_temp.pct(pg_temp.c('s4b')), '|', 1) = '-',
  t4.pct || ' · ' || t4.tien || ' ; ' || pg_temp.pct(pg_temp.c('s4b')) FROM t4;
INSERT INTO ctx VALUES ('s5', pg_temp.sua(pg_temp.c('h5'), pg_temp.dong_hd(pg_temp.c('h5')), '{"discount": 30000}'));
CREATE TEMP TABLE t5 ON COMMIT DROP AS SELECT pg_temp.pct(pg_temp.c('s5')) AS pct, pg_temp.tien(pg_temp.c('s5')) AS tien;
INSERT INTO ctx VALUES ('s5b', pg_temp.sua(pg_temp.c('s5'), pg_temp.dong_hd(pg_temp.c('s5'), true), '{"discount": 19500, "discount_pct": 5}'));
INSERT INTO kq SELECT 14, 'Sửa HĐ đổi số tiền giảm mà không nói % → bỏ % cũ; gửi 5% mới → ghi 5%',
  split_part(t5.pct, '|', 1) = '-' AND t5.tien = '360000/0/360000/360000'
    AND pg_temp.pct(pg_temp.c('s5b')) = '5.00|5.00@100000 -' AND pg_temp.tien(pg_temp.c('s5b')) = '370500/0/370500/370500',
  t5.pct || ' ' || t5.tien || ' ; ' || pg_temp.pct(pg_temp.c('s5b')) || ' ' || pg_temp.tien(pg_temp.c('s5b')) FROM t5;

-- ===================================== 4. THUẾ, VIEW, QUYỀN =====================================
INSERT INTO ctx VALUES ('d8', pg_temp.don(:CHU, jsonb_set(jsonb_set(:DONGPCT::jsonb, '{0,vat_rate}', '0.1'), '{1,vat_rate}', '0.08'),
  '{"subtotal": 351000, "vat": 35000, "total": 386000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h8', pg_temp.xuat(pg_temp.c('d8'), pg_temp.dong_don(pg_temp.c('d8'))));
INSERT INTO kq SELECT 15, 'Đơn có thuế, vắng khoá: giảm 39.000 trừ trước thuế như đơn (351.000 + 35.000), công nợ 386.000',
  pg_temp.tien(pg_temp.c('h8')) = '351000/35000/386000/386000', pg_temp.tien(pg_temp.c('h8'));
INSERT INTO kq SELECT 16, 'View hoá đơn + tiền còn lại có cột mới, con_lai đúng, vẫn security_invoker + chỉ authenticated đọc được',
  (SELECT discount_pct = 10 AND con_lai = 351000 FROM v_hoa_don_con_lai WHERE id = pg_temp.c('s1'))
    AND (SELECT 'security_invoker=true' = ANY (reloptions) FROM pg_class WHERE oid = 'public.v_hoa_don_con_lai'::regclass)
    AND has_table_privilege('authenticated', 'public.v_hoa_don_con_lai', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.v_hoa_don_con_lai', 'SELECT')
    AND (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'v_hoa_don_con_lai')
      = (SELECT count(*) + 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sales_invoices'),
  '';
-- Giá bảng thùng 228.000. Giảm 15% (kèm "5%" ghi láo) → chặn theo TIỀN; giảm 5% thật → được, nhớ 5%.
CREATE TEMP TABLE loi17 (sai text, dung text) ON COMMIT DROP;
INSERT INTO loi17 (sai) SELECT pg_temp.thu(format('SELECT pg_temp.don(%L, %L, %L); SET CONSTRAINTS ALL IMMEDIATE', :NV,
  '[{"product_id":"c0000000-0000-0000-0000-000000000001","unit_name":"Thung 24","conversion_factor":24,"quantity":2,"unit_price":193800,"line_discount":68400,"line_total":387600,"discount_pct":5,"gross_unit_price":228000}]',
  '{"subtotal": 387600, "vat": 0, "total": 387600}'));
SELECT set_config('role', 'none', true) \g /dev/null
UPDATE loi17 SET dung = pg_temp.thu(format('INSERT INTO ctx VALUES (%L, pg_temp.don(%L, %L, %L)); SET CONSTRAINTS ALL IMMEDIATE', 'dnv', :NV,
  '[{"product_id":"c0000000-0000-0000-0000-000000000001","unit_name":"Thung 24","conversion_factor":24,"quantity":2,"unit_price":216600,"line_discount":22800,"line_total":433200,"discount_pct":5,"gross_unit_price":228000}]',
  '{"subtotal": 433200, "vat": 0, "total": 433200}')) WHERE true;
INSERT INTO kq SELECT 17, 'Quyền giảm giá không đổi: NV trần 10% gửi đơn giảm 15% (kèm "5%") vẫn bị chặn; giảm 5% thì được',
  l.sai IS NOT DISTINCT FROM 'DISCOUNT_OVER_LIMIT' AND l.dung IS NULL AND pg_temp.pct_don(pg_temp.c('dnv')) = '-|5.00@228000',
  concat_ws(' · ', 'giảm 15%: ' || COALESCE(l.sai, 'được'), 'giảm 5%: ' || COALESCE(l.dung, 'được'), pg_temp.pct_don(pg_temp.c('dnv'))) FROM loi17 l;
SET CONSTRAINTS ALL DEFERRED;
INSERT INTO kq SELECT 18, 'Hàm nội bộ không gọi thẳng được từ trình duyệt; hàm đọc % gọi được khi đăng nhập, khách lạ thì không',
  NOT has_function_privilege('authenticated', 'public._giam_don_xuat_mac_dinh(uuid, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public._pct_dong_tu_don(jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public._pct_giam_to_cu(uuid, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._pct_hop_le(text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._gia_hop_le(text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public._pct_hop_le(text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public._gia_hop_le(text)', 'EXECUTE'),
  '';

-- ===================================== 5. THÂN HÀM XUỐNG DÒNG KIỂU WINDOWS (\r\n, như sổ thật) =====================================
DO $crlf$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM ham_cu LOOP EXECUTE replace(r.def, E'\n', E'\r\n'); END LOOP;
END $crlf$;
\o /dev/null
SELECT set_config('npp.thu268_co_cr', (SELECT string_agg((position(E'\r' IN p.prosrc) > 0)::text || (position('(mig 268)' IN p.prosrc) > 0)::text, ' ')
                                         FROM pg_temp.ba_ham() h JOIN pg_proc p ON p.oid = h.oid), true);
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
\ir ../../supabase/migrations/268_chiet_khau_theo_phan_tram.sql
\o
INSERT INTO ctx VALUES ('d9', pg_temp.don(:CHU, :DONGPCT, '{"subtotal": 351000, "vat": 0, "total": 351000, "discount_pct": 10}'));
INSERT INTO ctx VALUES ('h9', pg_temp.xuat(pg_temp.c('d9'), pg_temp.dong_don(pg_temp.c('d9'))));
CREATE TEMP TABLE t9 ON COMMIT DROP AS SELECT pg_temp.pct(pg_temp.c('h9')) AS pct, pg_temp.tien(pg_temp.c('h9')) AS tien;
INSERT INTO ctx VALUES ('s9', pg_temp.sua(pg_temp.c('h9'), pg_temp.dong_hd(pg_temp.c('h9'))));
INSERT INTO kq SELECT 19, 'Thân hàm \r\n: vá đúng, tạo đơn → xuất đủ → sửa HĐ giữ giảm giá + %',
  current_setting('npp.thu268_co_cr') = 'truefalse truefalse truefalse'
    AND pg_temp.pct_don(pg_temp.c('d9')) = '10.00|5.00@100000 -'
    AND t9.pct = '10.00|5.00@100000 -' AND t9.tien = '351000/0/351000/351000'
    AND pg_temp.pct(pg_temp.c('s9')) = '10.00|5.00@100000 -' AND pg_temp.tien(pg_temp.c('s9')) = '351000/0/351000/351000',
  'trước khi vá (có \r, đã vá): ' || current_setting('npp.thu268_co_cr') || ' · ' || pg_temp.pct(pg_temp.c('s9')) FROM t9;

INSERT INTO kq SELECT 99, 'Đủ 21 dòng kiểm', count(*) = 21, count(*) || ' dòng' FROM kq;
SELECT buoc, CASE WHEN ok THEN 'ĐẠT' ELSE 'SAI' END AS kq, ten, ghi FROM kq ORDER BY buoc;
SELECT count(*) AS tong, count(*) FILTER (WHERE ok) AS dat, count(*) FILTER (WHERE NOT ok OR ok IS NULL) AS loi FROM kq;
-- Câu khám cho chủ nhà: đúng hai tờ — h0 (xuất bằng bản hàm cũ, rơi 39.000) và s4b (người xuất tự bỏ giảm).
\echo === KHAM
\ir ../../supabase/diagnostics/kham_giam_gia_don_bi_roi.sql
ROLLBACK;
\echo === XONG
