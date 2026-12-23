import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { DRIVER_LEAVE_MODULE, syncDriverLeaves, whenLabel } from "@/lib/driver-leave";
import { getCurrentEmployee } from "@/lib/auth";
import { canEdit } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  VanBookingClient,
  type DriverOffDay,
  type VanBookingRow,
  type VehicleInfo,
} from "@/components/booking/VanBookingClient";
import { RoomBookingClient, type RoomBookingRow } from "@/components/booking/RoomBookingClient";
import { CameraBookingClient, type CameraBookingRow } from "@/components/booking/CameraBookingClient";
import { BookingCalendar } from "@/components/booking/BookingCalendar";
import { BookingApprovalList, type BookingApprovalItem } from "@/components/booking/BookingApprovalList";
import type { RoomOption } from "@/components/booking/RoomBookingSheet";
import type { EmployeeOption } from "@/components/booking/VanBookingSheet";
import {
  BookingExportPanel,
  type VanExportRow,
  type RoomExportRow,
} from "@/components/booking/BookingExportPanel";

export default async function BookingPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const employee = await getCurrentEmployee();
  if (!employee) return null;

  // Safety net for the driver-leave calendar rows (normally synced on every leave change);
  // runs after the response so it never slows the page.
  after(() => syncDriverLeaves());

  const supabase = await createClient();
  // "Upcoming" window: today (Bangkok, start of day) through 30 days ahead —
  // covers both bookings starting soon and ones already in progress today.
  const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;
  const bkkNow = new Date(Date.now() + BKK_OFFSET_MS);
  const todayStartBkk = new Date(
    Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), bkkNow.getUTCDate()) - BKK_OFFSET_MS
  );
  const now = todayStartBkk.toISOString();
  const horizon = new Date(todayStartBkk.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

  // ── Fetch static data ──────────────────────────────────────────────────────
  const [
    { data: vehicles },
    { data: rooms },
    { data: vanBookingsRaw },
    { data: roomBookingsRaw },
    { data: cameraBookingsRaw },
  ] = await Promise.all([
    supabase.from("vehicles").select("id, name, plate, driver_id").eq("active", true),
    supabase.from("rooms").select("id, name, size").eq("active", true).order("name"),
    supabase
      .from("van_bookings")
      .select("id, vehicle_id, requester_id, driver_id, destination, purpose, start_at, end_at, status, has_tollway, has_fuel, other_expense, generated_doc_url, approval_status")
      .eq("status", "booked")
      .gte("end_at", now)
      .lte("start_at", horizon)
      .order("start_at"),
    supabase
      .from("room_bookings")
      .select("id, room_id, requester_id, title, start_at, end_at, status, equipment, approval_status")
      .eq("status", "booked")
      .gte("end_at", now)
      .lte("start_at", horizon)
      .order("start_at"),
    supabase
      .from("camera_bookings")
      .select("id, requester_id, location, purpose, start_at, end_at, status")
      .eq("status", "booked")
      .gte("end_at", now)
      .lte("start_at", horizon)
      .order("start_at"),
  ]);

  // ── Fetch passenger lists ──────────────────────────────────────────────────
  const vanBookingIds = (vanBookingsRaw ?? []).map((b) => b.id);
  const { data: passengersRaw } = vanBookingIds.length
    ? await supabase
        .from("van_passengers")
        .select("booking_id, employee_id")
        .in("booking_id", vanBookingIds)
    : { data: [] };

  // ── Resolve employee names ─────────────────────────────────────────────────
  const allEmployeeIds = [
    ...new Set([
      ...(vanBookingsRaw ?? []).map((b) => b.requester_id),
      ...(vanBookingsRaw ?? []).map((b) => b.driver_id).filter(Boolean) as string[],
      ...(roomBookingsRaw ?? []).map((b) => b.requester_id),
      ...(cameraBookingsRaw ?? []).map((b) => b.requester_id),
      ...(passengersRaw ?? []).map((p) => p.employee_id),
      ...(vehicles ?? []).map((v) => v.driver_id).filter(Boolean) as string[],
    ]),
  ];
  const { data: people } = allEmployeeIds.length
    ? await supabase
        .from("employee_directory")
        .select("id, full_name")
        .in("id", allEmployeeIds)
    : { data: [] };
  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));

  // ── Passenger name list per booking ───────────────────────────────────────
  const passengersByBooking = new Map<string, { employee_id: string; full_name: string }[]>();
  for (const p of passengersRaw ?? []) {
    const list = passengersByBooking.get(p.booking_id) ?? [];
    list.push({ employee_id: p.employee_id, full_name: nameById.get(p.employee_id) ?? "—" });
    passengersByBooking.set(p.booking_id, list);
  }

  // ── Shaped data for van ────────────────────────────────────────────────────
  const vehicle = vehicles?.[0] ?? null;
  const vehicleInfo: VehicleInfo | null = vehicle
    ? {
        id: vehicle.id,
        name: vehicle.name,
        plate: vehicle.plate,
        driver_id: vehicle.driver_id,
        driver_name: vehicle.driver_id ? (nameById.get(vehicle.driver_id) ?? null) : null,
      }
    : null;

  const vanBookings: VanBookingRow[] = (vanBookingsRaw ?? []).map((b) => ({
    id: b.id,
    vehicle_id: b.vehicle_id,
    requester_id: b.requester_id,
    requester_name: nameById.get(b.requester_id) ?? "—",
    destination: b.destination,
    purpose: b.purpose,
    start_at: b.start_at,
    end_at: b.end_at,
    status: b.status as "booked" | "cancelled",
    has_tollway: b.has_tollway,
    has_fuel: b.has_fuel,
    other_expense: b.other_expense,
    passengers: passengersByBooking.get(b.id) ?? [],
    generated_doc_url: b.generated_doc_url,
    approval_status: b.approval_status,
  }));

  // ── Shaped data for rooms ──────────────────────────────────────────────────
  const roomOptions: RoomOption[] = (rooms ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    size: r.size,
  }));

  const roomBookings: RoomBookingRow[] = (roomBookingsRaw ?? []).map((b) => ({
    id: b.id,
    room_id: b.room_id,
    requester_id: b.requester_id,
    requester_name: nameById.get(b.requester_id) ?? "—",
    title: b.title,
    start_at: b.start_at,
    end_at: b.end_at,
    status: b.status as "booked" | "cancelled",
    equipment: b.equipment ?? [],
    approval_status: b.approval_status,
  }));

  // ── Shaped data for camera ──────────────────────────────────────────────────
  const cameraBookings: CameraBookingRow[] = (cameraBookingsRaw ?? []).map((b) => ({
    id: b.id,
    requester_id: b.requester_id,
    requester_name: nameById.get(b.requester_id) ?? "—",
    location: b.location,
    purpose: b.purpose,
    start_at: b.start_at,
    end_at: b.end_at,
    status: b.status as "booked" | "cancelled",
  }));

  // ── Employee picker for van passengers ────────────────────────────────────
  const { data: allEmployees } = await supabase
    .from("employee_directory")
    .select("id, full_name")
    .eq("status", "active")
    .order("full_name");
  const employeeOptions: EmployeeOption[] = (allEmployees ?? []).map((e) => ({
    id: e.id,
    full_name: e.full_name,
  }));

  // ── Calendar overview: ALL bookings (any status/date, incl. imported history)
  const [{ data: calVan }, { data: calRoom }, { data: calCamera }] = await Promise.all([
    supabase
      .from("van_bookings")
      .select("id, vehicle_id, requester_id, destination, purpose, start_at, end_at, status, has_tollway, has_fuel, other_expense, generated_doc_url, approval_status"),
    supabase.from("room_bookings").select("id, requester_id, room_id, title, start_at, end_at, status, equipment"),
    supabase.from("camera_bookings").select("id, requester_id, location, purpose, start_at, end_at, status"),
  ]);
  const calVanIds = (calVan ?? []).map((b) => b.id);
  const { data: calPassengersRaw } = calVanIds.length
    ? await supabase.from("van_passengers").select("booking_id, employee_id").in("booking_id", calVanIds)
    : { data: [] };
  const calIds = [
    ...new Set([
      ...(calVan ?? []).map((b) => b.requester_id),
      ...(calRoom ?? []).map((b) => b.requester_id),
      ...(calCamera ?? []).map((b) => b.requester_id),
      ...(calPassengersRaw ?? []).map((p) => p.employee_id),
    ]),
  ];
  const { data: calPeople } = calIds.length
    ? await supabase.from("employee_directory").select("id, full_name").in("id", calIds)
    : { data: [] };
  const calNameById = new Map((calPeople ?? []).map((p) => [p.id, p.full_name]));
  const roomNameById = new Map((rooms ?? []).map((r) => [r.id, r.name]));
  const calPassengersByBooking = new Map<string, string[]>();
  for (const p of calPassengersRaw ?? []) {
    const list = calPassengersByBooking.get(p.booking_id) ?? [];
    list.push(calNameById.get(p.employee_id) ?? "—");
    calPassengersByBooking.set(p.booking_id, list);
  }

  // Full van history (same rows the calendar already loaded — no extra query).
  const vanHistory: VanBookingRow[] = (calVan ?? []).map((b) => ({
    id: b.id,
    vehicle_id: b.vehicle_id,
    requester_id: b.requester_id,
    requester_name: calNameById.get(b.requester_id) ?? "—",
    destination: b.destination,
    purpose: b.purpose,
    start_at: b.start_at,
    end_at: b.end_at,
    status: b.status as "booked" | "cancelled",
    has_tollway: b.has_tollway,
    has_fuel: b.has_fuel,
    other_expense: b.other_expense,
    passengers: (calPassengersRaw ?? [])
      .filter((p) => p.booking_id === b.id)
      .map((p) => ({ employee_id: p.employee_id, full_name: calNameById.get(p.employee_id) ?? "—" })),
    generated_doc_url: b.generated_doc_url,
    approval_status: b.approval_status,
  }));

  // The van driver's leave (org-scope calendar rows kept by lib/driver-leave.ts).
  const { data: driverLeaveRows } = await supabase
    .from("calendar_events")
    .select("id, title, description, start_at, end_at, all_day")
    .eq("source_module", DRIVER_LEAVE_MODULE)
    .order("start_at");
  const driverOff: DriverOffDay[] = (driverLeaveRows ?? [])
    .filter((r) => r.end_at && r.end_at >= now && r.start_at <= horizon)
    .map((r) => ({
      id: r.id,
      start_at: r.start_at,
      end_at: r.end_at!,
      all_day: r.all_day,
      pending: r.title.includes("(รออนุมัติ)"),
      label: whenLabel(r.start_at, r.end_at!, r.all_day),
    }));

  const calendarEvents = [
    ...(driverLeaveRows ?? []).map((r) => ({
      id: `driver-leave-${r.id}`,
      type: "driver_leave" as const,
      requester_id: "",
      title: r.title.replace(/^🚐\s*/, ""),
      sub: r.description ?? "",
      start_at: r.start_at,
      end_at: r.end_at ?? r.start_at,
      requester: "",
      status: "booked",
    })),
    ...(calVan ?? []).map((b) => {
      const passengers = calPassengersByBooking.get(b.id) ?? [];
      const expenses = [b.has_tollway ? "ค่าทางด่วน" : "", b.has_fuel ? "ค่าน้ำมัน" : "", b.other_expense || ""]
        .filter(Boolean)
        .join(", ");
      return {
        id: b.id,
        type: "van" as const,
        requester_id: b.requester_id,
        van: {
          id: b.id,
          requester_id: b.requester_id,
          destination: b.destination,
          purpose: b.purpose,
          start_at: b.start_at,
          end_at: b.end_at,
          has_tollway: b.has_tollway,
          has_fuel: b.has_fuel,
          other_expense: b.other_expense,
          passenger_ids: (calPassengersRaw ?? []).filter((p) => p.booking_id === b.id).map((p) => p.employee_id),
        },
        title: b.destination || b.purpose || "จองรถ",
        sub: vehicleInfo?.name ?? "รถตู้",
        start_at: b.start_at,
        end_at: b.end_at,
        requester: calNameById.get(b.requester_id) ?? "—",
        status: b.status as string,
        detailLines: [
          ...(b.purpose ? [{ label: "วัตถุประสงค์", value: b.purpose }] : []),
          ...(passengers.length ? [{ label: "ผู้ร่วมเดินทาง", value: passengers.join(", ") }] : []),
          ...(expenses ? [{ label: "ค่าใช้จ่ายเพิ่มเติม", value: expenses }] : []),
        ],
      };
    }),
    ...(calRoom ?? []).map((b) => ({
      id: b.id,
      type: "room" as const,
      requester_id: b.requester_id,
      room: {
        id: b.id,
        room_id: b.room_id,
        title: b.title,
        start_at: b.start_at,
        end_at: b.end_at,
        equipment: b.equipment ?? [],
      },
      title: b.title || "จองห้อง",
      sub: roomNameById.get(b.room_id) ?? "ห้องประชุม",
      start_at: b.start_at,
      end_at: b.end_at,
      requester: calNameById.get(b.requester_id) ?? "—",
      status: b.status as string,
      detailLines: (b.equipment ?? []).length ? [{ label: "อุปกรณ์", value: (b.equipment ?? []).join(", ") }] : [],
    })),
    ...(calCamera ?? []).map((b) => ({
      id: b.id,
      type: "camera" as const,
      requester_id: b.requester_id,
      camera: { id: b.id, location: b.location, purpose: b.purpose, start_at: b.start_at, end_at: b.end_at },
      title: b.purpose || "จองกล้อง",
      sub: b.location || "กล้องประชาสัมพันธ์",
      start_at: b.start_at,
      end_at: b.end_at,
      requester: calNameById.get(b.requester_id) ?? "—",
      status: b.status as string,
      detailLines: b.location ? [{ label: "สถานที่ใช้งาน", value: b.location }] : [],
    })),
  ];

  // ── Bookings waiting for this person to approve (department heads and admin) ──
  const isDecider = employee.role === "admin" || employee.role === "dept_head";
  let approvalItems: BookingApprovalItem[] = [];
  if (isDecider) {
    const [{ data: pendVan }, { data: pendRoom }] = await Promise.all([
      supabase
        .from("van_bookings")
        .select("id, requester_id, destination, purpose, start_at, end_at")
        .eq("status", "booked")
        .eq("approval_status", "pending")
        .order("start_at"),
      supabase
        .from("room_bookings")
        .select("id, requester_id, room_id, title, start_at, end_at")
        .eq("status", "booked")
        .eq("approval_status", "pending")
        .order("start_at"),
    ]);
    const requesterIds = [...new Set([...(pendVan ?? []), ...(pendRoom ?? [])].map((b) => b.requester_id))];
    const { data: requesters } = requesterIds.length
      ? await supabase.from("employee_directory").select("id, full_name, department_id").in("id", requesterIds)
      : { data: [] };
    const requesterById = new Map((requesters ?? []).map((r) => [r.id, r]));
    // Same rule as decideBooking: admin sees every pending booking, a head only their own department's (never their own).
    const mine = (requesterId: string) => {
      if (employee.role === "admin") return true;
      const r = requesterById.get(requesterId);
      return !!r && !!employee.department_id && r.department_id === employee.department_id && r.id !== employee.id;
    };
    approvalItems = [
      ...(pendVan ?? []).filter((b) => mine(b.requester_id)).map((b) => ({
        kind: "van" as const,
        id: b.id,
        requester_name: requesterById.get(b.requester_id)?.full_name ?? "—",
        what: `รถตู้${b.destination ? ` ไป${b.destination}` : ""}`,
        detail: b.purpose,
        start_at: b.start_at,
        end_at: b.end_at,
      })),
      ...(pendRoom ?? []).filter((b) => mine(b.requester_id)).map((b) => ({
        kind: "room" as const,
        id: b.id,
        requester_name: requesterById.get(b.requester_id)?.full_name ?? "—",
        what: roomNameById.get(b.room_id) ?? "ห้องประชุม",
        detail: b.title,
        start_at: b.start_at,
        end_at: b.end_at,
      })),
    ].sort((a, b) => a.start_at.localeCompare(b.start_at));
  }

  const { tab } = await searchParams;
  const defaultTab =
    tab === "approvals" && isDecider
      ? "approvals"
      : tab === "room" ? "room" : tab === "camera" ? "camera" : tab === "calendar" ? "calendar" : "van";
  const userCanEdit = canEdit(employee.role);

  // ── Export data (hr/admin only, last 90 days) ─────────────────────────────
  let vanExportRows: VanExportRow[] = [];
  let roomExportRows: RoomExportRow[] = [];
  if (userCanEdit) {
    const ninetyDaysAgo = new Date(todayStartBkk.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const [{ data: allVan }, { data: allRoom }] = await Promise.all([
      supabase
        .from("van_bookings")
        .select("id, vehicle_id, requester_id, driver_id, destination, purpose, start_at, end_at, status")
        .gte("start_at", ninetyDaysAgo)
        .order("start_at", { ascending: false }),
      supabase
        .from("room_bookings")
        .select("id, room_id, requester_id, title, start_at, end_at, status")
        .gte("start_at", ninetyDaysAgo)
        .order("start_at", { ascending: false }),
    ]);

    // Resolve extra passengers for export
    const exportVanIds = (allVan ?? []).map((b) => b.id);
    const { data: exportPassengers } = exportVanIds.length
      ? await supabase.from("van_passengers").select("booking_id, employee_id").in("booking_id", exportVanIds)
      : { data: [] };

    // Collect any new employee IDs not already in nameById
    const newIds = [
      ...(allVan ?? []).flatMap((b) => [b.requester_id, b.driver_id].filter(Boolean) as string[]),
      ...(allRoom ?? []).map((b) => b.requester_id),
      ...(exportPassengers ?? []).map((p) => p.employee_id),
    ].filter((id) => !nameById.has(id));
    if (newIds.length) {
      const { data: newPeople } = await supabase
        .from("employee_directory")
        .select("id, full_name")
        .in("id", [...new Set(newIds)]);
      for (const p of newPeople ?? []) nameById.set(p.id, p.full_name);
    }

    const vehicleById = new Map((vehicles ?? []).map((v) => [v.id, v.name]));
    const roomById = new Map((rooms ?? []).map((r) => [r.id, r.name]));
    const exportPassByBooking = new Map<string, string[]>();
    for (const p of exportPassengers ?? []) {
      const list = exportPassByBooking.get(p.booking_id) ?? [];
      list.push(nameById.get(p.employee_id) ?? "—");
      exportPassByBooking.set(p.booking_id, list);
    }

    vanExportRows = (allVan ?? []).map((b) => ({
      id: b.id,
      start_at: b.start_at,
      end_at: b.end_at,
      vehicle_name: vehicleById.get(b.vehicle_id) ?? "—",
      destination: b.destination ?? "",
      purpose: b.purpose ?? "",
      requester_name: nameById.get(b.requester_id) ?? "—",
      driver_name: b.driver_id ? (nameById.get(b.driver_id) ?? "—") : "",
      passenger_names: (exportPassByBooking.get(b.id) ?? []).join(", "),
      status: b.status,
    }));

    roomExportRows = (allRoom ?? []).map((b) => ({
      id: b.id,
      start_at: b.start_at,
      end_at: b.end_at,
      room_name: roomById.get(b.room_id) ?? "—",
      title: b.title ?? "",
      requester_name: nameById.get(b.requester_id) ?? "—",
      status: b.status,
    }));
  }

  return (
    <div>
      <PageHeader title="จอง" description="จองรถตู้ ห้องประชุม และกล้อง" />
      <div className="px-4 md:px-6">
        <Tabs defaultValue={defaultTab}>
          <TabsList className="mb-4 w-full">
            <TabsTrigger value="calendar" className="flex-1">ปฏิทิน</TabsTrigger>
            <TabsTrigger value="van" className="flex-1">รถตู้</TabsTrigger>
            <TabsTrigger value="room" className="flex-1">ห้องประชุม</TabsTrigger>
            <TabsTrigger value="camera" className="flex-1">กล้อง</TabsTrigger>
            {isDecider && (
              <TabsTrigger value="approvals" className="flex-1 gap-1">
                รออนุมัติ
                {approvalItems.length > 0 && (
                  <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-medium leading-4 text-white">{approvalItems.length}</span>
                )}
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="calendar">
            <BookingCalendar
              events={calendarEvents}
              vehicleId={vehicleInfo?.id ?? null}
              employees={employeeOptions}
              rooms={roomOptions}
              currentEmployeeId={employee.id}
              canEdit={userCanEdit}
            />
          </TabsContent>

          <TabsContent value="van">
            <VanBookingClient
              bookings={vanBookings}
              history={vanHistory}
              vehicle={vehicleInfo}
              employees={employeeOptions}
              currentEmployeeId={employee.id}
              canEdit={userCanEdit}
              driverOff={driverOff}
            />
          </TabsContent>

          <TabsContent value="room">
            <RoomBookingClient
              bookings={roomBookings}
              rooms={roomOptions}
              currentEmployeeId={employee.id}
              canEdit={userCanEdit}
            />
          </TabsContent>

          <TabsContent value="camera">
            <CameraBookingClient
              bookings={cameraBookings}
              currentEmployeeId={employee.id}
              canEdit={userCanEdit}
            />
          </TabsContent>

          {isDecider && (
            <TabsContent value="approvals">
              <BookingApprovalList items={approvalItems} />
            </TabsContent>
          )}
        </Tabs>
        {userCanEdit && (
          <BookingExportPanel vanRows={vanExportRows} roomRows={roomExportRows} />
        )}
      </div>
    </div>
  );
}
