-- KIỂM MIG 267 — Điểm bán cần cập nhật: tab Đã duyệt + đếm đã duyệt theo NV chính (chủ nhà 18/12/2026: "Thêm chức năng:
-- Trong Bán hàng> Điểm bán cần cập nhật của nhân viên, thêm phần chờ duyệt và đã duyệt"). psql -f, BEGIN … ROLLBACK:
--   PGOPTIONS="-c session_preload_libraries=safeupdate" psql -h /tmp/pgtest -p 55432 -U postgres -d npp_tong \
--     -f scripts/sql/thu-267-diem-ban-da-duyet.sql
-- Sổ mẫu: 13 điểm bán "Thử267 01…13" của NV A / B / C / D (sales) — chính, phụ, phân công đã thôi, hai NV chính, chưa ai phụ
-- trách, khách ngừng hoạt động; duyệt ở nhiều lúc khác nhau (hai điểm cùng lúc), người duyệt đã xoá, đã duyệt mà đang xin đổi.
-- Mọi số đếm theo NV phải BẰNG tổng của danh sách lọc cùng NV.
\set ON_ERROR_STOP on
\o /dev/null
SELECT pg_advisory_lock(hashtext('npp-thu-sql'));
\o
GRANT USAGE ON SCHEMA public, auth TO authenticated;
BEGIN;
CREATE TEMP TABLE kq (buoc int, ten text, ok boolean, ghi text) ON COMMIT DROP;
GRANT ALL ON kq TO authenticated;

\set ORG '''a0000000-0000-0000-0000-000000000001'''
\set CHU '''e0000000-0000-0000-0000-000000000001'''
\set A '''e2670000-0000-0000-0000-00000000000a'''
\set B '''e2670000-0000-0000-0000-00000000000b'''
\set C '''e2670000-0000-0000-0000-00000000000c'''
\set D '''e2670000-0000-0000-0000-00000000000d'''

-- Đọc MỘT số dưới phiên của p (vai authenticated như PostgREST — RLS áp như thật). Lỗi thì ném (ON_ERROR_STOP dừng bộ thử).
CREATE FUNCTION pg_temp.so(p uuid, q text) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE v bigint;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p::text, true);
  PERFORM set_config('role', 'authenticated', true);
  EXECUTE q INTO v;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $f$;
-- Hai số cuối tên điểm bán "Thử267 NN" theo ĐÚNG thứ tự hàm trả (WITH ORDINALITY), dưới phiên của p; f = lời gọi hàm.
CREATE FUNCTION pg_temp.ten(p uuid, f text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p::text, true);
  PERFORM set_config('role', 'authenticated', true);
  EXECUTE format($q$SELECT string_agg(right(x.store_name, 2), ',' ORDER BY x.n)
                      FROM %s WITH ORDINALITY AS x(id, store_name, address, phone, gps_lat, gps_lng, photo_count, so_yeu_cau,
                                                  duyet_luc, nguoi_duyet, total_count, n)
                     WHERE x.store_name LIKE 'Thử267%%'$q$, f) INTO v;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN coalesce(v, '');
END $f$;
-- Đọc MỘT chuỗi dưới phiên của p.
CREATE FUNCTION pg_temp.chu(p uuid, q text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p::text, true);
  PERFORM set_config('role', 'authenticated', true);
  EXECUTE q INTO v;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN coalesce(v, '');
