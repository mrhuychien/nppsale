-- ====================================================================
-- PHIẾU KHÁM SỔ THẬT — chỉ ĐỌC, không sửa gì
--
-- ⚠ VÌ SAO CẦN. Preview (`newdesign`) và sản xuất (`main`) dùng CHUNG
--   một Supabase, mà hai nhánh có hai bộ migration khác nhau. Nên
--   không nhánh nào một mình nói được sổ thật đang ở trạng thái nào —
--   phải hỏi chính sổ.
--
-- ⚠ ĐỌC KẾT QUẢ: cột `ket_luan` là thứ cần nhìn. "OK" là đúng, còn lại
--   là việc cần làm. Chạy bao nhiêu lần cũng được.
-- ====================================================================
SELECT * FROM (

-- 1. Nháp có còn kín không — luật chủ nhà chốt, và là thứ hai bản 161
--    hỏng từng phá.
SELECT 1 AS stt,
  'Đơn nháp của NVBH có kín với NPP không' AS hang_muc,
  CASE
    WHEN qual IS NULL THEN 'KHÔNG CÓ chính sách đọc đơn — bất thường'
    -- ⚠ Mig 250 bọc auth.uid() thành "( SELECT auth.uid() AS uid)" (tính một lần mỗi câu) — cùng nghĩa, nhận cả hai.
    WHEN position('status <> ''draft''::text) OR (sales_user_id = auth.uid())' in qual) > 0
      OR position('status <> ''draft''::text) OR (sales_user_id = ( SELECT auth.uid() AS uid)))' in qual) > 0
      THEN 'OK — đúng luật mig 119 (nháp là sổ tay riêng của NVBH)'
    WHEN position('draft' in qual) = 0
      THEN 'LỆCH — chính sách không còn nhắc tới nháp, NPP nhiều khả năng thấy hết'
    ELSE 'LỆCH — mệnh đề nháp đã bị sửa, cần chạy mig 161 của newdesign'
  END AS ket_luan,
  coalesce(left(regexp_replace(qual, '\s+', ' ', 'g'), 200), '(không có)') AS chi_tiet
FROM (
  SELECT pg_get_expr(p.polqual, p.polrelid) AS qual
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
  WHERE c.relname = 'sales_orders' AND p.polname = 'sales_order_select'
) q

UNION ALL
-- 2. Dấu vết của hai bản 161 HỎNG (cột + trigger chúng dựng lên)
SELECT 2, 'Dấu vết của bản 161 hỏng (cột created_by trên sales_orders)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid='sales_orders'::regclass AND a.attname='created_by'
                      AND a.attnum>0 AND NOT a.attisdropped)
       THEN 'CÓ — sổ đã từng chạy một bản 161 cũ; cần mig 161 của newdesign để dọn'
       ELSE 'OK — chưa bao giờ chạy bản 161 hỏng' END, ''

UNION ALL
-- 3. Mig 159 đã chạy chưa (cột lý do từng dòng trả hàng)
SELECT 3, 'Cột return_lines.reason (mig 159, màn POS cần)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid='return_lines'::regclass AND a.attname='reason'
                      AND a.attnum>0 AND NOT a.attisdropped)
       THEN 'CÓ — mig 159 đã chạy' ELSE 'CHƯA — màn POS trả hàng sẽ lỗi khi ghi lý do từng dòng' END, ''

UNION ALL
-- 4. Mig 162 — huỷ hoá đơn có nhả móc nối về dòng đơn không
SELECT 4, 'Mig 162 (huỷ hoá đơn rồi sửa đơn được)',
  CASE WHEN position('SET order_line_id = NULL' in coalesce(src,'')) > 0
       THEN 'OK — đã vá' ELSE 'CHƯA — huỷ hoá đơn xong vẫn không bỏ được dòng khỏi đơn' END, ''
FROM (SELECT pg_get_functiondef(p.oid) AS src FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='cancel_invoice') f

UNION ALL
-- 5. Mig 131 — miếng vá phiếu trả kèm đơn còn sống trong cùng hàm ấy
SELECT 5, 'Mig 131 (phiếu trả kèm đơn chỉ gỡ liên kết, không huỷ oan)',
  CASE WHEN position('SET invoice_id = NULL' in coalesce(src,'')) > 0
       THEN 'OK — còn nguyên' ELSE 'MẤT — ai đó đã chép đè cancel_invoice bằng bản cũ' END, ''
FROM (SELECT pg_get_functiondef(p.oid) AS src FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='cancel_invoice') f

UNION ALL
-- 6. Mig 156 + 157 — hoàn kho theo mọi kho, và KHÔNG dựng lô ảo
--
-- ⚠ HAI DẤU HIỆU RIÊNG, KHÔNG PHẢI MỘT CÂU NÓI NƯỚC ĐÔI:
--     · `v_untaken` — biến 157 dựng để nhớ phần bán âm không hoàn về
--       đâu được, thay cho việc ném NO_BATCH_TO_RESTOCK;
--     · `warehouse_zone` — nấc hoàn của 156, thôi ghim cứng kho bán.
SELECT 6,
  'Mig 156+157 (huỷ hoá đơn sau khi bán âm / hàng ở kho khác)',
  CASE
    WHEN src IS NULL THEN 'KHÔNG THẤY hàm _wf2_restock — bất thường'
    WHEN position('v_untaken' in src) > 0 AND position('warehouse_zone' in src) > 0
      THEN 'OK — cả 156 lẫn 157 đã chạy'
    WHEN position('warehouse_zone' in src) > 0
      THEN 'MỚI CÓ 156 — bán âm xong vẫn không huỷ được hoá đơn, chạy tiếp 157'
    ELSE 'CHƯA CÓ 156/157 — huỷ hoá đơn sẽ báo NO_BATCH_TO_RESTOCK'
  END,
  CASE WHEN position('NO_BATCH_TO_RESTOCK' in coalesce(src,'')) > 0
       THEN 'hàm còn ném NO_BATCH_TO_RESTOCK — 157 chưa chạy' ELSE '' END
FROM (SELECT pg_get_functiondef(p.oid) AS src FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='_wf2_restock') f

UNION ALL
-- 7. Mig 163 — còn chính sách GHI nào chỉ hỏi vai trò không
SELECT 7, 'Mig 163 (chính sách GHI còn quên hỏi org_id)',
  CASE WHEN count(*) = 0 THEN 'OK — không còn cái nào'
       ELSE count(*)::text || ' chính sách còn đúng với MỌI dòng — chạy lại mig 163' END,
  coalesce(string_agg(c.relname || '.' || p.polname, ', '), '')
FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND p.polcmd IN ('*','a','w','d')
  AND (coalesce(pg_get_expr(p.polqual,p.polrelid),'')||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''))
      !~ 'org_id|auth\.uid|user_id|EXISTS|false'

UNION ALL
-- 8. Mig 164 — sổ tiền còn lệch không
SELECT 8, 'Tiền đã thu mà công nợ chưa trừ',
  CASE WHEN count(*) = 0 THEN 'OK — không còn khoản nào'
       ELSE count(*)::text || ' khoản còn lệch — chạy lại mig 164' END, ''
FROM (
  SELECT rc.id FROM receivables rc LEFT JOIN payments p ON p.receivable_id = rc.id
  GROUP BY rc.id, rc.paid HAVING coalesce(sum(p.amount),0) > coalesce(rc.paid,0)
) x
UNION ALL
-- 9. Mig 165 — NVBH sửa / xoá được phiếu trả NHÁP của chính mình
SELECT 9, 'Mig 165 (NVBH sửa đơn kèm hàng trả không để lại phiếu trả rỗng)',
  CASE WHEN count(*) = 2 THEN 'OK — đủ hai chính sách'
       WHEN count(*) = 0 THEN 'CHƯA — NVBH sửa đơn kèm hàng trả sẽ để lại phiếu trả rỗng'
       ELSE 'THIẾU — chỉ có ' || count(*)::text || '/2 chính sách' END, ''
FROM pg_policy
WHERE polrelid = 'returns'::regclass
  AND polname IN ('Sales can update own draft returns', 'Sales can delete own draft returns')
UNION ALL
-- 10. Mig 166 — RPC kho có cổng vai, hàm nội bộ không gọi thẳng được
SELECT 10, 'Mig 166 (RPC kho kiểm vai, hàm nội bộ đã khoá)',
  CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.prosrc LIKE '%(mig 166)%') < 8
         THEN 'CHƯA — NVBH còn gọi thẳng được RPC huỷ / xuất kho'
       WHEN count(*) > 0
         THEN 'HỞ — ' || count(*)::text || ' hàm nội bộ anon/authenticated gọi thẳng được'
       ELSE 'OK — 8 RPC có cổng vai, 0 hàm nội bộ hở' END,
  coalesce(string_agg(p.proname, ', '), '')
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef AND p.proname LIKE '\_%'
  AND (has_function_privilege('anon', p.oid, 'EXECUTE')
       OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
UNION ALL
-- 11. Mig 167–171 — tiền / kho / đơn / phiếu trả ghi trong một giao dịch
SELECT 11, 'Mig 167–171 (ghi một giao dịch + khoá ghi thẳng sổ kho)',
  CASE WHEN count(*) FILTER (WHERE f IS NULL) = 0 AND
            (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal
               AND tgname IN ('trg_khoa_ghi_thang_lo','trg_khoa_ghi_thang_phieu_kho','trg_khoa_ghi_thang_dong_kho')) = 3
       THEN 'OK — đủ 6 hàm và 3 trigger'
       ELSE 'THIẾU — ' || coalesce(string_agg(ten, ', ') FILTER (WHERE f IS NULL), 'trigger khoá sổ kho') END,
  ''
FROM (VALUES
  ('record_payable_payment(uuid,numeric,text,text)'),
  ('post_stock_import(jsonb)'),
  ('create_order_with_lines(jsonb)'),
  ('reject_stock_adjustment(uuid,text)'),
  ('create_return_with_lines(jsonb,jsonb)'),
  ('user_has_permission(uuid,text)')
) v(ten)
LEFT JOIN LATERAL (SELECT to_regprocedure('public.' || v.ten) AS f) x ON true
UNION ALL
-- 12. Mig 172 — đơn đã huỷ không thêm / sửa dòng được nữa
SELECT 12, 'Mig 172 (đơn đã huỷ khoá dòng hàng)',
  CASE WHEN position('ORDER_CANCELLED' in pg_get_functiondef('public.guard_order_lines_locked()'::regprocedure)) > 0
       THEN 'OK — đã khoá' ELSE 'CHƯA — sửa dòng đơn đã huỷ vẫn ghi được' END, ''
UNION ALL
-- 13. Mig 173 — kế toán làm được bảng lương, lương thực nhận do máy chủ tính
SELECT 13, 'Mig 173 (bảng lương: kế toán + lương thực nhận tính ở máy chủ)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_tinh_luong_thuc_nhan')
            AND EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'payroll_runs' AND policyname = 'org_iso_pr'
                        AND qual LIKE '%accountant%')
       THEN 'OK — đã vá' ELSE 'CHƯA — kế toán không đọc được kỳ lương / lương thực nhận tính ở trình duyệt' END, ''
UNION ALL
-- 14. Mig 174 — xuất hóa đơn tự tra hệ số quy đổi, không tin trình duyệt
SELECT 14, 'Mig 174 (hóa đơn tự tra hệ số quy đổi)',
  CASE WHEN position('_chuan_he_so_dong_hoa_don' in pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) > 0
       THEN 'OK — máy chủ tự tra' ELSE 'CHƯA — màn gửi sai hệ số là kho trừ sai' END, ''
UNION ALL
-- 15. Mig 175 — dòng hàng không được có đơn vị rỗng
SELECT 15, 'Mig 175 (đơn vị rỗng thành đơn vị cơ sở)',
  CASE WHEN (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_don_vi_rong_la_co_so') = 3
       THEN 'OK — đã chặn' ELSE 'CHƯA — màn gửi đơn vị rỗng vẫn ghi ô trống vào đơn / hóa đơn' END, ''
UNION ALL
-- 16. Mig 176 — mặt hàng bắt buộc có đơn vị cơ sở
SELECT 16, 'Mig 176 (mặt hàng bắt buộc có đơn vị cơ sở)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_base_unit_khong_rong')
       THEN 'OK — đã chặn' ELSE 'CHƯA — lưu được mặt hàng không có đơn vị, đơn tạo ra sẽ trống đơn vị' END, ''
UNION ALL
-- 17. Mig 177 — tìm không dấu ở máy chủ
SELECT 17, 'Mig 177 (tìm không dấu)',
  CASE WHEN (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_tim_kd') = 3
            AND NOT EXISTS (SELECT 1 FROM products WHERE tim_kd IS NULL)
       THEN 'OK — gõ không dấu tìm được' ELSE 'CHƯA — gõ "banh" không ra "Bánh" trên danh sách' END, ''
UNION ALL
-- 18. Mig 178 — người tạo / người được gán
SELECT 18, 'Mig 178 (người tạo đơn + gán người phụ trách HĐ / phiếu trả)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_don_nguoi_tao')
            AND to_regprocedure('public.assign_doc_seller(text, uuid, uuid)') IS NOT NULL
       THEN 'OK — đã có' ELSE 'CHƯA — màn POS hiện "chưa rõ" người tạo đơn, gán lại HĐ / phiếu trả báo lỗi' END, ''
UNION ALL
-- 19. Mig 179 — số đã xuất quy đổi theo đơn vị
SELECT 19, 'Mig 179 (đã xuất quy đổi đơn vị — xuất khác đơn vị với đơn)',
  CASE WHEN to_regprocedure('public._da_xuat_cua_dong_don(uuid)') IS NOT NULL
       THEN 'OK — đã quy đổi' ELSE 'CHƯA — xuất 30 hộp cho dòng 2 thùng bị tính là 30 thùng' END, ''
UNION ALL
-- 20. Mig 180 — xuất hàng sửa được hàng trả kèm đơn
SELECT 20, 'Mig 180 (xuất hàng sửa được hàng trả kèm đơn)',
  CASE WHEN position('(mig 180)' IN pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) > 0
       THEN 'OK — đã nhận' ELSE 'CHƯA — sửa hàng trả lúc xuất hàng bị máy chủ bỏ qua' END, ''
