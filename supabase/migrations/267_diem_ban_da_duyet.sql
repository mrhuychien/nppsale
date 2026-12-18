-- ====================================================================
-- 267 — ĐIỂM BÁN CẦN CẬP NHẬT: TAB "ĐÃ DUYỆT" (và "Chờ duyệt" cho cả nhân viên)
--
-- VÌ SAO — chủ nhà 18/12/2026: "Thêm chức năng: Trong Bán hàng> Điểm bán cần cập nhật của nhân viên, thêm phần chờ duyệt
--   và đã duyệt". Màn /customers/missing-photos của NVBH chỉ có ba tab CÒN THIẾU (Còn thiếu / Chưa có ảnh / Chưa có vị trí):
--   chụp ảnh + lấy vị trí xong là điểm bán biến khỏi danh sách, nhân viên không biết thứ mình gửi đang chờ hay đã được duyệt.
--   Tab "Chờ duyệt" (khach_cho_duyet_anh — mig 253 / 264) trước chỉ hiện cho người duyệt; hàm ấy SECURITY INVOKER nên NVBH gọi
--   được ngay (RLS chỉ còn khách mình) — phần đó chỉ sửa màn. "Đã duyệt" chưa có hàm nào đọc → migration này.
--
-- LÀM GÌ
--   1. khach_da_duyet_anh(p_offset, p_limit, p_nv): điểm bán đang hoạt động ĐÃ DUYỆT ảnh + vị trí (`photo_approved_at` có —
--      mig 244), MỚI DUYỆT TRƯỚC (rồi tên + id — trang không lặp không sót), kèm số ảnh, số yêu cầu đổi đang chờ, lúc duyệt, tên
--      người duyệt, total_count. Điểm bán đã duyệt mà đang xin đổi ảnh / vị trí nằm ở CẢ "Chờ duyệt" lẫn "Đã duyệt" (bộ đang
--      dùng vẫn là bộ đã duyệt) — như "Còn thiếu" và "Chờ duyệt" vốn chồng nhau. p_nv cùng luật mig 264: NULL = mọi khách người
--      gọi thấy; '_none' = chưa có NV chính; mã NV = khách có NV ấy là NV CHÍNH ĐANG LÀM (role 'primary', status 'active').
--   2. khach_da_duyet_theo_nv(): số điểm bán đã duyệt theo NV chính (nv_id NULL = chưa phân công), ĐÚNG luật lọc hàm 1 — số
--      cạnh tên ở ô "Nhân viên phụ trách" khi xem tab Đã duyệt. Hàm RIÊNG, KHÔNG sửa khach_thieu_anh_theo_nv (mig 264): preview
--      và production dùng chung sổ — sửa hàm bản production đang gọi (đổi kiểu trả về phải DROP rồi tạo lại, HAVING đổi nghĩa)
--      là đổi cả màn đang chạy lúc migration chạy; chạy lại mig 264 sau đó cũng hỏng ("cannot change return type").
--   ⚠ SECURITY INVOKER như mig 253 / 264: RLS của customers / customer_photos / customer_photo_requests / users tự lọc — NVBH chỉ
--     thấy khách mình. Không viết lại luật quyền ở đây.
--   ⚠ Sổ chưa chạy migration này: màn ẩn tab "Đã duyệt" (PostgREST báo không có hàm), các tab khác chạy như cũ.
-- ====================================================================

