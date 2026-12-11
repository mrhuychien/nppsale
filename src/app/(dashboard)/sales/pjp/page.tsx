"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { useAuth } from "@/hooks/use-auth"
import { useRoleGuard } from "@/hooks/use-role-guard"
import { PageHeader } from "@/components/ui/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/ui/empty-state"
import { useToast } from "@/hooks/use-toast"
import {
  MapPin,
  Save,
  Trash2,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut as LogOutIcon,
  ShoppingCart,
  XCircle,
  Navigation,
} from "lucide-react"
import Link from "@/components/ui/link"
import { newOrderHref } from "@/lib/nav/new-order"
import { ghiPhaiTrungDong } from "@/lib/db/must-write"
import { errorMessage } from "@/lib/errors"
import { CompactSelect } from "@/components/ui/compact-select"
import { SearchSelect } from "@/components/ui/search-select"
import { TaoNhanhKhach } from "@/components/tao-nhanh/tao-nhanh-khach"
import { NHAN_TAO_NHANH, duocTaoNhanh } from "@/lib/tao-nhanh/quyen"
import { gopVuaTao } from "@/lib/tao-nhanh/vua-tao"
import { vnDateKey } from "@/lib/orders/status-tone"
import type { Fix } from "@/lib/customers/photos"
import { cauSaiSoLon, docViTriTotNhat, mayDangDung, saiSoLon } from "@/lib/customers/vi-tri"
import { HopChuaBatDinhVi, laLoiDinhVi, type LoiDinhVi } from "@/components/customers/chua-bat-dinh-vi"
import { fetchAllForAggregate } from "@/lib/supabase/aggregate"

interface PjpRoute {
  id?: string
  sales_user_id: string
  day_of_week: number
  customer_id: string
  visit_order: number
  is_active: boolean
  customer?: { id: string; store_name: string; address: string | null }
}

interface SalesUser {
  id: string
  full_name: string
  role: string
}

interface VisitLog {
  id: string
  customer_id: string
  check_in_at: string | null
  check_out_at: string | null
  result: string | null
}

const DAY_NAMES = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"]

function getTodayDow(): number {
  const jsDay = new Date().getDay()
  // Convert JS (0=Sun) to our format (0=Mon)
  return jsDay === 0 ? 6 : jsDay - 1
}