UNION ALL
-- 21. Mig 181 — sửa hàng trả đổi được quy cách
SELECT 21, 'Mig 181 (sửa hàng trả đổi quy cách, giá theo hệ số)',
  CASE WHEN position('RETURN_UNIT_UNKNOWN' IN pg_get_functiondef('public._apply_return_edits(uuid, jsonb)'::regprocedure)) > 0
       THEN 'OK — đã nhận' ELSE 'CHƯA — đổi quy cách hàng trả / hàng đổi bị bỏ qua' END, ''
UNION ALL
-- 22. Mig 182 — người được gán của hóa đơn kéo theo phiếu trả, giữ qua lập lại
SELECT 22, 'Mig 182 (gán HĐ kéo theo phiếu trả; lập lại giữ người)',
  -- Mig 194 viết lại assign_doc_seller: phần "phiếu trả đi theo HĐ" nay do trigger trg_hoa_don_doi_nguoi.
  CASE WHEN position('(mig 182)' IN pg_get_functiondef('public.reissue_invoice(uuid, jsonb)'::regprocedure)) > 0
            AND (position('(mig 182)' IN pg_get_functiondef('public.assign_doc_seller(text, uuid, uuid)'::regprocedure)) > 0
                 OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_hoa_don_doi_nguoi'))
       THEN 'OK — đã vá' ELSE 'CHƯA — gán lại HĐ thì phiếu trả vẫn đứng tên người cũ' END, ''
UNION ALL
-- 23. Mig 183 — hóa đơn / phiếu trả bê đủ trường từ đơn
SELECT 23, 'Mig 183 (hóa đơn bê đủ: thuế dòng, giảm giá đơn, lý do dòng trả)',
  CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'sales_order_lines' AND column_name = 'vat_rate')
            AND position('(mig 183)' IN pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) > 0
            AND position('(mig 183)' IN pg_get_functiondef('public._apply_return_adds(uuid, uuid, jsonb)'::regprocedure)) > 0
       THEN 'OK — đã vá' ELSE 'CHƯA — hóa đơn lấy thuế danh mục, mất giảm giá đơn; hàng trả thêm ở HĐ mất lý do dòng' END, ''
UNION ALL
-- 24. Mig 184 — sửa hóa đơn đã có tiền thu: phiếu thu chuyển sang tờ mới
SELECT 24, 'Mig 184 (sửa HĐ đã thu tiền: phiếu thu gắn sang HĐ mới)',
  CASE WHEN position('(mig 184)' IN pg_get_functiondef('public.reissue_invoice(uuid, jsonb)'::regprocedure)) > 0
            AND position('(mig 184)' IN pg_get_functiondef('public.cancel_invoice(uuid, text)'::regprocedure)) > 0
       THEN 'OK — đã vá' ELSE 'CHƯA — sửa HĐ đã có phiếu thu báo LOCKED_HAS_PAYMENT' END, ''
UNION ALL
-- 25. Mig 185 — quyền giảm giá theo từng nhân viên
SELECT 25, 'Mig 185 (quyền giảm giá theo nhân viên)',
  CASE WHEN (SELECT count(*) FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'users'
               AND column_name IN ('allow_discount', 'discount_max_type', 'discount_max_value')) = 3
       THEN 'OK — đã có' ELSE 'CHƯA — NVBH không thấy ô giảm giá, màn cài đặt không lưu được quyền giảm giá' END, ''
UNION ALL
-- 26. Mig 186 — công nợ âm khi hàng trả nhiều hơn hàng xuất
SELECT 26, 'Mig 186 (công nợ âm khi hàng trả > hàng xuất)',
  CASE WHEN position('GREATEST(0' IN pg_get_functiondef('public._wf2b_recompute_receivable(uuid)'::regprocedure)) = 0
            AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_cong_no_am_trang_thai')
       THEN 'OK — đã vá' ELSE 'CHƯA — hóa đơn có hàng trả lớn hơn hàng xuất ghi công nợ 0, mất phần khách được trừ' END, ''
UNION ALL
-- 27. Mig 187 — giá vốn ở báo cáo lãi/lỗ theo đơn vị cơ sở. Mig 266 thay hẳn cách tính (SL dòng HĐ × giá nhập của ĐÚNG đơn vị
--     dòng — `_gia_nhap_don_vi`, không đọc phiếu xuất) → có một trong hai là đủ.
SELECT 27, 'Mig 187 (giá vốn lãi/lỗ theo đơn vị cơ sở)',
  CASE WHEN position('qty_in_base_uom' IN pg_get_functiondef('public.finance_pnl(date, date)'::regprocedure)) > 0
         OR position('_gia_nhap_don_vi' IN pg_get_functiondef('public.finance_pnl(date, date)'::regprocedure)) > 0
       THEN 'OK — đã vá' ELSE 'CHƯA — xuất theo thùng thì giá vốn lãi/lỗ chỉ còn 1/hệ số' END, ''
UNION ALL
-- 28. Mig 188 — ngày chứng từ phiếu trả hàng (POS chọn ngày)
SELECT 28, 'Mig 188 (phiếu trả hàng chọn ngày)',
  CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'returns' AND column_name = 'return_date')
            AND position('return_date' IN pg_get_functiondef('public.sync_return_credited_at()'::regprocedure)) > 0
       THEN 'OK — đã có' ELSE 'CHƯA — POS chọn ngày trả nhưng sổ không lưu; báo cáo gom theo ngày bấm Hoàn thành' END, ''
UNION ALL
-- 29. Mig 189 — hàng đổi / trả thêm lúc xuất hóa đơn không kẹt ở nháp
SELECT 29, 'Mig 189 (hàng trả thêm lúc xuất hóa đơn)',
  CASE WHEN position('(mig 189)' IN pg_get_functiondef('public._pending_return_for(uuid, uuid)'::regprocedure)) = 0
       THEN 'CHƯA — xuất hóa đơn kèm hàng trả thì phiếu kẹt nháp: công nợ không trừ, bản in mất hàng đổi/trả'
       WHEN EXISTS (SELECT 1 FROM returns ret JOIN sales_invoices si ON si.id = ret.invoice_id
                    WHERE si.status = 'posted' AND ret.status = 'draft' AND ret.created_at = si.created_at)
       THEN 'LỆCH — còn phiếu trả kẹt nháp, chạy lại mig 189'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 30. Mig 190 — phiếu trả POS một giao dịch; huỷ phiếu trả tính lại công nợ
SELECT 30, 'Mig 190 (phiếu trả POS + huỷ phiếu trả tính lại công nợ)',
  CASE WHEN to_regprocedure('public.save_pos_return(jsonb)') IS NULL
       THEN 'CHƯA — POS bấm Ghi nhận & nhập kho luôn lỗi; sửa phiếu đã nhập kho không đảo kho/công nợ'
       WHEN position('(mig 190)' IN pg_get_functiondef('public.cancel_return(uuid, text)'::regprocedure)) = 0
       THEN 'CHƯA — huỷ phiếu trả đi cùng hóa đơn đang chờ thì công nợ vẫn trừ'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 31. Mig 191 — luật phiếu trả tự sinh (theo HĐ) / tự lập
SELECT 31, 'Mig 191 (phiếu trả tự sinh chỉ huỷ; tự lập hoàn thành là trừ nợ ngay)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'receivables' AND column_name = 'return_id')
            OR position('RETURN_FOLLOWS_INVOICE' IN pg_get_functiondef('public.cancel_return(uuid, text)'::regprocedure)) = 0
       THEN 'CHƯA — phiếu trả tự lập không gắn HĐ hoàn thành mà không trừ nợ; huỷ được phiếu tự sinh đang chờ'
       WHEN EXISTS (SELECT 1 FROM returns WHERE status = 'submitted' AND NOT COALESCE(credit_with_invoice, false))
       THEN 'LỆCH — còn phiếu tự lập ở Chờ xử lý, chạy lại mig 191'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 32. Mig 192 — doanh số thuần = hàng đi − hàng trả (khớp công nợ)
SELECT 32, 'Mig 192 (doanh số trừ hàng trả, kể cả phiếu tự sinh Chờ xử lý)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'returns' AND column_name = 'revenue_date')
       THEN 'CHƯA — doanh thu vẫn là tổng hóa đơn gộp, lệch công nợ khi có hàng trả'
       WHEN EXISTS (SELECT 1 FROM returns r JOIN sales_invoices si ON si.id = r.invoice_id
                    WHERE r.credit_with_invoice AND r.status IN ('submitted', 'completed')
                      AND si.status = 'posted' AND r.revenue_date IS DISTINCT FROM si.invoice_date)
       THEN 'LỆCH — có phiếu tự sinh chưa có ngày trừ doanh số, chạy lại mig 192'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 33. Mig 193 — số phiếu trả TH-xxxx
SELECT 33, 'Mig 193 (phiếu trả có số TH-)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'returns' AND column_name = 'return_code')
       THEN 'CHƯA — phiếu trả chưa có số, ô tìm theo TH- báo lỗi'
       WHEN EXISTS (SELECT 1 FROM returns WHERE return_code IS NULL)
       THEN 'LỆCH — còn phiếu trả chưa có số, chạy lại mig 193'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 34. Mig 194 — công nợ theo nhân viên khớp doanh số
SELECT 34, 'Mig 194 + 195 (người đứng tên công nợ khớp doanh số, bỏ kẹp 0 ở Công nợ theo NV)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_hoa_don_doi_nguoi')
            OR position('GREATEST(0, COALESCE(rc.amount' IN pg_get_functiondef('public.receivables_by_rep()'::regprocedure)) > 0
       THEN 'CHƯA — công nợ theo NV lệch doanh số NV (nợ kẹt người cũ, kẹp 0 dư có)'
       WHEN EXISTS (SELECT 1 FROM receivables rc JOIN sales_invoices si ON si.id = rc.invoice_id
                    WHERE rc.sales_user_id IS DISTINCT FROM si.sales_user_id)
       THEN 'LỆCH — còn dòng nợ khác người HĐ, chạy lại mig 194'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 35. Mig 196 — mục tiêu doanh số cho trang chủ NVBH
SELECT 35, 'Mig 196 (mục tiêu doanh số trên trang chủ NVBH)',
  CASE WHEN to_regprocedure('public.my_sales_target()') IS NULL
       THEN 'CHƯA — trang chủ NVBH không hiện % mục tiêu'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 36. Mig 197 — NVBH không đọc được lương / thưởng / chấm công
SELECT 36, 'Mig 197 (khoá bảng nhân sự với NVBH)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                    WHERE schemaname = 'public' AND cmd = 'SELECT'
                      AND tablename IN ('hr_salary_config', 'hr_monthly_bonus', 'hr_attendance')
                      AND position('user_role()' IN qual) = 0)
       THEN 'CHƯA — NVBH gọi API vẫn đọc được cấu hình lương / thưởng / chấm công'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 37. Mig 198 — NVBH đọc được phiếu trả thuộc về mình (trang chủ / báo cáo trừ hàng trả)
SELECT 37, 'Mig 198 (NVBH thấy phiếu trả tự sinh của HĐ mình)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                    WHERE schemaname = 'public' AND tablename = 'returns' AND policyname = 'Sales see own returns'
                      AND position('sales_user_id' IN qual) > 0)
       THEN 'OK — đã vá'
       ELSE 'CHƯA — doanh số NVBH (trang chủ, báo cáo) chưa trừ phiếu trả tự sinh' END, ''
UNION ALL
-- 38. Mig 199 — công nợ theo khách không kẹp 0 (khớp theo nhân viên)
SELECT 38, 'Mig 199 (Công nợ theo KH khớp Công nợ theo NV)',
  CASE WHEN position('GREATEST(0, COALESCE(rc.amount' IN pg_get_functiondef('public.receivables_by_customer()'::regprocedure)) > 0
       THEN 'CHƯA — tổng công nợ theo khách cao hơn theo nhân viên (dư có bị kẹp 0)'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 39. Mig 200 — phiếu trả hoàn thành phải gắn HĐ; phiếu cấn ở phiếu thu kiểu cũ không trừ hai lần
SELECT 39, 'Mig 200 (phiếu trả hoàn thành gắn HĐ; không trừ hai lần)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_phieu_tra_hoan_thanh_gan_hd')
            OR position('applied_receipt_id IS NULL' IN pg_get_functiondef('public._wf2b_recompute_receivable(uuid)'::regprocedure)) = 0
       THEN 'CHƯA — phiếu trả theo đơn chưa xuất HĐ vẫn hoàn thành được; phiếu cấn ở phiếu thu cũ bị trừ hai lần'
       WHEN EXISTS (SELECT 1 FROM returns WHERE status = 'completed' AND invoice_id IS NULL AND order_id IS NOT NULL)
       THEN 'LỆCH — còn phiếu hoàn thành theo đơn chưa gắn HĐ, xem nhóm 7 của kiem-phieu-tra.sql'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 40. Mig 201 — nhân viên xem phiếu lương của mình
SELECT 40, 'Mig 201 (Phiếu lương của tôi)',
  CASE WHEN to_regprocedure('public.my_payslips()') IS NULL
       THEN 'CHƯA — màn Phiếu lương của tôi báo lỗi'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 41. Mig 202 — NVBH chỉ còn module bán hàng (tắt ô quyền cũ, bỏ lập phiếu thu)
SELECT 41, 'Mig 202 (NVBH chỉ còn bán hàng)',
  CASE WHEN EXISTS (SELECT 1 FROM role_permissions WHERE role = 'sales' AND allowed
                      AND module = 'receivables' AND action = 'create')
       THEN 'CHƯA — NVBH còn lập phiếu thu / ô quyền cũ'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 42. Mig 203 — tìm khách theo cả địa chỉ (tim_kd có địa chỉ)
SELECT 42, 'Mig 203 (Tìm khách theo địa chỉ)',
  -- So sau khi bỏ mọi thứ ngoài a-z0-9: đúng cho cả khoá kiểu mig 177/203 lẫn khoá mig 205.
  CASE WHEN EXISTS (SELECT 1 FROM customers WHERE COALESCE(address, '') <> ''
                      AND regexp_replace(COALESCE(tim_kd, ''), '[^a-z0-9]', '', 'g')
                          NOT LIKE '%' || regexp_replace(public.khong_dau(address), '[^a-z0-9]', '', 'g') || '%')
       THEN 'CHƯA — gõ địa chỉ không dấu không ra khách'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 43. Mig 204 — báo cáo tổng hợp đọc một lượt ở máy chủ
