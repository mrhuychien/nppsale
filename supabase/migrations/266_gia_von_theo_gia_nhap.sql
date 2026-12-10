-- ====================================================================
-- GIÁ VỐN = GIÁ NHẬP — hàm `_gia_nhap_don_vi` + `finance_pnl` (Lãi lỗ /reports/finance/pnl, Báo cáo tổng hợp › Tài chính)
--
-- VÌ SAO — chủ nhà 10/12/2026 (sau mig 265 — giá vốn bình quân phiếu xuất trên phần có giá): "Lợi nhuận ko cần phức tạp vậy,
--   lấy luôn giá bán - giá nhập (trường giá nhập trong sản phẩm hoặc giá trong phiếu nhập gần nhất (nếu có))". Hỏi lại, chủ
--   nhà chốt: MỌI màn có lợi nhuận (cả hàm máy chủ) cùng MỘT luật; giá phiếu nhập gần nhất TRƯỚC, không có mới lấy "Giá vốn"
--   của sản phẩm.
--   Cách cũ lấy giá vốn từ PHIẾU XUẤT KHO theo ngày ghi sổ phiếu: Sửa HĐ / HĐ lùi ngày dời giá vốn sang hôm khác, dòng bán vượt
--   tồn mang giá 0 (chưa từng ghi), phiếu nhập hoàn thành muộn không ghi lại giá — "hôm lại rất nhiều, hôm lỗ".
--
-- LÀM GÌ
--   1. `_gia_nhap_don_vi(mặt hàng, đơn vị, hệ số dòng)` — giá nhập MỘT đơn vị, đúng luật `giaNhapDonVi`
--      (src/lib/purchasing/bang-gia-nhap.ts) mà mọi màn lợi nhuận của app dùng:
--        1) bảng giá nhập (mig 234 — phiếu nhập hoàn thành gần nhất tự ghi) có giá của ĐÚNG đơn vị → giá ấy;
--        2) có giá đơn vị cơ sở → × hệ số;
--        3) có giá một đơn vị khác (xếp theo tên đơn vị, gặp trước) → giá × hệ số / hệ số đơn vị ấy (NHÂN TRƯỚC rồi chia);
--        4) "Giá vốn" của sản phẩm (`cost_price`, mỗi đơn vị cơ sở) × hệ số; không có → 0.
--      Chỉ giá > 0; làm tròn tới đồng ở mỗi bước. Hệ số = số CHỤP trên dòng hoá đơn (> 0), không có thì tra danh mục (đơn vị
--      cơ sở = 1, đơn vị lạ = 1). Đơn vị trống = đơn vị cơ sở. SECURITY INVOKER: vai không đọc được bảng giá nhập (RLS mig 234 —
--      chỉ chủ / quản lý / kế toán / thủ kho) thì về "Giá vốn" của sản phẩm, như app.
--   2. `finance_pnl`: giá vốn = Σ SL dòng hoá đơn đã ghi sổ (ngày HĐ trong kỳ, bỏ hàng đổi) × giá nhập − `returns_cogs`;
--      `returns_cogs` = Σ SL dòng phiếu trả có ngày trừ doanh số trong kỳ (bỏ hàng đổi) × giá nhập — cùng tập phiếu với
--      `returns_value`. Không đọc phiếu kho nữa. Cột trả về, doanh thu, chi phí GIỮ NGUYÊN (mig 228). STABLE, jit = off (mig 256).
--   ⚠ Dùng GIÁ NHẬP HIỆN TẠI: giá nhập đổi thì lãi lỗ các kỳ đã qua đổi theo (chủ nhà đã biết).
--   ⚠ `bao_cao_so_ban` KHÔNG đổi: vẫn trả `gv` / `gv_tra` cho bản app đang chạy ở production; bản app mới không đọc hai phần ấy.
--   Mig 265 không còn cần (bản app mới không đọc giá vốn phiếu xuất) — đã chạy cũng không sao.
-- ====================================================================

CREATE OR REPLACE FUNCTION public._gia_nhap_don_vi(p_product_id uuid, p_unit text, p_he_so numeric DEFAULT NULL)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $fn$
DECLARE
  v_co_so text;
  v_gia_mac_dinh numeric;
  v_don_vi text;
  v_he_so numeric;
  v_gia numeric;
  v_he_so_kia numeric;
