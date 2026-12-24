-- ====================================================================
-- 269 — NHÂN VIÊN CHỈ XEM BẬC KPI / THƯỞNG SỐ ĐƠN CỦA CHÍNH MÌNH
--
-- VÌ SAO — chủ nhà 24/12/2026, hỏi nhân viên bán hàng có được xem bậc KPI của người khác không: "không xem được"; cùng ngày: "sửa nốt".
--   Hai bảng salary_kpi_tiers + salary_order_count_bonus_configs (mig 043) cho MỌI người trong NPP đọc cả bảng: chính sách
--   đọc chỉ lọc theo NPP. Màn cấu hình lương đã chặn NVBH, nhưng gọi thẳng API thì đọc được mức thưởng của từng người.
--   Bảng thứ ba cùng tệp (monthly_activity_bonuses) đã đúng luật từ đầu.
--
-- LÀM GÌ
--   Đọc = chủ / quản lý / kế toán đọc cả NPP; người khác chỉ dòng của chính mình (như monthly_activity_bonuses).
--   Ghi giữ nguyên (chủ / kế toán). Bảng lương tính bằng compute_payroll_run (SECURITY DEFINER) nên không đổi.
--   Hàm quyền bọc trong (SELECT …) — luật mig 250. Chạy lại vô hại.
-- ====================================================================

DROP POLICY IF EXISTS org_iso_kpi_select ON public.salary_kpi_tiers;
CREATE POLICY org_iso_kpi_select ON public.salary_kpi_tiers
  FOR SELECT TO authenticated
  USING (
    org_id = (SELECT public.user_org_id())
    AND (
      user_id = (SELECT auth.uid())
      OR (SELECT public.user_role()) IN ('owner', 'manager', 'accountant')
    )
  );

DROP POLICY IF EXISTS org_iso_ocbc_select ON public.salary_order_count_bonus_configs;
CREATE POLICY org_iso_ocbc_select ON public.salary_order_count_bonus_configs
  FOR SELECT TO authenticated
  USING (
    org_id = (SELECT public.user_org_id())
    AND (
      user_id = (SELECT auth.uid())
      OR (SELECT public.user_role()) IN ('owner', 'manager', 'accountant')
    )
  );

NOTIFY pgrst, 'reload schema';

SELECT 'Nhân viên chỉ xem bậc KPI / thưởng số đơn của mình (mig 269)' AS hang_muc,
       (SELECT count(*) FROM pg_policies
         WHERE schemaname = 'public' AND policyname IN ('org_iso_kpi_select', 'org_iso_ocbc_select')
           AND qual LIKE '%auth.uid()%') AS chinh_sach_da_va_can_2;