SELECT 43, 'Mig 204 (Báo cáo đọc một lượt)',
  CASE WHEN to_regprocedure('public.bao_cao_so_ban(date, date)') IS NULL
         OR to_regprocedure('public.bao_cao_cong_no(date, date)') IS NULL
         OR to_regprocedure('public.bao_cao_ton_kho(date, date)') IS NULL
       THEN 'CHƯA — báo cáo vẫn chạy nhưng đọc từng bảng (chậm)'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 44. Mig 205 — tìm kiếm chung: khoá tìm (mã viết liền, bỏ số 0 đầu), cột tính tim_kd
--     cho bảng chứng từ, chỉ mục trigram
SELECT 44, 'Mig 205 (Tìm kiếm chung: từng từ, không dấu, mã viết liền)',
  -- ⚠ Gọi hàm của mig 205 qua query_to_xml: sổ chưa chạy mig 205 thì gọi thẳng là cả
  --   phiếu khám báo lỗi "function does not exist" ngay lúc dịch câu.
  -- ⚠ Mig 249 thay hàm cột tính + chỉ mục biểu thức bằng cột thật `tim_kd` — có cột thật cũng là đã vá.
  CASE WHEN to_regprocedure('public.khoa_tim(text)') IS NULL
            OR (to_regprocedure('public.tim_kd(public.sales_orders)') IS NULL
                AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                                 WHERE table_schema = 'public' AND table_name = 'sales_orders' AND column_name = 'tim_kd'))
       THEN 'CHƯA — gõ "dh0123" không ra DH-0123, tìm người lập không dấu không ra'
       WHEN (xpath('/row/k/text()', query_to_xml($q$SELECT public.khoa_tim('DH-0123') || '|' ||
              public.khoa_tim(U&'S\1eefa h\1ed9p \0110\00e0 N\1eb5ng') AS k$q$, false, true, '')))[1]::text
            <> 'dh 0123 dh0123 dh123|sua hop da nang suahopdanang'
       THEN 'LỆCH — khoa_tim() không còn trùng viValueKey (src/lib/search.ts)'
       WHEN (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM products
              WHERE tim_kd IS DISTINCT FROM public.khoa_tim_ds(sku::text, name::text, barcode::text)$q$,
              false, true, '')))[1]::text <> '0'
       THEN 'LỆCH — còn hàng có tim_kd kiểu cũ, chạy lại mig 205'
       WHEN NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_sales_orders_tim_kd_trgm')
            AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                             WHERE table_schema = 'public' AND table_name = 'sales_orders' AND column_name = 'tim_kd')
       THEN 'CHƯA — thiếu chỉ mục trigram, ô tìm quét cả bảng'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 45. Mig 206 — PostgREST đếm theo nhóm (chip trạng thái đếm một lượt)
SELECT 45, 'Mig 206 (Đếm theo nhóm — bớt log Supabase)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
                         WHERE r.rolname = 'authenticator'
                           AND 'pgrst.db_aggregates_enabled=true' = ANY (s.setconfig))
       THEN 'CHƯA — chip trạng thái vẫn đếm từng lượt (nhiều log)'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 46. Mig 207 — dọn cảnh báo bảo mật (anon không gọi được hàm SECURITY DEFINER, search_path, kho ảnh)
SELECT 46, 'Mig 207 (Dọn cảnh báo bảo mật Supabase)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public' AND p.prosecdef AND p.proname <> 'lookup_email_by_identifier'
                       AND has_function_privilege('anon', p.oid, 'EXECUTE'))
       THEN 'CHƯA — còn hàm SECURITY DEFINER gọi được khi chưa đăng nhập'
       WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage'
                     AND policyname IN ('customer_photos_select', 'pod_photos_select', 'visit_photos_select'))
       THEN 'CHƯA — kho ảnh công khai còn liệt kê được mọi file'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 47. Mig 208 — NVBH được xem trả hàng (mẫu quyền, chủ nhà 27/09/2026)
SELECT 47, 'Mig 208 (NVBH xem trả hàng)',
  CASE WHEN EXISTS (SELECT 1 FROM organizations o
                     WHERE NOT EXISTS (SELECT 1 FROM role_permissions rp
                                        WHERE rp.org_id = o.id AND rp.role = 'sales'
                                          AND rp.module = 'returns' AND rp.action = 'read' AND rp.allowed))
       THEN 'CHƯA — NVBH chưa vào được màn Trả hàng của tôi'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 48. Mig 209 — số phiên danh mục bán hàng (máy NVBH thấy sản phẩm / giá mới trong ~2 phút)
SELECT 48, 'Mig 209 (Số phiên danh mục bán hàng)',
  CASE WHEN to_regclass('public.danh_muc_ban_phien') IS NULL
       THEN 'CHƯA — NVBH thấy sản phẩm / giá mới chậm tới 30 phút'
       WHEN (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_phien_danh_muc_ban') < 3
       THEN 'LỆCH — thiếu trigger trên products / price_lists / product_units, chạy lại mig 209'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 49. Mig 210 — sửa hóa đơn có phiếu trả đã nhập kho (hỏi huỷ phiếu nhập / giữ nguyên)
SELECT 49, 'Mig 210 (Sửa HĐ có phiếu trả đã nhập kho)',
  CASE WHEN to_regprocedure('public._tra_da_nhap_truoc_lap_lai(uuid, jsonb)') IS NULL
         OR position('(mig 210)' IN pg_get_functiondef('public.reissue_invoice(uuid, jsonb)'::regprocedure)) = 0
       THEN 'CHƯA — hóa đơn có phiếu trả đã nhập kho không sửa được (LOCKED_RETURN_DONE)'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 50. Mig 211 — chọn ngày nhập kho phiếu trả tự sinh
SELECT 50, 'Mig 211 (Ngày nhập kho phiếu trả tự sinh)',
  CASE WHEN to_regprocedure('public.complete_return(uuid, text, date)') IS NULL
       THEN 'CHƯA — phiếu trả tự sinh chưa chọn được ngày nhập kho'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 51. Mig 212 — nhóm sai tiền (dư có, huỷ phiếu thu, dòng âm, khách khác, hàng đổi)
SELECT 51, 'Mig 212 (Sửa nhóm sai tiền)',
  CASE WHEN position('(mig 212)' IN pg_get_functiondef('public.void_cash_receipt(uuid, text)'::regprocedure)) = 0
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_phieu_tra_dung_khach_hoa_don')
       THEN 'CHƯA — dư có bị giấu khỏi tổng nợ, huỷ phiếu thu có thể mất tiền'
       WHEN EXISTS (SELECT 1 FROM receivables WHERE status = 'paid' AND abs(COALESCE(paid, 0) - COALESCE(amount, 0)) >= 0.01)
       THEN 'LỆCH — còn dòng công nợ ''đã trả'' mà số chưa khớp, chạy lại mig 212'
       WHEN EXISTS (SELECT 1 FROM returns r JOIN sales_invoices si ON si.id = r.invoice_id
                     WHERE r.status <> 'cancelled' AND r.customer_id IS DISTINCT FROM si.customer_id)
       THEN 'LỆCH — có phiếu trả gắn hoá đơn của khách khác, phải xem tay'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 52. Mig 213 — sửa HĐ giữ ngày / giảm giá; phiếu trả tự lập không bị biến thành tự sinh
SELECT 52, 'Mig 213 (Sửa HĐ giữ ngày, giảm giá; phiếu tự lập)',
  CASE WHEN position('(mig 213)' IN pg_get_functiondef('public.reissue_invoice(uuid, jsonb)'::regprocedure)) = 0
         OR position('(mig 213)' IN pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) = 0
       THEN 'CHƯA — sửa HĐ có thể mất giảm giá đơn / dời ngày; phiếu tự lập bị biến thành tự sinh'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 53. Mig 214 — khoá ghi thẳng tiền / phiếu trả / số đã xuất từ trình duyệt
SELECT 53, 'Mig 214 (Khoá ghi thẳng tiền, phiếu trả)',
  CASE WHEN (SELECT count(*) FROM pg_trigger WHERE tgname IN (
              'trg_khoa_ghi_thang_cong_no', 'trg_khoa_ghi_thang_payments', 'trg_khoa_ghi_thang_dong_phieu_thu',
              'trg_khoa_ghi_thang_phieu_thu', 'trg_khoa_ghi_thang_phieu_tra', 'trg_khoa_ghi_thang_dong_tra',
              'trg_khoa_ghi_thang_da_xuat')) < 7
       THEN 'CHƯA — trình duyệt còn sửa thẳng được công nợ / phiếu thu / phiếu trả'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 54. Mig 215 — đơn đã đóng sửa HĐ được; phiếu thu chống gửi trùng; quyền QL / thủ kho
SELECT 54, 'Mig 215 (Đơn đã đóng, phiếu thu trùng, quyền)',
  CASE WHEN position('(mig 215)' IN pg_get_functiondef('public.create_cash_receipt(jsonb)'::regprocedure)) = 0
         OR position('(mig 215)' IN pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) = 0
       THEN 'CHƯA — bấm Lưu phiếu thu hai lần ra hai phiếu; không sửa được HĐ của đơn đã đóng'
       WHEN EXISTS (SELECT 1 FROM organizations o WHERE NOT EXISTS (
              SELECT 1 FROM role_permissions rp WHERE rp.org_id = o.id AND rp.role = 'warehouse'
                AND rp.module = 'returns' AND rp.action = 'approve' AND rp.allowed))
       THEN 'LỆCH — thủ kho chưa có quyền nhập kho phiếu trả, chạy lại mig 215'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 55. Mig 216 — sửa HĐ chọn "huỷ phiếu nhập": phiếu trả về Chờ xử lý, không tự nhập kho lại
SELECT 55, 'Mig 216 (Sửa HĐ: phiếu trả về Chờ xử lý)',
  CASE WHEN position('complete_return' IN pg_get_functiondef('public._tra_da_nhap_sau_lap_lai(uuid)'::regprocedure)) > 0
       THEN 'CHƯA — sửa HĐ chọn huỷ phiếu nhập vẫn tự nhập kho lại'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 56. Mig 217 — huỷ HĐ = huỷ đơn; một đơn một HĐ; bỏ xuất một phần / đóng đơn
SELECT 56, 'Mig 217 (Huỷ HĐ = huỷ đơn, một đơn một HĐ)',
  CASE WHEN position('(mig 217)' IN pg_get_functiondef('public.cancel_invoice(uuid, text)'::regprocedure)) = 0
       THEN 'CHƯA — huỷ HĐ vẫn đưa đơn về Phiếu tạm, phiếu trả về Nháp'
       WHEN EXISTS (SELECT 1 FROM sales_orders WHERE status IN ('partially_invoiced', 'closed'))
       THEN 'LỖI — còn ' || (SELECT count(*) FROM sales_orders WHERE status IN ('partially_invoiced', 'closed')) || ' đơn Xuất một phần / Đã đóng'
       WHEN NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'uq_sales_invoices_mot_don_mot_hd')
       THEN 'LỖI — có đơn nhiều HĐ ghi sổ, chưa dựng được chỉ mục một-đơn-một-HĐ'
       ELSE 'OK — đã vá' END,
  'Trước khi chạy mig: đơn nhiều HĐ = ' || (SELECT count(*) FROM (SELECT order_id FROM sales_invoices WHERE status = 'posted' AND order_id IS NOT NULL
     GROUP BY order_id HAVING count(*) > 1) x)
UNION ALL
-- 57. Mig 218 — chênh lệch theo giá lúc bán + chênh trả (báo cáo bán theo nhân viên)
SELECT 57, 'Mig 218 (Chênh lệch giá lúc bán, chênh trả)',
  CASE WHEN position('dong_hd_goc' IN pg_get_functiondef('public.bao_cao_so_ban(date, date)'::regprocedure)) = 0
       THEN 'CHƯA — chênh lệch báo cáo nhân viên lùi về bảng giá chung hiện tại, chưa có chênh trả'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 58. Mig 219 — nhập kho chọn kho nhận (kho bán / kho date)
SELECT 58, 'Mig 219 (Nhập kho chọn Kho bán / Kho date)',
  CASE WHEN position('v_zone' IN pg_get_functiondef('public.post_stock_import(jsonb)'::regprocedure)) = 0
       THEN 'CHƯA — phiếu nhập kho luôn vào kho bán dù chọn Kho date'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 59. Mig 220 — giờ sửa cuối của đơn / hoá đơn / phiếu trả (mẫu in)