export default function PjpPage() {
  const { toast } = useToast()
  const { user } = useAuth()
  const { loading: authLoading } = useRoleGuard("orders")
  const supabase = useMemo(() => createClient(), [])

  const isManager = user?.role === "owner" || user?.role === "manager"
  const isSales = user?.role === "sales"

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [salesUsers, setSalesUsers] = useState<SalesUser[]>([])
  const [selectedUserId, setSelectedUserId] = useState<string>("")
  const [routes, setRoutes] = useState<PjpRoute[]>([])
  const [todayVisits, setTodayVisits] = useState<VisitLog[]>([])
  const [customers, setCustomers] = useState<{ id: string; store_name: string; address: string | null }[]>([])
  /** Khung tạo nhanh khách đang mở, kèm chữ đã gõ ở ô tìm (chủ nhà 03/10/2026) — tuyến đang xếp giữ nguyên. */
  const [taoKhach, setTaoKhach] = useState<{ chu: string } | null>(null)
  const [activeDay, setActiveDay] = useState<number>(getTodayDow())
  const [checkingIn, setCheckingIn] = useState<string | null>(null)
  /** Check-in không đọc được vị trí (tắt Vị trí / chưa cho phép…) → hộp "Chưa bật định vị"; `lan` = số lần đã bấm lại. */
  const [loiCheckIn, setLoiCheckIn] = useState<{ customerId: string; loi: LoiDinhVi; lan: number } | null>(null)

  // Fetch sales users for manager
  useEffect(() => {
    if (!user || !isManager) return
    async function fetchUsers() {
      const { data, error: dataErr } = await supabase
        .from("users")
        .select("id, full_name, role")
        .eq("org_id", user!.org_id)
        .in("role", ["sales"])
        .eq("is_active", true)
      if (dataErr) console.error("[sales/pjp] truy vấn lỗi:", dataErr.message)
      if (data) setSalesUsers(data)
    }
    fetchUsers()
  }, [user, isManager, supabase])

  // Set default selected user
  useEffect(() => {
    if (isSales && user) {
      setSelectedUserId(user.id)
    } else if (isManager && salesUsers.length > 0 && !selectedUserId) {
      setSelectedUserId(salesUsers[0].id)
    }
  }, [isSales, isManager, user, salesUsers, selectedUserId])

  // Fetch routes for selected user
  const fetchRoutes = useCallback(async () => {
    if (!selectedUserId) return
    setLoading(true)
    const { data, error: dataErr } = await supabase
      .from("pjp_routes")
      .select("id, sales_user_id, day_of_week, customer_id, visit_order, is_active, customer:customers(id, store_name, address)")
      .eq("sales_user_id", selectedUserId)
      .eq("is_active", true)
      .order("visit_order", { ascending: true })
    if (dataErr) console.error("[sales/pjp] truy vấn lỗi:", dataErr.message)
    if (data) setRoutes(data as unknown as PjpRoute[])
    setLoading(false)
  }, [selectedUserId, supabase])

  // Fetch today visit logs for sales user
  const fetchTodayVisits = useCallback(async () => {
    if (!selectedUserId) return
    // Ngày theo giờ VN — cùng luật lúc ghi lượt ghé (`toISOString()` là ngày UTC: trước 7 giờ sáng ra hôm qua).
    const todayStr = vnDateKey(new Date())
    const { data, error: dataErr } = await supabase
      .from("visit_logs")
      .select("id, customer_id, check_in_at, check_out_at, result")
      .eq("sales_user_id", selectedUserId)
      .eq("visit_date", todayStr)
    if (dataErr) console.error("[sales/pjp] truy vấn lỗi:", dataErr.message)
    if (data) setTodayVisits(data)
  }, [selectedUserId, supabase])

  // Fetch available customers for adding (manager only)
  const fetchCustomers = useCallback(async () => {
    if (!user || !isManager) return
    /* ⚠ ĐỌC ĐỦ THEO TRANG, không `.limit(500)` — khách thứ 501 trở đi không xếp được vào tuyến. */
    const res = await fetchAllForAggregate<{ id: string; store_name: string; address: string | null }>((from, to) =>
      supabase
        .from("customers")
        .select("id, store_name, address", { count: "exact" })
        .eq("org_id", user.org_id)
        .eq("status", "active")
        .order("store_name")
        .order("id")
        .range(from, to)
    )
    if (res.error) console.error("[sales/pjp] truy vấn lỗi:", res.error)
    else setCustomers(res.rows)
  }, [user, isManager, supabase])

  useEffect(() => {
    fetchRoutes()
    fetchTodayVisits()
    fetchCustomers()
  }, [fetchRoutes, fetchTodayVisits, fetchCustomers])

  // Routes for active day
  const dayRoutes = routes.filter((r) => r.day_of_week === activeDay)

  // Add customer to day
  const addCustomerToDay = (customerId: string, coSan?: { id: string; store_name: string; address: string | null }) => {
    const cust = coSan ?? customers.find((c) => c.id === customerId)
    if (!cust) return
    const alreadyExists = routes.some((r) => r.day_of_week === activeDay && r.customer_id === customerId)
    if (alreadyExists) return

    const maxOrder = dayRoutes.reduce((max, r) => Math.max(max, r.visit_order), 0)
    setRoutes([
      ...routes,
      {
        sales_user_id: selectedUserId,
        day_of_week: activeDay,
        customer_id: customerId,
        visit_order: maxOrder + 1,
        is_active: true,
        customer: cust,
      },
    ])
  }

  // Remove customer from day
  const removeFromDay = (customerId: string) => {
    setRoutes(routes.filter((r) => !(r.day_of_week === activeDay && r.customer_id === customerId)))
  }

  // Save routes
  const saveRoutes = async () => {
    if (!selectedUserId) return
    setSaving(true)
    // Delete existing for this user + day then re-insert
    const { error: delErr } = await supabase
      .from("pjp_routes")
      .delete()
      .eq("sales_user_id", selectedUserId)
      .eq("day_of_week", activeDay)
    if (delErr) {
      toast({ title: "Lưu lộ trình thất bại", description: delErr.message, variant: "destructive" })
      setSaving(false)
      return
    }

    const toInsert = dayRoutes.map((r, idx) => ({
      sales_user_id: selectedUserId,
      day_of_week: activeDay,
      customer_id: r.customer_id,
      visit_order: idx + 1,
      is_active: true,
    }))

    if (toInsert.length > 0) {
      const { error: insErr } = await supabase.from("pjp_routes").insert(toInsert)
      if (insErr) {
        // Nguy hiểm: lộ trình cũ đã bị xoá ở trên mà lộ trình mới không vào
        // được — phải báo rõ để người dùng nhập lại ngay.
        toast({
          title: "Lưu lộ trình thất bại — lộ trình cũ đã bị xoá",
          description: `${insErr.message}. Vui lòng nhập lại và lưu.`,
          variant: "destructive",
        })
        setSaving(false)
        fetchRoutes()
        return
      }
    }
    setSaving(false)
    fetchRoutes()
  }

  /* Check-in đi tuyến. Vị trí đọc bằng `docViTriTotNhat` như hộp Ghé thăm (chủ nhà 23/11/2026, lệch toạ độ): bản cũ gọi
     `getCurrentPosition` KHÔNG bật `enableHighAccuracy` — điện thoại trả vị trí theo mạng, lệch vài trăm mét tới vài km.
     Không đọc được vị trí → hộp "Chưa bật định vị" (chủ nhà 11/12/2026): các bước bật + nút bấm lại (`lan` lần thứ mấy). */
  const handleCheckIn = async (customerId: string, lan = 0) => {
    setCheckingIn(customerId)
    let viTri: Fix
    try {
      viTri = await docViTriTotNhat(navigator.geolocation)
    } catch (err) {
      setCheckingIn(null)
      if (laLoiDinhVi(err)) {
        setLoiCheckIn({ customerId, loi: { code: err.code, message: errorMessage(err) }, lan })
        return
      }
      toast({ title: "Không lấy được vị trí", description: errorMessage(err), variant: "destructive" })
      return
    }
    setLoiCheckIn(null)
    try {
      const now = new Date()
      await supabase.from("visit_logs").insert({
        org_id: user!.org_id,
        sales_user_id: user!.id,
        customer_id: customerId,
        visit_date: vnDateKey(now),
        check_in_at: now.toISOString(),
        check_in_lat: viTri.lat,
        check_in_lng: viTri.lng,
        result: null,
      }).throwOnError()
      if (saiSoLon(viTri)) {
        toast({ title: "Đã check-in — vị trí chưa chính xác", description: cauSaiSoLon(viTri.accuracy as number, mayDangDung()), variant: "destructive" })
      }
      await fetchTodayVisits()
    } catch (err) {
      toast({ title: "Không ghi được check-in", description: errorMessage(err), variant: "destructive" })
    }
    setCheckingIn(null)
  }

  // Check-out
  const handleCheckOut = async (customerId: string) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const visit = todayVisits.find((v) => v.customer_id === customerId && !v.check_out_at)
    if (!visit) return
    try {
      await ghiPhaiTrungDong(
        supabase
          .from("visit_logs")
          .update({ check_out_at: new Date().toISOString() })
          .eq("id", visit.id)
      )
    } catch (err) {
      toast({ title: "Không ghi được giờ rời điểm", description: errorMessage(err), variant: "destructive" })
      return
    }
    await fetchTodayVisits()
  }

  // Mark no order
  const handleNoOrder = async (customerId: string, result: string) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const visit = todayVisits.find((v) => v.customer_id === customerId)
    if (!visit) return
    /* ⚠ BẮT LỖI VÀ ĐẾM DÒNG. Bản cũ `.throwOnError()` mà không có
       try/catch: hỏng là một lời hứa bị bỏ rơi, màn không báo gì; còn
       RLS từ chối thì 0 dòng, không lỗi, và `.throwOnError()` không bắt. */
    try {
      await ghiPhaiTrungDong(
        supabase
          .from("visit_logs")
          .update({ result, check_out_at: new Date().toISOString() })
          .eq("id", visit.id)
      )
    } catch (err) {
      toast({ title: "Không ghi được kết quả ghé thăm", description: errorMessage(err), variant: "destructive" })
      return
    }
    await fetchTodayVisits()
  }

  const getVisitStatus = (customerId: string) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const visit = todayVisits.find((v) => v.customer_id === customerId)
    if (!visit) return "pending"
    if (visit.check_out_at || visit.result) return "visited"
    if (visit.check_in_at) return "checked_in"
    return "pending"
  }

  if (authLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-20">
      <PageHeader
        title="Tuyến bán hàng (PJP)"
        description={isManager ? "Lập kế hoạch tuyến bán cho nhân viên" : "Tuyến ghé thăm khách hàng của bạn"}
      >
        <Button variant="outline" size="sm" asChild>
          <Link href="/sales/visits">
            <Navigation className="h-3.5 w-3.5 mr-1.5" /> Lịch sử đi tuyến
          </Link>
        </Button>
      </PageHeader>

      {/* Manager: select sales user */}
      {isManager && (
        <div className="flex items-center gap-3">
          <label className="text-sm font-semibold text-foreground">Nhân viên:</label>
          <CompactSelect
            ariaLabel="Nhân viên"
            value={selectedUserId}
            onChange={setSelectedUserId}
            options={salesUsers.map((u) => ({ value: u.id, label: u.full_name ?? "" }))}
            className="h-10 w-64 rounded-lg bg-card px-3 text-sm"
          />
        </div>
      )}

      {/* Day tabs */}
      <div className="flex gap-1 overflow-x-auto pb-2">
        {DAY_NAMES.map((name, idx) => {
          const count = routes.filter((r) => r.day_of_week === idx).length
          return (
            <button
              key={idx}
              onClick={() => setActiveDay(idx)}
              className={`flex flex-col items-center px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                activeDay === idx
                  ? "bg-primary text-on-primary shadow-card"
                  : "bg-surface-low text-muted-foreground hover:bg-surface-container"
              }`}
            >
              <span>{name}</span>
              <span className="text-[10px] mt-0.5">{count} KH</span>
            </button>
          )
        })}
      </div>

      {/* Today indicator for sales */}
      {isSales && activeDay === getTodayDow() && (
        <div className="flex items-center gap-2 text-sm font-bold text-primary">
          <Navigation className="h-4 w-4" />
          <span>Tuyến hôm nay</span>
        </div>
      )}

      {/* Route list */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-2xl" />
          ))}
        </div>
      ) : dayRoutes.length === 0 ? (
        <EmptyState
          icon={<MapPin className="h-8 w-8 text-muted-foreground" />}
          title="Chưa có tuyến"
          description={isManager ? "Thêm khách hàng vào tuyến cho ngày này" : "Chưa có tuyến. Liên hệ quản lý."}
        />
      ) : (
        <div className="space-y-3">
          {dayRoutes.map((route, idx) => {
            const status = getVisitStatus(route.customer_id)
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
            const visit = todayVisits.find((v) => v.customer_id === route.customer_id)
            return (
              <Card key={`${route.customer_id}-${idx}`} className="overflow-hidden">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-sm shrink-0 ${
                          status === "visited"
                            ? "bg-[#ecfdf3] text-tertiary"
                            : status === "checked_in"
                            ? "bg-[#fff4ed] text-[#b54708]"
                            : "bg-primary/10 text-primary"
                        }`}
                      >
                        {idx + 1}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-foreground truncate">
                          {route.customer?.store_name || "N/A"}
                        </p>
                        {route.customer?.address && (
                          <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                            {route.customer.address}
                          </p>
                        )}
                        {status === "visited" && (
                          <Badge variant="outline" className="mt-1 text-tertiary border-tertiary/40 bg-[#ecfdf3]">
                            <CheckCircle2 className="h-3 w-3 mr-1" />
                            Đã ghé
                          </Badge>
                        )}
                        {status === "checked_in" && (
                          <Badge variant="outline" className="mt-1 text-[#b54708] border-[#fdb022]/40 bg-[#fff4ed]">
                            <Clock className="h-3 w-3 mr-1" />
                            Đang ghé
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-1 shrink-0">
                      {isManager && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => removeFromDay(route.customer_id)}
                          className="text-destructive h-8 w-8 p-0"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                      {route.customer?.address && (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(route.customer.address)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-8 w-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-primary"
                        >
                          <MapPin className="h-4 w-4" />
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Sales actions for today */}
                  {isSales && activeDay === getTodayDow() && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {status === "pending" && (
                        <Button
                          size="sm"
                          onClick={() => handleCheckIn(route.customer_id)}
                          data-testid={`check-in-${route.customer_id}`}
                          disabled={checkingIn === route.customer_id}
                          className="text-xs"
                        >
                          <LogIn className="h-3.5 w-3.5 mr-1" />
                          {checkingIn === route.customer_id ? "Đang lấy GPS..." : "Check-in"}
                        </Button>
                      )}
                      {status === "checked_in" && (
                        <>
                          <Link href={newOrderHref(route.customer_id)}>
                            <Button size="sm" className="text-xs">
                              <ShoppingCart className="h-3.5 w-3.5 mr-1" />
                              Tạo đơn
                            </Button>
                          </Link>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleNoOrder(route.customer_id, "no_order")}
                            className="text-xs"
                          >
                            <XCircle className="h-3.5 w-3.5 mr-1" />
                            Không đặt
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleNoOrder(route.customer_id, "closed")}
                            className="text-xs"
                          >
                            Đóng cửa
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleCheckOut(route.customer_id)}
                            className="text-xs"
                          >
                            <LogOutIcon className="h-3.5 w-3.5 mr-1" />
                            Check-out
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Manager: add customer + save */}
      {isManager && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Thêm khách hàng</CardTitle>
            </CardHeader>
            <CardContent>
              {/* Chọn xong là thêm vào ngày và ô trở về trống — như bản cũ. Ô tìm (đủ danh sách khách), cuối
                  danh sách là "+ Tạo khách hàng mới": tạo tại chỗ rồi thêm luôn vào ngày đang xem. */}
              <SearchSelect
                id="pjp-add-customer"
                valueId=""
                onPick={(o) => { if (o) addCustomerToDay(o.id) }}
                placeholder="Gõ tên cửa hàng hoặc địa chỉ…"
                emptyHint="Không tìm thấy khách nào khớp."
                options={customers
                  .filter((c) => !dayRoutes.some((r) => r.customer_id === c.id))
                  .map((c) => ({ id: c.id, label: c.store_name, hint: c.address }))}
                taoMoi={
                  duocTaoNhanh(user?.role, "khach")
                    ? { nhan: NHAN_TAO_NHANH.khach, onTao: (chu) => setTaoKhach({ chu }) }
                    : undefined
                }
              />
              <TaoNhanhKhach
                open={!!taoKhach}
                onOpenChange={(o) => !o && setTaoKhach(null)}
                chuBanDau={taoKhach?.chu}
                onDaTao={(k) => {
                  const moi = { id: k.id, store_name: k.store_name, address: k.address }
                  setCustomers((ds) => gopVuaTao(ds, [moi]))
                  addCustomerToDay(k.id, moi)
                }}
              />
            </CardContent>
          </Card>

          <Button onClick={saveRoutes} disabled={saving} className="w-full">
            <Save className="h-4 w-4 mr-2" />
            {saving ? "Đang lưu..." : "Lưu tuyến"}
          </Button>
        </div>
      )}

      <HopChuaBatDinhVi
        loi={loiCheckIn?.loi ?? null}
        tieuDe={`Check-in: ${routes.find((r) => r.customer_id === loiCheckIn?.customerId)?.customer?.store_name ?? "khách hàng"}`}
        onDong={() => setLoiCheckIn(null)}
        onThuLai={() => loiCheckIn && handleCheckIn(loiCheckIn.customerId, loiCheckIn.lan + 1)}
        dangThu={!!loiCheckIn && checkingIn === loiCheckIn.customerId}
        daThuLai={(loiCheckIn?.lan ?? 0) > 0}
        hauQua="Chưa check-in được khi chưa có vị trí."
      />

      {/* Summary per day */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Tổng quan tuần</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-7 gap-2">
            {DAY_NAMES.map((name, idx) => {
              const count = routes.filter((r) => r.day_of_week === idx).length
              return (
                <div
                  key={idx}
                  className={`text-center p-2 rounded-lg ${
                    idx === getTodayDow() ? "bg-primary/10 ring-1 ring-primary" : "bg-surface-low"
                  }`}
                >
                  <p className="text-[10px] font-bold text-muted-foreground">{name.slice(0, 2)}</p>
                  <p className="text-lg font-black text-foreground">{count}</p>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
