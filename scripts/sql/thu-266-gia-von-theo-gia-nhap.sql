-- KIỂM MIG 266 — giá vốn = GIÁ NHẬP: `_gia_nhap_don_vi` + `finance_pnl` (chủ nhà 10/12/2026: "Lợi nhuận ko cần phức tạp vậy,
-- lấy luôn giá bán - giá nhập (trường giá nhập trong sản phẩm hoặc giá trong phiếu nhập gần nhất (nếu có))").
-- Bài 1 = bảng ca của hàm giá nhập — CÙNG đáp án với `giaNhapDonVi` (tests/gia-von-nhap.test.ts có bảng y hệt); bài 2–5 = lãi lỗ
-- của một kỳ tính tay, theo chủ NPP / NVBH (RLS giấu bảng giá nhập → "Giá vốn" sản phẩm) / NPP khác.
-- psql -f, BEGIN … ROLLBACK. Chạy dưới safeupdate:
--   PGOPTIONS="-c session_preload_libraries=safeupdate" psql -h /tmp/pgtest -p 55432 -U postgres -d npp_tong \
--     -f scripts/sql/thu-266-gia-von-theo-gia-nhap.sql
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
-- Mã mặt hàng trong bảng ca ('a1' … 'a9', 'b1', '10' = A10) → id.
CREATE FUNCTION pg_temp.ma_sp(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$
  SELECT ('d2660000-0000-4000-9300-' || CASE WHEN p = '10' THEN '000000000a10' ELSE '0000000000' || p END)::uuid
$f$;

-- Chạy migration HAI lần: vẫn đúng một hàm mỗi tên.
\o /dev/null
\ir ../../supabase/migrations/266_gia_von_theo_gia_nhap.sql
\ir ../../supabase/migrations/266_gia_von_theo_gia_nhap.sql
\o

-- ---------------------------------------------------------------- Sổ thử (bỏ trigger nghiệp vụ khi nạp — chỉ để có dòng)
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id) VALUES
  ('d2660000-0000-4000-8000-0000000000b0'), ('d2660000-0000-4000-8000-0000000000b1'), ('d2660000-0000-4000-8000-0000000000b2');
INSERT INTO organizations (id, name, slug) VALUES
  ('d2660000-0000-4000-8000-000000000001', 'NPP thử 266', 'npp-thu-266'),
  ('d2660000-0000-4000-8000-000000000002', 'NPP khác 266', 'npp-khac-266');
INSERT INTO users (id, org_id, full_name, role, is_active) VALUES
  ('d2660000-0000-4000-8000-0000000000b0', 'd2660000-0000-4000-8000-000000000001', 'Chủ 266', 'owner', true),
  ('d2660000-0000-4000-8000-0000000000b1', 'd2660000-0000-4000-8000-000000000001', 'NVBH 266', 'sales', true),
  ('d2660000-0000-4000-8000-0000000000b2', 'd2660000-0000-4000-8000-000000000002', 'Chủ khác 266', 'owner', true);
INSERT INTO customers (id, org_id, store_name, owner_name, phone, address) VALUES
  ('d2660000-0000-4000-8000-0000000000c1', 'd2660000-0000-4000-8000-000000000001', 'Tạp hoá 266', 'Cô Ba', '0900266001', 'HN'),
  ('d2660000-0000-4000-8000-0000000000c2', 'd2660000-0000-4000-8000-000000000002', 'Tạp hoá khác 266', 'Chú Tư', '0900266002', 'HP');
-- Mặt hàng (đơn vị cơ sở · "Giá vốn" sản phẩm · đơn vị quy đổi · bảng giá nhập):
--   A1 Sữa   hộp · 9.000 · thùng 24, lốc 4      · hộp 10.000, thùng 230.000   (bước 1 đúng đơn vị / bước 2 cơ sở × hệ số)
--   A2 Mì    gói · 0     · khay 10, thùng 60    · khay 105.000                (bước 3 — đơn vị khác, nhân trước rồi chia)
--   A3 Kẹo   gói · 4.000 · thùng 30             · —                           (bước 4 — "Giá vốn" × hệ số)
--   A4 Bánh  cái · 0     · —                    · —                           (không có gì → 0)
--   A5 Nước  chai· 0     · lốc 10               · lốc 7                       (7 × 45 / 10 = 31,5 → 32; chia trước ra 31)
--   A6 Gạo   kg  · 0     · bao 50               · kg 1,005                    (1,005 × 100 = 100,5 → 101 — số thập phân đúng)
--   A7 Dầu   chai· 3.000 · thùng 12             · thùng 0, chai 5.000         (giá 0 không tính → 5.000 × 12)
--   A8 Bia   lon · 0     · khay 12, lốc 6       · khay 50.000, lốc 30.000     (bước 3 lấy đơn vị GẶP TRƯỚC theo tên: khay)
--   A9 Thuốc gói · 2.000 · cây 10               · bịch 5.000 (KHÔNG có trong đơn vị quy đổi), cây 0 → bước 4
--   A10 Kem  que · 0     · gói 0 (hệ số hỏng), hộp 3 · gói 999 (bỏ — hệ số 0), hộp 1   (1 × 1,5 / 3 = 0,5 → 1; chia trước ra 0)
--   A1 thêm đơn vị gói hệ số 0 (danh mục hỏng) → coi như hệ số 1; A3 có dòng đơn vị gói (= đơn vị cơ sở) hệ số 5 → cơ sở vẫn là 1
--   B1 (NPP khác) hộp · 0 · — · hộp 8.000
INSERT INTO products (id, org_id, sku, name, base_unit, cost_price) VALUES
  ('d2660000-0000-4000-9300-0000000000a1', 'd2660000-0000-4000-8000-000000000001', 'P266-A1', 'Sữa 266', 'hộp', 9000),
  ('d2660000-0000-4000-9300-0000000000a2', 'd2660000-0000-4000-8000-000000000001', 'P266-A2', 'Mì 266', 'gói', 0),
  ('d2660000-0000-4000-9300-0000000000a3', 'd2660000-0000-4000-8000-000000000001', 'P266-A3', 'Kẹo 266', 'gói', 4000),
  ('d2660000-0000-4000-9300-0000000000a4', 'd2660000-0000-4000-8000-000000000001', 'P266-A4', 'Bánh 266', 'cái', 0),
  ('d2660000-0000-4000-9300-0000000000a5', 'd2660000-0000-4000-8000-000000000001', 'P266-A5', 'Nước 266', 'chai', 0),
  ('d2660000-0000-4000-9300-0000000000a6', 'd2660000-0000-4000-8000-000000000001', 'P266-A6', 'Gạo 266', 'kg', 0),
  ('d2660000-0000-4000-9300-0000000000a7', 'd2660000-0000-4000-8000-000000000001', 'P266-A7', 'Dầu 266', 'chai', 3000),
  ('d2660000-0000-4000-9300-0000000000a8', 'd2660000-0000-4000-8000-000000000001', 'P266-A8', 'Bia 266', 'lon', 0),
  ('d2660000-0000-4000-9300-0000000000a9', 'd2660000-0000-4000-8000-000000000001', 'P266-A9', 'Thuốc 266', 'gói', 2000),
  ('d2660000-0000-4000-9300-000000000a10', 'd2660000-0000-4000-8000-000000000001', 'P266-A10', 'Kem 266', 'que', 0),
  ('d2660000-0000-4000-9300-0000000000b1', 'd2660000-0000-4000-8000-000000000002', 'P266-B1', 'Sữa khác 266', 'hộp', 0);
INSERT INTO product_units (product_id, unit_name, conversion) VALUES
  ('d2660000-0000-4000-9300-0000000000a1', 'thùng', 24), ('d2660000-0000-4000-9300-0000000000a1', 'lốc', 4),
  ('d2660000-0000-4000-9300-0000000000a2', 'khay', 10), ('d2660000-0000-4000-9300-0000000000a2', 'thùng', 60),
  ('d2660000-0000-4000-9300-0000000000a3', 'thùng', 30), ('d2660000-0000-4000-9300-0000000000a3', 'gói', 5),
  ('d2660000-0000-4000-9300-0000000000a5', 'lốc', 10),
  ('d2660000-0000-4000-9300-0000000000a6', 'bao', 50),
  ('d2660000-0000-4000-9300-0000000000a7', 'thùng', 12),
  ('d2660000-0000-4000-9300-0000000000a8', 'khay', 12), ('d2660000-0000-4000-9300-0000000000a8', 'lốc', 6),
  ('d2660000-0000-4000-9300-0000000000a9', 'cây', 10),
  ('d2660000-0000-4000-9300-000000000a10', 'gói', 0), ('d2660000-0000-4000-9300-000000000a10', 'hộp', 3),
  ('d2660000-0000-4000-9300-0000000000a1', 'gói', 0);
INSERT INTO purchase_price_lists (org_id, product_id, unit_name, price) VALUES
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a1', 'hộp', 10000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a1', 'thùng', 230000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a2', 'khay', 105000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a5', 'lốc', 7),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a6', 'kg', 1.005),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a7', 'thùng', 0),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a7', 'chai', 5000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a9', 'bịch', 5000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a9', 'cây', 0),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-000000000a10', 'gói', 999),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-000000000a10', 'hộp', 1),
  ('d2660000-0000-4000-8000-000000000002', 'd2660000-0000-4000-9300-0000000000b1', 'hộp', 8000);