END $f$;
-- Lỗi (nếu có) của câu q dưới phiên p; 'OK' = chạy được.
CREATE FUNCTION pg_temp.loi(p uuid, q text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p::text, true);
    PERFORM set_config('role', 'authenticated', true);
    EXECUTE q;
    PERFORM set_config('role', 'none', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN 'OK';
  EXCEPTION WHEN OTHERS THEN
    RETURN SQLERRM;
  END;
END $f$;
CREATE TEMP TABLE nhom (nv_id uuid, so_da_duyet int) ON COMMIT DROP;
GRANT ALL ON nhom TO authenticated;

-- ===================================== DỰNG SỔ =====================================
INSERT INTO auth.users (id, email) VALUES (:A, 'a267@x.vn'), (:B, 'b267@x.vn'), (:C, 'c267@x.vn'), (:D, 'd267@x.vn');
INSERT INTO users (id, org_id, full_name, role) VALUES (:A, :ORG, 'NV A 267', 'sales'), (:B, :ORG, 'NV B 267', 'sales'),
  (:C, :ORG, 'NV C 267', 'sales'), (:D, :ORG, 'NV D 267', 'sales');
INSERT INTO customers (id, org_id, store_name, owner_name, phone, address, channel, status, gps_lat, gps_lng)
SELECT ('c2670000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, :ORG, 'Thử267 ' || lpad(i::text, 2, '0'),
       'Chủ ' || i, '09126700' || lpad(i::text, 2, '0'), i || ' Thử267', 'GT',
       CASE WHEN i = 7 THEN 'suspended' ELSE 'active' END,
       CASE WHEN i IN (3, 4, 6, 7, 9, 10, 11, 12, 13) THEN 20.85 END, CASE WHEN i IN (3, 4, 6, 7, 9, 10, 11, 12, 13) THEN 106.68 END
FROM generate_series(1, 13) i;
-- 01 A (thiếu cả hai) · 02 A (có ảnh, thiếu vị trí, chưa duyệt) · 03 A (đủ, chưa duyệt) · 04 B chính + A phụ (đã duyệt 5 ngày)
-- 05 chưa ai · 06 A ĐÃ THÔI (đã duyệt 6 ngày) · 07 ngừng hoạt động, A (đã duyệt 10 ngày) · 08 A + B cùng chính (có ảnh, CHƯA CÓ
-- VỊ TRÍ mà vẫn được duyệt — 3 ngày) · 09 A (đã duyệt 2 ngày, ĐANG XIN DỜI VỊ TRÍ) · 10 A (đã duyệt 1 ngày) · 11 C (chỉ chờ
-- duyệt) · 12 D + 13 chưa ai (duyệt CÙNG LÚC 1 giờ trước — xếp theo tên; 13 người duyệt đã bị xoá → không tên).
INSERT INTO customer_assignments (customer_id, user_id, role, status) VALUES
  ('c2670000-0000-0000-0000-000000000001', :A, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000002', :A, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000003', :A, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000004', :B, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000004', :A, 'secondary', 'active'),
  ('c2670000-0000-0000-0000-000000000006', :A, 'primary', 'inactive'),
  ('c2670000-0000-0000-0000-000000000007', :A, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000008', :A, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000008', :B, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000009', :A, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000010', :A, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000011', :C, 'primary', 'active'),
  ('c2670000-0000-0000-0000-000000000012', :D, 'primary', 'active');
INSERT INTO customer_photos (org_id, customer_id, slot, photo_url, taken_at)
SELECT :ORG, ('c2670000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 1, 'https://x/267-' || i || '.jpg', now()
FROM unnest(ARRAY[2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13]) i;
UPDATE customers c SET photo_approved_at = now() - d.cach, photo_approved_by = d.ai
  FROM (VALUES ('c2670000-0000-0000-0000-000000000004'::uuid, interval '5 days', :CHU::uuid),
               ('c2670000-0000-0000-0000-000000000006'::uuid, interval '6 days', :CHU::uuid),
               ('c2670000-0000-0000-0000-000000000007'::uuid, interval '10 days', :CHU::uuid),
               ('c2670000-0000-0000-0000-000000000008'::uuid, interval '3 days', :CHU::uuid),
               ('c2670000-0000-0000-0000-000000000009'::uuid, interval '2 days', :CHU::uuid),
               ('c2670000-0000-0000-0000-000000000010'::uuid, interval '1 day', :CHU::uuid),
               ('c2670000-0000-0000-0000-000000000012'::uuid, interval '1 hour', :CHU::uuid),
               ('c2670000-0000-0000-0000-000000000013'::uuid, interval '1 hour', NULL::uuid)) d(id, cach, ai)
 WHERE c.id = d.id;
INSERT INTO customer_photo_requests (org_id, customer_id, kind, pin_lat, pin_lng, status, requested_by)
VALUES (:ORG, 'c2670000-0000-0000-0000-000000000009', 'pin_set', 20.86, 106.69, 'pending', :A);

-- ===================================== CHẠY MIGRATION HAI LẦN =====================================
\o /dev/null
\ir ../../supabase/migrations/267_diem_ban_da_duyet.sql
\ir ../../supabase/migrations/267_diem_ban_da_duyet.sql
\o

INSERT INTO kq
SELECT 1, 'Chạy hai lần: mỗi hàm mới đúng MỘT bản; khach_thieu_anh_theo_nv (mig 264, bản production đang gọi) KHÔNG đổi',
  string_agg(proname || '(' || pg_get_function_identity_arguments(oid) || ')', '; ' ORDER BY proname)
    = 'khach_da_duyet_anh(p_offset integer, p_limit integer, p_nv text); khach_da_duyet_theo_nv()'
  AND pg_get_function_result('public.khach_thieu_anh_theo_nv()'::regprocedure)
    = 'TABLE(nv_id uuid, so_thieu integer, so_chua_anh integer, so_chua_vi_tri integer, so_cho_duyet integer)',
  string_agg(proname || '(' || pg_get_function_identity_arguments(oid) || ')', '; ' ORDER BY proname)
FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('khach_da_duyet_anh', 'khach_da_duyet_theo_nv');

INSERT INTO kq SELECT 2, 'Chủ NPP: Đã duyệt MỚI DUYỆT TRƯỚC, cùng lúc thì theo tên (12, 13); không có khách ngừng hoạt động (07) / chưa duyệt',
  pg_temp.ten(:CHU, 'khach_da_duyet_anh(0, 200)') = '12,13,10,09,08,04,06',
  pg_temp.ten(:CHU, 'khach_da_duyet_anh(0, 200)');

INSERT INTO kq SELECT 3, 'Mỗi dòng kèm số ảnh, số yêu cầu đang chờ (09 = 1), lúc duyệt, tên người duyệt (13: người duyệt đã xoá → trống); 08 chưa có vị trí vẫn có',
  pg_temp.chu(:CHU, $q$SELECT string_agg(right(store_name, 2) || ':' || photo_count || '/' || so_yeu_cau || '/' || coalesce(nguoi_duyet, '-')
                                       || '/' || CASE WHEN gps_lat IS NULL THEN 'khongvt' ELSE 'vt' END, ' ' ORDER BY store_name)
                         FROM khach_da_duyet_anh(0, 200) WHERE store_name IN ('Thử267 08', 'Thử267 09', 'Thử267 13')$q$)
    = '08:1/0/Nguyen Van An/khongvt 09:1/1/Nguyen Van An/vt 13:1/0/-/vt'
  AND pg_temp.so(:CHU, $q$SELECT count(*) FROM khach_da_duyet_anh(0, 200)
                         WHERE store_name = 'Thử267 10' AND duyet_luc BETWEEN now() - interval '25 hours' AND now() - interval '23 hours'$q$) = 1,
  pg_temp.chu(:CHU, $q$SELECT string_agg(right(store_name, 2) || ':' || photo_count || '/' || so_yeu_cau || '/' || coalesce(nguoi_duyet, '-'), ' ' ORDER BY store_name)
                         FROM khach_da_duyet_anh(0, 200) WHERE store_name IN ('Thử267 08', 'Thử267 09', 'Thử267 13')$q$);

INSERT INTO kq SELECT 4, 'Đã duyệt mà đang xin đổi (09) nằm ở CẢ Chờ duyệt lẫn Đã duyệt',
  pg_temp.so(:CHU, $q$SELECT count(*) FROM khach_cho_duyet_anh(0, 200) WHERE store_name = 'Thử267 09'$q$) = 1
  AND pg_temp.so(:CHU, $q$SELECT count(*) FROM khach_da_duyet_anh(0, 200) WHERE store_name = 'Thử267 09'$q$) = 1,
  '';

DO $t$ DECLARE a text; BEGIN
  a := pg_temp.chu('e0000000-0000-0000-0000-000000000001', $q$
    SELECT string_agg(u.full_name || ' = ' || n.so_da_duyet, ' | ' ORDER BY u.full_name)
      FROM khach_da_duyet_theo_nv() n JOIN users u ON u.id = n.nv_id
     WHERE u.full_name IN ('NV A 267', 'NV B 267', 'NV C 267', 'NV D 267')$q$);
  INSERT INTO kq VALUES (5, 'Đếm đã duyệt theo NV CHÍNH ĐANG LÀM: A = 3 (08, 09, 10 — không 04 A phụ, 06 đã thôi, 07 ngừng), B = 2 (04, 08), D = 1; C không có dòng',
    a = 'NV A 267 = 3 | NV B 267 = 2 | NV D 267 = 1', a);
END $t$;

-- Số đếm đọc DƯỚI PHIÊN chủ NPP (RLS như thật), rồi so từng nhóm với danh sách lọc cùng NV.
SELECT pg_temp.loi(:CHU, 'INSERT INTO nhom SELECT * FROM khach_da_duyet_theo_nv()') AS doc_nhom \gset
DO $t$ DECLARE chu uuid := 'e0000000-0000-0000-0000-000000000001'; r record; n int := 0; lech text := ''; t bigint; nv text; BEGIN
  FOR r IN SELECT * FROM nhom LOOP
    n := n + 1;
    nv := coalesce(r.nv_id::text, '_none');
    t := pg_temp.so(chu, format('SELECT coalesce(max(total_count), 0) FROM khach_da_duyet_anh(0, 1, %L)', nv));
    IF t IS DISTINCT FROM r.so_da_duyet::bigint THEN
      lech := lech || nv || ': đếm ' || r.so_da_duyet || ' ≠ danh sách ' || t || '; ';
    END IF;
  END LOOP;
  INSERT INTO kq VALUES (6, 'Mọi dòng đếm theo NV (kể cả chưa phân công) BẰNG tổng của danh sách Đã duyệt lọc cùng NV',
    n >= 4 AND lech = '', n || ' nhóm' || CASE WHEN lech <> '' THEN ' — ' || lech ELSE '' END);
END $t$;

INSERT INTO kq SELECT 7, 'Chưa phân công (_none): 13 + 06 (phân công đã thôi) theo lúc duyệt; hai NV chính (08) có ở cả A lẫn B',
  pg_temp.ten(:CHU, $q$khach_da_duyet_anh(0, 200, '_none')$q$) = '13,06'
  AND pg_temp.ten(:CHU, $q$khach_da_duyet_anh(0, 200, 'e2670000-0000-0000-0000-00000000000b')$q$) = '08,04',
  pg_temp.ten(:CHU, $q$khach_da_duyet_anh(0, 200, '_none')$q$) || ' · B: '
    || pg_temp.ten(:CHU, $q$khach_da_duyet_anh(0, 200, 'e2670000-0000-0000-0000-00000000000b')$q$);

INSERT INTO kq SELECT 8, 'Phân trang NV A (mã viết hoa cũng khớp): trang 1 cỡ 2 = 10,09 · trang 2 = 08 · tổng 3 ở cả hai trang — không lặp không sót',
  pg_temp.ten(:CHU, $q$khach_da_duyet_anh(0, 2, 'E2670000-0000-0000-0000-00000000000A')$q$) = '10,09'
  AND pg_temp.ten(:CHU, $q$khach_da_duyet_anh(2, 2, 'e2670000-0000-0000-0000-00000000000a')$q$) = '08'
  AND pg_temp.so(:CHU, $q$SELECT max(total_count) FROM khach_da_duyet_anh(0, 2, 'e2670000-0000-0000-0000-00000000000a')$q$) = 3
  AND pg_temp.so(:CHU, $q$SELECT max(total_count) FROM khach_da_duyet_anh(2, 2, 'e2670000-0000-0000-0000-00000000000a')$q$) = 3,
  pg_temp.ten(:CHU, $q$khach_da_duyet_anh(0, 2, 'E2670000-0000-0000-0000-00000000000A')$q$) || ' | '
    || pg_temp.ten(:CHU, $q$khach_da_duyet_anh(2, 2, 'e2670000-0000-0000-0000-00000000000a')$q$);

INSERT INTO kq SELECT 9, 'NVBH A gọi (RLS — SECURITY INVOKER): Đã duyệt chỉ khách mình (kể cả 04 làm phụ), vẫn đọc được tên người duyệt',
  pg_temp.ten(:A, 'khach_da_duyet_anh(0, 200)') = '10,09,08,04'
  AND pg_temp.chu(:A, $q$SELECT nguoi_duyet FROM khach_da_duyet_anh(0, 200) WHERE store_name = 'Thử267 09'$q$) = 'Nguyen Van An',
  pg_temp.ten(:A, 'khach_da_duyet_anh(0, 200)');

INSERT INTO kq SELECT 10, 'NVBH A gọi Chờ duyệt (hàm mig 253 / 264 — màn nay hỏi cho cả NVBH): 02, 03 (chưa duyệt, đã có ảnh / vị trí), 09 (đang xin đổi)',
  pg_temp.chu(:A, $q$SELECT string_agg(right(store_name, 2), ',' ORDER BY store_name) FROM khach_cho_duyet_anh(0, 200) WHERE store_name LIKE 'Thử267%'$q$) = '02,03,09',
  pg_temp.chu(:A, $q$SELECT string_agg(right(store_name, 2), ',' ORDER BY store_name) FROM khach_cho_duyet_anh(0, 200) WHERE store_name LIKE 'Thử267%'$q$);

INSERT INTO kq SELECT 11, 'p_nv rác (chữ thường / mã không có) → 0 dòng, không lỗi',
  pg_temp.loi(:CHU, $q$SELECT * FROM khach_da_duyet_anh(0, 50, 'abc')$q$) = 'OK'
  AND pg_temp.so(:CHU, $q$SELECT count(*) FROM khach_da_duyet_anh(0, 50, 'abc')$q$) = 0
  AND pg_temp.so(:CHU, $q$SELECT count(*) FROM khach_da_duyet_anh(0, 50, 'e9999999-0000-0000-0000-000000000000')$q$) = 0,
  pg_temp.loi(:CHU, $q$SELECT * FROM khach_da_duyet_anh(0, 50, 'abc')$q$);

INSERT INTO kq SELECT 12, 'Hai hàm SECURITY INVOKER (RLS tự lọc), STABLE; authenticated gọi được, anon thì không',
  bool_and(NOT p.prosecdef) AND bool_and(p.provolatile = 's')
  AND bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  AND NOT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) AND count(*) = 2,
  string_agg(p.proname || CASE WHEN p.prosecdef THEN ' DEFINER' ELSE ' invoker' END, ', ' ORDER BY p.proname)
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('khach_da_duyet_anh', 'khach_da_duyet_theo_nv');

INSERT INTO kq SELECT 99, 'Đủ 12 dòng kiểm', count(*) = 12, count(*) || ' dòng' FROM kq;
SELECT buoc, CASE WHEN ok THEN 'ĐẠT' ELSE 'SAI' END AS kq, ten, ghi FROM kq ORDER BY buoc;
SELECT count(*) AS tong, count(*) FILTER (WHERE ok) AS dat, count(*) FILTER (WHERE NOT ok OR ok IS NULL) AS loi FROM kq;
ROLLBACK;
