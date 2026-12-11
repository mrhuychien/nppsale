"use client"

import { useRef } from "react"
import { Loader2, LocateFixed, MapPinOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { huongDanBatViTri, lyDoMatViTri, mayDangDung } from "@/lib/customers/vi-tri"

/** Lỗi đọc vị trí (mã của `GeolocationPositionError` / `LoiViTri`: 0 không hỗ trợ, 1 từ chối / tắt, 2 không xác định, 3 hết giờ). */
export type LoiDinhVi = { code: number; message?: string }

/** Lỗi đọc vị trí có nên hiện khung "Chưa bật định vị" không (huỷ / lỗi khác thì không). */
export function laLoiDinhVi(e: unknown): e is LoiDinhVi {
  return typeof e === "object" && e !== null && lyDoMatViTri(e as { code?: number }) != null
}

type Props = {
  loi: LoiDinhVi
  /** Xin lại vị trí — gọi THẲNG trong lúc bấm: Android Chrome chỉ hiện hộp "bật vị trí" khi yêu cầu đi kèm một lần bấm. */
  onThuLai?: () => void
  dangThu?: boolean
  /** Hậu quả nếu không bật, nối sau câu lý do — "Ảnh vẫn chụp được nhưng sẽ không có toạ độ." */
  hauQua?: string
  /** Đã bấm nút mà vẫn hỏng → nói thẳng để người dùng chuyển sang bật tay. */
  daThuLai?: boolean
  className?: string
}

/**
 * Khung "Chưa bật định vị" (chủ nhà 11/12/2026): nói vì sao không có vị trí, các bước bật cho ĐÚNG máy + trình duyệt đang
 * dùng, nút xin lại vị trí — Android Chrome: nút "Bật định vị" (Chrome tự hỏi bật vị trí máy). Luật: `huongDanBatViTri`.
 */
export function ChuaBatDinhVi({ loi, onThuLai, dangThu = false, hauQua, daThuLai = false, className }: Props) {
  const lyDo = lyDoMatViTri(loi) ?? "chua-bat"
  const hd = huongDanBatViTri(lyDo, mayDangDung(), typeof window !== "undefined" ? window.location.host : undefined)

  const nut =
    hd.nut && onThuLai ? (
      <div className="space-y-1">
        <Button
          type="button"
          size="sm"
          className="h-9 w-full"
          onClick={onThuLai}
          disabled={dangThu}
          data-testid="nut-bat-dinh-vi"
        >
          {dangThu ? (
            <>
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Đang lấy vị trí…
            </>
          ) : (
            <>
              <LocateFixed className="mr-1.5 h-4 w-4" /> {hd.nut}
            </>
          )}
        </Button>
        {hd.ghiChuNut && <p className="text-[11px] leading-snug text-amber-800">{hd.ghiChuNut}</p>}
      </div>
    ) : null

  return (
    <div
      role="alert"
      data-testid="chua-bat-dinh-vi"
      data-ly-do={lyDo}
      className={cn("space-y-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900", className)}
    >
      <div className="flex items-start gap-2">
        <MapPinOff className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-bold">{hd.tieuDe}</p>
          <p className="leading-snug">
            {hd.cau}
            {hauQua ? ` ${hauQua}` : ""}
          </p>
        </div>
      </div>
      {daThuLai && !dangThu && (
        <p className="font-semibold" data-testid="van-chua-co-vi-tri">
          Vẫn chưa lấy được vị trí — bật theo các bước rồi bấm lại.
        </p>
      )}
      {hd.nutTruoc && nut}
      <div>
        <p className="font-semibold">{hd.tieuDeBuoc}</p>
        <ol className="mt-1 list-decimal space-y-1 pl-4 leading-snug" data-testid="buoc-bat-dinh-vi">
          {hd.buoc.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ol>
      </div>
      {!hd.nutTruoc && nut}
    </div>
  )
}

/** Khung trên trong hộp thoại — cho nút bấm xong mới đọc vị trí (Check-in Đi tuyến, Định vị điểm bán). `loi` null = đóng. */
export function HopChuaBatDinhVi({
  loi,
  tieuDe,
  onDong,
  ...con
}: Omit<Props, "loi" | "className"> & { loi: LoiDinhVi | null; tieuDe: string; onDong: () => void }) {
  // Giữ lỗi cuối để hộp không co lại trống trơn trong lúc mờ dần khi đóng.
  const cuoi = useRef<LoiDinhVi | null>(loi)
  if (loi) cuoi.current = loi
  const hien = loi ?? cuoi.current
  return (
    <Dialog open={!!loi} onOpenChange={(o) => !o && onDong()}>
      <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto" data-testid="hop-chua-bat-dinh-vi">
        <DialogHeader>
          <DialogTitle>{tieuDe}</DialogTitle>
          <DialogDescription>Chưa lấy được vị trí của máy.</DialogDescription>
        </DialogHeader>
        {hien && <ChuaBatDinhVi loi={hien} {...con} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDong}>
            Đóng
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
