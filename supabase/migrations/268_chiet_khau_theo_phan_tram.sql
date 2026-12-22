-- ====================================================================
-- 268 — SỔ NHỚ CHIẾT KHẤU NHẬP THEO %
--
-- VÌ SAO — chủ nhà 22/12/2026 (mẫu in hoá đơn bán hàng): "nếu mình giảm giá bằng tiền thì thể hiện bằng tiền, nếu bằng % thì
--   thể hiện %. VD giảm giá 5% thì trên phiếu phần chiết khấu hiện 5% chứ ko hiện số tiền. Chiết khấu từng dòng thì hiện ở cột
--   Chiết khấu còn chiết khấu tổng đơn thì hiển thị ở dòng chiết khấu hóa đơn."
--   Sổ chỉ giữ SỐ TIỀN giảm (`line_discount`, `subtotal` sau giảm): lưu xong là mất dấu người bán đã gõ "5%" hay "50.000đ",
--   nên tờ in không cách nào biết để hiện %. Đoán ngược từ số tiền thì sai: giảm 50.000đ trên 1.000.000đ cũng ra đúng 5%.
--
-- ⚠ LUẬT:
--   · `discount_pct` (dòng đơn, đơn, dòng hoá đơn, hoá đơn): % ĐÃ GÕ, 0 < x ≤ 100, tối đa 2 số lẻ. NULL = giảm bằng tiền /
--     không giảm / không biết (chứng từ cũ).
--   · `gross_unit_price` (dòng): đơn giá TRƯỚC khoản giảm theo % ấy — gõ giá 115.000 (giá bảng 120.000) giảm 5% thì tờ in là
--     "115.000 · 5%". Đi ĐÔI với `discount_pct`, và là phép soát: đơn giá sau giảm ≠ gross × (1 − %) thì % đã cũ (bản app cũ
--     sửa giá mà không biết hai cột này) → tờ in hiện số tiền. Xem `src/lib/pos/giam-pct.ts`.
--   · Hai cột chỉ để HIỆN. TIỀN không đổi: `unit_price`, `line_discount`, `line_total`, `subtotal`, `total`, công nợ, doanh số,
--     chốt quyền giảm giá (mig 185) vẫn tính như cũ. % không hợp lệ thì ghi NULL, không chặn lưu.
--   · Chứng từ lập trước migration này không có % → tờ in hiện số tiền (không điền ngược — không biết đã gõ gì).
--
-- ⚠ VÁ LUÔN GIẢM GIÁ CẢ ĐƠN BỊ RƠI KHI XUẤT HÀNG: "Xuất đủ" ở danh sách đơn và màn Xuất hàng điện thoại gọi `post_invoice` KHÔNG
--   kèm khoá `discount`, hàm hiểu là không giảm → hoá đơn (và công nợ của khách) cao hơn đơn đúng bằng khoản giảm, dòng "Chiết
--   khấu hóa đơn" trên tờ in ra 0. Nay lần xuất đầu mà VẮNG khoá thì lấy khoản giảm của ĐƠN (`_giam_don_hien_tai`, cùng phép
--   với chốt quyền; giao thiếu thì theo tỉ lệ hàng xuất). Bỏ giảm thì gửi `discount: 0` như POS vẫn gửi. Sửa HĐ không đổi:
--   vắng khoá là giữ của tờ cũ (mig 213).
--
-- ⚠ PREVIEW VÀ PRODUCTION DÙNG CHUNG SỔ: app cũ (không biết hai cột) vẫn chạy y như trước; app mới vẫn chạy khi chưa có
--   migration này (chỉ là tờ in hiện tiền).
-- ⚠ VÁ CHUỖI BẢN ĐANG CHẠY (như mig 262): khớp bằng `\s` vì sổ thật lưu thân hàm xuống dòng kiểu Windows; mỗi chỗ vá phải
--   thấy đúng 1 lần, không thì dừng.
-- ====================================================================

-- 1) Cột ------------------------------------------------------------------------------------------------------
ALTER TABLE public.sales_orders
  ADD COLUMN IF NOT EXISTS discount_pct numeric(5,2);