-- Bia: dòng lốc có id NHỎ hơn khay — bước 3 phải xếp theo TÊN đơn vị (khay trước), không theo id / thứ tự chèn.
INSERT INTO purchase_price_lists (id, org_id, product_id, unit_name, price) VALUES
  ('d2660000-0000-4000-8000-000000a80001', 'd2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a8', 'lốc', 30000),
  ('d2660000-0000-4000-8000-000000a80002', 'd2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-9300-0000000000a8', 'khay', 50000);

-- Kỳ 01/09 – 30/09/2026. HĐ ghi sổ trong kỳ: H1 (ngày đầu kỳ), H2 (ngày cuối kỳ), H3 (của NVBH). Không tính: H4 huỷ, H5 trước kỳ,
-- H6 sau kỳ, HB của NPP khác; dòng HÀNG ĐỔI.
INSERT INTO sales_invoices (id, org_id, invoice_code, invoice_seq, order_id, customer_id, status, invoice_date, subtotal, vat, total, sales_user_id) VALUES
  ('d2660000-0000-4000-8000-00000000f001', 'd2660000-0000-4000-8000-000000000001', 'HD266-1', 1, gen_random_uuid(), 'd2660000-0000-4000-8000-0000000000c1', 'posted', '2026-09-01', 1000000, 0, 1000000, 'd2660000-0000-4000-8000-0000000000b0'),
  ('d2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-8000-000000000001', 'HD266-2', 2, gen_random_uuid(), 'd2660000-0000-4000-8000-0000000000c1', 'posted', '2026-09-30', 500000, 0, 500000, 'd2660000-0000-4000-8000-0000000000b0'),
  ('d2660000-0000-4000-8000-00000000f003', 'd2660000-0000-4000-8000-000000000001', 'HD266-3', 3, gen_random_uuid(), 'd2660000-0000-4000-8000-0000000000c1', 'posted', '2026-09-12', 700000, 0, 700000, 'd2660000-0000-4000-8000-0000000000b1'),
  ('d2660000-0000-4000-8000-00000000f004', 'd2660000-0000-4000-8000-000000000001', 'HD266-4', 4, gen_random_uuid(), 'd2660000-0000-4000-8000-0000000000c1', 'cancelled', '2026-09-10', 999000, 0, 999000, 'd2660000-0000-4000-8000-0000000000b0'),
  ('d2660000-0000-4000-8000-00000000f005', 'd2660000-0000-4000-8000-000000000001', 'HD266-5', 5, gen_random_uuid(), 'd2660000-0000-4000-8000-0000000000c1', 'posted', '2026-08-31', 111000, 0, 111000, 'd2660000-0000-4000-8000-0000000000b0'),
  ('d2660000-0000-4000-8000-00000000f006', 'd2660000-0000-4000-8000-000000000001', 'HD266-6', 6, gen_random_uuid(), 'd2660000-0000-4000-8000-0000000000c1', 'posted', '2026-10-01', 222000, 0, 222000, 'd2660000-0000-4000-8000-0000000000b0'),
  ('d2660000-0000-4000-8000-00000000f0b1', 'd2660000-0000-4000-8000-000000000002', 'HD266-B1', 1, gen_random_uuid(), 'd2660000-0000-4000-8000-0000000000c2', 'posted', '2026-09-15', 80000, 0, 80000, 'd2660000-0000-4000-8000-0000000000b2');
