-- ====================================================================
-- GIÁ VỐN BÌNH QUÂN TRÊN PHẦN CÓ GIÁ — bao_cao_so_ban trả thêm `sl_gia` (SL phần có giá vốn) cho từng mặt hàng
--
-- VÌ SAO — chủ nhà 10/12/2026 (gửi Excel Báo cáo › Bán hàng › Lợi nhuận tháng 11): "Kiểm tra lại Báo cáo > Bán hàng> Mối
--   quan tâm: Lợi nhuận, cảm giác tính sai bét, hôm lại rất nhiều, hôm lỗ."
--   Excel: doanh thu thuần 3,46 tỷ, giá vốn 1,86 tỷ, biên 46%; biên từng ngày từ −428% (07/11) tới 90% (24/11); cộng theo tuần
--   vẫn 31% → 30% → 60% → 53% — tuần 16–28/11 mất gần nửa giá vốn (đúng đợt phiếu nhập nháp 20/11 mà 28/11 mới hoàn thành).
--   · Bán vượt tồn (cờ "Cho phép bán vượt tồn kho", mig 222): phần không lấy được lô nào nằm trên phiếu xuất với
--     `batch_id` NULL và `unit_cost` giữ MẶC ĐỊNH 0 (`post_stock_export`, mig 138 — dòng phiếu nháp chèn không có giá). Phiếu
--     nhập hoàn thành sau không ghi lại giá cho các dòng ấy. Giá vốn của chúng CHƯA TỪNG ĐƯỢC GHI — không phải "giá 0".
--   · Giá vốn bình quân của kỳ (`gv`: Σ tiền / Σ SL mọi dòng xuất bán) cộng SL các dòng ấy vào MẪU với giá 0 → bình quân của
--     mặt hàng tụt đúng bằng phần bán vượt tồn; lợi nhuận của Báo cáo tổng hợp / Nhân viên / Bán hàng phồng mà không mã nào
--     bị báo "chưa có giá vốn" (chỉ mã có bình quân 0 mới bị báo).
--
-- LÀM GÌ
--   bao_cao_so_ban: thân y hệt mig 256, phần `gv` thêm `sl_gia` = Σ SL cơ sở của các dòng KHÔNG phải "bán vượt tồn chưa có
--   giá" (`batch_id IS NULL AND COALESCE(unit_cost, 0) = 0`). App lấy bình quân = tiền / sl_gia (`tuMotLuot`); đường đọc từng
--   bảng cùng luật (`dongXuatChuaCoGia`, src/lib/analytics/sales.ts). Dòng lấy từ lô giá 0 (có lô) vẫn tính — đó là giá đã ghi.
--   `sl`, `tien` và mọi phần khác (hd, dong_hd, tra, dong_tra, gv_tra) GIỮ NGUYÊN từng dòng — giá vốn xuất cả kỳ (màn Tài chính)
--   không đổi. Mặt hàng chỉ có dòng chưa giá: `sl_gia` = 0 (không NULL — NULL thì app tưởng sổ chưa chạy 265, lùi về Σ SL).
--   Vẫn STABLE SECURITY INVOKER (RLS tự lọc), `SET jit = off` (luật mig 256).
-- ====================================================================