BEGIN
  SELECT p.base_unit, p.cost_price INTO v_co_so, v_gia_mac_dinh FROM products p WHERE p.id = p_product_id;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  v_don_vi := COALESCE(NULLIF(p_unit, ''), v_co_so);

  -- 1) Giá của ĐÚNG đơn vị (thùng có giá thùng riêng thì không lấy giá hộp × hệ số).
  SELECT g.price INTO v_gia
    FROM purchase_price_lists g
   WHERE g.product_id = p_product_id AND g.unit_name = v_don_vi AND g.price > 0
   ORDER BY g.id
   LIMIT 1;
  IF FOUND THEN
    RETURN round(v_gia);
  END IF;

  -- Hệ số: số chụp trên dòng > 0, không có thì danh mục.
  IF p_he_so > 0 THEN
    v_he_so := p_he_so;
  ELSIF v_don_vi = v_co_so THEN
    v_he_so := 1;
  ELSE
    SELECT u.conversion INTO v_he_so FROM product_units u WHERE u.product_id = p_product_id AND u.unit_name = v_don_vi LIMIT 1;
    IF NOT FOUND OR NOT (v_he_so > 0) THEN
      v_he_so := 1;
    END IF;
  END IF;

  -- 2) Giá đơn vị cơ sở × hệ số.
  SELECT g.price INTO v_gia
    FROM purchase_price_lists g
   WHERE g.product_id = p_product_id AND g.unit_name = v_co_so AND g.price > 0
   ORDER BY g.id
   LIMIT 1;
  IF FOUND THEN
    RETURN round(v_gia * v_he_so);
  END IF;

  -- 3) Giá một đơn vị khác có hệ số (gặp trước theo tên đơn vị — app đọc bảng giá theo cùng thứ tự) — nhân trước rồi chia.
  SELECT g.price, u.conversion INTO v_gia, v_he_so_kia
    FROM purchase_price_lists g
    JOIN product_units u ON u.product_id = g.product_id AND u.unit_name = g.unit_name
   WHERE g.product_id = p_product_id AND g.price > 0 AND u.conversion > 0
   ORDER BY g.unit_name, g.id
   LIMIT 1;
  IF FOUND THEN
    RETURN round(v_gia * v_he_so / v_he_so_kia);
  END IF;

  -- 4) "Giá vốn" của sản phẩm (mỗi đơn vị cơ sở) × hệ số.
  IF v_gia_mac_dinh > 0 THEN
    RETURN round(v_gia_mac_dinh * v_he_so);
  END IF;
  RETURN 0;