INSERT INTO sales_invoice_lines (invoice_id, product_id, unit_name, conversion_factor, quantity, is_exchange) VALUES
  -- H1 = 460.000 + 120.000 + 52.500 + 100.000 + 0 = 732.500 (dòng hàng đổi 40.000 không tính)
  ('d2660000-0000-4000-8000-00000000f001', 'd2660000-0000-4000-9300-0000000000a1', 'thùng', 24, 2, false),
  ('d2660000-0000-4000-8000-00000000f001', 'd2660000-0000-4000-9300-0000000000a1', 'lốc', 4, 3, false),
  ('d2660000-0000-4000-8000-00000000f001', 'd2660000-0000-4000-9300-0000000000a2', 'gói', 1, 5, false),
  ('d2660000-0000-4000-8000-00000000f001', 'd2660000-0000-4000-9300-0000000000a3', 'thùng', 25, 1, false),
  ('d2660000-0000-4000-8000-00000000f001', 'd2660000-0000-4000-9300-0000000000a4', 'cái', 1, 7, false),
  ('d2660000-0000-4000-8000-00000000f001', 'd2660000-0000-4000-9300-0000000000a1', 'hộp', 1, 4, true),
  -- H2 = 64 + 303 + 60.000 + 41.670 + 4.000 + 10.000 + 5.000 = 121.037
  ('d2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-9300-0000000000a5', 'két', 45, 2, false),
  ('d2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-9300-0000000000a6', 'bao', 100, 3, false),
  ('d2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-9300-0000000000a7', 'thùng', 12, 1, false),
  ('d2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-9300-0000000000a8', 'lon', 1, 10, false),
  ('d2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-9300-0000000000a9', 'gói', 1, 2, false),
  ('d2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-9300-0000000000a1', '', 1, 1, false),
  ('d2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-9300-0000000000a1', 'hộp', 1, 0.5, false),
  -- H3 (NVBH) = 690.000 + 315.000 = 1.005.000 — thùng Mì CHỤP hệ số 30 (danh mục nay 60)
  ('d2660000-0000-4000-8000-00000000f003', 'd2660000-0000-4000-9300-0000000000a1', 'thùng', 24, 3, false),
  ('d2660000-0000-4000-8000-00000000f003', 'd2660000-0000-4000-9300-0000000000a2', 'thùng', 30, 1, false),
  ('d2660000-0000-4000-8000-00000000f004', 'd2660000-0000-4000-9300-0000000000a1', 'thùng', 24, 5, false),
  ('d2660000-0000-4000-8000-00000000f005', 'd2660000-0000-4000-9300-0000000000a1', 'thùng', 24, 1, false),
  ('d2660000-0000-4000-8000-00000000f006', 'd2660000-0000-4000-9300-0000000000a1', 'thùng', 24, 1, false),
  ('d2660000-0000-4000-8000-00000000f0b1', 'd2660000-0000-4000-9300-0000000000b1', 'hộp', 1, 10, false);