SELECT 59, 'Mig 220 (Giờ sửa cuối trên mẫu in)',
  CASE WHEN (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'updated_at'
               AND table_name IN ('sales_orders', 'sales_invoices', 'returns')) < 3
         OR (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_zzz_sua_luc') < 6
       THEN 'CHƯA — tờ in vẫn mang giờ tạo lần đầu'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 60. Mig 221 — nhắc khách chưa gán tuyến (loại thông báo + cột hạ nhiệt)
SELECT 60, 'Mig 221 (Nhắc khách chưa gán tuyến)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                          AND table_name = 'customers' AND column_name = 'route_reminder_sent_at')
         OR position('customer_route_missing' IN coalesce((SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
                          WHERE c.conname = 'notifications_type_check'), '')) = 0
       THEN 'CHƯA — cron không ghi được thông báo khách chưa gán tuyến'
       ELSE 'OK — đã vá' END,
  'Khách đang bán chưa có tuyến: ' || (SELECT count(*) FROM customers WHERE status = 'active' AND coalesce(trim(channel), '') = '')
UNION ALL
-- 61. Mig 222 — bật "cho bán vượt tồn" thì trả NCC / phiếu xuất kho cũng xuất âm được
SELECT 61, 'Mig 222 (Xuất âm: trả NCC, phiếu xuất kho)',
  CASE WHEN position('v_cho_am' IN pg_get_functiondef('public.complete_supplier_return(uuid)'::regprocedure)) = 0
         OR position('v_cho_am' IN pg_get_functiondef('public.post_stock_issue(uuid)'::regprocedure)) = 0
       THEN 'CHƯA — trả NCC / phiếu xuất kho vẫn chặn tồn âm dù đã bật cho bán vượt tồn'
       ELSE 'OK — đã vá' END,
  CASE WHEN (SELECT bool_or(allow_oversell) FROM organizations) THEN 'Đang bật cho bán vượt tồn' ELSE 'Đang tắt cho bán vượt tồn' END
UNION ALL
-- 62. Mig 223 — nhân viên nghỉ việc: bàn giao khách + công nợ về NPP
SELECT 62, 'Mig 223 (Nhân viên nghỉ việc, nợ về NPP)',
  CASE WHEN to_regprocedure('public.cho_nhan_vien_nghi(uuid)') IS NULL
         OR to_regprocedure('public.giao_cong_no_npp(uuid,uuid)') IS NULL
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_cong_no_giu_ve_npp')
       THEN 'CHƯA — xoá nhân viên đã có chứng từ báo lỗi, chưa có Cho nghỉ việc'
       ELSE 'OK — đã vá' END,
  CASE WHEN to_regprocedure('public.cho_nhan_vien_nghi(uuid)') IS NULL THEN ''
       ELSE 'Nợ NPP đang giữ (chưa phân lại): ' || (SELECT count(*) FROM receivables
              WHERE status <> 'paid' AND (to_jsonb(receivables) ->> 've_npp_luc') IS NOT NULL) END
UNION ALL
-- 63. Mig 224 — đánh dấu hoá đơn đã soạn hàng
SELECT 63, 'Mig 224 (Đánh dấu đã soạn hàng)',
  CASE WHEN to_regprocedure('public.danh_dau_soan_hang(uuid[],boolean)') IS NULL
       THEN 'CHƯA — màn Soạn hàng không lọc / đánh dấu được hoá đơn đã soạn'
       ELSE 'OK — đã vá' END,
  ''
UNION ALL
-- 64. Mig 225 — lượt soạn hàng (nhặt tổng → chia rổ → hoàn tất), dùng chung máy tính + điện thoại
SELECT 64, 'Mig 225 (Lượt soạn hàng)',
  CASE WHEN to_regclass('public.luot_soan') IS NULL OR to_regprocedure('public.hoan_tat_luot_soan(uuid)') IS NULL
       THEN 'CHƯA — màn Soạn hàng không lưu được lượt nhặt / chia rổ'
       ELSE 'OK — đã vá' END,
  CASE WHEN to_regclass('public.luot_soan') IS NULL THEN ''
       ELSE 'Lượt đang soạn: ' || (SELECT count(*) FROM luot_soan WHERE trang_thai = 'dang_soan') END
UNION ALL
-- 65. Mig 226 — sửa lỗi bán hàng: quyền giảm giá chốt ở máy chủ, ngày đơn giờ VN, mốc gửi thẳng, SL > 0
SELECT 65, 'Mig 226 (Quyền giảm giá ở máy chủ, ngày đơn giờ VN)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_quyen_gia_dong_don')
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_quyen_giam_don')
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_don_moi_moc_gui')
         OR (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d
             JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
             WHERE d.adrelid = 'public.sales_orders'::regclass AND a.attname = 'order_date') NOT ILIKE '%vn_today%'
       THEN 'CHƯA — NVBH ghi được giảm giá vượt quyền qua RPC; đơn 0h–7h mang ngày hôm qua'
       ELSE 'OK — đã vá' END,
  'Dòng đơn SL ≤ 0 / giá âm: ' || (SELECT count(*) FROM sales_order_lines WHERE quantity <= 0 OR unit_price < 0 OR line_discount < 0)
    || ' · NV bật giảm giá: ' || (SELECT count(*) FROM users WHERE role NOT IN ('owner', 'accountant') AND allow_discount)
UNION ALL
-- 66. Mig 227 — ngày VN cho HĐ / phiếu thu, khoá ghi thẳng công nợ NCC + credited_at, phiếu trả giá / thuế âm,
--     huỷ riêng phiếu kho của chứng từ đã đảo, Sửa HĐ giữ người giữ nợ
SELECT 66, 'Mig 227 (HĐ / trả hàng / công nợ / NCC — lỗi đội test 04/10)',
  CASE WHEN position('(mig 227)' IN pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) = 0
         OR position('(mig 227)' IN pg_get_functiondef('public.create_cash_receipt(jsonb)'::regprocedure)) = 0
         OR position('(mig 227)' IN pg_get_functiondef('public.reissue_invoice(uuid, jsonb)'::regprocedure)) = 0
         OR position('(mig 227)' IN pg_get_functiondef('public.cancel_stock_entry(uuid, text)'::regprocedure)) = 0
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_khoa_ghi_thang_no_ncc')
       THEN 'CHƯA — HĐ / phiếu thu 0h–7h mang ngày hôm qua, công nợ NCC ghi thẳng được, huỷ riêng được phiếu kho của HĐ đã huỷ'
       ELSE 'OK — đã vá' END,
  'NCC paid ≠ Σ phiếu chi: ' || (SELECT count(*) FROM payables p
      WHERE abs(COALESCE(p.paid, 0) - COALESCE((SELECT sum(pp.amount) FROM payable_payments pp WHERE pp.payable_id = p.id), 0)) >= 0.01)
  || ' · dòng trả giá / thuế âm: ' || (SELECT count(*) FROM return_lines WHERE unit_price < 0 OR vat_rate < 0 OR vat_rate > 1)
  || ' · phiếu kho của chứng từ đã đảo bị huỷ riêng: ' || (SELECT count(*) FROM stock_entries se WHERE se.status = 'cancelled'
      AND (se.notes LIKE 'Hoàn kho do huỷ hóa đơn %' OR se.notes LIKE 'Nhập lại từ phiếu trả %'
           OR EXISTS (SELECT 1 FROM sales_invoices si WHERE si.stock_entry_id = se.id AND si.status <> 'posted')))
  || ' · nợ HĐ bị đẩy về NPP lúc Sửa HĐ: ' || (SELECT count(*) FROM receivables r JOIN sales_invoices si ON si.id = r.invoice_id
      WHERE si.replaced_from IS NOT NULL AND r.ve_npp_luc = si.created_at)
UNION ALL
-- 67. Mig 228 — cổng vai 166, thẻ kho theo kho, kiểm kê số lẻ, mã đơn / mã PO theo NPP, giá vốn + mốc ngày giờ VN,
--     phải thu trên bảng cân đối trừ dư có
SELECT 67, 'Mig 228 (Sửa lỗi kho & báo cáo)',
  CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosrc LIKE '%(mig 166)%'
               AND proname IN ('post_stock_issue', 'complete_supplier_return', 'cancel_supplier_return')) < 3
         OR (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
               WHERE attrelid = 'public.stock_entry_lines'::regclass AND attname = 'quantity') <> 'numeric'
         OR to_regclass('public.idx_sales_orders_code') IS NULL
         OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_orders_order_code_key')
         OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_po_code_key')
         -- Mig 266: finance_pnl không đọc phiếu kho theo giờ ghi sổ nữa (giá vốn theo ngày HĐ × giá nhập) — hết mốc giờ VN.
         OR (position('Asia/Ho_Chi_Minh' IN pg_get_functiondef('public.finance_pnl(date,date)'::regprocedure)) = 0
             AND position('_gia_nhap_don_vi' IN pg_get_functiondef('public.finance_pnl(date,date)'::regprocedure)) = 0)
         OR position('Asia/Ho_Chi_Minh' IN pg_get_functiondef('public.finance_cash_flow(date,date)'::regprocedure)) = 0
         OR position('Đảo phiếu trả' IN pg_get_functiondef('public.bao_cao_so_ban(date,date)'::regprocedure)) = 0
         OR position(':dich' IN pg_get_viewdef('public.v_stock_movements'::regclass)) = 0
       THEN 'CHƯA — NVBH ghi sổ được phiếu xuất kho / trả NCC; thẻ kho theo kho sai khi chuyển kho; kiểm kê số lẻ không lưu; NPP thứ hai trùng mã đơn; giá vốn P&L gồm HĐ huỷ, lệch ngày UTC'
       ELSE 'OK — đã vá' END,
  'Thẻ kho ≠ tồn lô theo kho: ' || (
    SELECT count(*) FROM (
      SELECT b.org_id, b.product_id, b.warehouse_zone, sum(b.qty_on_hand) AS ton
        FROM batches b GROUP BY 1, 2, 3) t
     WHERE abs(t.ton - COALESCE((SELECT sum(m.signed_qty_in_base_uom) FROM v_stock_movements m
                                  WHERE m.org_id = t.org_id AND m.product_id = t.product_id
                                    AND m.warehouse_zone = t.warehouse_zone AND m.entry_status = 'posted'), 0)) > 0.0001)
    || ' mặt hàng-kho (dữ liệu cũ / lô đổi kho tự động có thể lệch)'
UNION ALL
-- 68. Mig 229 — giá trần chốt ở máy chủ (chủ nhà 04/10/2026: "có")
SELECT 68, 'Mig 229 (Giá trần ở máy chủ)',
  CASE WHEN position('PRICE_OVER_CEILING' IN pg_get_functiondef('public._chot_gia_dong_don()'::regprocedure)) = 0
       THEN 'CHƯA — NVBH gọi thẳng RPC / ghi thẳng dòng đơn thì nâng giá bao nhiêu cũng được'
       ELSE 'OK — đã vá' END,
  'NVBH được sửa giá: ' || (SELECT count(*) FROM users WHERE role = 'sales' AND allow_price_edit)
UNION ALL
-- 69. Mig 230 — giá trần phiếu trả chốt ở máy chủ (chủ nhà 04/10/2026: "chặn giá trần cho phiếu trả hàng luôn")
SELECT 69, 'Mig 230 (Giá trần phiếu trả ở máy chủ)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_gia_tran_dong_tra')
       THEN 'CHƯA — gọi thẳng RPC lập phiếu trả thì đặt giá trả cao bao nhiêu cũng được'
       ELSE 'OK — đã vá' END,
  ''
UNION ALL
-- 70. Mig 231 — công nợ NCC không kẹp dòng âm (phiếu trả NCC trừ vào tổng còn phải trả)
SELECT 70, 'Mig 231 (Công nợ NCC trừ phiếu trả NCC)',
  CASE WHEN position('GREATEST' IN pg_get_functiondef('public.payables_summary(timestamptz)'::regprocedure)) > 0
       THEN 'CHƯA — tổng còn phải trả NCC không trừ phiếu trả NCC'
       ELSE 'OK — đã vá' END,
  'Dòng NCC âm đang mở: ' || (SELECT count(*) FROM payables WHERE amount < 0 AND status <> 'paid')
UNION ALL
-- 71. Mig 232 — NCC: chặn xoá khi đã có chứng từ, gộp NCC, hồ sơ pháp lý (chủ nhà 05/10/2026: "Xem lại phần xóa
--     NCC?" · "Thêm chức năng gộp NCC")
SELECT 71, 'Mig 232 (NCC: chặn xoá có chứng từ · gộp NCC · hồ sơ pháp lý)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ncc_chan_xoa')
         OR to_regprocedure('public.gop_nha_cung_cap(uuid,uuid)') IS NULL
         OR to_regprocedure('public.so_chung_tu_ncc(uuid)') IS NULL
         OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'suppliers' AND column_name = 'registered_address')
       THEN 'CHƯA — xoá NCC đã có phiếu nhập ra lỗi khoá ngoại thô / lặng lẽ gỡ NCC khỏi phiếu kho + mặt hàng; chưa gộp được NCC'
       ELSE 'OK — đã vá' END,
  'NCC trùng tên (cùng NPP): ' || (SELECT count(*) FROM (SELECT org_id, lower(btrim(name)) FROM suppliers
                                                         GROUP BY 1, 2 HAVING count(*) > 1) d)
UNION ALL
-- 72. Mig 233 — xoá NCC qua RPC, chỉ Chủ NPP, hỏi xoá kèm mặt hàng (chủ nhà 05/10/2026: "Hỏi lại có muốn xoá mặt
--     hàng kèm ncc không? … Nếu mặt hàng có trong các phiếu -> đổi về ngừng bán" · "Chỉ NPP được xoá")
SELECT 72, 'Mig 233 (Xoá NCC: chỉ Chủ NPP · kèm mặt hàng / ngừng bán)',
  CASE WHEN to_regprocedure('public.xoa_nha_cung_cap(uuid,boolean)') IS NULL
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ncc_xoa_qua_rpc')
       THEN 'CHƯA — NCC chỉ còn mặt hàng không xoá được; quản lý / thủ kho xoá thẳng NCC từ trình duyệt được'
       ELSE 'OK — đã vá' END,
  'NCC chưa có chứng từ, chỉ còn mặt hàng: ' || (SELECT count(DISTINCT p.primary_supplier_id) FROM products p
    WHERE p.primary_supplier_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM purchase_invoices x WHERE x.supplier_id = p.primary_supplier_id)
      AND NOT EXISTS (SELECT 1 FROM supplier_returns x WHERE x.supplier_id = p.primary_supplier_id)
      AND NOT EXISTS (SELECT 1 FROM payables x WHERE x.supplier_id = p.primary_supplier_id)
      AND NOT EXISTS (SELECT 1 FROM purchase_orders x WHERE x.supplier_id = p.primary_supplier_id)
      AND NOT EXISTS (SELECT 1 FROM stock_entries x WHERE x.supplier_id = p.primary_supplier_id))
