"use client"

import { Suspense } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { ManMuaHang } from "@/components/bao-cao/man-mua-hang"

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ManMuaHang />
    </Suspense>
  )
}