-- Phiếu trả: R1 hoàn thành (10/09) + R2 Chờ xử lý (ngày HĐ 30/09 — tự sinh, chưa nhập kho mà tiền đã trừ) tính; R3 trừ doanh số
-- sau kỳ, R4 nháp (chưa có ngày trừ), RB của NPP khác — không.
INSERT INTO returns (id, org_id, customer_id, requested_by, status, credit_note_amount, invoice_id, sales_user_id, revenue_date, return_code, reason) VALUES
  ('d2660000-0000-4000-8000-00000000a001', 'd2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000000c1', 'd2660000-0000-4000-8000-0000000000b0', 'completed', 240000, 'd2660000-0000-4000-8000-00000000f001', 'd2660000-0000-4000-8000-0000000000b0', '2026-09-10', 'TH-266-1', 'damaged'),
  ('d2660000-0000-4000-8000-00000000a002', 'd2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000000c1', 'd2660000-0000-4000-8000-0000000000b0', 'submitted', 30000, 'd2660000-0000-4000-8000-00000000f002', 'd2660000-0000-4000-8000-0000000000b0', '2026-09-30', 'TH-266-2', 'damaged'),
  ('d2660000-0000-4000-8000-00000000a003', 'd2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000000c1', 'd2660000-0000-4000-8000-0000000000b0', 'completed', 50000, NULL, 'd2660000-0000-4000-8000-0000000000b0', '2026-10-01', 'TH-266-3', 'damaged'),
  ('d2660000-0000-4000-8000-00000000a004', 'd2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000000c1', 'd2660000-0000-4000-8000-0000000000b0', 'draft', 70000, NULL, 'd2660000-0000-4000-8000-0000000000b0', NULL, 'TH-266-4', 'damaged'),
  ('d2660000-0000-4000-8000-00000000a0b1', 'd2660000-0000-4000-8000-000000000002', 'd2660000-0000-4000-8000-0000000000c2', 'd2660000-0000-4000-8000-0000000000b2', 'completed', 8000, 'd2660000-0000-4000-8000-00000000f0b1', 'd2660000-0000-4000-8000-0000000000b2', '2026-09-16', 'TH-266-B1', 'damaged');