UNION ALL
-- 73. Mig 234 — bảng giá nhập, phiếu nhập hoàn thành tự cập nhật giá (chủ nhà 06/10/2026: "lưu giá nhập load lại khi làm
--     đơn, nếu giá có thay đổi thì tự cập nhật thay đổi").
SELECT 73, 'Mig 234 (Bảng giá nhập · tự cập nhật theo phiếu nhập)',
  CASE WHEN to_regclass('public.purchase_price_lists') IS NULL
         OR to_regprocedure('public.luu_gia_nhap(jsonb)') IS NULL
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_gia_nhap_tu_phieu')
       THEN 'CHƯA — chạy migration 234' ELSE 'OK — đã vá' END,
  CASE WHEN to_regclass('public.purchase_price_lists') IS NULL THEN 'Chưa có bảng giá nhập'
       ELSE 'Số giá nhập đã lưu: ' || (SELECT count(*) FROM purchase_price_lists)::text END
UNION ALL
-- 74. Mig 235 — sửa tại chỗ phiếu nhập đã bán hàng ra; huỷ / sửa phiếu trả NCC không kẹt lô đã đóng (chủ nhà
--     06/10/2026: "những phiếu nhập hàng từ NCC đã bán hàng ra không sửa được, tao muốn sửa được").
SELECT 74, 'Mig 235 (Sửa phiếu nhập đã bán · sửa phiếu trả NCC)',
  CASE WHEN to_regprocedure('public.sua_phieu_nhap(uuid,jsonb,jsonb)') IS NULL
         OR position('LO_DA_DONG: Không huỷ' IN pg_get_functiondef('public.cancel_supplier_return(uuid,text)'::regprocedure)) > 0
       THEN 'CHƯA — chạy migration 235' ELSE 'OK — đã vá' END,
  'Phiếu nhập hoàn thành có hàng đã xuất (nay sửa được): ' || (
    SELECT count(*) FROM purchase_invoices pi
    WHERE pi.status = 'completed'
      AND EXISTS (SELECT 1 FROM stock_entry_lines sel JOIN batches b ON b.id = sel.batch_id
                  WHERE sel.entry_id = pi.stock_entry_id AND b.qty_on_hand <> b.qty_initial))::text
UNION ALL
-- 75. Mig 236 — sửa phiếu nhập đã hoàn thành báo "UPDATE requires a WHERE clause" (chủ nhà 08/10/2026): Supabase nạp
--     safeupdate cho lượt gọi API, câu UPDATE bảng tạm không WHERE trong sua_phieu_nhap (mig 235) bị chặn.
SELECT 75, 'Mig 236 (Sửa phiếu nhập đã hoàn thành chạy được qua API)',
  CASE WHEN to_regprocedure('public.sua_phieu_nhap(uuid,jsonb,jsonb)') IS NULL
         OR position('WHERE quantity > 0 AND cf > 0' IN pg_get_functiondef(to_regprocedure('public.sua_phieu_nhap(uuid,jsonb,jsonb)'))) = 0
       THEN 'CHƯA — chạy migration 236 (sửa phiếu nhập đã hoàn thành báo "UPDATE requires a WHERE clause")'
       ELSE 'OK — đã vá' END,
  'Lượt gọi API nạp safeupdate: ' || CASE WHEN EXISTS (
      SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
      WHERE r.rolname = 'authenticator' AND array_to_string(s.setconfig, ',') ILIKE '%safeupdate%')
    THEN 'có — UPDATE / DELETE trong hàm phải có WHERE' ELSE 'không thấy' END
UNION ALL
-- 76. Mig 237 — phiếu trả hàng đánh số PT-xxxx (chủ nhà 08/10/2026: "Phiếu trả hàng : đánh số bình thường. dùng PT");
--     mã HĐ / đơn / phiếu nhập / phiếu trả không bị cắt khi qua số 9999 (lpad cắt → trùng mã → không lập được chứng từ).
SELECT 76, 'Mig 237 (Phiếu trả PT-xxxx · mã chứng từ qua 9999)',
  CASE WHEN to_regprocedure('public._so_chung_tu(integer)') IS NULL
         OR public._ma_phieu_tra(12345) IS DISTINCT FROM 'PT-12345'
         OR public._inv_code(10000, 0) IS DISTINCT FROM 'HD-10000'
         OR public._order_code(10000, 0) IS DISTINCT FROM 'DH-10000'
         OR position('_so_chung_tu' IN pg_get_functiondef('public.next_purchase_receipt_code(uuid)'::regprocedure)) = 0
       THEN 'CHƯA — chạy migration 237 (phiếu trả còn TH-; chứng từ thứ 10.000 sẽ trùng mã)'
       ELSE 'OK — đã vá' END,
  'Phiếu trả còn số TH-: ' || (SELECT count(*) FROM returns WHERE return_code LIKE 'TH-%')
    || ' · số chạy lớn nhất: HĐ ' || COALESCE((SELECT max(invoice_seq) FROM sales_invoices), 0)
    || ' / đơn ' || COALESCE((SELECT max(order_seq) FROM sales_orders), 0)
    || ' / phiếu trả ' || COALESCE((SELECT max(return_seq) FROM returns), 0)
UNION ALL
-- 77. Mig 238 — huỷ được phiếu nhập đã xuất bớt khi NPP cho phép tồn kho âm (chủ nhà 08/10/2026: "Trường hợp cho phép
--     tồn kho âm, hành động huỷ phiếu nhập được cho phép"); lô trừ đúng số đã nhập (về âm số đã xuất), khớp thẻ kho.
SELECT 77, 'Mig 238 (Huỷ phiếu nhập đã xuất bớt khi cho phép tồn âm)',
  CASE WHEN position('v_cho_am' IN pg_get_functiondef('public.cancel_purchase_invoice(uuid,text)'::regprocedure)) = 0
         OR position('b.qty_on_hand - b.qty_initial' IN pg_get_functiondef('public.cancel_purchase_invoice(uuid,text)'::regprocedure)) = 0
       THEN 'CHƯA — chạy migration 238 (huỷ phiếu nhập đã xuất bớt vẫn bị chặn dù cho phép tồn âm)'
       ELSE 'OK — đã vá' END,
  'NPP cho phép tồn âm: ' || (SELECT count(*) FROM organizations WHERE allow_oversell)
    || ' · lô âm của phiếu nhập đã huỷ: ' || (SELECT count(*) FROM batches WHERE qty_on_hand < 0 AND status = 'cancelled')
UNION ALL
-- 78. Mig 239 — công nợ theo NCC có cột hàng trả lại (chủ nhà 08/10/2026: "Phần công nợ theo NCC thêm cột hàng trả lại,
--     đã trả đổi tên thành đã thanh toán cho dễ theo dõi").
SELECT 78, 'Mig 239 (Công nợ theo NCC: cột hàng trả lại)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = 'public.payables_by_supplier()'::regprocedure
                          AND 'total_returned' = ANY (p.proargnames))
       THEN 'CHƯA — chạy migration 239 (màn Công nợ theo NCC hiện "—" ở cột Hàng trả lại)'
       ELSE 'OK — đã vá' END,
  'Phiếu trả NCC đang trừ nợ: ' || (SELECT count(*) FROM supplier_returns WHERE payable_credit_id IS NOT NULL)
UNION ALL
-- 79. Mig 240 — phiếu trả hàng NCC đánh số PTNCC-xxxx, đánh lại cả phiếu cũ (chủ nhà 08/10/2026: "Đổi đầu PTNCC",
--     chọn "Đánh lại cả phiếu cũ"); mã cũ TH-… giữ ở return_code_cu.
SELECT 79, 'Mig 240 (Phiếu trả NCC PTNCC-xxxx)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_danh_so_tra_ncc')
         OR EXISTS (SELECT 1 FROM supplier_returns WHERE return_code IS NULL OR return_code NOT LIKE 'PTNCC-%')
       THEN 'CHƯA — chạy migration 240 (phiếu trả NCC còn mã TH-YYMMDD-HHMMSS)'
       ELSE 'OK — đã vá' END,
  'Phiếu trả NCC: ' || (SELECT count(*) FROM supplier_returns)
    || ' · còn mã TH-: ' || (SELECT count(*) FROM supplier_returns WHERE return_code LIKE 'TH-%')
    || ' · dòng nợ NCC còn số TH-: ' || (SELECT count(*) FROM payables p JOIN supplier_returns s ON s.payable_credit_id = p.id
                                          WHERE p.invoice_number LIKE 'TH-%')
UNION ALL
-- 80. Mig 241 — khôi phục phiếu nhập hàng / phiếu trả NCC đã huỷ (chủ nhà 09/10/2026: "Phiếu nhập hàng, phiếu trả NCC hủy
--     xong phải có đường khôi phục"); phiếu về đúng trạng thái trước khi huỷ.
SELECT 80, 'Mig 241 (Khôi phục phiếu nhập / phiếu trả NCC đã huỷ)',
  CASE WHEN to_regprocedure('public.khoi_phuc_phieu_nhap(uuid)') IS NULL
         OR to_regprocedure('public.khoi_phuc_phieu_tra_ncc(uuid)') IS NULL
       THEN 'CHƯA — chạy migration 241 (nút Khôi phục ở phiếu nhập / phiếu trả NCC đã huỷ báo lỗi không có hàm)'
       ELSE 'OK — đã vá' END,
  'Phiếu nhập đã huỷ: ' || (SELECT count(*) FROM purchase_invoices WHERE status = 'cancelled')
    || ' (từng hoàn thành: ' || (SELECT count(*) FROM purchase_invoices WHERE status = 'cancelled' AND stock_entry_id IS NOT NULL)
    || ') · phiếu trả NCC đã huỷ: ' || (SELECT count(*) FROM supplier_returns WHERE status = 'cancelled')
    || ' (từng gửi: ' || (SELECT count(*) FROM supplier_returns WHERE status = 'cancelled' AND stock_entry_id IS NOT NULL) || ')'
UNION ALL
-- 81. Mig 242 — phiếu chi trả NCC (chủ nhà 09/10/2026: "phiếu chi thêm phần chi cho ncc và chọn NCC là xong … có thể chi
--     trả ncc 1 cục 200 triệu, nhiều hóa đơn nợ"): tiền tự trừ vào khoản nợ cũ nhất, phần dư là trả trước.
SELECT 81, 'Mig 242 (Phiếu chi trả NCC)',
  CASE WHEN to_regclass('public.supplier_payments') IS NULL
         OR to_regprocedure('public.chi_tra_ncc(uuid,numeric,date,text,text,text)') IS NULL
         OR position('_tra_phan_bo_ve_truoc' IN pg_get_functiondef('public.cancel_purchase_invoice(uuid,text)'::regprocedure)) = 0
       THEN 'CHƯA — chạy migration 242 (phiếu chi chưa có loại Trả NCC)'
       ELSE 'OK — đã vá' END,
  -- ⚠ Đếm qua query_to_xml: sổ chưa chạy 242 thì nhắc thẳng tên bảng là cả tệp khám nổ ở bước phân tích.
  CASE WHEN to_regclass('public.supplier_payments') IS NULL THEN 'Chưa có bảng phiếu chi NCC'
       ELSE 'Phiếu chi NCC đang hiệu lực: '
         || (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM public.supplier_payments WHERE status = 'posted'$q$, false, true, '')))[1]::text
         || ' · tiền trả trước còn: '
         || (xpath('/row/n/text()', query_to_xml($q$SELECT COALESCE(sum(p.paid), 0) AS n FROM public.payables p
                                                    JOIN public.supplier_payments s ON s.prepay_payable_id = p.id$q$, false, true, '')))[1]::text END
UNION ALL
-- 82. Mig 243 — bảng cân đối có dòng "Trả trước cho NCC" (chủ nhà 11/10/2026: "thêm dòng trả trước cho NCC vào"): công nợ
--     NCC ròng theo từng NCC — ròng âm (trả dư, hàng trả vượt nợ) là tài sản, không bị kẹp mất.
SELECT 82, 'Mig 243 (Bảng cân đối: Trả trước cho NCC)',
  CASE WHEN position('supplier_prepayments' IN pg_get_function_result('public.finance_balance_sheet(date)'::regprocedure)) = 0
       THEN 'CHƯA — chạy migration 243 (bảng cân đối chưa có dòng Trả trước cho NCC)'
       ELSE 'OK — đã vá' END,
  'NCC đang có trả trước: '
    || (SELECT count(*) FROM (SELECT 1 FROM payables WHERE status <> 'paid' GROUP BY org_id, supplier_id
                               HAVING sum(amount - COALESCE(paid, 0)) < 0) x)
    || ' · tổng: '
    || (SELECT COALESCE(sum(-r), 0) FROM (SELECT sum(amount - COALESCE(paid, 0)) AS r FROM payables WHERE status <> 'paid'
                                          GROUP BY org_id, supplier_id) x WHERE r < 0)
UNION ALL
-- 83. Mig 244 — duyệt ảnh + vị trí điểm bán (chủ nhà 12/10/2026: "Chủ NPP đã phê duyệt thì khi thay đổi hoặc xoá
--     ảnh+vị trí cần nhà phân phối phê duyệt"): đã duyệt thì NVBH đổi / xoá phải gửi yêu cầu.
SELECT 83, 'Mig 244 (Duyệt ảnh + vị trí điểm bán)',
  CASE WHEN to_regclass('public.customer_photo_requests') IS NULL
         OR to_regprocedure('public.duyet_yeu_cau_anh_diem_ban(uuid[],boolean,text)') IS NULL
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_khoa_anh_diem_ban')
         OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_khoa_vi_tri_diem_ban')
       THEN 'CHƯA — chạy migration 244 (ảnh / vị trí điểm bán chưa có bước duyệt)'
       ELSE 'OK — đã vá' END,
  -- ⚠ Đếm qua query_to_xml: sổ chưa chạy 244 thì nhắc thẳng tên bảng / cột là cả tệp khám nổ ở bước phân tích.
  CASE WHEN to_regclass('public.customer_photo_requests') IS NULL THEN 'Chưa có bảng yêu cầu đổi ảnh'
       ELSE 'Điểm bán đã duyệt ảnh: '
         || (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM public.customers WHERE photo_approved_at IS NOT NULL$q$, false, true, '')))[1]::text
         || ' · yêu cầu đang chờ duyệt: '
         || (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM public.customer_photo_requests WHERE status = 'pending'$q$, false, true, '')))[1]::text END
UNION ALL
-- 84. Mig 245 — tìm khách đã có trước khi tạo CHỈ khớp ĐÚNG số (chủ nhà 15/10/2026: "nhập đúng số điện thoại của khách
--     thì khách mới hiện ra"). Bản cũ khớp từng phần tên / địa chỉ / số → NVBH thấy khách NV khác phụ trách.
SELECT 84, 'Mig 245 (Tìm khách đã có: chỉ đúng số điện thoại)',
  CASE WHEN (SELECT position('tim_kd' IN prosrc) > 0 OR position('^0[0-9]{9,10}$' IN prosrc) = 0
             FROM pg_proc WHERE proname = 'search_customer_dupes' AND pronamespace = 'public'::regnamespace)
       THEN 'CHƯA — chạy migration 245 (gõ tên / địa chỉ / số dở vẫn ra khách của nhân viên khác)'
       ELSE 'OK — đã vá' END,
  'Khách có SĐT: ' || (SELECT count(*) FROM customers WHERE coalesce(phone, '') <> '')
UNION ALL
-- 85. Mig 246 — bàn giao khách giữa nhân viên + hàng khách đã lấy (chủ nhà 15/10/2026: "Gán cho toàn bộ khách hàng của nv
--     A cho nv B … dskh tuyến đó, đã lấy hàng gì, số lượng, hàng cty nào mà nv đó làm"). Thiếu dấu bàn giao thì nợ đã chuyển
--     cho NV nhận quay về NV cũ ở lần sửa hoá đơn / trả hàng kế tiếp.
SELECT 85, 'Mig 246 (Bàn giao khách + hàng khách đã lấy)',
  CASE WHEN to_regprocedure('public.ban_giao_khach(uuid, text, text, uuid, text[], uuid[], date, uuid[], boolean, boolean)') IS NULL
         OR to_regprocedure('public.hang_khach_da_lay(uuid, uuid[], date, text[])') IS NULL
         OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                         WHERE table_schema = 'public' AND table_name = 'receivables' AND column_name = 'giao_tu_nv')
         OR position('(mig 246)' IN pg_get_functiondef('public.reissue_invoice(uuid, jsonb)'::regprocedure)) = 0
       THEN 'CHƯA — chạy migration 246 (chưa bàn giao khách hàng loạt; NV chưa xem được hàng khách đã lấy)'
       ELSE 'OK — đã vá' END,
  -- ⚠ Đếm qua query_to_xml: sổ chưa chạy 246 thì nhắc thẳng tên bảng / cột là cả tệp khám nổ ở bước phân tích.
  CASE WHEN to_regclass('public.ban_giao_khach_log') IS NULL THEN 'Chưa có nhật ký bàn giao'
       ELSE 'Lượt bàn giao: '
         || (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM public.ban_giao_khach_log$q$, false, true, '')))[1]::text
         || ' · khoản nợ mang dấu bàn giao: '
         || (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM public.receivables WHERE giao_tu_nv IS NOT NULL$q$, false, true, '')))[1]::text END