END;
$fn$;
REVOKE ALL ON FUNCTION public._gia_nhap_don_vi(uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._gia_nhap_don_vi(uuid, text, numeric) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finance_pnl(p_from date, p_to date)
RETURNS TABLE (
  revenue        numeric,
  order_count    bigint,
  cogs           numeric,
  exp_cogs       numeric,
  exp_operating  numeric,
  exp_hr         numeric,
  exp_financial  numeric,
  exp_tax        numeric,
  exp_other      numeric,
  total_expenses numeric,
  revenue_gross  numeric,
  returns_value  numeric,
  returns_cogs   numeric
)
LANGUAGE sql
STABLE
SET search_path = public
SET jit = off
AS $fn$
  WITH
  rev AS (
    SELECT COALESCE(SUM(COALESCE(total, 0)), 0) AS revenue,
           COUNT(DISTINCT order_id) AS order_count
    FROM sales_invoices
    WHERE org_id = (SELECT public.user_org_id())
      AND public.is_revenue_invoice_status(status)
      AND invoice_date >= p_from
      AND invoice_date <= p_to
  ),
  tra AS (
    -- (mig 192) Hàng trả theo ngày trừ doanh số — cùng luật với công nợ.
    SELECT COALESCE(SUM(COALESCE(credit_note_amount, 0)), 0) AS value
    FROM returns
    WHERE org_id = (SELECT public.user_org_id())
      AND revenue_date >= p_from
      AND revenue_date <= p_to
  ),
  ban AS (
    -- (mig 266) Dòng hoá đơn đã ghi sổ của kỳ, bỏ hàng đổi — gộp theo (mặt hàng, đơn vị, hệ số chụp) rồi mới tra giá một lần.
    SELECT l.product_id, l.unit_name, l.conversion_factor, SUM(COALESCE(l.quantity, 0)) AS sl
    FROM sales_invoice_lines l
    JOIN sales_invoices i ON i.id = l.invoice_id
    WHERE i.org_id = (SELECT public.user_org_id())
      AND public.is_revenue_invoice_status(i.status)
      AND i.invoice_date >= p_from
      AND i.invoice_date <= p_to
      AND NOT COALESCE(l.is_exchange, false)
    GROUP BY l.product_id, l.unit_name, l.conversion_factor
  ),
  tra_dong AS (
    -- (mig 266) Dòng phiếu trả cùng tập phiếu với `tra`, bỏ hàng đổi; dòng trả không chụp hệ số → tra danh mục.
    SELECT l.product_id, l.unit_name, SUM(COALESCE(l.quantity, 0)) AS sl
    FROM return_lines l
    JOIN returns r ON r.id = l.return_id
    WHERE r.org_id = (SELECT public.user_org_id())
      AND r.revenue_date >= p_from
      AND r.revenue_date <= p_to
      AND NOT COALESCE(l.is_exchange, false)
    GROUP BY l.product_id, l.unit_name
  ),
  cogs AS (
    SELECT COALESCE(SUM(b.sl * public._gia_nhap_don_vi(b.product_id, b.unit_name, b.conversion_factor)), 0) AS cogs
    FROM ban b
  ),
  tra_von AS (
    SELECT COALESCE(SUM(t.sl * public._gia_nhap_don_vi(t.product_id, t.unit_name, NULL)), 0) AS cogs
    FROM tra_dong t
  ),
  exp AS (
    -- Danh mục không có bucket thì rơi vào 'other', giống mã cũ.
    SELECT
      COALESCE(ec.bucket, 'other') AS bucket,
      SUM(COALESCE(x.amount, 0))   AS amt
    FROM expenses x
    LEFT JOIN expense_categories ec ON ec.id = x.category_id
    WHERE x.org_id = (SELECT public.user_org_id())
      AND x.expense_date >= p_from
      AND x.expense_date <= p_to
    GROUP BY COALESCE(ec.bucket, 'other')
  )
  SELECT
    rev.revenue - tra.value,
    rev.order_count,
    cogs.cogs - tra_von.cogs,
    COALESCE((SELECT amt FROM exp WHERE bucket = 'cogs'), 0),
    COALESCE((SELECT amt FROM exp WHERE bucket = 'operating'), 0),
    COALESCE((SELECT amt FROM exp WHERE bucket = 'hr'), 0),
    COALESCE((SELECT amt FROM exp WHERE bucket = 'financial'), 0),
    COALESCE((SELECT amt FROM exp WHERE bucket = 'tax'), 0),
    COALESCE((SELECT amt FROM exp WHERE bucket = 'other'), 0),
    COALESCE((SELECT SUM(amt) FROM exp), 0),
    rev.revenue,
    tra.value,
    tra_von.cogs
  FROM rev, tra, cogs, tra_von;
$fn$;
-- Như bao_cao_so_ban (mig 256): chỉ người đăng nhập. anon vốn không đọc được gì (user_org_id() rỗng), nay gọi là lỗi quyền
-- `_gia_nhap_don_vi` thay vì một dòng số 0 — thu luôn quyền gọi cho gọn.
REVOKE ALL ON FUNCTION public.finance_pnl(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_pnl(date, date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Tóm tắt — chỉ đọc. Mong đợi: hai hàm có, finance_pnl gọi _gia_nhap_don_vi + jit=off; kèm số mã hàng bán 30 ngày gần nhất mà
-- CHƯA có giá nhập (không bảng giá nhập, không "Giá vốn" ở sản phẩm) — lợi nhuận đang tính giá vốn 0 cho các mã ấy.
-- ---------------------------------------------------------------------
SELECT (SELECT CASE WHEN to_regprocedure('public._gia_nhap_don_vi(uuid, text, numeric)') IS NOT NULL THEN 'có' ELSE 'THIẾU' END)
         AS gia_nhap_don_vi,
       (SELECT CASE WHEN position('_gia_nhap_don_vi' IN pg_get_functiondef(p.oid)) > 0 THEN 'giá vốn = giá nhập' ELSE 'CHƯA đổi' END
          || CASE WHEN 'jit=off' = ANY (coalesce(p.proconfig, '{}')) THEN ', jit=off' ELSE ', CHƯA tắt JIT' END
          FROM pg_proc p WHERE p.oid = 'public.finance_pnl(date, date)'::regprocedure) AS finance_pnl,
       (SELECT count(DISTINCT b.product_id)
          FROM (SELECT DISTINCT l.product_id, l.unit_name, l.conversion_factor
                  FROM sales_invoice_lines l
                  JOIN sales_invoices i ON i.id = l.invoice_id
                 WHERE i.status = 'posted' AND i.invoice_date >= current_date - 30
                   AND NOT COALESCE(l.is_exchange, false)) b
         WHERE public._gia_nhap_don_vi(b.product_id, b.unit_name, b.conversion_factor) = 0) AS ma_ban_30_ngay_chua_co_gia_nhap;