INSERT INTO return_lines (return_id, product_id, unit_name, quantity, unit_price, line_total, is_exchange) VALUES
  -- R1 = 230.000 + 630.000 (thùng Mì: dòng trả không chụp hệ số → danh mục 60) = 860.000; dòng hàng đổi không tính
  ('d2660000-0000-4000-8000-00000000a001', 'd2660000-0000-4000-9300-0000000000a1', 'thùng', 1, 240000, 240000, false),
  ('d2660000-0000-4000-8000-00000000a001', 'd2660000-0000-4000-9300-0000000000a2', 'thùng', 1, 0, 0, false),
  ('d2660000-0000-4000-8000-00000000a001', 'd2660000-0000-4000-9300-0000000000a3', 'gói', 2, 0, 0, true),
  -- R2 = 120.000 + 2 × 4.167 = 128.334
  ('d2660000-0000-4000-8000-00000000a002', 'd2660000-0000-4000-9300-0000000000a3', 'thùng', 1, 30000, 30000, false),
  ('d2660000-0000-4000-8000-00000000a002', 'd2660000-0000-4000-9300-0000000000a8', 'lon', 2, 0, 0, false),
  ('d2660000-0000-4000-8000-00000000a003', 'd2660000-0000-4000-9300-0000000000a1', 'hộp', 3, 0, 0, false),
  ('d2660000-0000-4000-8000-00000000a004', 'd2660000-0000-4000-9300-0000000000a1', 'hộp', 7, 0, 0, false),
  ('d2660000-0000-4000-8000-00000000a0b1', 'd2660000-0000-4000-9300-0000000000b1', 'hộp', 1, 8000, 8000, false);
-- Phiếu xuất ghi sổ trong kỳ (cách cũ tính 10 × 99.999): giá vốn mới KHÔNG đọc phiếu kho.
INSERT INTO stock_entries (id, org_id, entry_code, type, status, posted_at, notes) VALUES
  ('d2660000-0000-4000-8000-00000000e001', 'd2660000-0000-4000-8000-000000000001', 'XK266-1', 'export', 'posted', '2026-09-05T03:00:00Z', 'Xuất bán HD266-1');
INSERT INTO stock_entry_lines (entry_id, product_id, unit_name, quantity, unit_cost, qty_in_base_uom, conversion_factor_snapshot) VALUES
  ('d2660000-0000-4000-8000-00000000e001', 'd2660000-0000-4000-9300-0000000000a1', 'hộp', 10, 99999, 10, 1);
-- Chi phí: theo nhóm của danh mục; không danh mục → 'other'; ngoài kỳ không tính.
INSERT INTO expense_categories (id, org_id, code, name, bucket) VALUES
  ('d2660000-0000-4000-8000-0000000ec001', 'd2660000-0000-4000-8000-000000000001', 'GV266', 'Giá vốn khác', 'cogs'),
  ('d2660000-0000-4000-8000-0000000ec002', 'd2660000-0000-4000-8000-000000000001', 'VH266', 'Vận hành', 'operating'),
  ('d2660000-0000-4000-8000-0000000ec003', 'd2660000-0000-4000-8000-000000000001', 'NS266', 'Nhân sự', 'hr'),
  ('d2660000-0000-4000-8000-0000000ec004', 'd2660000-0000-4000-8000-000000000001', 'TC266', 'Tài chính', 'financial'),
  ('d2660000-0000-4000-8000-0000000ec005', 'd2660000-0000-4000-8000-000000000001', 'TH266', 'Thuế', 'tax'),
  ('d2660000-0000-4000-8000-0000000ec006', 'd2660000-0000-4000-8000-000000000001', 'KH266', 'Khác', 'other');