UNION ALL
-- 86. Mig 247 — Sửa HĐ giữ hệ số quy đổi của tờ cũ (chủ nhà 16/10/2026: "đổi hệ số quy đổi trong danh mục (vd thùng 24 → 20)
--     rồi Sửa một hoá đơn cũ, thì tờ mới lấy hệ số mới chứ không giữ số cũ"). Chưa vá thì Sửa HĐ làm lệch kho.
SELECT 86, 'Mig 247 (Sửa HĐ giữ hệ số quy đổi của tờ cũ)',
  CASE WHEN position('(mig 247)' IN pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) = 0
         OR position('(mig 247)' IN pg_get_functiondef('public.reissue_invoice(uuid, jsonb)'::regprocedure)) = 0
         OR to_regprocedure('public._chuan_he_so_dong_hoa_don(jsonb, uuid)') IS NULL
       THEN 'CHƯA — chạy migration 247 (Sửa HĐ lấy hệ số danh mục hiện tại, kho lệch khi danh mục đã đổi)'
       ELSE 'OK — đã vá' END,
  -- Dòng của các tờ ĐÃ sửa trước đây có hệ số khác tờ cũ cùng mặt hàng + đơn vị (bị lỗi cũ — chỉ đếm, không tự sửa).
  'Dòng Sửa HĐ lệch hệ số tờ cũ (từ trước): ' || (SELECT count(*)
     FROM sales_invoices sn
     JOIN sales_invoice_lines ln ON ln.invoice_id = sn.id
     JOIN sales_invoice_lines lo ON lo.invoice_id = sn.replaced_from
                                AND lo.product_id = ln.product_id AND lo.unit_name = ln.unit_name
    WHERE sn.replaced_from IS NOT NULL AND lo.conversion_factor > 0 AND ln.conversion_factor <> lo.conversion_factor)
UNION ALL
-- 87. Mig 248 — "Bàn giao khách" chỉ chủ NPP / quản lý (chủ nhà 20/10/2026: "sao tk nhân viên bán hàng lại có bàn giao
--     khách nhỉ"). Màn Phân quyền từng chép quyền mô-đun Khách hàng sang ô này; bấm Lưu là ghi thật cho NVBH.
SELECT 87, 'Mig 248 (Bàn giao khách — trả quyền về mặc định)',
  CASE WHEN EXISTS (SELECT 1 FROM public.role_permissions
                     WHERE module = 'customers.handover' AND role NOT IN ('owner', 'manager') AND allowed)
       THEN 'CHƯA — chạy migration 248 (vai ngoài chủ NPP / quản lý đang có Bàn giao khách)'
       ELSE 'OK — đã vá' END,
  'NV được cấp riêng Bàn giao khách: ' || (SELECT count(*) FROM public.user_permission_overrides o
     JOIN public.users u ON u.id = o.user_id
    WHERE o.permission_key LIKE 'customers.handover.%' AND o.granted AND u.role NOT IN ('owner', 'manager'))
UNION ALL
-- 88. Mig 249 — khoá tìm của bảng chứng từ lưu sẵn (chủ nhà 20/10/2026: "Kiểm tra giúp tao sao tìm kiếm số hóa đơn trong
--     danh sách hóa đơn chậm thế ?"). Chưa vá: mỗi lần gõ tìm, máy chủ tính lại khoá cho MỌI chứng từ của mọi câu
--     (danh sách, đếm, cộng tiền…) — sổ 40.000 hoá đơn đo ra ~44 giây một câu.
SELECT 88, 'Mig 249 (Khoá tìm chứng từ lưu sẵn — tìm số HĐ / đơn / phiếu nhanh)',
  CASE WHEN (SELECT count(*) FROM pg_attribute a
              WHERE a.attname = 'tim_kd' AND NOT a.attisdropped AND a.attgenerated = ''
                AND a.attrelid IN (SELECT to_regclass('public.' || b) FROM unnest(ARRAY['sales_orders', 'sales_invoices',
                      'returns', 'stock_entries', 'batches', 'payables', 'cash_receipts', 'users', 'invoices']) b)) < 9
         OR (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_zzzz_tim_kd') < 9
       THEN 'CHƯA — chạy migration 249 (tìm số hoá đơn / đơn / phiếu tính lại khoá từng dòng — chậm)'
       WHEN EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'tim_kd' AND pronamespace = 'public'::regnamespace)
       THEN 'LỆCH — còn hàm cột tính tim_kd(<bảng>), chạy lại migration 249'
       ELSE 'OK — đã vá' END,
  -- Trigger có giữ khoá đúng không: soát 500 HĐ + 500 đơn mới nhất. Qua query_to_xml — sổ chưa chạy mig 249 thì cột
  -- chưa có, gọi thẳng là cả phiếu khám báo lỗi ngay lúc dịch câu.
  CASE WHEN (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_zzzz_tim_kd') < 9 THEN ''
       ELSE 'Khoá lệch (500 HĐ + 500 đơn mới nhất): ' || (xpath('/row/n/text()', query_to_xml($q$SELECT
         (SELECT count(*) FROM (SELECT invoice_code, tim_kd FROM public.sales_invoices ORDER BY created_at DESC LIMIT 500) x
           WHERE tim_kd IS DISTINCT FROM public.khoa_tim_ds(VARIADIC ARRAY[invoice_code::text]))
       + (SELECT count(*) FROM (SELECT order_code, tim_kd FROM public.sales_orders ORDER BY created_at DESC LIMIT 500) x
           WHERE tim_kd IS DISTINCT FROM public.khoa_tim_ds(VARIADIC ARRAY[order_code::text])) AS n$q$,
         false, true, '')))[1]::text END
UNION ALL
-- 89. Mig 250 — soát quyền tính một lần mỗi câu (chủ nhà 20/10/2026: "làm tương tự cho tìm kiếm các danh sách khác").
--     Chưa vá: chính sách RLS gọi user_org_id() / user_role() / auth.uid() lại cho TỪNG dòng — mọi danh sách chậm.
--     Có rồi mà vẫn còn chính sách gọi thẳng: một migration sau đã thêm chính sách quên bọc → chạy
--     `SELECT public._rls_tinh_mot_lan_ap();` là xong.
SELECT 89, 'Mig 250 (Soát quyền tính một lần mỗi câu — mọi danh sách nhanh hơn)',
  CASE WHEN to_regprocedure('public._rls_tinh_mot_lan(text)') IS NULL
       THEN 'CHƯA — chạy migration 250 (soát quyền tính lại từng dòng — danh sách chậm)'
       WHEN (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
              WHERE c.relnamespace = 'public'::regnamespace
                AND (public._rls_tinh_mot_lan(pg_get_expr(p.polqual, p.polrelid)) IS DISTINCT FROM pg_get_expr(p.polqual, p.polrelid)
                     OR public._rls_tinh_mot_lan(pg_get_expr(p.polwithcheck, p.polrelid)) IS DISTINCT FROM pg_get_expr(p.polwithcheck, p.polrelid))$q$,
              false, true, '')))[1]::text <> '0'
       THEN 'LỆCH — còn chính sách gọi thẳng hàm quyền: chạy SELECT public._rls_tinh_mot_lan_ap();'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 90. Mig 251 — tắt JIT cho câu hỏi của app (chủ nhà 20/10/2026: "làm tương tự cho tìm kiếm các danh sách khác").
--     Chưa vá mà sổ đang bật JIT: mỗi câu danh sách mất ~0,9 giây để Postgres biên dịch, trang chủ có lúc 4,9 giây.
--     Cột cuối cho biết sổ có bật JIT không (bản Postgres cũ mặc định bật).
SELECT 90, 'Mig 251 (Tắt JIT cho app — danh sách / trang chủ không mất ~1 giây biên dịch)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole, unnest(s.setconfig) c
                     WHERE r.rolname = 'authenticated' AND c = 'jit=off')
       THEN 'OK — đã vá'
       WHEN current_setting('jit') = 'off'
       THEN 'OK — sổ vốn tắt JIT (mig 251 chỉ để chắc)'
       ELSE 'CHƯA — chạy migration 251 (JIT đang bật cho app: mỗi câu danh sách mất ~0,9 giây biên dịch)' END,
  'jit mặc định của sổ: ' || current_setting('jit')
UNION ALL
-- 91. Mig 252 — tắt JIT ở vai ĐĂNG NHẬP của API (authenticator) + anon (chủ nhà 24/10/2026: pg_stat_statements cho thấy
--     danh sách hoá đơn ~3 giây/câu; tái hiện: JIT bật 4.245 ms, tắt 11 ms). Khác mig 251: Postgres tự áp lúc mở kết
--     nối, không phụ thuộc PostgREST có áp cài đặt của vai giả lập hay không.
SELECT 91, 'Mig 252 (Tắt JIT ở vai đăng nhập authenticator + anon — không phụ thuộc PostgREST)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole, unnest(s.setconfig) c
                     WHERE r.rolname = 'authenticator' AND c = 'jit=off')
       THEN 'OK — đã vá'
       WHEN current_setting('jit') = 'off'
       THEN 'OK — sổ vốn tắt JIT (mig 252 chỉ để chắc)'
       ELSE 'CHƯA — chạy migration 252 (danh sách hoá đơn có thể mất ~3 giây biên dịch mỗi câu)' END,
  coalesce((SELECT string_agg(r.rolname || ': ' || c, '; ') FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole, unnest(s.setconfig) c
             WHERE r.rolname IN ('authenticator', 'anon', 'authenticated') AND c LIKE 'jit=%'), 'chưa vai nào tắt')
UNION ALL
-- 92. Mig 253 — RPC điểm bán thiếu ảnh / chờ duyệt lọc + phân trang trên máy chủ (chủ nhà 23/10/2026 "load trang chậm
--     lắm": màn Điểm bán cần cập nhật kéo cả sổ khách + cả bảng ảnh về máy, điện thoại 5,9 giây). Chưa có thì màn vẫn
--     chạy theo cách cũ (chậm), không sai số.
SELECT 92, 'Mig 253 (RPC khach_thieu_anh / khach_cho_duyet_anh — màn Điểm bán cần cập nhật không kéo cả sổ khách)',
  CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
              AND proname IN ('khach_thieu_anh', 'khach_cho_duyet_anh')) = 2
       THEN 'OK — đã vá'
       ELSE 'CHƯA — chạy migration 253 (màn Điểm bán cần cập nhật đang kéo cả sổ khách về máy)' END, ''
UNION ALL
-- 93. Mig 254 — số phiên sổ khách bán hàng (đợt 4 tốc độ: POS / bán hàng mở là kéo cả sổ khách ≈570 KB dù khách chưa
--     đổi; có số phiên thì máy dùng lại bản lưu như đã làm với hàng ở mig 209). Chưa có thì vẫn tải lại mỗi lần, không sai số.
SELECT 93, 'Mig 254 (Số phiên sổ khách bán hàng — POS / bán hàng không kéo lại cả sổ khách khi khách chưa đổi)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'danh_muc_ban_phien' AND column_name = 'phien_khach')
       THEN 'CHƯA — chạy migration 254 (POS / bán hàng đang tải lại cả sổ khách mỗi lần mở)'
       WHEN (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_phien_khach_ban' AND NOT tgisinternal) < 5
       THEN 'LỆCH — thiếu trigger (cần 5: customers, customer_groups, customer_assignments, user_permission_overrides, role_permissions), chạy lại mig 254'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 94. Mig 255 — RPC tồn kho gộp / lọc / tìm / phân trang trên máy chủ (đợt 4 tốc độ: màn Kho hàng kéo cả bảng tồn + cả
--     2.500 mặt hàng về máy). Chưa có thì màn vẫn chạy theo cách cũ (chậm), không sai số.
SELECT 94, 'Mig 255 (RPC ton_kho_trang — màn Kho hàng không kéo cả bảng tồn + cả danh mục hàng về máy)',
  CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'ton_kho_trang') = 1
       THEN 'OK — đã vá'
       ELSE 'CHƯA — chạy migration 255 (màn Kho hàng đang kéo cả bảng tồn + cả danh mục hàng về máy)' END, ''
