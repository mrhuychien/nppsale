-- KIỂM MIG 269 — nhân viên chỉ xem bậc KPI / thưởng số đơn của mình (chủ nhà 24/12/2026: "không xem được").
-- psql -f, BEGIN … ROLLBACK. Bước 1 dựng lại chính sách mig 043 để tái hiện lỗi, rồi chạy mig 269 HAI lần.
\set ON_ERROR_STOP on
\o /dev/null
SELECT pg_advisory_lock(hashtext('npp-thu-sql'));
\o
GRANT USAGE ON SCHEMA public, auth TO authenticated;
BEGIN;
CREATE TEMP TABLE kq (buoc int, ten text, ok boolean, ghi text) ON COMMIT DROP;
\set O '\'a2690000-0000-0000-0000-000000000001\''
\set O2 '\'a2690000-0000-0000-0000-000000000002\''
INSERT INTO organizations (id, name, slug) VALUES (:O, 'NPP thử 269', 'thu-269-a'), (:O2, 'NPP khác 269', 'thu-269-b');
CREATE TEMP TABLE nguoi (ten text, id uuid, vai text, org uuid) ON COMMIT DROP;
INSERT INTO nguoi VALUES
  ('chu', 'e2690000-0000-0000-0000-000000000001', 'owner', :O), ('ql', 'e2690000-0000-0000-0000-000000000002', 'manager', :O),
  ('kt', 'e2690000-0000-0000-0000-000000000003', 'accountant', :O), ('A', 'e2690000-0000-0000-0000-000000000004', 'sales', :O),
  ('B', 'e2690000-0000-0000-0000-000000000005', 'sales', :O), ('kho', 'e2690000-0000-0000-0000-000000000006', 'warehouse', :O),
  ('X', 'e2690000-0000-0000-0000-000000000007', 'owner', :O2);
INSERT INTO auth.users (id, email) SELECT id, ten || '@thu269.vn' FROM nguoi ON CONFLICT DO NOTHING;
INSERT INTO users (id, org_id, full_name, role) SELECT id, org, ten, vai FROM nguoi
  ON CONFLICT (id) DO UPDATE SET org_id = excluded.org_id, role = excluded.role, full_name = excluded.full_name;
INSERT INTO salary_kpi_tiers (org_id, user_id, month, min_revenue, bonus_type, bonus_value)
  SELECT org, id, '2026-12-01', 1000000, 'fixed', 1000 FROM nguoi WHERE ten IN ('A', 'B', 'X');
INSERT INTO salary_order_count_bonus_configs (org_id, user_id, period, min_order_count, min_order_value, bonus_per_order, effective_from)
  SELECT org, id, 'month', 10, 1000, 500, '2026-12-01' FROM nguoi WHERE ten IN ('A', 'B', 'X');

-- "Ai thấy của ai" qua vai authenticated, như PostgREST; đứng ngoài bộ mẫu thì ra '?'.
CREATE FUNCTION pg_temp.thay(p uuid, p_bang text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE r uuid[];
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p::text, true);
  PERFORM set_config('role', 'authenticated', true);
  EXECUTE format('SELECT array_agg(user_id) FROM public.%I', p_bang) INTO r;
  PERFORM set_config('role', 'none', true);
  RETURN (SELECT coalesce(string_agg(coalesce(n.ten, '?'), ',' ORDER BY n.ten), '') FROM unnest(r) u LEFT JOIN nguoi n ON n.id = u);
END $f$;
CREATE FUNCTION pg_temp.chup() RETURNS text LANGUAGE sql AS $f$
  SELECT string_agg(ten || '=' || pg_temp.thay(id, 'salary_kpi_tiers') || '/' || pg_temp.thay(id, 'salary_order_count_bonus_configs'), ' ' ORDER BY ten) FROM nguoi
$f$;

DROP POLICY org_iso_kpi_select ON salary_kpi_tiers;
CREATE POLICY org_iso_kpi_select ON salary_kpi_tiers FOR SELECT TO authenticated USING (org_id = public.user_org_id());
DROP POLICY org_iso_ocbc_select ON salary_order_count_bonus_configs;
CREATE POLICY org_iso_ocbc_select ON salary_order_count_bonus_configs FOR SELECT TO authenticated USING (org_id = public.user_org_id());
INSERT INTO kq SELECT 1, 'Bản cũ: NVBH A thấy cả bậc của B (tái hiện lỗi)', s LIKE '%A=A,B/A,B %', s FROM pg_temp.chup() s;

\o /dev/null
\ir ../../supabase/migrations/269_nvbh_khong_xem_bac_kpi_nguoi_khac.sql
\ir ../../supabase/migrations/269_nvbh_khong_xem_bac_kpi_nguoi_khac.sql
\o
INSERT INTO kq
SELECT CASE v.ten WHEN 'A' THEN 2 WHEN 'B' THEN 3 WHEN 'kho' THEN 4 WHEN 'chu' THEN 5 WHEN 'ql' THEN 6 WHEN 'kt' THEN 7 ELSE 8 END,
       v.ten || ' thấy đúng: ' || coalesce(nullif(v.can, ''), '(không dòng nào)'),
       pg_temp.thay(n.id, 'salary_kpi_tiers') = v.can AND pg_temp.thay(n.id, 'salary_order_count_bonus_configs') = v.can,
       pg_temp.thay(n.id, 'salary_kpi_tiers') || '/' || pg_temp.thay(n.id, 'salary_order_count_bonus_configs')
  FROM (VALUES ('A', 'A'), ('B', 'B'), ('kho', ''), ('chu', 'A,B'), ('ql', 'A,B'), ('kt', 'A,B'), ('X', 'X')) v(ten, can) JOIN nguoi n USING (ten);

SELECT buoc, CASE WHEN ok THEN 'ĐẠT' ELSE 'SAI' END, ten, ghi FROM kq ORDER BY buoc;
SELECT count(*), count(*) FILTER (WHERE ok), count(*) FILTER (WHERE ok IS NOT TRUE) FROM kq;
ROLLBACK;