INSERT INTO expenses (org_id, category_id, expense_date, amount) VALUES
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000ec001', '2026-09-05', 100000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000ec002', '2026-09-06', 200000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000ec003', '2026-09-07', 300000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000ec004', '2026-09-08', 40000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000ec005', '2026-09-09', 50000),
  ('d2660000-0000-4000-8000-000000000001', NULL, '2026-09-10', 6000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000ec006', '2026-09-11', 7000),
  ('d2660000-0000-4000-8000-000000000001', 'd2660000-0000-4000-8000-0000000ec002', '2026-10-01', 999999);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------- Bảng ca của hàm giá nhập (đáp án = giaNhapDonVi)
CREATE TEMP TABLE ca (stt int, sp text, dv text, he_so numeric, chu numeric, nvbh numeric, ghi text) ON COMMIT DROP;
GRANT ALL ON ca TO authenticated;
INSERT INTO ca (stt, sp, dv, he_so, chu, nvbh, ghi) VALUES
  ( 1, 'a1', 'thùng', NULL, 230000, 216000, 'đúng đơn vị (NVBH: Giá vốn 9.000 × 24)'),
  ( 2, 'a1', 'thùng', 20,   230000, 180000, 'đúng đơn vị thắng hệ số chụp (NVBH: 9.000 × 20)'),
  ( 3, 'a1', 'lốc',   NULL, 40000,  36000,  'cơ sở × hệ số danh mục'),
  ( 4, 'a1', 'lốc',   6,    60000,  54000,  'cơ sở × hệ số CHỤP'),
  ( 5, 'a1', 'lốc',   0,    40000,  36000,  'hệ số 0 = không có → danh mục'),
  ( 6, 'a1', 'lốc',   -5,   40000,  36000,  'hệ số âm = không có → danh mục'),
  ( 7, 'a1', 'hộp',   NULL, 10000,  9000,   'đơn vị cơ sở'),
  ( 8, 'a1', '',      7,    10000,  63000,  'đơn vị trống = cơ sở (chủ: giá đúng đơn vị; NVBH: Giá vốn × hệ số chụp)'),
  ( 9, 'a1', NULL,    NULL, 10000,  9000,   'đơn vị NULL = cơ sở'),
  (10, 'a1', 'két',   NULL, 10000,  9000,   'đơn vị lạ = hệ số 1'),
  (11, 'a1', 'két',   6,    60000,  54000,  'đơn vị lạ có hệ số chụp'),
  (12, 'a2', 'gói',   NULL, 10500,  0,      'đơn vị khác: 105.000 / 10'),
  (13, 'a2', 'thùng', NULL, 630000, 0,      'đơn vị khác: 105.000 × 60 / 10'),
  (14, 'a2', 'thùng', 30,   315000, 0,      'đơn vị khác: 105.000 × 30 / 10'),
  (15, 'a2', 'khay',  NULL, 105000, 0,      'đúng đơn vị'),
  (16, 'a3', 'gói',   NULL, 4000,   4000,   'Giá vốn sản phẩm — đơn vị cơ sở luôn hệ số 1 (dòng danh mục gói = 5 bỏ qua)'),
  (17, 'a3', 'thùng', NULL, 120000, 120000, 'Giá vốn × 30'),
  (18, 'a3', 'thùng', 25,   100000, 100000, 'Giá vốn × hệ số chụp 25'),
  (19, 'a4', 'cái',   NULL, 0,      0,      'không có giá nào'),
  (20, 'a5', 'két',   45,   32,     0,      'nhân trước: 7 × 45 / 10 = 31,5 → 32'),
  (21, 'a5', 'chai',  NULL, 1,      0,      '7 / 10 = 0,7 → 1'),
  (22, 'a6', 'bao',   100,  101,    0,      '1,005 × 100 = 100,5 → 101'),
  (23, 'a6', 'bao',   NULL, 50,     0,      '1,005 × 50 = 50,25 → 50'),
  (24, 'a6', 'kg',    NULL, 1,      0,      'giá lẻ đúng đơn vị: 1,005 → 1'),
  (25, 'a7', 'thùng', NULL, 60000,  36000,  'giá thùng 0 bỏ qua → 5.000 × 12 (NVBH: 3.000 × 12)'),
  (26, 'a7', 'chai',  NULL, 5000,   3000,   'đúng đơn vị'),
  (27, 'a8', 'lon',   1,    4167,   0,      'đơn vị khác gặp trước theo tên: khay 50.000 / 12'),
  (28, 'a8', 'lốc',   NULL, 30000,  0,      'đúng đơn vị'),
  (29, 'a9', 'gói',   1,    2000,   2000,   'giá ở đơn vị không quy đổi được + giá 0 → Giá vốn'),
  (30, 'a9', 'cây',   NULL, 20000,  20000,  'giá cây 0 → Giá vốn × 10'),
  (31, 'a9', 'bịch',  NULL, 5000,   2000,   'đúng đơn vị dù không có trong đơn vị quy đổi'),
  (32, 'b1', 'hộp',   NULL, 0,      0,      'mặt hàng NPP khác: không thấy → 0'),
  (33, '00', 'hộp',   NULL, 0,      0,      'mặt hàng không có → 0'),
  (34, '10', 'két',   1.5,  1,      0,      'nhân trước: 1 × 1,5 / 3 = 0,5 → 1 (chia trước 0,4999… → 0); đơn vị hệ số 0 bỏ ở bước 3'),
  (35, 'a1', 'gói',   NULL, 10000,  9000,   'đơn vị hệ số 0 trong danh mục = hệ số 1');

SELECT pg_temp.vao('d2660000-0000-4000-8000-0000000000b0');
CREATE TEMP TABLE ra_chu ON COMMIT DROP AS
  SELECT c.stt, public._gia_nhap_don_vi(pg_temp.ma_sp(c.sp), c.dv, c.he_so) AS gia
    FROM ca c WHERE c.sp <> '00'
  UNION ALL SELECT 33, public._gia_nhap_don_vi('d2660000-0000-4000-9300-000000000000', 'hộp', NULL);
CREATE TEMP TABLE pnl_chu ON COMMIT DROP AS SELECT * FROM public.finance_pnl('2026-09-01', '2026-09-30');
CREATE TEMP TABLE pnl_chu_ngay ON COMMIT DROP AS
  SELECT 'dau' AS ky, * FROM public.finance_pnl('2026-09-01', '2026-09-01')
  UNION ALL SELECT 'cuoi', * FROM public.finance_pnl('2026-09-30', '2026-09-30');
CREATE TEMP TABLE dem_bang_gia_chu ON COMMIT DROP AS SELECT count(*) AS n FROM purchase_price_lists;
SET LOCAL jit = on;
SET LOCAL jit_above_cost = 0;
CREATE TEMP TABLE pnl_chu_jit ON COMMIT DROP AS SELECT * FROM public.finance_pnl('2026-09-01', '2026-09-30');
RESET jit;
RESET jit_above_cost;
SELECT pg_temp.ra();

SELECT pg_temp.vao('d2660000-0000-4000-8000-0000000000b1');
CREATE TEMP TABLE ra_nvbh ON COMMIT DROP AS
  SELECT c.stt, public._gia_nhap_don_vi(pg_temp.ma_sp(c.sp), c.dv, c.he_so) AS gia
    FROM ca c WHERE c.sp <> '00'
  UNION ALL SELECT 33, public._gia_nhap_don_vi('d2660000-0000-4000-9300-000000000000', 'hộp', NULL);
CREATE TEMP TABLE pnl_nvbh ON COMMIT DROP AS SELECT * FROM public.finance_pnl('2026-09-01', '2026-09-30');
CREATE TEMP TABLE dem_bang_gia_nvbh ON COMMIT DROP AS SELECT count(*) AS n FROM purchase_price_lists;
SELECT pg_temp.ra();

SELECT pg_temp.vao('d2660000-0000-4000-8000-0000000000b2');
CREATE TEMP TABLE pnl_khac ON COMMIT DROP AS SELECT * FROM public.finance_pnl('2026-09-01', '2026-09-30');
SELECT pg_temp.ra();

INSERT INTO kq SELECT 1, 'Giá nhập một đơn vị theo chủ NPP — 35 ca đúng đáp án (bước 1 → 4, hệ số chụp, nhân trước rồi chia, làm tròn, giá 0, hệ số 0, đơn vị trống / lạ)',
  (SELECT count(*) = 35 AND bool_and(r.gia = c.chu) FROM ca c JOIN ra_chu r USING (stt)),
  coalesce((SELECT string_agg(c.stt || ':' || r.gia || '≠' || c.chu, ' ' ORDER BY c.stt)
              FROM ca c JOIN ra_chu r USING (stt) WHERE r.gia IS DISTINCT FROM c.chu), '');
INSERT INTO kq SELECT 2, 'NVBH không đọc được bảng giá nhập (RLS mig 234) → về "Giá vốn" sản phẩm × hệ số, như app (bảng rỗng)',
  (SELECT count(*) = 35 AND bool_and(r.gia = c.nvbh) FROM ca c JOIN ra_nvbh r USING (stt))
    AND (SELECT n FROM dem_bang_gia_nvbh) = 0 AND (SELECT n FROM dem_bang_gia_chu) = 13,
  coalesce((SELECT string_agg(c.stt || ':' || r.gia || '≠' || c.nvbh, ' ' ORDER BY c.stt)
              FROM ca c JOIN ra_nvbh r USING (stt) WHERE r.gia IS DISTINCT FROM c.nvbh), '')
    || ' bảng giá chủ/NVBH ' || (SELECT n FROM dem_bang_gia_chu) || '/' || (SELECT n FROM dem_bang_gia_nvbh);
INSERT INTO kq SELECT 3, 'finance_pnl (chủ NPP): giá vốn bán 1.858.537 − giá vốn trả 988.334 = 870.203; doanh thu, hàng trả, chi phí như cũ (mig 228)',
  (SELECT revenue = 1930000 AND order_count = 3 AND cogs = 870203 AND returns_cogs = 988334
          AND revenue_gross = 2200000 AND returns_value = 270000
          AND exp_cogs = 100000 AND exp_operating = 200000 AND exp_hr = 300000 AND exp_financial = 40000
          AND exp_tax = 50000 AND exp_other = 13000 AND total_expenses = 703000
     FROM pnl_chu),
  (SELECT row_to_json(p)::text FROM pnl_chu p);
INSERT INTO kq SELECT 4, 'Mép kỳ: chỉ ngày 01/09 → H1 (732.500); chỉ ngày 30/09 → H2 (121.037) − R2 (128.334)',
  (SELECT cogs = 732500 AND returns_cogs = 0 AND revenue_gross = 1000000 FROM pnl_chu_ngay WHERE ky = 'dau')
    AND (SELECT cogs = 121037 - 128334 AND returns_cogs = 128334 AND revenue_gross = 500000 AND returns_value = 30000
           FROM pnl_chu_ngay WHERE ky = 'cuoi'),
  (SELECT string_agg(ky || ':' || cogs || '/' || returns_cogs, ' ' ORDER BY ky) FROM pnl_chu_ngay);
INSERT INTO kq SELECT 5, 'finance_pnl (NVBH, RLS): chỉ H3 của mình, giá theo "Giá vốn" sản phẩm: 3 × 9.000 × 24 + Mì 0 = 648.000',
  (SELECT revenue_gross = 700000 AND order_count = 1 AND cogs = 648000 AND returns_cogs = 0 AND returns_value = 0
          AND total_expenses = 0 FROM pnl_nvbh),
  (SELECT row_to_json(p)::text FROM pnl_nvbh p);
INSERT INTO kq SELECT 6, 'finance_pnl (NPP khác): chỉ sổ của mình — 10 × 8.000 − 1 × 8.000',
  (SELECT revenue_gross = 80000 AND returns_value = 8000 AND revenue = 72000 AND cogs = 72000 AND returns_cogs = 8000
          AND order_count = 1 FROM pnl_khac),
  (SELECT row_to_json(p)::text FROM pnl_khac p);
INSERT INTO kq SELECT 7, 'Phiên bật JIT (ngưỡng 0) ra ĐÚNG cùng kết quả',
  (SELECT row_to_json(a)::text = row_to_json(b)::text FROM pnl_chu a, pnl_chu_jit b), '';
INSERT INTO kq SELECT 8, '_gia_nhap_don_vi: plpgsql STABLE, không definer, search_path=public; authenticated + service_role gọi được, anon / PUBLIC không',
  (SELECT provolatile = 's' AND NOT prosecdef AND proconfig = ARRAY['search_path=public']
          AND prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
          AND NOT EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee = 0)
     FROM pg_proc WHERE oid = 'public._gia_nhap_don_vi(uuid, text, numeric)'::regprocedure)
    AND has_function_privilege('authenticated', 'public._gia_nhap_don_vi(uuid, text, numeric)', 'EXECUTE')
    AND has_function_privilege('service_role', 'public._gia_nhap_don_vi(uuid, text, numeric)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public._gia_nhap_don_vi(uuid, text, numeric)', 'EXECUTE'),
  (SELECT array_to_string(proconfig, ',') || ' ' || proacl::text FROM pg_proc WHERE oid = 'public._gia_nhap_don_vi(uuid, text, numeric)'::regprocedure);