CREATE OR REPLACE FUNCTION public.bao_cao_so_ban(p_tu date, p_den date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public SET jit = off AS $fn$
  WITH
  hd AS (
    SELECT i.id, i.invoice_code, i.invoice_date, i.order_id, i.status, i.total, i.subtotal, i.vat,
           i.customer_id, i.sales_user_id, i.posted_by, i.payment_terms
      FROM sales_invoices i
     WHERE i.org_id = (SELECT public.user_org_id())
       AND i.status = 'posted'
       AND i.invoice_date BETWEEN p_tu AND p_den
  ),
  tra AS (
    -- Như fetchReturnsRowsDu (mig 192): theo ngày trừ doanh số, không lọc trạng thái.
    SELECT r.id, r.status, r.customer_id, r.invoice_id, r.credit_note_amount, r.created_at,
           r.revenue_date, r.sales_user_id, r.reason, r.credit_with_invoice,
           -- Số phiếu TH- (mig 193): sổ chưa chạy 193 thì chỉ mất số, không vỡ hàm.
           to_jsonb(r) ->> 'return_code' AS ma
      FROM returns r
     WHERE r.org_id = (SELECT public.user_org_id())
       AND r.revenue_date BETWEEN p_tu AND p_den
  ),
  xuat AS (
    SELECT e.id
      FROM stock_entries e
     WHERE e.org_id = (SELECT public.user_org_id())
       AND e.status = 'posted'
       AND e.type = 'export'
       AND e.posted_at >= (p_tu::text || 'T00:00:00+07:00')::timestamptz
       AND e.posted_at <= (p_den::text || 'T23:59:59.999+07:00')::timestamptz
       -- (mig 228) Chỉ phiếu xuất của hàng THẬT SỰ BÁN: bỏ phiếu đảo của phiếu trả đã huỷ và phiếu xuất của HĐ đã huỷ.
       AND COALESCE(e.notes, '') NOT LIKE 'Đảo phiếu trả %'
       AND NOT EXISTS (SELECT 1 FROM sales_invoices si
                        WHERE si.stock_entry_id = e.id AND si.status = 'cancelled')
  ),
  gv AS (
    -- Như soLuongCoSoDongKho / giaTriDongKho: SL cơ sở ưu tiên qty_in_base_uom.
    SELECT l.product_id,
           sum(CASE WHEN l.qty_in_base_uom IS NOT NULL THEN abs(l.qty_in_base_uom)
                    ELSE abs(COALESCE(l.quantity, 0)) * CASE WHEN l.conversion_factor_snapshot > 0 THEN l.conversion_factor_snapshot ELSE 1 END
               END) AS sl,
           sum((CASE WHEN l.qty_in_base_uom IS NOT NULL THEN abs(l.qty_in_base_uom)
                     ELSE abs(COALESCE(l.quantity, 0)) * CASE WHEN l.conversion_factor_snapshot > 0 THEN l.conversion_factor_snapshot ELSE 1 END
                END) * COALESCE(l.unit_cost, 0)) AS tien,
           -- (mig 265) SL phần CÓ giá vốn: bỏ dòng bán vượt tồn không lấy được lô nào (như dongXuatChuaCoGia). COALESCE: mặt
           -- hàng chỉ có dòng chưa giá ra 0, không NULL.
           COALESCE(sum(CASE WHEN l.qty_in_base_uom IS NOT NULL THEN abs(l.qty_in_base_uom)
                             ELSE abs(COALESCE(l.quantity, 0)) * CASE WHEN l.conversion_factor_snapshot > 0 THEN l.conversion_factor_snapshot ELSE 1 END
                        END) FILTER (WHERE NOT (l.batch_id IS NULL AND COALESCE(l.unit_cost, 0) = 0)), 0) AS sl_gia
      FROM stock_entry_lines l
      JOIN xuat x ON x.id = l.entry_id
     GROUP BY l.product_id
  ),
  gv_tra AS (
    -- Như fetchReturnCosts: phiếu nhập "Nhập lại từ phiếu trả <id>" đã ghi sổ.
    SELECT t.id AS return_id, l.product_id,
           sum(abs(COALESCE(l.qty_in_base_uom, COALESCE(l.quantity, 0) * COALESCE(NULLIF(l.conversion_factor_snapshot, 0), 1)))
               * COALESCE(l.unit_cost, 0)) AS tien
      FROM tra t
      JOIN stock_entries e ON e.type = 'import' AND e.status = 'posted'
                          AND e.notes = 'Nhập lại từ phiếu trả ' || t.id::text
      JOIN stock_entry_lines l ON l.entry_id = e.id
     GROUP BY t.id, l.product_id
  )
  SELECT jsonb_build_object(
    'hd', COALESCE((SELECT jsonb_agg(to_jsonb(h)) FROM hd h), '[]'::jsonb),
    'dong_hd', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', l.id, 'invoice_id', l.invoice_id, 'product_id', l.product_id, 'unit_name', l.unit_name,
               'conversion_factor', l.conversion_factor, 'quantity', l.quantity, 'unit_price', l.unit_price,
               'line_total', l.line_total, 'is_exchange', l.is_exchange,
               'line_discount', l.line_discount, 'order_line_id', l.order_line_id) ORDER BY l.id)
        FROM sales_invoice_lines l JOIN hd h ON h.id = l.invoice_id), '[]'::jsonb),
    'tra', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM tra t), '[]'::jsonb),
    'dong_tra', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'return_id', l.return_id, 'product_id', l.product_id, 'unit_name', l.unit_name,
               'quantity', l.quantity, 'line_total', l.line_total,
               'unit_price', l.unit_price) ORDER BY l.id)
        FROM return_lines l JOIN tra t ON t.id = l.return_id
       WHERE l.is_exchange = false), '[]'::jsonb),
    'gv', COALESCE((SELECT jsonb_agg(jsonb_build_object('product_id', g.product_id, 'sl', g.sl, 'tien', g.tien, 'sl_gia', g.sl_gia)) FROM gv g), '[]'::jsonb),
    'gv_tra', COALESCE((SELECT jsonb_agg(jsonb_build_object('return_id', g.return_id, 'product_id', g.product_id, 'tien', g.tien)) FROM gv_tra g), '[]'::jsonb)
  )
$fn$;
REVOKE ALL ON FUNCTION public.bao_cao_so_ban(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bao_cao_so_ban(date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Tóm tắt — chỉ đọc. Mong đợi: bao_cao_so_ban có sl_gia, jit=off, SECURITY INVOKER; kèm số dòng xuất bán vượt tồn chưa có giá
-- của 30 ngày gần nhất (phần trước đây kéo giá vốn bình quân xuống).
-- ---------------------------------------------------------------------
SELECT p.oid::regprocedure::text AS ham,
       CASE WHEN position('''sl_gia''' IN pg_get_functiondef(p.oid)) > 0 THEN 'có sl_gia' ELSE 'THIẾU sl_gia' END AS sl_gia,
       CASE WHEN 'jit=off' = ANY (coalesce(p.proconfig, '{}')) THEN 'jit=off' ELSE 'CHƯA tắt JIT' END AS jit,
       CASE WHEN p.prosecdef THEN 'SECURITY DEFINER (SAI)' ELSE 'SECURITY INVOKER' END AS quyen,
       (SELECT count(*)
          FROM stock_entry_lines l
          JOIN stock_entries e ON e.id = l.entry_id
         WHERE e.type = 'export' AND e.status = 'posted' AND e.posted_at >= now() - interval '30 days'
           AND l.batch_id IS NULL AND COALESCE(l.unit_cost, 0) = 0) AS dong_ban_vuot_ton_chua_gia_30_ngay
  FROM pg_proc p
 WHERE p.oid = 'public.bao_cao_so_ban(date, date)'::regprocedure;
