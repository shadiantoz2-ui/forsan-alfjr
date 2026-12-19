import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  CalendarDays,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { ExcelAttendanceUploadCard } from "@/components/ExcelAttendanceUploadCard";
import { CompactMosqueLogo } from "@/components/MosqueLogosCluster";
import { NoMosqueSelectedCard } from "@/components/NoMosqueSelectedCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateLong, localDateKey, normalizeName } from "@/lib/arabic";
import {
  dayAttendanceQuery,
  deleteAttendance,
  fetchAllAttendance,
  platformOverviewQuery,
  studentsQuery,
} from "@/lib/data";
import { formatAttendanceRecorderLabel } from "@/lib/firebase/domain";
import {
  getActiveMosqueId,
  isAllMosquesId,
  resolveSpecificMosqueId,
  useActiveMosqueId,
} from "@/lib/mosque-context";

export const Route = createFileRoute("/_authenticated/records")({
  head: () => ({
    meta: [
      { title: "سجل الحضور والتحميل — فرسان الفجر" },
      {
        name: "description",
        content: "استعراض وتحميل واستيراد سجل حضور طلاب فرسان الفجر في ملف Excel.",
      },
      { property: "og:title", content: "سجل الحضور والتحميل — فرسان الفجر" },
      {
        property: "og:description",
        content: "استعراض وتحميل واستيراد سجل حضور طلاب فرسان الفجر في ملف Excel.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (context.role !== "admin") throw redirect({ to: "/checkin" });
  },
  loader: ({ context }) => {
    const mId = getActiveMosqueId() ?? context.mosqueId;
    if (!mId) return;
    if (isAllMosquesId(mId)) {
      void context.queryClient.prefetchQuery(platformOverviewQuery(localDateKey()));
      return;
    }
    void context.queryClient.prefetchQuery(studentsQuery(mId));
  },
  component: RecordsPage,
});

function DateField({
  id,
  label,
  value,
  onChange,
  max,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  max?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        type="date"
        dir="ltr"
        lang="en"
        value={value}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        className="h-12 rounded-xl bg-background/40 text-center text-base"
      />
    </div>
  );
}

function RecordsPage() {
  const {
    role,
    userName,
    isPrimaryAdmin,
    mosqueId: contextMosqueId,
    mosqueName,
    mosqueLogoUrl,
  } = Route.useRouteContext();
  const rawActiveMosqueId = useActiveMosqueId() ?? contextMosqueId;
  const isAllMosques = isPrimaryAdmin && isAllMosquesId(rawActiveMosqueId);
  const activeMosqueId = resolveSpecificMosqueId(rawActiveMosqueId);
  const studentsResult = useQuery({
    ...studentsQuery(activeMosqueId),
    enabled: Boolean(activeMosqueId),
  });
  const students = studentsResult.data ?? [];
  const qc = useQueryClient();

  const [today, setToday] = useState("");
  const [viewDate, setViewDate] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = localDateKey();
    setToday(t);
    setViewDate(t);
  }, []);

  const download = async () => {
    if (!activeMosqueId) return;
    setExporting(true);
    try {
      const [allStudents, attendance] = await Promise.all([
        qc.fetchQuery({ ...studentsQuery(activeMosqueId), staleTime: 0 }),
        fetchAllAttendance(from || undefined, to || undefined),
      ]);
      const data = { students: allStudents, attendance };
      if (!data.students.length) {
        toast.error("لا يوجد طلاب لتحميل بياناتهم");
        return;
      }
      const { downloadAttendanceExcel } = await import("@/lib/export-excel");
      const label = from || to ? `${from || "البداية"}_${to || today}` : today;
      await downloadAttendanceExcel(data.students, data.attendance, label);
      toast.success("تم تحميل الملف");
    } catch {
      toast.error("تعذّر تحميل البيانات");
    } finally {
      setExporting(false);
    }
  };

  return (
    <AppShell
      compact
      role={role}
      userName={userName}
      isPrimaryAdmin={isPrimaryAdmin}
      mosqueId={rawActiveMosqueId}
      mosqueName={isPrimaryAdmin ? null : mosqueName}
      mosqueLogoUrl={isPrimaryAdmin ? null : mosqueLogoUrl}
    >
      {!activeMosqueId && !isAllMosques ? (
        <NoMosqueSelectedCard />
      ) : isAllMosques ? (
        <section className="rounded-[2rem] p-5 surface sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display flex items-center gap-2 text-2xl">
                <CalendarDays className="size-6 text-primary" /> سجل حضور كل المساجد
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                استعراض إجمالي الطلاب والحضور اليومي لجميع المساجد معاً
              </p>
            </div>
            <Button asChild variant="glass" size="sm" className="rounded-xl">
              <Link to="/overview">
                <Building2 className="size-4 text-primary" /> تصدير Excel موحّد
              </Link>
            </Button>
          </div>
          <div className="mt-4">
            <DateField
              id="view-all"
              label="اختر اليوم"
              value={viewDate}
              onChange={setViewDate}
              max={today}
            />
          </div>
          {viewDate && <AllMosquesDayList date={viewDate} />}
        </section>
      ) : (
        <>
          <section className="rounded-[2rem] p-6 surface">
            <h2 className="font-display flex items-center gap-2 text-2xl">
              <FileSpreadsheet className="size-6 text-primary" /> تحميل بيانات الحضور
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              ملف Excel فيه أسماء جميع الطلاب والأيام التي حضر بها كل طالب.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <DateField
                id="from"
                label="من (اختياري)"
                value={from}
                onChange={setFrom}
                max={today}
              />
              <DateField id="to" label="إلى (اختياري)" value={to} onChange={setTo} max={today} />
            </div>
            <Button
              variant="gold"
              size="xl"
              className="mt-4 w-full"
              onClick={download}
              disabled={exporting}
            >
              {exporting ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <Download className="size-5" />
              )}
              تحميل بيانات الحضور
            </Button>
          </section>

          <ExcelAttendanceUploadCard existingStudents={students} />

          <section className="mt-6 rounded-[2rem] p-6 surface">
            <h2 className="font-display flex items-center gap-2 text-2xl">
              <CalendarDays className="size-6 text-primary" /> حضور يوم محدد
            </h2>
            <div className="mt-4">
              <DateField
                id="view"
                label="اختر اليوم"
                value={viewDate}
                onChange={setViewDate}
                max={today}
              />
            </div>
            {viewDate && <DayList date={viewDate} mosqueId={activeMosqueId!} />}
          </section>
        </>
      )}
    </AppShell>
  );
}