ALTER TABLE public.sales_order_lines
  ADD COLUMN IF NOT EXISTS discount_pct numeric(5,2),
  ADD COLUMN IF NOT EXISTS gross_unit_price numeric;
ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS discount_pct numeric(5,2);
ALTER TABLE public.sales_invoice_lines
  ADD COLUMN IF NOT EXISTS discount_pct numeric(5,2),
  ADD COLUMN IF NOT EXISTS gross_unit_price numeric;

ALTER TABLE public.sales_orders        DROP CONSTRAINT IF EXISTS sales_orders_discount_pct_check;
ALTER TABLE public.sales_orders        ADD  CONSTRAINT sales_orders_discount_pct_check
  CHECK (discount_pct IS NULL OR (discount_pct > 0 AND discount_pct <= 100));
ALTER TABLE public.sales_order_lines   DROP CONSTRAINT IF EXISTS sales_order_lines_discount_pct_check;
ALTER TABLE public.sales_order_lines   ADD  CONSTRAINT sales_order_lines_discount_pct_check
  CHECK ((discount_pct IS NULL OR (discount_pct > 0 AND discount_pct <= 100))
         AND (gross_unit_price IS NULL OR gross_unit_price >= 0));
ALTER TABLE public.sales_invoices      DROP CONSTRAINT IF EXISTS sales_invoices_discount_pct_check;
ALTER TABLE public.sales_invoices      ADD  CONSTRAINT sales_invoices_discount_pct_check
  CHECK (discount_pct IS NULL OR (discount_pct > 0 AND discount_pct <= 100));
ALTER TABLE public.sales_invoice_lines DROP CONSTRAINT IF EXISTS sales_invoice_lines_discount_pct_check;
ALTER TABLE public.sales_invoice_lines ADD  CONSTRAINT sales_invoice_lines_discount_pct_check
  CHECK ((discount_pct IS NULL OR (discount_pct > 0 AND discount_pct <= 100))
         AND (gross_unit_price IS NULL OR gross_unit_price >= 0));

COMMENT ON COLUMN public.sales_orders.discount_pct IS
  'Giảm giá CẢ ĐƠN gõ theo % (NULL = gõ bằng tiền / không giảm / chứng từ cũ). Chỉ để hiện — tiền giảm = Σ(SL × đơn giá) − subtotal. Mig 268.';
COMMENT ON COLUMN public.sales_invoices.discount_pct IS
  'Giảm giá CẢ HOÁ ĐƠN gõ theo % (NULL = gõ bằng tiền / không giảm / chứng từ cũ). Chỉ để hiện. Mig 268.';
COMMENT ON COLUMN public.sales_order_lines.discount_pct IS
  'Giảm giá DÒNG gõ theo %, đi đôi với gross_unit_price. Chỉ để hiện — tiền vẫn ở unit_price (sau giảm) + line_discount. Mig 268.';
COMMENT ON COLUMN public.sales_invoice_lines.discount_pct IS
  'Giảm giá DÒNG gõ theo %, đi đôi với gross_unit_price. Chỉ để hiện — tiền vẫn ở unit_price (sau giảm) + line_discount. Mig 268.';
COMMENT ON COLUMN public.sales_order_lines.gross_unit_price IS
  'Đơn giá TRƯỚC khoản giảm theo % của dòng (đi đôi với discount_pct). unit_price ≠ gross × (1 − %) thì % đã cũ. Mig 268.';
COMMENT ON COLUMN public.sales_invoice_lines.gross_unit_price IS
  'Đơn giá TRƯỚC khoản giảm theo % của dòng (đi đôi với discount_pct). unit_price ≠ gross × (1 − %) thì % đã cũ. Mig 268.';

-- 2) Đọc % / giá từ tải trọng: sai dạng thì NULL, không ném lỗi (chỉ để hiện — không được chặn lưu đơn) ------------------
CREATE OR REPLACE FUNCTION public._pct_hop_le(v text)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $fn$
DECLARE
  x numeric;
BEGIN
  IF v IS NULL OR v !~ '^\s*[0-9]{1,3}(\.[0-9]{1,10})?\s*$' THEN
    RETURN NULL;
  END IF;
  x := v::numeric;
  RETURN CASE WHEN x > 0 AND x <= 100 AND x = round(x, 2) THEN round(x, 2) END;