INSERT INTO kq SELECT 9, 'finance_pnl: STABLE, không definer, search_path + jit=off (một lần); authenticated + service_role gọi được, anon / PUBLIC không',
  (SELECT provolatile = 's' AND NOT prosecdef AND proconfig @> ARRAY['search_path=public', 'jit=off']
          AND cardinality(array_positions(proconfig, 'jit=off')) = 1
          AND NOT EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee = 0)
     FROM pg_proc WHERE oid = 'public.finance_pnl(date, date)'::regprocedure)
    AND has_function_privilege('authenticated', 'public.finance_pnl(date, date)', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.finance_pnl(date, date)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.finance_pnl(date, date)', 'EXECUTE'),
  (SELECT array_to_string(proconfig, ',') || ' ' || proacl::text FROM pg_proc WHERE oid = 'public.finance_pnl(date, date)'::regprocedure);
INSERT INTO kq SELECT 10, 'Chạy hai lần vẫn một hàm mỗi tên; thân finance_pnl gọi _gia_nhap_don_vi (điều khám sổ dòng 105 dò), không còn đọc phiếu kho',
  (SELECT count(*) = 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = '_gia_nhap_don_vi')
    AND (SELECT count(*) = 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'finance_pnl')
    AND position('_gia_nhap_don_vi' IN pg_get_functiondef('public.finance_pnl(date, date)'::regprocedure)) > 0
    AND position('stock_entr' IN pg_get_functiondef('public.finance_pnl(date, date)'::regprocedure)) = 0, '';

INSERT INTO kq SELECT 99, 'Đủ 10 dòng kiểm', count(*) = 10, count(*) || ' dòng' FROM kq;
SELECT buoc, CASE WHEN ok THEN 'ĐẠT' ELSE 'SAI' END AS kq, ten, ghi FROM kq ORDER BY buoc;
SELECT count(*) AS tong, count(*) FILTER (WHERE ok) AS dat, count(*) FILTER (WHERE NOT ok OR ok IS NULL) AS loi FROM kq;
ROLLBACK;