function AllMosquesDayList({ date }: { date: string }) {
  const { data, isLoading } = useQuery(platformOverviewQuery(date));
  const qc = useQueryClient();
  const [mosqueFilter, setMosqueFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  useEffect(() => {
    setRevealedKey(null);
  }, [date, mosqueFilter]);

  const combinedRows = useMemo(() => {
    const rows: Array<{
      key: string;
      id: string;
      recordedMosqueId: string;
      recordedMosqueName: string;
      recordedMosqueLogo: string;
      studentName: string;
      recordedByName: string;
      createdAt: string;
    }> = [];
    for (const item of data?.mosques ?? []) {
      if (mosqueFilter && item.mosque.id !== mosqueFilter) continue;
      for (const att of item.attendanceOnDate) {
        rows.push({
          key: `${item.mosque.id}:${att.id}`,
          id: att.id,
          recordedMosqueId: item.mosque.id,
          recordedMosqueName: item.mosque.name,
          recordedMosqueLogo: item.mosque.logoUrl,
          studentName: att.studentName,
          recordedByName: att.recordedByName,
          createdAt: att.createdAt,
        });
      }
    }
    return rows.sort((a, b) => a.studentName.localeCompare(b.studentName, "ar"));
  }, [data?.mosques, mosqueFilter]);

  const normalizedQuery = normalizeName(searchQuery);
  const filteredRows = useMemo(() => {
    if (!normalizedQuery) return combinedRows;
    return combinedRows.filter((r) => normalizeName(r.studentName).includes(normalizedQuery));
  }, [combinedRows, normalizedQuery]);

  if (isLoading) {
    return <div className="mt-4 h-28 animate-pulse rounded-2xl bg-secondary/40" />;
  }

  const selectedOverview = mosqueFilter
    ? (data?.mosques ?? []).find((m) => m.mosque.id === mosqueFilter)
    : null;
  const totalStudents = selectedOverview
    ? selectedOverview.studentsCount
    : (data?.totals.studentsCount ?? 0);
  const totalAttendance = selectedOverview
    ? selectedOverview.attendanceCountOnDate
    : (data?.totals.attendanceOnDateCount ?? combinedRows.length);

  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-border/80 bg-background/40 p-3.5 text-center">
          <p className="text-xs text-muted-foreground">عدد الطلاب الكلي</p>
          <p className="font-display mt-1 text-2xl font-bold text-foreground tabular-nums">
            {totalStudents}
          </p>
        </div>
        <div className="rounded-2xl border border-primary/35 bg-primary/10 p-3.5 text-center">
          <p className="text-xs font-medium text-primary">عدد الحضور الكلي</p>
          <p className="font-display mt-1 text-2xl font-bold text-primary tabular-nums">
            {totalAttendance}
          </p>
        </div>
      </div>

      {data && data.mosques.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMosqueFilter(null)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
              mosqueFilter === null
                ? "border-primary bg-primary/20 text-primary"
                : "border-border/75 bg-background/40 text-muted-foreground hover:border-primary/40"
            }`}
          >
            <Users className="size-3.5" />
            كل المساجد ({data.totals.attendanceOnDateCount})
          </button>
          {data.mosques.map((item) => {
            const active = mosqueFilter === item.mosque.id;
            return (
              <button
                key={item.mosque.id}
                type="button"
                onClick={() => setMosqueFilter(active ? null : item.mosque.id)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-2xl border py-1 ps-1.5 pe-3 text-xs font-medium transition-colors ${
                  active
                    ? "border-primary bg-primary/20 text-foreground"
                    : "border-border/75 bg-background/40 text-muted-foreground hover:border-primary/40"
                }`}
              >
                <CompactMosqueLogo
                  src={item.mosque.logoUrl}
                  alt={item.mosque.name}
                  className="size-6 rounded-lg"
                />
                <span>{item.mosque.name}</span>
                <span className="text-primary tabular-nums">{item.attendanceCountOnDate}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="text-primary">{formatDateLong(date)}</p>
        <span className="rounded-full bg-gradient-gold px-3 py-0.5 font-bold text-primary-foreground tabular-nums">
          {normalizedQuery
            ? `${filteredRows.length} / ${combinedRows.length}`
            : combinedRows.length}
        </span>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="ابحث عن طالب في حضور هذا اليوم..."
          className="h-11 rounded-xl bg-background/40 pr-9 pl-9"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            aria-label="مسح البحث"
            className="absolute top-1/2 left-2.5 -translate-y-1/2 cursor-pointer rounded-md p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {combinedRows.length === 0 ? (
        <p className="py-4 text-center text-muted-foreground">لا يوجد حضور في هذا اليوم</p>
      ) : filteredRows.length === 0 ? (
        <p className="py-4 text-center text-muted-foreground">
          لا توجد نتائج مطابقة للبحث «{searchQuery.trim()}»
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {filteredRows.map((r, i) => {
            const isRevealed = revealedKey === r.key;
            const recorderName = formatAttendanceRecorderLabel(r.recordedByName);
            return (
              <li key={r.key} className="py-2.5">
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <span className="w-7 shrink-0 text-center text-sm text-muted-foreground tabular-nums">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{r.studentName}</span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/75 bg-background/45 py-0.5 ps-1 pe-2 text-[11px] text-muted-foreground">
                    <CompactMosqueLogo
                      src={r.recordedMosqueLogo}
                      alt={r.recordedMosqueName}
                      className="size-4 rounded-full"
                    />
                    <span className="max-w-[6.5rem] truncate">{r.recordedMosqueName}</span>
                  </span>
                  <Button
                    type="button"
                    variant="glass"
                    size="sm"
                    aria-expanded={isRevealed}
                    onClick={() => setRevealedKey((prev) => (prev === r.key ? null : r.key))}
                    className={
                      isRevealed
                        ? "h-8 shrink-0 gap-1.5 rounded-xl border-primary/50 bg-primary/15 px-2.5 text-xs text-primary"
                        : "h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-xs text-muted-foreground hover:text-primary"
                    }
                  >
                    <UserCheck className="size-3.5" />
                    <span>الأستاذ</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`إلغاء حضور ${r.studentName}`}
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={async () => {
                      await deleteAttendance(r.id, qc, r.recordedMosqueId);
                      toast.success("تم إلغاء الحضور");
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
                {isRevealed && (
                  <div className="mt-2 me-2 ms-9 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs">
                    <span className="text-foreground">
                      سجّله في هذا اليوم:{" "}
                      <strong className="font-semibold text-primary">{recorderName}</strong>
                    </span>
                    <span className="text-muted-foreground tabular-nums" dir="ltr">
                      {new Date(r.createdAt).toLocaleTimeString("en-GB", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function DayList({ date, mosqueId }: { date: string; mosqueId: string }) {
  const { data = [], isLoading } = useQuery(dayAttendanceQuery(date, mosqueId));
  const qc = useQueryClient();
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    setRevealedId(null);
  }, [date, mosqueId]);

  const normalizedQuery = normalizeName(searchQuery);
  const filteredRows = useMemo(() => {
    if (!normalizedQuery) return data;
    return data.filter((r) => normalizeName(r.full_name).includes(normalizedQuery));
  }, [data, normalizedQuery]);

  if (isLoading) {
    return <div className="mt-4 h-24 animate-pulse rounded-2xl bg-secondary/40" />;
  }

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-primary">{formatDateLong(date)}</p>
        <span className="rounded-full bg-gradient-gold px-3 py-0.5 font-bold text-primary-foreground tabular-nums">
          {normalizedQuery ? `${filteredRows.length} / ${data.length}` : data.length}
        </span>
      </div>

      <div className="relative mt-3">
        <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="day-student-search"
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="ابحث عن طالب في حضور هذا اليوم..."
          aria-label="بحث عن طالب في حضور هذا اليوم"
          className="h-11 rounded-xl bg-background/40 pr-9 pl-9"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            aria-label="مسح البحث"
            className="absolute top-1/2 left-2.5 -translate-y-1/2 cursor-pointer rounded-md p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {data.length === 0 ? (
        <p className="mt-4 text-center text-muted-foreground">لا يوجد حضور في هذا اليوم</p>
      ) : filteredRows.length === 0 ? (
        <p className="mt-4 text-center text-muted-foreground">
          لا توجد نتائج مطابقة للبحث «{searchQuery.trim()}»
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {filteredRows.map((r, i) => {
            const isRevealed = revealedId === r.id;
            const recorderName = formatAttendanceRecorderLabel(r.recorded_by_name);
            return (
              <li key={r.id} className="py-2.5">
                <div className="flex items-center gap-2 sm:gap-3">
                  <span className="w-7 shrink-0 text-center text-sm text-muted-foreground tabular-nums">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {r.full_name}
                    {r.home_mosque_id && r.home_mosque_id !== mosqueId && r.home_mosque_name && (
                      <span className="ms-1.5 text-xs text-primary/85">({r.home_mosque_name})</span>
                    )}
                  </span>
                  <Button
                    type="button"
                    variant="glass"
                    size="sm"
                    aria-expanded={isRevealed}
                    aria-label={`عرض الأستاذ الذي سجّل ${r.full_name}`}
                    onClick={() => setRevealedId((prev) => (prev === r.id ? null : r.id))}
                    className={
                      isRevealed
                        ? "h-8 shrink-0 gap-1.5 rounded-xl border-primary/50 bg-primary/15 px-2.5 text-xs text-primary"
                        : "h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-xs text-muted-foreground hover:text-primary"
                    }
                  >
                    <UserCheck className="size-3.5" />
                    <span>الأستاذ</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`إلغاء حضور ${r.full_name}`}
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={async () => {
                      await deleteAttendance(r.id, qc);
                      toast.success("تم إلغاء الحضور");
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
                {isRevealed && (
                  <div className="mt-2 me-2 ms-9 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs">
                    <span className="text-foreground">
                      سجّله في هذا اليوم:{" "}
                      <strong className="font-semibold text-primary">{recorderName}</strong>
                    </span>
                    <span className="text-muted-foreground tabular-nums" dir="ltr">
                      {new Date(r.created_at).toLocaleTimeString("en-GB", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