END;
$fn$;

CREATE OR REPLACE FUNCTION public._gia_hop_le(v text)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $fn$
BEGIN
  RETURN CASE WHEN v ~ '^\s*[0-9]{1,15}(\.[0-9]{1,10})?\s*$' THEN v::numeric END;
END;
$fn$;

-- `create_order_with_lines` chạy bằng quyền người gọi nên hai hàm trên phải gọi được khi đã đăng nhập.
REVOKE EXECUTE ON FUNCTION public._pct_hop_le(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public._gia_hop_le(text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public._pct_hop_le(text) TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public._gia_hop_le(text) TO authenticated, service_role;

-- 3) Phần mặc định của lần xuất hàng: khoá nào VẮNG thì lấy của đơn / của tờ cũ -------------------------------------
-- 3a. Giảm giá cả đơn lúc XUẤT LẦN ĐẦU. App mới gửi đủ `discount` + `discount_pct` nên thoát ngay, không tốn câu nào.
--     Giao THIẾU mà màn không nói gì về giảm giá (app cũ không hiện khoản này) → giảm theo tỉ lệ hàng xuất: trừ nguyên khoản
--     của cả đơn vào vài món thì tờ có thể về gần 0 mà người xuất không hề thấy.
CREATE OR REPLACE FUNCTION public._giam_don_xuat_mac_dinh(p_order uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $fn$
DECLARE
  v_giam numeric;
  v_don  numeric;
  v_xuat numeric;
  v_theo boolean;
  v_pct  numeric;
BEGIN
  IF (p ? 'discount' AND p ? 'discount_pct') OR p->>'reissue_of' IS NOT NULL THEN
    RETURN p;
  END IF;
  v_giam := COALESCE(public._giam_don_hien_tai(p_order), 0);
  IF v_giam <= 0 THEN
    RETURN p;
  END IF;
  IF p ? 'discount' THEN
    -- Màn đã nói số tiền: % của đơn chỉ đi theo khi đúng là số của đơn.
    v_theo := public._giam_gia_don(p, 1e15) = v_giam;
  ELSE
    SELECT COALESCE(sum(l.quantity * l.unit_price), 0) INTO v_don
      FROM sales_order_lines l WHERE l.order_id = p_order AND l.quantity > 0;
    SELECT COALESCE(sum((e.l->>'quantity')::numeric * COALESCE((e.l->>'unit_price')::numeric, 0)), 0) INTO v_xuat
      FROM jsonb_array_elements(COALESCE(p->'lines', '[]'::jsonb)) AS e(l)
     WHERE COALESCE((e.l->>'quantity')::numeric, 0) > 0;
    IF v_don > 0 AND v_xuat < v_don THEN
      v_giam := round(v_giam * v_xuat / v_don);
    END IF;
    p := p || jsonb_build_object('discount', v_giam);
    v_theo := true;
  END IF;
  IF v_theo AND NOT (p ? 'discount_pct') THEN
    SELECT so.discount_pct INTO v_pct FROM sales_orders so WHERE so.id = p_order;
    IF v_pct IS NOT NULL THEN
      p := p || jsonb_build_object('discount_pct', v_pct);
    END IF;
  END IF;
  RETURN p;
END;
$fn$;

-- 3b. % của DÒNG: dòng không mang khoá (app cũ) mà giữ nguyên đơn vị + đơn giá của dòng đơn thì theo dòng đơn.
CREATE OR REPLACE FUNCTION public._pct_dong_tu_don(p_lines jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) AS e(l) WHERE NOT (e.l ? 'discount_pct')) THEN
    RETURN p_lines;
  END IF;
  RETURN (
    SELECT COALESCE(jsonb_agg(
             CASE WHEN ord.l ? 'discount_pct' OR sol.discount_pct IS NULL THEN ord.l
                  ELSE ord.l || jsonb_build_object('discount_pct', sol.discount_pct, 'gross_unit_price', sol.gross_unit_price)
             END ORDER BY ord.i), '[]'::jsonb)
      FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS ord(l, i)
      LEFT JOIN sales_order_lines sol
             ON sol.id = NULLIF(ord.l->>'order_line_id', '')::uuid
            AND sol.unit_name = ord.l->>'unit_name'
            AND sol.unit_price = COALESCE((ord.l->>'unit_price')::numeric, 0));
END;
$fn$;

-- 3c. Sửa HĐ: % giảm cả đơn của tờ cũ đi cùng khi số tiền giảm không đổi (vắng khoá `discount` thì mig 213 đã điền số cũ).
CREATE OR REPLACE FUNCTION public._pct_giam_to_cu(p_invoice_id uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $fn$
DECLARE
  v_pct  numeric;
  v_giam numeric;
BEGIN
  IF p ? 'discount_pct' THEN
    RETURN p;
  END IF;
  SELECT si.discount_pct,
         round(COALESCE((SELECT sum(sil.line_total) FROM sales_invoice_lines sil WHERE sil.invoice_id = si.id), 0)
               - COALESCE(si.subtotal, 0))
    INTO v_pct, v_giam
    FROM sales_invoices si WHERE si.id = p_invoice_id;
  IF v_pct IS NOT NULL AND v_giam > 0 AND public._giam_gia_don(p, 1e15) = v_giam THEN
    p := p || jsonb_build_object('discount_pct', v_pct);
  END IF;
  RETURN p;
END;
$fn$;

-- Hàm nội bộ: chỉ `post_invoice` / `reissue_invoice` (SECURITY DEFINER) gọi — luật mig 166.
REVOKE EXECUTE ON FUNCTION public._giam_don_xuat_mac_dinh(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._pct_dong_tu_don(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._pct_giam_to_cu(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- 4) create_order_with_lines: ghi % của đơn + % và giá trước giảm của từng dòng ------------------------------------
DO $va1$
DECLARE
  v_def text := pg_get_functiondef('public.create_order_with_lines(jsonb)'::regprocedure);
  re1   text := '(notes,\s*status,\s*approval_reason)(\s*\)\s*VALUES)';
  re2   text := '(NULLIF\(o->>''approval_reason'',\s*''''\))(\s*\)\s*RETURNING\s+id,\s*sales_orders\.order_code)';
  re3   text := '(conversion_factor,\s*note,\s*vat_rate\s*/\*\s*\(mig 183\)\s*\*/)(\s*\)\s*SELECT)';
  re4   text := '(public\._thue_hop_le\(l->>''vat_rate''\))(\s*FROM\s+jsonb_array_elements\(p->''lines''\)\s+AS\s+l;)';
  n1 int; n2 int; n3 int; n4 int;
BEGIN
  IF position('(mig 268)' IN v_def) > 0 THEN
    RAISE NOTICE '--- 268: create_order_with_lines đã nhận %% chiết khấu, bỏ qua ---';
    RETURN;
  END IF;
  n1 := (SELECT count(*) FROM regexp_matches(v_def, re1, 'g'));
  n2 := (SELECT count(*) FROM regexp_matches(v_def, re2, 'g'));
  n3 := (SELECT count(*) FROM regexp_matches(v_def, re3, 'g'));
  n4 := (SELECT count(*) FROM regexp_matches(v_def, re4, 'g'));
  IF n1 <> 1 OR n2 <> 1 OR n3 <> 1 OR n4 <> 1 THEN
    RAISE EXCEPTION '268: create_order_with_lines bản đang chạy khác dự kiến (chỗ vá %/%/%/% — cần 1/1/1/1; có \r: %), không vá.',
      n1, n2, n3, n4, position(E'\r' IN v_def) > 0 USING ERRCODE = 'P0001';
  END IF;
  v_def := regexp_replace(v_def, re1, '\1, discount_pct /* (mig 268) */\2');
  v_def := regexp_replace(v_def, re2, '\1,
        public._pct_hop_le(o->>''discount_pct'')\2');
  v_def := regexp_replace(v_def, re3, '\1, discount_pct, gross_unit_price /* (mig 268) */\2');
  v_def := regexp_replace(v_def, re4, '\1,
         public._pct_hop_le(l->>''discount_pct''),
         CASE WHEN public._pct_hop_le(l->>''discount_pct'') IS NOT NULL THEN public._gia_hop_le(l->>''gross_unit_price'') END\2');
  EXECUTE v_def;
END;
$va1$;

-- 5) post_invoice: mặc định giảm giá của đơn khi vắng khoá + ghi % xuống hoá đơn ------------------------------------
DO $va2$
DECLARE
  v_def text := pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure);
  re1   text := '(v_date\s*:=\s*COALESCE\(\(p->>''invoice_date''\)::date)';
  re2   text := '(is_exchange,\s*sort_order,\s*note)(\s*\)\s*SELECT)';
  re3   text := '(NULLIF\(l->>''note'',\s*''''\))(\s*FROM\s+jsonb_array_elements\(v_lines\)\s+WITH\s+ORDINALITY)';
  re4   text := '(UPDATE\s+sales_invoices\s+SET\s+)(subtotal\s*=\s*round\(v_sub_raw\s*-\s*public\._giam_gia_don\(p,\s*v_sub_raw\)\))';
  n1 int; n2 int; n3 int; n4 int;
BEGIN
  IF position('(mig 268)' IN v_def) > 0 THEN
    RAISE NOTICE '--- 268: post_invoice đã nhận %% chiết khấu, bỏ qua ---';
    RETURN;
  END IF;
  n1 := (SELECT count(*) FROM regexp_matches(v_def, re1, 'g'));
  n2 := (SELECT count(*) FROM regexp_matches(v_def, re2, 'g'));
  n3 := (SELECT count(*) FROM regexp_matches(v_def, re3, 'g'));
  n4 := (SELECT count(*) FROM regexp_matches(v_def, re4, 'g'));
  IF n1 <> 1 OR n2 <> 1 OR n3 <> 1 OR n4 <> 1 THEN
    RAISE EXCEPTION '268: post_invoice bản đang chạy khác dự kiến (chỗ vá %/%/%/% — cần 1/1/1/1; có \r: %), không vá.',
      n1, n2, n3, n4, position(E'\r' IN v_def) > 0 USING ERRCODE = 'P0001';
  END IF;
  v_def := regexp_replace(v_def, re1, '-- (mig 268) Vắng khoá giảm giá cả đơn → lấy của ĐƠN (trước đây hiểu là không giảm); % của dòng theo dòng đơn.
  p := public._giam_don_xuat_mac_dinh(v_order, p);
  v_lines := public._pct_dong_tu_don(v_lines);
  \1');
  v_def := regexp_replace(v_def, re2, '\1, discount_pct, gross_unit_price\2');
  v_def := regexp_replace(v_def, re3, '\1,
    -- (mig 268) % đã gõ + đơn giá trước khoản giảm ấy — chỉ để hiện trên tờ in.
    public._pct_hop_le(l->>''discount_pct''),
    CASE WHEN public._pct_hop_le(l->>''discount_pct'') IS NOT NULL THEN public._gia_hop_le(l->>''gross_unit_price'') END\2');
  v_def := regexp_replace(v_def, re4, '\1discount_pct = CASE WHEN public._giam_gia_don(p, v_sub_raw) > 0 THEN public._pct_hop_le(p->>''discount_pct'') END, -- (mig 268)
      \2');
  EXECUTE v_def;
END;
$va2$;

-- 6) reissue_invoice đi qua _mac_dinh_lap_lai: % của tờ cũ đi cùng số tiền của nó --------------------------------------
DO $va3$
DECLARE
  v_def text := pg_get_functiondef('public._mac_dinh_lap_lai(uuid, jsonb)'::regprocedure);
  re1   text := '(RETURN\s+v_out;)';
  n1 int;
BEGIN
  IF position('(mig 268)' IN v_def) > 0 THEN
    RAISE NOTICE '--- 268: _mac_dinh_lap_lai đã giữ %% của tờ cũ, bỏ qua ---';
    RETURN;
  END IF;
  n1 := (SELECT count(*) FROM regexp_matches(v_def, re1, 'g'));
  IF n1 <> 1 THEN
    RAISE EXCEPTION '268: _mac_dinh_lap_lai bản đang chạy khác dự kiến (chỗ vá % — cần 1; có \r: %), không vá.',
      n1, position(E'\r' IN v_def) > 0 USING ERRCODE = 'P0001';
  END IF;
  EXECUTE regexp_replace(v_def, re1, 'v_out := public._pct_giam_to_cu(p_invoice_id, v_out); -- (mig 268)
  \1');
END;
$va3$;

-- 7) View `i.*` chốt cột lúc tạo (mig 257): bảng hoá đơn thêm cột thì dựng lại trong cùng tệp ---------------------------
DROP VIEW IF EXISTS public.v_hoa_don_con_lai;
CREATE VIEW public.v_hoa_don_con_lai WITH (security_invoker = true) AS
SELECT i.*,
       i.total - COALESCE((
         SELECT sum(GREATEST(0, COALESCE(r.credit_note_amount, 0)))
           FROM public.returns r
          WHERE r.invoice_id = i.id
            AND ((r.credit_with_invoice IS TRUE AND r.status IN ('submitted', 'completed'))
                 OR (r.credit_with_invoice IS NOT TRUE AND r.status = 'completed'))
       ), 0) AS con_lai
  FROM public.sales_invoices i;
COMMENT ON VIEW public.v_hoa_don_con_lai IS
  'Hoá đơn + con_lai (total − hàng trả đã trừ, luật creditCounted). security_invoker: RLS của người gọi. Mig 257, dựng lại ở mig 268.';
REVOKE ALL ON public.v_hoa_don_con_lai FROM PUBLIC, anon;
GRANT SELECT ON public.v_hoa_don_con_lai TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Tóm tắt: bốn dòng đều phải là ĐÚNG.
SELECT hang_muc, ket_qua FROM (
  SELECT 1 AS thu_tu, 'Cột nhớ % (4 bảng) + giá trước giảm (2 bảng dòng)' AS hang_muc,
         CASE WHEN (SELECT count(*) FROM information_schema.columns
                     WHERE table_schema = 'public'
                       AND ((column_name = 'discount_pct'
                             AND table_name IN ('sales_orders', 'sales_order_lines', 'sales_invoices', 'sales_invoice_lines'))
                         OR (column_name = 'gross_unit_price' AND table_name IN ('sales_order_lines', 'sales_invoice_lines')))) = 6
              THEN 'ĐÚNG' ELSE 'SAI' END AS ket_qua
  UNION ALL
  SELECT 2, 'Tạo đơn / Xuất hàng / Sửa HĐ ghi %',
         CASE WHEN position('(mig 268)' IN pg_get_functiondef('public.create_order_with_lines(jsonb)'::regprocedure)) > 0
               AND position('(mig 268)' IN pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) > 0
               AND position('(mig 268)' IN pg_get_functiondef('public._mac_dinh_lap_lai(uuid, jsonb)'::regprocedure)) > 0
              THEN 'ĐÚNG' ELSE 'SAI' END
  UNION ALL
  SELECT 3, 'Hàm nội bộ không gọi thẳng được từ trình duyệt',
         CASE WHEN NOT has_function_privilege('authenticated', 'public._giam_don_xuat_mac_dinh(uuid, jsonb)', 'EXECUTE')
               AND NOT has_function_privilege('authenticated', 'public._pct_dong_tu_don(jsonb)', 'EXECUTE')
               AND NOT has_function_privilege('authenticated', 'public._pct_giam_to_cu(uuid, jsonb)', 'EXECUTE')
              THEN 'ĐÚNG' ELSE 'SAI' END
  UNION ALL
  SELECT 4, 'View hoá đơn + tiền còn lại dựng lại, vẫn theo quyền người xem',
         CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                            WHERE table_schema = 'public' AND table_name = 'v_hoa_don_con_lai' AND column_name = 'discount_pct')
               AND EXISTS (SELECT 1 FROM pg_class c
                            WHERE c.oid = 'public.v_hoa_don_con_lai'::regclass AND 'security_invoker=true' = ANY (c.reloptions))
              THEN 'ĐÚNG' ELSE 'SAI' END
) t ORDER BY thu_tu;