UNION ALL
-- 95. Mig 256 — báo cáo đọc nhanh (chủ nhà 29/10/2026: "Đọc số bán hàng hỏng: … Máy chủ chưa trả lời sau 10 giây"): hàm
--     báo cáo tắt JIT NGAY TRÊN HÀM (không phụ thuộc vai / kết nối PostgREST) + bao_cao_so_ban bỏ dong_don / dong_hd_goc.
--     Chưa vá: mỗi lần mở báo cáo Bán hàng Postgres ngồi biên dịch JIT ~3 giây, máy chủ bận thì quá giờ. Không sai số.
SELECT 95, 'Mig 256 (Báo cáo đọc nhanh — hàm báo cáo tắt JIT trên hàm, số bán bỏ phần app không đọc)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.bao_cao_so_ban(date, date)')
                         AND 'jit=off' = ANY (coalesce(proconfig, '{}')))
       THEN 'CHƯA — chạy migration 256 (báo cáo Bán hàng mất vài giây biên dịch mỗi lần mở, máy chủ bận thì quá giờ)'
       WHEN position('''dong_don''' IN pg_get_functiondef(to_regprocedure('public.bao_cao_so_ban(date, date)'))) > 0
       THEN 'LỆCH — bao_cao_so_ban còn trả dong_don, chạy lại mig 256'
       WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                     AND proname IN ('bao_cao_cong_no', 'bao_cao_ton_kho', 'dashboard_summary', 'dashboard_top_customers',
                                     'dashboard_channel_revenue', 'finance_pnl', 'finance_cash_flow', 'finance_balance_sheet')
                     AND NOT ('jit=off' = ANY (coalesce(proconfig, '{}'))))
       THEN 'LỆCH — còn hàm báo cáo chưa tắt JIT (cột cuối), chạy lại mig 256'
       ELSE 'OK — đã vá' END,
  coalesce((SELECT 'chưa tắt JIT: ' || string_agg(proname, ', ' ORDER BY proname) FROM pg_proc
             WHERE pronamespace = 'public'::regnamespace
               AND proname IN ('bao_cao_so_ban', 'bao_cao_cong_no', 'bao_cao_ton_kho', 'dashboard_summary', 'dashboard_top_customers',
                               'dashboard_channel_revenue', 'finance_pnl', 'finance_cash_flow', 'finance_balance_sheet')
               AND NOT ('jit=off' = ANY (coalesce(proconfig, '{}')))), '')
UNION ALL
-- 96. Mig 257 — tổng của danh sách cộng trên máy chủ (chủ nhà 01/11/2026: "tìm kiếm trong danh sách (đơn hàng, hóa đơn...)
--     nhiều khi còn chậm … ở pos còn chậm"): view `v_hoa_don_con_lai` (tiền còn lại sau hàng trả, RLS người gọi) + hàm
--     `ton_ban_theo_hang()`. Chưa có thì danh sách / POS đọc theo cách cũ (chậm), không sai số. View THIẾU security_invoker
--     là bỏ qua RLS — NVBH cộng được tiền của cả NPP — báo LỆCH. View chốt cột lúc tạo (`i.*`): migration SAU thêm cột cho
--     sales_invoices mà không dựng lại view thì lọc theo cột mới hỏng → danh sách lùi về cách cũ (chậm) — cũng báo LỆCH.
SELECT 96, 'Mig 257 (Tổng danh sách trên máy chủ — tiền còn lại của HĐ, tồn kho bán một câu)',
  CASE WHEN to_regclass('public.v_hoa_don_con_lai') IS NULL OR to_regprocedure('public.ton_ban_theo_hang()') IS NULL
       THEN 'CHƯA — chạy migration 257 (danh sách Hoá đơn / Đơn hàng cộng tổng bằng cách tải mọi dòng; POS tải từng lô)'
       WHEN NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.v_hoa_don_con_lai')
                         AND 'security_invoker=true' = ANY (coalesce(reloptions, '{}')))
       THEN 'LỆCH — view v_hoa_don_con_lai THIẾU security_invoker (bỏ qua RLS, lộ tiền cả NPP cho NVBH) — chạy lại mig 257'
       WHEN EXISTS (SELECT 1 FROM pg_attribute a
                     WHERE a.attrelid = 'public.sales_invoices'::regclass AND a.attnum > 0 AND NOT a.attisdropped
                       AND NOT EXISTS (SELECT 1 FROM pg_attribute v
                                        WHERE v.attrelid = to_regclass('public.v_hoa_don_con_lai') AND v.attname = a.attname
                                          AND v.attnum > 0 AND NOT v.attisdropped))
       THEN 'LỆCH — view v_hoa_don_con_lai thiếu cột mới của sales_invoices (lọc theo cột ấy hỏng, danh sách lùi về cách chậm) — chạy lại mig 257'
       ELSE 'OK — đã vá' END, ''
UNION ALL
-- 97. Mig 258 — hàm phụ của Xuất hàng + khoá tìm viết plpgsql (chủ nhà 03/11/2026, khách NPP: "Loát chậm quá" · "Mất 3
--     phút"; Xuất hàng TB 1.294 ms): bản `LANGUAGE sql` + `SET search_path` bị lập kế hoạch lại MỖI lần trigger / RPC gọi
--     (khoá tìm 1,45 ms / lần, số đã xuất của dòng đơn 0,45 ms / dòng HĐ, chuẩn hệ số 1,7 ms / lần Xuất hàng). Kết quả
--     y hệt, chỉ nhanh hơn — chưa chạy thì vẫn đúng, chỉ chậm như trước.
SELECT 97, 'Mig 258 (Hàm phụ của Xuất hàng + khoá tìm viết plpgsql — hết lập kế hoạch lại mỗi lần gọi)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                     WHERE p.oid IN (to_regprocedure('public.khong_dau(text)'), to_regprocedure('public.khoa_tim(text)'),
                                     to_regprocedure('public.khoa_tim_ds(text[])'), to_regprocedure('public._da_xuat_cua_dong_don(uuid)'),
                                     to_regprocedure('public._chuan_he_so_dong_hoa_don(jsonb, uuid)'))
                       AND l.lanname <> 'plpgsql')
       THEN 'CHƯA — chạy migration 258 (Xuất hàng / Sửa HĐ / Tạo đơn chậm hơn ~25%, khoá tìm mỗi chứng từ mới ~1,5 ms)'
       WHEN public.khoa_tim('DH-0123') IS DISTINCT FROM 'dh 0123 dh0123 dh123'
         OR public.khoa_tim_ds('Bánh Đậu Xanh', NULL, '') IS DISTINCT FROM 'banh dau xanh banhdauxanh'
       THEN 'LỆCH — khoá tìm ra sai mẫu của mig 205 (ô tìm không khớp trình duyệt) — chạy lại mig 258'
       ELSE 'OK — đã vá' END,
  coalesce((SELECT 'còn LANGUAGE sql: ' || string_agg(p.proname, ', ' ORDER BY p.proname)
              FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
             WHERE p.oid IN (to_regprocedure('public.khong_dau(text)'), to_regprocedure('public.khoa_tim(text)'),
                             to_regprocedure('public.khoa_tim_ds(text[])'), to_regprocedure('public._da_xuat_cua_dong_don(uuid)'),
                             to_regprocedure('public._chuan_he_so_dong_hoa_don(jsonb, uuid)'))
               AND l.lanname <> 'plpgsql'), '')
UNION ALL
-- 98. Mig 259 — đợt 2: 11 hàm phụ của Tạo đơn / Xuất hàng / Sửa HĐ viết plpgsql (chủ nhà 03/11/2026: "làm cả 2"): quyền
--     giảm giá, giảm giá đơn, thuế, mã chứng từ, điều khoản, hôm nay, vai trình duyệt. Kết quả y hệt, chỉ nhanh hơn.
SELECT 98, 'Mig 259 (Hàm phụ đợt 2: quyền giảm giá, mã chứng từ, thuế… viết plpgsql)',
  CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                     WHERE p.oid IN (to_regprocedure('public._quyen_giam_cua(uuid)'), to_regprocedure('public._giam_don_hien_tai(uuid)'),
                                     to_regprocedure('public._thue_hop_le(text)'), to_regprocedure('public._la_trinh_duyet()'),
                                     to_regprocedure('public._giam_gia_don(jsonb, numeric)'), to_regprocedure('public._wf2b_payment_terms_days(text)'),
                                     to_regprocedure('public._so_chung_tu(integer)'), to_regprocedure('public._order_code(integer, integer)'),
                                     to_regprocedure('public._inv_code(integer, integer)'), to_regprocedure('public._ma_phieu_tra(integer)'),
                                     to_regprocedure('public.vn_today()'))
                       AND l.lanname <> 'plpgsql')
       THEN 'CHƯA — chạy migration 259 (Tạo đơn / Sửa HĐ chậm hơn ~10%)'
       WHEN public._order_code(7, 2) IS DISTINCT FROM 'DH-0007-2' OR public._inv_code(12345, 0) IS DISTINCT FROM 'HD-12345'
         OR public._ma_phieu_tra(1) IS DISTINCT FROM 'PT-0001' OR public._thue_hop_le(' 0.1 ') IS DISTINCT FROM 0.1000
         OR public._wf2b_payment_terms_days('net30') IS DISTINCT FROM 30
       THEN 'LỆCH — mã chứng từ / thuế / điều khoản ra sai mẫu — chạy lại mig 259'
       ELSE 'OK — đã vá' END,
  coalesce((SELECT 'còn LANGUAGE sql: ' || string_agg(p.proname, ', ' ORDER BY p.proname)
              FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
             WHERE p.oid IN (to_regprocedure('public._quyen_giam_cua(uuid)'), to_regprocedure('public._giam_don_hien_tai(uuid)'),
                             to_regprocedure('public._thue_hop_le(text)'), to_regprocedure('public._la_trinh_duyet()'),
                             to_regprocedure('public._giam_gia_don(jsonb, numeric)'), to_regprocedure('public._wf2b_payment_terms_days(text)'),
                             to_regprocedure('public._so_chung_tu(integer)'), to_regprocedure('public._order_code(integer, integer)'),
                             to_regprocedure('public._inv_code(integer, integer)'), to_regprocedure('public._ma_phieu_tra(integer)'),
                             to_regprocedure('public.vn_today()'))
               AND l.lanname <> 'plpgsql'), '')
UNION ALL
-- 99. Mig 260 — quyền xem khách tính một lần (chủ nhà 03/11/2026: "làm cả 2"): `customer_select` bỏ vế dò cột created_by trong
--     information_schema (~1,5 ms lập kế hoạch ở MỌI câu đụng bảng khách), thay `user_sells_to_customer(id)` (gọi từng dòng) bằng
--     tập `khach_toi_da_ban()`; phân công xét "của chính tôi" trước. Ai thấy khách nào giữ nguyên.
SELECT 99, 'Mig 260 (Quyền xem khách tính một lần — ai thấy khách nào giữ nguyên)',
  CASE WHEN q IS NULL THEN 'LỆCH — không thấy chính sách customer_select'
       WHEN to_regprocedure('public.khach_toi_da_ban()') IS NULL OR position('user_sells_to_customer' IN q) > 0
         OR position('information_schema' IN q) > 0
       THEN 'CHƯA — chạy migration 260 (mọi câu đụng bảng khách tốn thêm ~1,5 ms lập kế hoạch; sổ khách của NVBH gọi hàm từng dòng)'
       WHEN position('khach_toi_da_ban()' IN q) = 0 OR position('customer_assignments' IN q) = 0
         OR position('created_by' IN q) = 0 OR position('user_has_permission' IN q) = 0
       THEN 'LỆCH — customer_select thiếu vế (vai / xem hết / phân công / tự tạo / đã bán) — báo lại ngay'
       WHEN coalesce(pc, '') NOT LIKE '((user_id = %'
       THEN 'LỆCH nhẹ — "View assignments in org" chưa đảo vế (chỉ chậm hơn, quyền không sai)'
       ELSE 'OK — đã vá' END,
  ''
  FROM (SELECT (SELECT pg_get_expr(polqual, polrelid) FROM pg_policy
                 WHERE polname = 'customer_select' AND polrelid = 'public.customers'::regclass) AS q,
               (SELECT pg_get_expr(polqual, polrelid) FROM pg_policy
                 WHERE polname = 'View assignments in org' AND polrelid = 'public.customer_assignments'::regclass) AS pc) x
UNION ALL
-- 100. Mig 261 — Sửa hoá đơn đổi được khách (chủ nhà 12/11/2026: "E sửa phần sửa hoá đơn cho phép đổi khách hàng (cả trên đt
--      và pos)"): reissue_invoice nhận customer_id — tờ mới, đơn và phiếu trả sang khách mới; đã thu tiền thì chặn.
SELECT 100, 'Mig 261 (Sửa HĐ đổi được khách hàng)',
  CASE WHEN to_regprocedure('public._doi_khach_lap_lai_kiem(uuid, jsonb)') IS NULL
         OR to_regprocedure('public._doi_khach_lap_lai_ap(uuid, uuid[])') IS NULL
         OR position('(mig 261)' IN pg_get_functiondef('public.reissue_invoice(uuid, jsonb)'::regprocedure)) = 0
       THEN 'CHƯA — chạy migration 261 (Sửa HĐ chọn khách khác thì máy chủ báo lỗi / vẫn giữ khách cũ)'
       WHEN has_function_privilege('authenticated', 'public._doi_khach_lap_lai_kiem(uuid, jsonb)', 'EXECUTE')
         OR has_function_privilege('authenticated', 'public._doi_khach_lap_lai_ap(uuid, uuid[])', 'EXECUTE')
       THEN 'LỆCH — hàm phụ đổi khách gọi thẳng được từ trình duyệt (thiếu REVOKE) — báo lại ngay'
       ELSE 'OK — đã vá' END,
  ''
UNION ALL
-- 101. Mig 262 — NVBH chỉ xem đơn của chính mình (chủ nhà 15/11/2026: "Kiểm tra lại quyền xem, sao nhân viên này lại xem được
--      đơn hàng của nhân viên kia"): sales_order_select bỏ nhánh khách phân công + Xem tất cả KH; nhật ký đơn theo quyền xem
--      đơn; get_invoiceable_lines kiểm đúng luật xem đơn.
SELECT 101, 'Mig 262 (NVBH chỉ xem đơn của chính mình)',
  CASE WHEN q IS NULL OR nk IS NULL THEN 'LỆCH — không thấy chính sách sales_order_select / org_iso_oal'
       WHEN position('customer_assignments' IN q) > 0 OR position('customer.view_all' IN q) > 0
         OR position('sales_orders' IN nk) = 0
         OR position('(mig 262)' IN pg_get_functiondef('public.get_invoiceable_lines(uuid)'::regprocedure)) = 0
       THEN 'CHƯA — chạy migration 262 (NVBH còn thấy đơn của NV khác qua khách làm chung / bàn giao / quyền Xem tất cả KH)'
       WHEN position('user_role()' IN q) = 0 OR position('''draft''' IN q) = 0 OR position('driver_id' IN q) = 0
       THEN 'LỆCH — sales_order_select thiếu vế (văn phòng / luật nháp / tài xế) — báo lại ngay'
       ELSE 'OK — đã vá' END,
  ''
  FROM (SELECT (SELECT pg_get_expr(polqual, polrelid) FROM pg_policy
                 WHERE polname = 'sales_order_select' AND polrelid = 'public.sales_orders'::regclass) AS q,
               (SELECT pg_get_expr(polqual, polrelid) FROM pg_policy
                 WHERE polname = 'org_iso_oal' AND polrelid = 'public.order_activity_log'::regclass) AS nk) x
UNION ALL
-- 102. Mig 263 — sàn giá trả (chủ nhà 15/11/2026: "giá trả không được thấp quá 20% giá niêm yết"): trigger trên return_lines.
SELECT 102, 'Mig 263 (Sàn giá trả: không dưới giá niêm yết quá 20%)',
  CASE WHEN NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_gia_san_dong_tra'
                         AND tgrelid = 'public.return_lines'::regclass)
       THEN 'CHƯA — chạy migration 263 (máy chủ còn nhận giá trả thấp tuỳ ý — chỉ màn hình chặn)'
       WHEN has_function_privilege('authenticated', 'public._chot_gia_san_dong_tra()', 'EXECUTE')
       THEN 'LỆCH — hàm trigger sàn gọi thẳng được từ trình duyệt (thiếu REVOKE) — báo lại ngay'
       ELSE 'OK — đã vá' END,
  ''