CREATE OR REPLACE FUNCTION public.khach_da_duyet_anh(
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 50,
  p_nv text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  store_name text,
  address text,
  phone text,
  gps_lat numeric,
  gps_lng numeric,
  photo_count integer,
  so_yeu_cau integer,
  duyet_luc timestamptz,
  nguoi_duyet text,
  total_count bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $fn$
  WITH kh AS (
    SELECT c.id, c.store_name, c.address, c.phone, c.gps_lat, c.gps_lng,
           (SELECT count(*) FROM public.customer_photos p WHERE p.customer_id = c.id)::integer AS photo_count,
           (SELECT count(*) FROM public.customer_photo_requests r WHERE r.customer_id = c.id AND r.status = 'pending')::integer AS so_yeu_cau,
           c.photo_approved_at AS duyet_luc,
           (SELECT u.full_name FROM public.users u WHERE u.id = c.photo_approved_by) AS nguoi_duyet
    FROM public.customers c
    WHERE c.status = 'active'
      AND c.photo_approved_at IS NOT NULL
      /* NV chính đang làm — cùng luật khach_thieu_anh / khach_cho_duyet_anh / khach_thieu_anh_theo_nv (mig 264). */
      AND (p_nv IS NULL
           OR CASE WHEN p_nv = '_none'
                   THEN NOT EXISTS (SELECT 1 FROM public.customer_assignments ca
                                     WHERE ca.customer_id = c.id AND ca.role = 'primary' AND ca.status = 'active')
                   ELSE EXISTS (SELECT 1 FROM public.customer_assignments ca
                                 WHERE ca.customer_id = c.id AND ca.role = 'primary' AND ca.status = 'active'
                                   AND ca.user_id::text = lower(p_nv))
              END)
  )
  /* Gọi đích danh `k.` — tên trần trùng tham số OUT của RETURNS TABLE (chốt tests/rpc-out-param-ambiguous.test.ts). */
  SELECT k.id, k.store_name, k.address, k.phone, k.gps_lat, k.gps_lng, k.photo_count, k.so_yeu_cau, k.duyet_luc, k.nguoi_duyet,
         count(*) OVER () AS total_count
  FROM kh k
  ORDER BY k.duyet_luc DESC, k.store_name, k.id
  OFFSET greatest(coalesce(p_offset, 0), 0)
  LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
$fn$;
REVOKE EXECUTE ON FUNCTION public.khach_da_duyet_anh(integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.khach_da_duyet_anh(integer, integer, text) TO authenticated;
COMMENT ON FUNCTION public.khach_da_duyet_anh(integer, integer, text) IS
  'Điểm bán đã duyệt ảnh + vị trí (mig 244 / 267), mới duyệt trước; lọc NV chính như mig 264 — RLS tự lọc theo người gọi.';

CREATE OR REPLACE FUNCTION public.khach_da_duyet_theo_nv()
RETURNS TABLE (
  nv_id uuid,
  so_da_duyet integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $fn$
  /* Đúng luật lọc của khach_da_duyet_anh; điểm bán có hai NV chính (dữ liệu lệch) đếm cho cả hai — như mig 264. */
  SELECT ca.user_id, count(*)::integer
  FROM public.customers c
  LEFT JOIN public.customer_assignments ca
    ON ca.customer_id = c.id AND ca.role = 'primary' AND ca.status = 'active'
  WHERE c.status = 'active'
    AND c.photo_approved_at IS NOT NULL
  GROUP BY ca.user_id;
$fn$;
REVOKE EXECUTE ON FUNCTION public.khach_da_duyet_theo_nv() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.khach_da_duyet_theo_nv() TO authenticated;
COMMENT ON FUNCTION public.khach_da_duyet_theo_nv() IS
  'Số điểm bán đã duyệt ảnh + vị trí theo NV chính đang làm (mig 267); nv_id NULL = chưa phân công.';

NOTIFY pgrst, 'reload schema';

SELECT 'Điểm bán cần cập nhật: tab Đã duyệt + đếm đã duyệt theo nhân viên (mig 267)' AS hang_muc,
       (SELECT string_agg(proname || '(' || pg_get_function_identity_arguments(oid) || ')', '; ' ORDER BY proname)
          FROM pg_proc
         WHERE pronamespace = 'public'::regnamespace
           AND proname IN ('khach_da_duyet_anh', 'khach_da_duyet_theo_nv')) AS cac_ham,
       (SELECT count(*) FROM public.customers WHERE status = 'active' AND photo_approved_at IS NOT NULL) AS diem_ban_da_duyet;