UNION ALL
-- 103. Mig 264 — Điểm bán cần cập nhật lọc + đếm theo NV chính (chủ nhà 27/11/2026: "thêm lọc theo nhân viên bán hàng để xem
--      nhân viên bán hàng nào còn bao nhiêu điểm chưa cập nhật"). Chưa có thì màn ẩn ô Nhân viên, không sai số. Còn HAI bản
--      cùng tên (bản 3 / 2 tham số của mig 253 sót lại) thì PostgREST báo PGRST203 — cả màn hỏng.
SELECT 103, 'Mig 264 (Điểm bán cần cập nhật: lọc + đếm theo nhân viên)',
  CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'khach_thieu_anh') > 1
         OR (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'khach_cho_duyet_anh') > 1
       THEN 'LỆCH — còn hai bản hàm cùng tên (màn Điểm bán cần cập nhật báo lỗi PGRST203) — chạy lại migration 264'
       WHEN NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'khach_thieu_anh_theo_nv')
       THEN 'CHƯA — chạy migration 264 (màn Điểm bán cần cập nhật chưa lọc / đếm được theo nhân viên)'
       ELSE 'OK — đã vá' END,
  coalesce((SELECT string_agg(proname || '(' || pg_get_function_identity_arguments(oid) || ')', '; ' ORDER BY proname)
              FROM pg_proc WHERE pronamespace = 'public'::regnamespace
               AND proname IN ('khach_thieu_anh', 'khach_cho_duyet_anh', 'khach_thieu_anh_theo_nv')), '')
UNION ALL
-- 104. Mig 265 — giá vốn bình quân trên phần CÓ giá (chủ nhà 10/12/2026: "Lợi nhuận, cảm giác tính sai bét, hôm lại rất nhiều,
--      hôm lỗ"): bao_cao_so_ban trả `sl_gia`. KHÔNG CÒN CẦN từ mig 266 (chủ nhà cùng ngày: "Lợi nhuận ko cần phức tạp vậy, lấy
--      luôn giá bán - giá nhập") — app không đọc giá vốn phiếu xuất nữa; đã chạy cũng không sao. Chỉ soát bao_cao_so_ban còn
--      SECURITY INVOKER.
SELECT 104, 'Mig 265 (Giá vốn bình quân trên phần có giá — không còn cần từ mig 266)',
  CASE WHEN to_regprocedure('public.bao_cao_so_ban(date, date)') IS NULL
       THEN 'CHƯA — sổ chưa có bao_cao_so_ban (chạy migration 204 → 256)'
       WHEN (SELECT prosecdef FROM pg_proc WHERE oid = 'public.bao_cao_so_ban(date, date)'::regprocedure)
       THEN 'LỆCH — bao_cao_so_ban thành SECURITY DEFINER (bỏ qua RLS — NVBH đọc được số cả NPP) — báo lại ngay'
       ELSE 'OK — không cần chạy' END,
  CASE WHEN to_regprocedure('public.bao_cao_so_ban(date, date)') IS NOT NULL
        AND position('''sl_gia''' IN pg_get_functiondef('public.bao_cao_so_ban(date, date)'::regprocedure)) > 0
       THEN 'đã chạy 265' ELSE 'chưa chạy 265 (không cần nữa)' END
UNION ALL
-- 105. Mig 266 — giá vốn = GIÁ NHẬP (chủ nhà 10/12/2026: "Lợi nhuận ko cần phức tạp vậy, lấy luôn giá bán - giá nhập (trường giá
--      nhập trong sản phẩm hoặc giá trong phiếu nhập gần nhất (nếu có))"): `_gia_nhap_don_vi` + finance_pnl tính giá vốn = SL dòng
--      HĐ × giá nhập của đúng đơn vị dòng (bảng giá nhập → "Giá vốn" sản phẩm) − hàng trả cùng luật. Chưa chạy: Lãi lỗ
--      (/reports/finance/pnl, Báo cáo tổng hợp › Tài chính) còn lấy giá vốn PHIẾU XUẤT KHO — lệch mọi màn lợi nhuận khác. Hai hàm
--      phải SECURITY INVOKER (NVBH không đọc được bảng giá nhập — RLS mig 234) và finance_pnl tắt JIT (mig 256).
--      ⚠ Đếm mã thiếu giá qua query_to_xml: sổ chưa chạy 266 thì nhắc thẳng tên hàm là cả tệp khám nổ ở bước phân tích.
SELECT 105, 'Mig 266 (Giá vốn = giá nhập — Lãi lỗ cùng luật mọi màn lợi nhuận)',
  CASE WHEN to_regprocedure('public._gia_nhap_don_vi(uuid, text, numeric)') IS NULL
         OR position('_gia_nhap_don_vi' IN pg_get_functiondef('public.finance_pnl(date, date)'::regprocedure)) = 0
       THEN 'CHƯA — chạy migration 266 (Lãi lỗ còn lấy giá vốn phiếu xuất kho, lệch các màn lợi nhuận khác)'
       WHEN (SELECT bool_or(prosecdef) FROM pg_proc
              WHERE oid IN (to_regprocedure('public._gia_nhap_don_vi(uuid, text, numeric)'), to_regprocedure('public.finance_pnl(date, date)')))
       THEN 'LỆCH — hàm giá vốn thành SECURITY DEFINER (bỏ qua RLS — NVBH thấy giá nhập) — báo lại ngay'
       WHEN NOT ('jit=off' = ANY (coalesce((SELECT proconfig FROM pg_proc WHERE oid = to_regprocedure('public.finance_pnl(date, date)')), '{}')))
       THEN 'LỆCH — finance_pnl chưa tắt JIT, chạy lại migration 266'
       ELSE 'OK — đã vá' END,
  CASE WHEN to_regprocedure('public._gia_nhap_don_vi(uuid, text, numeric)') IS NULL THEN ''
       ELSE 'Mã bán 30 ngày gần nhất CHƯA có giá nhập (lợi nhuận tính giá vốn 0): '
         || (xpath('/row/n/text()', query_to_xml($q$SELECT count(DISTINCT b.product_id) AS n
                FROM (SELECT DISTINCT l.product_id, l.unit_name, l.conversion_factor
                        FROM public.sales_invoice_lines l JOIN public.sales_invoices i ON i.id = l.invoice_id
                       WHERE i.status = 'posted' AND i.invoice_date >= current_date - 30
                         AND NOT COALESCE(l.is_exchange, false)) b
               WHERE public._gia_nhap_don_vi(b.product_id, b.unit_name, b.conversion_factor) = 0$q$, false, true, '')))[1]::text
  END
UNION ALL
-- 106. Mig 267 — Điểm bán cần cập nhật: tab Đã duyệt (chủ nhà 18/12/2026: "Trong Bán hàng> Điểm bán cần cập nhật của nhân viên,
--      thêm phần chờ duyệt và đã duyệt"). Chờ duyệt KHÔNG cần migration (hàm mig 253 / 264 — màn nay hỏi cho cả NVBH). Chưa chạy
--      267 thì màn chỉ ẩn tab Đã duyệt, không sai số. Hai hàm phải SECURITY INVOKER (RLS tự lọc — NVBH chỉ thấy khách mình); hai
--      bản cùng tên là PGRST203. Đếm điểm bán đã duyệt qua query_to_xml: sổ chưa có cột (mig 244) thì không nổ cả tệp khám.
SELECT 106, 'Mig 267 (Điểm bán cần cập nhật: tab Đã duyệt)',
  CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'khach_da_duyet_anh') > 1
         OR (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'khach_da_duyet_theo_nv') > 1
       THEN 'LỆCH — còn hai bản hàm cùng tên (tab Đã duyệt báo lỗi PGRST203) — báo lại ngay'
       WHEN NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'khach_da_duyet_anh')
         OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'khach_da_duyet_theo_nv')
       THEN 'CHƯA — chạy migration 267 (màn Điểm bán cần cập nhật chưa có tab Đã duyệt)'
       WHEN (SELECT bool_or(prosecdef) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
              AND proname IN ('khach_da_duyet_anh', 'khach_da_duyet_theo_nv'))
       THEN 'LỆCH — hàm Đã duyệt thành SECURITY DEFINER (bỏ qua RLS — NVBH thấy khách của người khác) — báo lại ngay'
       ELSE 'OK — đã vá' END,
  coalesce((SELECT string_agg(proname || '(' || pg_get_function_identity_arguments(oid) || ')', '; ' ORDER BY proname)
              FROM pg_proc WHERE pronamespace = 'public'::regnamespace
               AND proname IN ('khach_da_duyet_anh', 'khach_da_duyet_theo_nv')), '')
    || CASE WHEN to_regprocedure('public.khach_da_duyet_theo_nv()') IS NULL THEN ''
            ELSE ' · điểm bán đã duyệt: '
              || (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM public.customers
                     WHERE status = 'active' AND photo_approved_at IS NOT NULL$q$, false, true, '')))[1]::text END
UNION ALL
-- 107. Mig 268 — sổ nhớ chiết khấu gõ theo % (chủ nhà 22/12/2026, mẫu in hoá đơn: "nếu mình giảm giá bằng tiền thì thể hiện bằng
--      tiền, nếu bằng % thì thể hiện %"). Chưa chạy thì tờ in hiện số tiền cho mọi khoản giảm, không sai tiền. Cùng migration
--      vá "Xuất đủ" / Xuất hàng điện thoại làm rơi giảm giá CẢ ĐƠN: ghi chú đếm số tờ còn hiệu lực đang dính — kê từng tờ bằng
--      supabase/diagnostics/kham_giam_gia_don_bi_roi.sql (cùng phép).
SELECT 107, 'Mig 268 (Sổ nhớ chiết khấu theo % + Xuất hàng giữ giảm giá cả đơn)',
  CASE WHEN (SELECT count(*) FROM information_schema.columns
              WHERE table_schema = 'public'
                AND ((column_name = 'discount_pct'
                      AND table_name IN ('sales_orders', 'sales_order_lines', 'sales_invoices', 'sales_invoice_lines'))
                  OR (column_name = 'gross_unit_price' AND table_name IN ('sales_order_lines', 'sales_invoice_lines')))) < 6
       THEN 'CHƯA — chạy migration 268 (tờ in chưa hiện được %; bản app cũ "Xuất đủ" còn làm rơi giảm giá cả đơn)'
       WHEN position('(mig 268)' IN pg_get_functiondef('public.create_order_with_lines(jsonb)'::regprocedure)) = 0
         OR position('(mig 268)' IN pg_get_functiondef('public.post_invoice(jsonb)'::regprocedure)) = 0
         OR position('(mig 268)' IN pg_get_functiondef('public._mac_dinh_lap_lai(uuid, jsonb)'::regprocedure)) = 0
       THEN 'LỆCH — có cột mà hàm tạo đơn / xuất hàng / sửa HĐ chưa ghi % — chạy lại migration 268'
       WHEN has_function_privilege('authenticated', 'public._giam_don_xuat_mac_dinh(uuid, jsonb)', 'EXECUTE')
       THEN 'LỆCH — hàm nội bộ mig 268 gọi thẳng được từ trình duyệt — chạy lại migration 268'
       ELSE 'OK — đã vá' END,
  (SELECT 'HĐ còn hiệu lực KHÔNG trừ giảm giá cả đơn mà đơn có: ' || count(*) || ' tờ, ' || coalesce(sum(t107.giam), 0) || 'đ'
     FROM (SELECT CASE WHEN d.hang > 0 AND h.hang < d.hang THEN round((round(d.hang) - round(coalesce(so.subtotal, 0))) * h.hang / d.hang)
                       ELSE round(d.hang) - round(coalesce(so.subtotal, 0)) END AS giam
             FROM public.sales_invoices si
             JOIN public.sales_orders so ON so.id = si.order_id
             JOIN (SELECT l.order_id, sum(l.quantity * l.unit_price) AS hang, count(*) AS n
                     FROM public.sales_order_lines l WHERE l.quantity > 0 GROUP BY l.order_id) d ON d.order_id = so.id
             JOIN (SELECT l.invoice_id, sum(l.line_total) AS hang, count(*) AS n
                     FROM public.sales_invoice_lines l GROUP BY l.invoice_id) h ON h.invoice_id = si.id
            WHERE si.status = 'posted'
              AND round(d.hang) - round(coalesce(so.subtotal, 0)) > greatest(1, d.n)
              AND round(h.hang) - round(coalesce(si.subtotal, 0)) <= greatest(1, h.n)) t107
    WHERE t107.giam > 0)
UNION ALL
-- 108. Mig 269 — nhân viên chỉ xem bậc KPI / thưởng số đơn của mình.
SELECT 108, 'Mig 269 (Nhân viên chỉ xem bậc KPI / thưởng số đơn của mình)',
  CASE WHEN (SELECT count(*) FROM pg_policies
              WHERE schemaname = 'public' AND tablename IN ('salary_kpi_tiers', 'salary_order_count_bonus_configs')
                AND cmd = 'SELECT' AND qual LIKE '%auth.uid()%' AND qual LIKE '%user_role()%') = 2
       THEN 'OK — đã vá' ELSE 'CHƯA — chạy migration 269 (nhân viên đọc được mức thưởng của người khác)' END,
  NULL
) t ORDER BY stt;
