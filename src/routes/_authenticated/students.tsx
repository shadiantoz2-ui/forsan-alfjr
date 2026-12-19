import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  CalendarDays,
  CalendarPlus,
  CalendarX2,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  GitMerge,
  ListPlus,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { CompactMosqueLogo } from "@/components/MosqueLogosCluster";
import { NoMosqueSelectedCard } from "@/components/NoMosqueSelectedCard";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ApiError } from "@/lib/api-client";
import {
  addStudent,
  addStudentsBulk,
  deleteAttendance,
  deleteStudent,
  mergeStudents,
  platformOverviewQuery,
  publicMosquesQuery,
  recordAttendance,
  recordAttendanceBulk,
  recordStudentPastDates,
  renameStudent,
  setStudentHiddenFromPublic,
  sharedStudentsQuery,
  studentAttendanceQuery,
  studentsQuery,
  subscribeHiddenStudentIds,
  teacherEntryQuery,
} from "@/lib/data";
import {
  getActiveMosqueId,
  isAllMosquesId,
  resolveSpecificMosqueId,
  useActiveMosqueId,
} from "@/lib/mosque-context";
import {
  cleanDisplayName,
  formatDateLong,
  formatDateShort,
  localDateKey,
  normalizeName,
  parseDateKey,
  sameFirstAndFamily,
  toEnglishDigits,
} from "@/lib/arabic";
import type { AttendanceRow, Student } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/students")({
  head: () => ({
    meta: [
      { title: "قائمة الطلاب — فرسان الفجر" },
      { name: "description", content: "إدخال وإدارة أسماء طلاب فرسان الفجر." },
      { property: "og:title", content: "قائمة الطلاب — فرسان الفجر" },
      { property: "og:description", content: "إدخال وإدارة أسماء طلاب فرسان الفجر." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  loader: ({ context }) => {
    const mId = getActiveMosqueId() ?? context.mosqueId;
    if (!mId || context.role !== "admin") return;
    if (isAllMosquesId(mId)) {
      void context.queryClient.prefetchQuery(
        sharedStudentsQuery(null, { includeHiddenStatus: true }),
      );
      void context.queryClient.prefetchQuery(platformOverviewQuery(localDateKey()));
      return;
    }
    void context.queryClient.prefetchQuery(studentsQuery(mId));
  },
  component: StudentsPage,
});

const MERGE_LIST_PAGE_SIZE = 60;

const MergeStudentRow = memo(function MergeStudentRow({
  student,
  checked,
  disabled,
  showMosqueBadge,
  onToggle,
}: {
  student: Student;
  checked: boolean;
  disabled: boolean;
  showMosqueBadge: boolean;
  onToggle: (student: Student) => void;
}) {
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onToggle(student)}
        className={`flex w-full cursor-pointer items-center justify-between gap-2.5 px-3 py-2.5 text-right text-sm transition-colors ${
          checked
            ? "bg-primary/10 text-foreground"
            : "text-foreground hover:bg-background/40 hover:text-primary"
        } disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <span className="min-w-0 flex-1 truncate">{student.full_name}</span>
        {showMosqueBadge && student.homeMosqueName ? (
          <span className="shrink-0 text-xs text-muted-foreground">({student.homeMosqueName})</span>
        ) : null}
        <span
          aria-hidden="true"
          className={`grid size-5 shrink-0 place-items-center rounded-full border transition-colors ${
            checked
              ? "border-primary bg-primary text-primary-foreground"
              : "border-primary/60 bg-transparent text-transparent"
          }`}
        >
          <Check className="size-3.5 stroke-[2.5]" />
        </span>
      </button>
    </li>
  );
});

const StudentListRow = memo(function StudentListRow({
  student,
  index,
  mosqueLogoUrl,
  showMosqueBadge = false,
  isDeleting,
  isToggling,
  onSelect,
  onPastDates,
  onDeletePastAtt,
  onEdit,
  onRequestDelete,
  onToggleVisibility,
}: {
  student: Student;
  index: number;
  mosqueLogoUrl?: string | null;
  showMosqueBadge?: boolean;
  isDeleting: boolean;
  isToggling: boolean;
  onSelect: (s: Student) => void;
  onPastDates: (s: Student) => void;
  onDeletePastAtt: (s: Student) => void;
  onEdit: (s: Student) => void;
  onRequestDelete: (s: Student) => void;
  onToggleVisibility: (s: Student) => void;
}) {
  const isVisibleToPublic = !student.hidden_from_public;
  return (
    <li className="flex flex-col gap-1.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-7 shrink-0 text-center text-sm text-muted-foreground tabular-nums">
          {index + 1}
        </span>
        <button
          type="button"
          onClick={() => onSelect(student)}
          className="min-w-0 flex-1 cursor-pointer text-right font-medium break-words underline-offset-4 transition-colors hover:text-primary hover:underline"
        >
          {student.full_name}
        </button>
        {showMosqueBadge && student.homeMosqueName && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/80 bg-background/50 py-0.5 ps-1 pe-2 text-[11px] font-medium text-muted-foreground">
            <CompactMosqueLogo
              src={mosqueLogoUrl}
              alt={student.homeMosqueName}
              className="size-4 rounded-full"
            />
            <span className="max-w-[7.5rem] truncate">{student.homeMosqueName}</span>
          </span>
        )}
        {student.hidden_from_public && (
          <span className="shrink-0 rounded-full border border-primary/35 bg-primary/15 px-2.5 py-0.5 text-[11px] font-medium text-primary">
            معلم · مخفي عن العامة
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 ps-9 sm:gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onSelect(student)}
          className="h-8 gap-1 rounded-xl px-2 text-xs text-muted-foreground hover:bg-primary/15 hover:text-primary"
        >
          <CalendarDays className="size-3.5" />
          <span>التفاصيل</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`تسجيل أيام حضور سابقة للطالب ${student.full_name}`}
          title="تسجيل عدة أيام حضور سابقة"
          onClick={() => onPastDates(student)}
          className="h-8 shrink-0 gap-1.5 rounded-xl px-2 text-primary hover:bg-primary/15 hover:text-primary"
        >
          <CalendarPlus className="size-4" />
          <span className="hidden text-xs font-medium sm:inline">تسجيل أيام</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`حذف حضور سابق للطالب ${student.full_name}`}
          title="حذف حضور سابق"
          onClick={() => onDeletePastAtt(student)}
          className="size-8 shrink-0 rounded-xl text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
        >
          <CalendarX2 className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`تعديل ${student.full_name}`}
          onClick={() => onEdit(student)}
          className="size-8 shrink-0 text-muted-foreground hover:text-primary"
        >
          <Pencil className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`حذف ${student.full_name}`}
          disabled={isDeleting}
          onClick={() => onRequestDelete(student)}
          className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
        >
          {isDeleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
        </Button>
        <div className="ms-auto flex items-center gap-1.5 rounded-xl border border-border/70 bg-background/30 px-2 py-1">
          {isVisibleToPublic ? (
            <Eye className="size-3.5 text-emerald-400" />
          ) : (
            <EyeOff className="size-3.5 text-primary" />
          )}
          <span className="text-[11px] font-medium text-muted-foreground">
            {isVisibleToPublic ? "ظاهر للعامة" : "مخفي (معلم)"}
          </span>
          <button
            type="button"
            role="switch"
            dir="ltr"
            aria-checked={isVisibleToPublic}
            aria-label={
              isVisibleToPublic
                ? `إخفاء ${student.full_name} عن صفحة المسجد للعامة`
                : `إظهار ${student.full_name} في صفحة المسجد للعامة`
            }
            disabled={isToggling}
            onClick={() => onToggleVisibility(student)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait disabled:opacity-60 ${
              isVisibleToPublic
                ? "border-emerald-500/60 bg-emerald-500/80"
                : "border-primary/40 bg-muted"
            }`}
          >
            <span
              className={`pointer-events-none block size-4 rounded-full bg-white shadow transition-transform ${
                isVisibleToPublic ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
      </div>
    </li>
  );
});

function StudentsPage() {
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
  const isAdmin = role === "admin";
  const today = localDateKey();

  const mosquesListQuery = useQuery({
    ...publicMosquesQuery(),
    enabled: isPrimaryAdmin && isAllMosques,
  });
  const allMosques = useMemo(() => mosquesListQuery.data ?? [], [mosquesListQuery.data]);
  const mosqueLogoById = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of allMosques) {
      map.set(m.id, m.logoUrl);
    }
    return map;
  }, [allMosques]);

  const studentsResult = useQuery({
    ...studentsQuery(activeMosqueId),
    enabled: Boolean(activeMosqueId) && isAdmin,
  });
  const allMosquesStudentsResult = useQuery({
    ...sharedStudentsQuery(null, { includeHiddenStatus: true }),
    enabled: isAllMosques && isAdmin,
  });
  const overviewResult = useQuery({
    ...platformOverviewQuery(today),
    enabled: isAllMosques && isAdmin,
  });
  const entrySetting = useQuery({
    ...teacherEntryQuery(activeMosqueId),
    enabled: Boolean(activeMosqueId) && role === "teacher",
  });
  const teacherEntryBlocked =
    role === "teacher" && entrySetting.data?.teacher_entry_enabled === false;
  const students = useMemo(
    () => (isAllMosques ? (allMosquesStudentsResult.data ?? []) : (studentsResult.data ?? [])),
    [allMosquesStudentsResult.data, isAllMosques, studentsResult.data],
  );
  const qc = useQueryClient();
  const mosqueIdsCsv = useMemo(
    () => (isAllMosques ? allMosques.map((m) => m.id).join(",") : (activeMosqueId ?? "")),
    [activeMosqueId, allMosques, isAllMosques],
  );

  // Keep hidden student (teacher) markers synced live across all admin accounts and devices.
  useEffect(() => {
    if (!isAdmin || !mosqueIdsCsv) return;
    const ids = mosqueIdsCsv.split(",").filter(Boolean);
    const unsubs = ids.map((mId) =>
      subscribeHiddenStudentIds(mId, (hiddenIds) => {
        const applyForMosque = (old: Student[] | undefined): Student[] | undefined => {
          if (!old) return old;
          let changed = false;
          const next = old.map((s) => {
            const belongs = !s.homeMosqueId || s.homeMosqueId === mId;
            if (!belongs) return s;
            const shouldHide = hiddenIds.has(s.id);
            const currentlyHidden = Boolean(s.hidden_from_public);
            if (shouldHide === currentlyHidden) return s;
            changed = true;
            return { ...s, hidden_from_public: shouldHide || undefined };
          });
          return changed ? next : old;
        };
        qc.setQueryData<Student[]>(["students", mId], applyForMosque);
        qc.setQueryData<Student[]>(["shared-students", "with-hidden"], applyForMosque);
        qc.setQueryData<Student[]>(["shared-students"], applyForMosque);
      }),
    );
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [isAdmin, mosqueIdsCsv, qc]);

  const [addOpen, setAddOpen] = useState(false);
  const [addTargetMosqueId, setAddTargetMosqueId] = useState<string>("");
  const [mosqueFilterId, setMosqueFilterId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulk, setBulk] = useState("");
  const [busy, setBusy] = useState(false);
  const [dupes, setDupes] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [onlyHiddenTeachers, setOnlyHiddenTeachers] = useState(false);

  const resolvedAddMosqueId = isAllMosques
    ? addTargetMosqueId && allMosques.some((m) => m.id === addTargetMosqueId)
      ? addTargetMosqueId
      : (allMosques[0]?.id ?? null)
    : activeMosqueId;

  const [pendingTodayAttendance, setPendingTodayAttendance] = useState<Student[]>([]);
  const [markingToday, setMarkingToday] = useState(false);

  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [confirmDeleteStudent, setConfirmDeleteStudent] = useState<Student | null>(null);
  const [deletingStudentId, setDeletingStudentId] = useState<string | null>(null);
  const [togglingVisibilityId, setTogglingVisibilityId] = useState<string | null>(null);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [editName, setEditName] = useState("");
  const [editError, setEditError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [pastDatesStudent, setPastDatesStudent] = useState<Student | null>(null);
  const [selectedPastDateKeys, setSelectedPastDateKeys] = useState<string[]>([]);
  const [manualPastDate, setManualPastDate] = useState("");
  const [savingPastDates, setSavingPastDates] = useState(false);

  const [deleteAttStudent, setDeleteAttStudent] = useState<Student | null>(null);
  const [deletingAttendanceId, setDeletingAttendanceId] = useState<string | null>(null);

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeIncludeAllMosques, setMergeIncludeAllMosques] = useState(false);
  const [mergeSearch, setMergeSearch] = useState("");
  const [mergeVisibleCount, setMergeVisibleCount] = useState(MERGE_LIST_PAGE_SIZE);
  const [mergeSelection, setMergeSelection] = useState<{
    items: Student[];
    primaryId: string;
    targetName: string;
  }>({ items: [], primaryId: "", targetName: "" });
  const [mergingBusy, setMergingBusy] = useState(false);
  const [mergeError, setMergeError] = useState("");

  const selectedMergeStudents = mergeSelection.items;
  const mergePrimaryId = mergeSelection.primaryId;
  const mergeTargetName = mergeSelection.targetName;
  const deferredMergeSearch = useDeferredValue(mergeSearch);

  const selectedStudentMosqueId = selectedStudent?.homeMosqueId ?? activeMosqueId;
  const deleteAttStudentMosqueId = deleteAttStudent?.homeMosqueId ?? activeMosqueId;
  const pastDatesStudentMosqueId = pastDatesStudent?.homeMosqueId ?? activeMosqueId;

  const studentAttendance = useQuery({
    ...studentAttendanceQuery(selectedStudent?.id ?? "", selectedStudentMosqueId),
    enabled: Boolean(selectedStudentMosqueId) && isAdmin && !!selectedStudent,
  });

  const deleteAttQuery = useQuery({
    ...studentAttendanceQuery(deleteAttStudent?.id ?? "", deleteAttStudentMosqueId),
    enabled: Boolean(deleteAttStudentMosqueId) && isAdmin && !!deleteAttStudent,
  });

  const pastDatesAttendance = useQuery({
    ...studentAttendanceQuery(pastDatesStudent?.id ?? "", pastDatesStudentMosqueId),
    enabled: Boolean(pastDatesStudentMosqueId) && isAdmin && !!pastDatesStudent,
  });

  const sharedStudentsResult = useQuery({
    ...sharedStudentsQuery(activeMosqueId),
    enabled: isPrimaryAdmin && mergeOpen && (mergeIncludeAllMosques || isAllMosques),
  });

  const mergePool = useMemo(() => {
    if (mergeIncludeAllMosques && sharedStudentsResult.data) {
      return sharedStudentsResult.data;
    }
    return students;
  }, [mergeIncludeAllMosques, sharedStudentsResult.data, students]);

  const indexedMergePool = useMemo(
    () => mergePool.map((s) => ({ student: s, norm: normalizeName(s.full_name) })),
    [mergePool],
  );

  const selectedMergeIdSet = useMemo(
    () => new Set(selectedMergeStudents.map((s) => s.id)),
    [selectedMergeStudents],
  );

  const mergeFiltered = useMemo(() => {
    const n = normalizeName(deferredMergeSearch);
    if (!n) return mergePool;
    return indexedMergePool.filter((entry) => entry.norm.includes(n)).map((entry) => entry.student);
  }, [deferredMergeSearch, indexedMergePool, mergePool]);

  const visibleMergeStudents = useMemo(
    () => mergeFiltered.slice(0, mergeVisibleCount),
    [mergeFiltered, mergeVisibleCount],
  );

  const knownByNormalizedName = useMemo(() => {
    const allKnown = sharedStudentsResult.data ?? students;
    const map = new Map<string, Student[]>();
    for (const s of allKnown) {
      const key = normalizeName(s.full_name);
      const list = map.get(key);
      if (list) list.push(s);
      else map.set(key, [s]);
    }
    return map;
  }, [sharedStudentsResult.data, students]);

  const mergeConflict = useMemo(() => {
    if (!mergeOpen || selectedMergeStudents.length < 2) return undefined;
    const clean = cleanDisplayName(mergeTargetName);
    if (clean.split(" ").length < 2) return undefined;
    const targetNorm = normalizeName(clean);
    const matches = knownByNormalizedName.get(targetNorm);
    if (!matches) return undefined;
    return matches.find((s) => !selectedMergeIdSet.has(s.id));
  }, [
    knownByNormalizedName,
    mergeOpen,
    mergeTargetName,
    selectedMergeIdSet,
    selectedMergeStudents.length,
  ]);

  const recordedPastDateSet = useMemo(
    () => new Set((pastDatesAttendance.data ?? []).map((r) => r.attended_on)),
    [pastDatesAttendance.data],
  );
  const recordedPastDateObjects = useMemo(
    () => Array.from(recordedPastDateSet).map((d) => parseDateKey(d)),
    [recordedPastDateSet],
  );

  const exact = useMemo(
    () => new Map(students.map((s) => [normalizeName(s.full_name), s])),
    [students],
  );
  const typed = isAdmin && name.trim().length > 2 ? name : "";
  const exactDuplicate = typed ? exact.get(normalizeName(typed)) : undefined;
  const similar =
    typed && !exactDuplicate
      ? students.find((s) => sameFirstAndFamily(s.full_name, typed))
      : undefined;

  const editDuplicate = useMemo(() => {
    if (!editingStudent) return undefined;
    const clean = cleanDisplayName(editName);
    if (clean.length <= 2) return undefined;
    const match = exact.get(normalizeName(clean));
    return match && match.id !== editingStudent.id ? match : undefined;
  }, [editName, editingStudent, exact]);

  const deferredQuery = useDeferredValue(q);
  const mosqueScopedStudents = useMemo(
    () =>
      isAllMosques && mosqueFilterId
        ? students.filter((s) => s.homeMosqueId === mosqueFilterId)
        : students,
    [isAllMosques, mosqueFilterId, students],
  );
  const hiddenTeachersCount = useMemo(
    () => mosqueScopedStudents.filter((s) => Boolean(s.hidden_from_public)).length,
    [mosqueScopedStudents],
  );
  const filtered = useMemo(() => {
    const byVisibility = onlyHiddenTeachers
      ? mosqueScopedStudents.filter((s) => Boolean(s.hidden_from_public))
      : mosqueScopedStudents;
    const n = normalizeName(deferredQuery);
    return n ? byVisibility.filter((s) => normalizeName(s.full_name).includes(n)) : byVisibility;
  }, [deferredQuery, mosqueScopedStudents, onlyHiddenTeachers]);

  const overviewTotals = overviewResult.data?.totals;
  const overviewByMosque = useMemo(() => {
    const map = new Map<string, { studentsCount: number; attendanceCountOnDate: number }>();
    for (const item of overviewResult.data?.mosques ?? []) {
      map.set(item.mosque.id, {
        studentsCount: item.studentsCount,
        attendanceCountOnDate: item.attendanceCountOnDate,
      });
    }
    return map;
  }, [overviewResult.data?.mosques]);

  const selectedFilterOverview =
    isAllMosques && mosqueFilterId ? overviewByMosque.get(mosqueFilterId) : null;
  const displayTotalStudents = selectedFilterOverview
    ? selectedFilterOverview.studentsCount
    : (overviewTotals?.studentsCount ?? students.length);
  const displayTotalAttendance = selectedFilterOverview
    ? selectedFilterOverview.attendanceCountOnDate
    : overviewTotals?.attendanceOnDateCount;

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["students"] }),
      qc.invalidateQueries({ queryKey: ["shared-students"] }),
      qc.invalidateQueries({ queryKey: ["platform-overview"] }),
    ]);

  // Put newly saved students straight into the cached list (kept in name order) so they
  // show up instantly, instead of waiting for the whole roster to be downloaded again.
  const insertStudentsIntoCache = (added: Student[], targetMosqueId: string | null) => {
    if (!added.length) return;
    if (targetMosqueId) {
      const key = studentsQuery(targetMosqueId).queryKey;
      qc.setQueryData<Student[]>(key, (prev) => {
        const byId = new Map((prev ?? []).map((s) => [s.id, s]));
        for (const s of added) byId.set(s.id, s);
        return Array.from(byId.values()).sort((a, b) => a.full_name.localeCompare(b.full_name));
      });
    }
    qc.setQueryData<Student[]>(["shared-students", "with-hidden"], (prev) => {
      if (!prev) return prev;
      const byId = new Map(prev.map((s) => [s.id, s]));
      for (const s of added) {
        const homeName =
          s.homeMosqueName ??
          allMosques.find((m) => m.id === (s.homeMosqueId ?? targetMosqueId))?.name;
        byId.set(s.id, {
          ...s,
          ...(s.homeMosqueId || targetMosqueId
            ? { homeMosqueId: s.homeMosqueId ?? targetMosqueId ?? undefined }
            : {}),
          ...(homeName ? { homeMosqueName: homeName } : {}),
        });
      }
      return Array.from(byId.values()).sort((a, b) => a.full_name.localeCompare(b.full_name, "ar"));
    });
    // Mark other cached copies stale without refetching now; they refresh on next use.
    void qc.invalidateQueries({ queryKey: ["students"], refetchType: "none" });
    void qc.invalidateQueries({ queryKey: ["shared-students"] });
    void qc.invalidateQueries({ queryKey: ["platform-overview"] });
  };

  const openEdit = useCallback((student: Student) => {
    setEditingStudent(student);
    setEditName(student.full_name);
    setEditError("");
  }, []);

  const openPastDates = useCallback((student: Student) => {
    setSelectedStudent(null);
    setDeleteAttStudent(null);
    setPastDatesStudent(student);
    setSelectedPastDateKeys([]);
    setManualPastDate("");
  }, []);

  const openDeletePastAtt = useCallback((student: Student) => {
    setSelectedStudent(null);
    setPastDatesStudent(null);
    setDeleteAttStudent(student);
  }, []);

  const handleDeleteStudent = async (student: Student) => {
    const targetMosqueId = student.homeMosqueId ?? activeMosqueId;
    if (!targetMosqueId) return;
    setDeletingStudentId(student.id);
    try {
      await deleteStudent(student.id, targetMosqueId);
      toast.success("تم الحذف");
      if (selectedStudent?.id === student.id) setSelectedStudent(null);
      if (deleteAttStudent?.id === student.id) setDeleteAttStudent(null);
      if (pastDatesStudent?.id === student.id) setPastDatesStudent(null);
      if (editingStudent?.id === student.id) setEditingStudent(null);
      qc.setQueryData<Student[]>(studentsQuery(targetMosqueId).queryKey, (prev) =>
        prev ? prev.filter((item) => item.id !== student.id) : prev,
      );
      qc.setQueryData<Student[]>(["shared-students"], (prev) =>
        prev ? prev.filter((item) => item.id !== student.id) : prev,
      );
      qc.setQueryData<Student[]>(["shared-students", "with-hidden"], (prev) =>
        prev ? prev.filter((item) => item.id !== student.id) : prev,
      );
      void qc.invalidateQueries({ queryKey: ["attendance"] });
      void qc.invalidateQueries({ queryKey: ["my-day-recordings"] });
      void qc.invalidateQueries({ queryKey: ["public-results"] });
      void qc.invalidateQueries({ queryKey: ["platform-overview"] });
      void qc.invalidateQueries({
        queryKey: ["student-attendance", targetMosqueId, student.id],
      });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر الحذف");
    } finally {
      setDeletingStudentId(null);
    }
  };

  const handleTogglePublicVisibility = useCallback(
    async (student: Student) => {
      if (togglingVisibilityId === student.id) return;
      const targetMosqueId = student.homeMosqueId ?? activeMosqueId;
      if (!targetMosqueId) return;
      const nextHidden = !student.hidden_from_public;
      setTogglingVisibilityId(student.id);
      try {
        const res = await setStudentHiddenFromPublic(student.id, nextHidden, targetMosqueId, qc);
        if (!res.persistedInFirestore) {
          const actionLabel = nextHidden ? "إخفاء" : "إظهار";
          let message: string;
          if (res.failureReason === "doc_schema" && res.schemaIssues?.length) {
            message = `لم يُحفظ ${actionLabel} ${student.full_name} في القاعدة لأن سجل الطالب يحتوي بيانات قديمة (${res.schemaIssues.join("، ")}).`;
          } else if (res.failureReason === "wrong_mosque") {
            message = `تعديل طلاب مسجد آخر يتطلب صلاحية مدير ذلك المسجد أو مدير أساسي.`;
          } else if (res.failureReason === "other") {
            const detail = res.errorMessage || res.errorCode || "خطأ غير متوقع";
            message = `تعذّر حفظ ${actionLabel} ${student.full_name} في Firestore: ${detail}`;
          } else {
            message = `تعذّر حفظ ${actionLabel} ${student.full_name} لكل المدراء والأجهزة (${res.errorCode ?? "permission-denied"}). يرجى نشر قاعدة hidden_students الجديدة على ai-studio-forsanalfjr-1f335766-3aed-4dbd-a3b7-471b9ea7d0e9.`;
          }
          toast.error(message, { duration: 9000 });
          return;
        }
        qc.setQueryData<Student[]>(["shared-students", "with-hidden"], (prev) =>
          prev
            ? prev.map((item) =>
                item.id === student.id
                  ? { ...item, hidden_from_public: nextHidden || undefined }
                  : item,
              )
            : prev,
        );
        void qc.invalidateQueries({ queryKey: ["public-results"] });
        toast.success(
          nextHidden
            ? `تم إخفاء ${student.full_name} لجميع المدراء والأجهزة (معلم)`
            : `تم إظهار ${student.full_name} لجميع المدراء والأجهزة`,
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "تعذّر تحديث حالة الظهور");
      } finally {
        setTogglingVisibilityId(null);
      }
    },
    [activeMosqueId, qc, togglingVisibilityId],
  );

  const handleDeletePastAttendance = async (row: AttendanceRow, studentName: string) => {
    const targetMosqueId =
      row.recorded_mosque_id ??
      selectedStudent?.homeMosqueId ??
      deleteAttStudent?.homeMosqueId ??
      activeMosqueId;
    if (!targetMosqueId) return;
    setDeletingAttendanceId(row.id);
    try {
      await deleteAttendance(row.id, qc, targetMosqueId);
      toast.success(`تم حذف حضور ${formatDateShort(row.attended_on)} للطالب ${studentName}`);
      void qc.invalidateQueries({
        queryKey: [
          "student-attendance",
          selectedStudentMosqueId ?? deleteAttStudentMosqueId ?? "",
          row.student_id,
        ],
      });
      void qc.invalidateQueries({ queryKey: ["attendance"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حذف الحضور");
    } finally {
      setDeletingAttendanceId(null);
    }
  };

  const openMergeDialog = () => {
    setMergeOpen(true);
    setMergeIncludeAllMosques(isAllMosques);
    setMergeSearch("");
    setMergeVisibleCount(MERGE_LIST_PAGE_SIZE);
    setMergeSelection({ items: [], primaryId: "", targetName: "" });
    setMergeError("");
  };

  const toggleMergeStudent = useCallback((student: Student) => {
    setMergeError("");
    setMergeSelection((prev) => {
      const exists = prev.items.some((item) => item.id === student.id);
      if (exists) {
        const nextItems = prev.items.filter((item) => item.id !== student.id);
        if (prev.primaryId === student.id) {
          const fallback = nextItems[0] ?? null;
          return {
            items: nextItems,
            primaryId: fallback?.id ?? "",
            targetName: fallback?.full_name ?? "",
          };
        }
        return { ...prev, items: nextItems };
      }
      const nextItems = [...prev.items, student];
      if (!prev.primaryId) {
        return {
          items: nextItems,
          primaryId: student.id,
          targetName: student.full_name,
        };
      }
      return { ...prev, items: nextItems };
    });
  }, []);

  const selectMergePrimary = (student: Student) => {
    setMergeError("");
    setMergeSelection((prev) => ({
      ...prev,
      primaryId: student.id,
      targetName: student.full_name,
    }));
  };

  const submitMerge = async (e: FormEvent) => {
    e.preventDefault();
    if (!isPrimaryAdmin) return;
    if (selectedMergeStudents.length < 2) {
      setMergeError("اختر طالبين على الأقل لتوحيدهما");
      return;
    }
    const cleanTargetName = cleanDisplayName(mergeTargetName);
    if (cleanTargetName.split(" ").length < 2) {
      setMergeError("اكتب الاسم النهائي الموحد (الاسم والكنية على الأقل)");
      return;
    }
    if (mergeConflict) {
      setMergeError(`الاسم «${mergeConflict.full_name}» مسجّل لطالب آخر غير محدد في الدمج`);
      return;
    }
    const target =
      selectedMergeStudents.find((s) => s.id === mergePrimaryId) ?? selectedMergeStudents[0];
    if (!target) return;
    const targetMosqueId = target.homeMosqueId ?? activeMosqueId;
    if (!targetMosqueId) {
      setMergeError("تعذّر تحديد المسجد للطالب الأساسي");
      return;
    }
    const sources = selectedMergeStudents.filter((s) => s.id !== target.id);

    setMergingBusy(true);
    setMergeError("");
    try {
      const res = await mergeStudents(qc, {
        targetStudent: {
          id: target.id,
          mosqueId: targetMosqueId,
          full_name: target.full_name,
          created_at: target.created_at,
        },
        sourceStudents: sources.map((s) => ({
          id: s.id,
          mosqueId: s.homeMosqueId ?? targetMosqueId,
          full_name: s.full_name,
        })),
        targetName: cleanTargetName,
      });
      toast.success(
        `تم توحيد ${res.mergedCount + 1} أسماء تحت «${res.targetStudent.full_name}» وتجميع ${res.totalAttendanceDays} يوم حضور`,
      );
      if (selectedStudent && selectedMergeIdSet.has(selectedStudent.id)) {
        setSelectedStudent(selectedStudent.id === res.targetStudent.id ? res.targetStudent : null);
      }
      setMergeOpen(false);
      setMergeSelection({ items: [], primaryId: "", targetName: "" });
    } catch (err) {
      setMergeError(err instanceof Error ? err.message : "تعذّر دمج الأسماء، حاول مرة أخرى");
    } finally {
      setMergingBusy(false);
    }
  };

  const addManualPastDate = () => {
    if (!manualPastDate) return;
    if (manualPastDate > today) {
      toast.error("لا يمكن تسجيل حضور بتاريخ مستقبلي");
      return;
    }
    if (recordedPastDateSet.has(manualPastDate)) {
      toast.info(`هذا اليوم (${manualPastDate}) مسجّل للطالب مسبقاً`);
      return;
    }
    setSelectedPastDateKeys((prev) =>
      prev.includes(manualPastDate)
        ? prev
        : [...prev, manualPastDate].sort((a, b) => a.localeCompare(b)),
    );
    setManualPastDate("");
  };

  const savePastDates = async () => {
    if (!pastDatesStudent || selectedPastDateKeys.length === 0) return;
    const targetMosqueId = pastDatesStudent.homeMosqueId ?? activeMosqueId;
    if (!targetMosqueId) return;
    setSavingPastDates(true);
    try {
      const res = await recordStudentPastDates(
        qc,
        pastDatesStudent,
        selectedPastDateKeys,
        today,
        targetMosqueId,
      );
      if (res.recorded === 0) {
        toast.info("جميع التواريخ المحددة مسجّلة لهذا الطالب مسبقاً");
      } else {
        toast.success(
          `تم تسجيل حضور ${pastDatesStudent.full_name} لـ ${res.recorded} ${res.recorded === 1 ? "يوم" : "أيام"}`,
        );
      }
      setPastDatesStudent(null);
      setSelectedPastDateKeys([]);
    } catch {
      toast.error("تعذّر تسجيل أيام الحضور، حاول مرة أخرى");
    } finally {
      setSavingPastDates(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolvedAddMosqueId) {
      toast.error("اختر المسجد أولاً");
      return;
    }
    const clean = cleanDisplayName(name);
    if (clean.split(" ").length < 2) {
      toast.error("اكتب الاسم والكنية على الأقل");
      return;
    }
    // Already in the loaded list: no need to ask the server.
    if (exact.has(normalizeName(clean))) {
      setDupes([clean]);
      return;
    }
    setBusy(true);
    try {
      const res = await addStudent(clean, resolvedAddMosqueId);
      if (res.status === "duplicate") {
        const label =
          res.student?.homeMosqueId &&
          res.student.homeMosqueId !== resolvedAddMosqueId &&
          res.student.homeMosqueName
            ? `${res.existing} (مسجّل في ${res.student.homeMosqueName})`
            : res.existing;
        setDupes([label]);
      } else if (res.status === "created") {
        const createdStudent: Student = {
          ...res.student,
          homeMosqueId: res.student.homeMosqueId ?? resolvedAddMosqueId,
          homeMosqueName:
            res.student.homeMosqueName ??
            allMosques.find((m) => m.id === resolvedAddMosqueId)?.name,
        };
        toast.success(`تمت إضافة ${createdStudent.full_name}`);
        setName("");
        setDupes([]);
        insertStudentsIntoCache([createdStudent], resolvedAddMosqueId);
        setPendingTodayAttendance([createdStudent]);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        void qc.invalidateQueries({ queryKey: ["teacher-entry"] });
        toast.error(err.message);
      } else {
        toast.error("تعذّرت الإضافة، حاول مرة أخرى");
      }
    } finally {
      setBusy(false);
    }
  };

  const submitBulk = async () => {
    if (!resolvedAddMosqueId) {
      toast.error("اختر المسجد أولاً");
      return;
    }
    const names = bulk
      .split(/\r?\n/)
      .map(cleanDisplayName)
      .filter((n) => n.split(" ").length >= 2);
    if (!names.length) return;
    setBusy(true);
    try {
      const { created, duplicates } = await addStudentsBulk(names, resolvedAddMosqueId);
      const taggedCreated: Student[] = created.map((s) => ({
        ...s,
        homeMosqueId: s.homeMosqueId ?? resolvedAddMosqueId,
        homeMosqueName:
          s.homeMosqueName ?? allMosques.find((m) => m.id === resolvedAddMosqueId)?.name,
      }));
      setDupes(duplicates);
      if (taggedCreated.length) {
        toast.success(`تمت إضافة ${taggedCreated.length} طالب`);
        setPendingTodayAttendance(taggedCreated);
      }
      setBulk("");
      setBulkOpen(false);
      insertStudentsIntoCache(taggedCreated, resolvedAddMosqueId);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        void qc.invalidateQueries({ queryKey: ["teacher-entry"] });
        toast.error(err.message);
      } else {
        toast.error("تعذّرت الإضافة، حاول مرة أخرى");
      }
    } finally {
      setBusy(false);
    }
  };

  const confirmTodayAttendance = async () => {
    if (!pendingTodayAttendance.length) return;
    setMarkingToday(true);
    try {
      if (pendingTodayAttendance.length === 1 && pendingTodayAttendance[0]) {
        const target = pendingTodayAttendance[0];
        const targetMosqueId = target.homeMosqueId ?? resolvedAddMosqueId ?? activeMosqueId;
        const res = await recordAttendance(qc, target, today, targetMosqueId);
        if (res === "duplicate") toast.info(`${target.full_name} مسجّل حضوره اليوم مسبقاً`);
        else toast.success(`تم تسجيل حضور ${target.full_name} لهذا اليوم`);
        void qc.invalidateQueries({
          queryKey: ["student-attendance", targetMosqueId ?? "", target.id],
        });
      } else {
        const targetMosqueId =
          pendingTodayAttendance[0]?.homeMosqueId ?? resolvedAddMosqueId ?? activeMosqueId;
        const { recorded } = await recordAttendanceBulk(
          qc,
          pendingTodayAttendance.map((s) => s.id),
          today,
          targetMosqueId,
        );
        toast.success(`تم تسجيل حضور ${recorded} طالب لهذا اليوم`);
        void qc.invalidateQueries({ queryKey: ["student-attendance"] });
      }
      await qc.invalidateQueries({ queryKey: ["attendance"] });
      void qc.invalidateQueries({ queryKey: ["my-day-recordings"] });
      void qc.invalidateQueries({ queryKey: ["public-results"] });
      void qc.invalidateQueries({ queryKey: ["platform-overview"] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        void qc.invalidateQueries({ queryKey: ["teacher-entry"] });
        toast.error(err.message);
      } else {
        toast.error("تعذّر تسجيل حضور اليوم");
      }
    } finally {
      setMarkingToday(false);
      setPendingTodayAttendance([]);
    }
  };

  const submitEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    const targetMosqueId = editingStudent.homeMosqueId ?? activeMosqueId;
    if (!targetMosqueId) return;
    const clean = cleanDisplayName(editName);
    if (clean.split(" ").length < 2) {
      setEditError("اكتب الاسم والكنية على الأقل");
      return;
    }
    setSavingEdit(true);
    setEditError("");
    try {
      const res = await renameStudent(editingStudent.id, clean, targetMosqueId, qc);
      if (res.status === "invalid") {
        setEditError("اكتب الاسم والكنية على الأقل");
        return;
      }
      if (res.status === "duplicate") {
        setEditError(`اسم مكرر: «${res.existing}» موجود مسبقاً`);
        return;
      }
      const updatedName = res.full_name ?? clean;
      qc.setQueryData<Student[]>(["shared-students", "with-hidden"], (prev) =>
        prev
          ? prev
              .map((item) =>
                item.id === editingStudent.id ? { ...item, full_name: updatedName } : item,
              )
              .sort((a, b) => a.full_name.localeCompare(b.full_name, "ar"))
          : prev,
      );
      toast.success("تم تعديل بيانات الطالب");
      if (selectedStudent?.id === editingStudent.id) {
        setSelectedStudent({ ...selectedStudent, full_name: updatedName });
      }
      void qc.invalidateQueries({ queryKey: ["public-results"], refetchType: "inactive" });
      void qc.invalidateQueries({
        queryKey: ["student-attendance", targetMosqueId, editingStudent.id],
        refetchType: "inactive",
      });
      setEditingStudent(null);
    } catch {
      setEditError("تعذّر تعديل بيانات الطالب، حاول مرة أخرى");
    } finally {
      setSavingEdit(false);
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
      ) : (
        <>
          {isAllMosques && isAdmin && (
            <section className="mb-4 rounded-[2rem] border border-primary/30 p-5 surface sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl text-gradient-gold sm:text-2xl">
                    ملخص كل المساجد
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatDateLong(today)} · اضغط على أي مسجد لتصفية القائمة
                  </p>
                </div>
                {overviewResult.isFetching && (
                  <Loader2 className="size-4 animate-spin text-primary" />
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-border/80 bg-background/40 p-3.5 text-center">
                  <p className="text-xs text-muted-foreground">عدد الطلاب الكلي</p>
                  <p className="font-display mt-1 text-2xl font-bold text-foreground tabular-nums sm:text-3xl">
                    {allMosquesStudentsResult.isLoading && !overviewTotals
                      ? "..."
                      : displayTotalStudents}
                  </p>
                </div>
                <div className="rounded-2xl border border-primary/35 bg-primary/10 p-3.5 text-center">
                  <p className="text-xs font-medium text-primary">عدد الحضور الكلي اليوم</p>
                  <p className="font-display mt-1 text-2xl font-bold text-primary tabular-nums sm:text-3xl">
                    {displayTotalAttendance === undefined ? "..." : displayTotalAttendance}
                  </p>
                </div>
              </div>

              {allMosques.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMosqueFilterId(null)}
                    className={`inline-flex cursor-pointer items-center gap-2 rounded-2xl border px-3 py-1.5 text-xs font-semibold transition-all ${
                      mosqueFilterId === null
                        ? "border-primary bg-primary/20 text-primary shadow-sm"
                        : "border-border/80 bg-background/40 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                    }`}
                  >
                    <Users className="size-3.5" />
                    <span>كل المساجد</span>
                    <span className="tabular-nums opacity-80">
                      ({overviewTotals?.studentsCount ?? students.length})
                    </span>
                  </button>
                  {allMosques.map((m) => {
                    const stats = overviewByMosque.get(m.id);
                    const active = mosqueFilterId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMosqueFilterId(active ? null : m.id)}
                        className={`inline-flex cursor-pointer items-center gap-2 rounded-2xl border py-1 ps-1.5 pe-3 text-xs font-medium transition-all ${
                          active
                            ? "border-primary bg-primary/20 text-foreground shadow-sm"
                            : "border-border/80 bg-background/40 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                        }`}
                      >
                        <CompactMosqueLogo
                          src={m.logoUrl}
                          alt={m.name}
                          className="size-6 rounded-lg"
                        />
                        <span>{m.name}</span>
                        {stats && (
                          <span className="text-[11px] text-primary tabular-nums">
                            {stats.studentsCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {teacherEntryBlocked ? (
            <section
              role="status"
              className="rounded-[2rem] border border-destructive/40 p-8 text-center surface"
            >
              <div className="mx-auto grid size-16 place-items-center rounded-full border border-destructive/40 bg-destructive/15 text-destructive">
                <Lock className="size-8" />
              </div>
              <h2 className="font-display mt-4 text-2xl text-foreground">
                إدخال البيانات متوقف مؤقتاً
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                أوقف المدير صلاحية إضافة الطلاب وإدخال البيانات للمعلمين حالياً.
              </p>
            </section>
          ) : (
            <section className="rounded-[2rem] surface overflow-hidden">
              <button
                type="button"
                aria-expanded={addOpen}
                onClick={() => setAddOpen((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-right transition-colors hover:bg-primary/5 sm:px-6"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-2xl border border-primary/35 bg-primary/15 text-primary">
                    <UserPlus className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-display text-xl text-foreground sm:text-2xl">إضافة طالب</h2>
                    <p className="truncate text-xs text-muted-foreground">
                      {addOpen
                        ? "اكتب الاسم الثلاثي للطالب (مثال: محمد أحمد العتيبي)"
                        : "اضغط لفتح قائمة إضافة طالب أو عدة أسماء"}
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    addOpen
                      ? "border-primary/45 bg-primary/15 text-primary"
                      : "border-border/80 bg-background/45 text-muted-foreground"
                  }`}
                >
                  <span>{addOpen ? "إغلاق" : "فتح"}</span>
                  <ChevronDown
                    className={`size-4 transition-transform duration-200 ${
                      addOpen ? "rotate-180" : ""
                    }`}
                  />
                </span>
              </button>

              {addOpen && (
                <div className="border-t border-border/60 px-5 pt-4 pb-6 sm:px-6">
                  {isAllMosques && allMosques.length > 0 && (
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        إضافة الطالب إلى:
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {allMosques.map((m) => {
                          const selected = resolvedAddMosqueId === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setAddTargetMosqueId(m.id)}
                              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border py-1 ps-1.5 pe-2.5 text-xs font-medium transition-colors ${
                                selected
                                  ? "border-primary bg-primary/20 text-primary"
                                  : "border-border/70 bg-background/40 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                              }`}
                            >
                              <CompactMosqueLogo
                                src={m.logoUrl}
                                alt={m.name}
                                className="size-5 rounded-md"
                              />
                              <span>{m.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
                    <Input
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        setDupes([]);
                      }}
                      placeholder="مثال: محمد أحمد العتيبي"
                      aria-invalid={!!exactDuplicate}
                      className="h-12 flex-1 rounded-xl bg-background/40 text-base aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-destructive"
                    />
                    <Button
                      type="submit"
                      variant="gold"
                      className="h-12 rounded-xl px-8"
                      disabled={busy || !!exactDuplicate || !resolvedAddMosqueId}
                    >
                      إضافة
                    </Button>
                  </form>

                  {exactDuplicate && (
                    <p
                      role="alert"
                      className="mt-3 flex items-center gap-2 rounded-xl border border-destructive bg-destructive/15 px-4 py-3 text-destructive"
                    >
                      <AlertTriangle className="size-5 shrink-0" /> اسم مكرر: «
                      {exactDuplicate.full_name}» موجود مسبقاً
                    </p>
                  )}
                  {similar && (
                    <p
                      role="status"
                      className="mt-3 flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm text-foreground"
                    >
                      <AlertTriangle className="size-5 shrink-0 text-primary" /> ملاحظة: يوجد طالب
                      آخر بنفس الاسم الأول والكنية «{similar.full_name}». إذا كان الاسم مركباً (مثل
                      محمد أمين) فسيُضاف كطالب مستقل.
                    </p>
                  )}

                  {dupes.length > 0 && (
                    <div
                      role="alert"
                      className="mt-3 animate-shake rounded-xl border-2 border-destructive bg-destructive/15 px-4 py-3 shadow-danger"
                    >
                      <p className="flex items-center gap-2 font-semibold text-destructive">
                        <AlertTriangle className="size-5" /> أسماء مكررة لم تُضَف:
                      </p>
                      <ul className="mt-2 list-inside list-disc text-sm text-foreground">
                        {dupes.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setBulkOpen((v) => !v)}
                    className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-muted-foreground hover:text-primary"
                  >
                    <ListPlus className="size-4" /> إضافة عدة أسماء دفعة واحدة
                  </button>
                  {bulkOpen && (
                    <div className="mt-3 animate-rise">
                      <Textarea
                        value={bulk}
                        onChange={(e) => setBulk(e.target.value)}
                        rows={6}
                        placeholder={
                          "اكتب الاسم الثلاثي لكل طالب في سطر\nمحمد أحمد العتيبي\nخالد عبد الله الزهوري"
                        }
                        className="rounded-xl bg-background/40 text-base"
                      />
                      <Button
                        variant="gold"
                        className="mt-3 rounded-xl"
                        onClick={submitBulk}
                        disabled={busy || !resolvedAddMosqueId}
                      >
                        إضافة الأسماء
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {isAdmin && (
            <section className="mt-5 rounded-[2rem] p-5 surface sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display flex items-center gap-2 text-2xl">
                  <Users className="size-6 text-primary" />{" "}
                  {isAllMosques && !mosqueFilterId ? "جميع الطلاب" : "الطلاب"}
                </h2>
                <div className="flex items-center gap-2">
                  {isPrimaryAdmin && (
                    <Button
                      type="button"
                      variant="glass"
                      size="sm"
                      onClick={openMergeDialog}
                      className="h-9 gap-1.5 rounded-xl border-primary/35 px-3 text-xs font-medium text-primary hover:bg-primary/15"
                    >
                      <GitMerge className="size-4" />
                      <span>دمج أسماء</span>
                    </Button>
                  )}
                  <span className="rounded-full bg-gradient-gold px-4 py-1 text-lg font-bold text-primary-foreground tabular-nums">
                    {filtered.length}
                  </span>
                </div>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                اضغط على اسم الطالب لعرض عدد أيام حضوره وتواريخها
              </p>
              <div className="mt-4 flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder={
                      onlyHiddenTeachers ? "ابحث ضمن المعلمين (المخفيين)..." : "ابحث عن طالب"
                    }
                    className="h-11 rounded-xl bg-background/40 pr-9 pl-9"
                  />
                  {q && (
                    <button
                      type="button"
                      onClick={() => setQ("")}
                      aria-label="مسح البحث"
                      className="absolute top-1/2 left-2.5 -translate-y-1/2 cursor-pointer rounded-md p-1 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-4" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  aria-pressed={onlyHiddenTeachers}
                  aria-label="فلترة لعرض المعلمين (الحسابات المخفية عن العامة)"
                  title="عرض المعلمين (المخفيين عن العامة)"
                  onClick={() => setOnlyHiddenTeachers((v) => !v)}
                  className={`inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    onlyHiddenTeachers
                      ? "border-primary bg-primary/20 text-primary shadow-sm ring-1 ring-primary/35"
                      : "border-border/80 bg-background/40 text-muted-foreground hover:border-primary/45 hover:bg-primary/10 hover:text-primary"
                  }`}
                >
                  <EyeOff className="size-4 shrink-0" />
                  <span className="hidden sm:inline">المعلمون</span>
                  <span
                    className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                      onlyHiddenTeachers
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-foreground/80"
                    }`}
                  >
                    {hiddenTeachersCount}
                  </span>
                </button>
              </div>
              {onlyHiddenTeachers && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-primary">
                  <span className="flex items-center gap-1.5 font-medium">
                    <EyeOff className="size-3.5 shrink-0" />
                    عرض المعلمين فقط (الحسابات المخفية عن العامة)
                  </span>
                  <button
                    type="button"
                    onClick={() => setOnlyHiddenTeachers(false)}
                    className="shrink-0 cursor-pointer font-semibold underline-offset-4 hover:underline"
                  >
                    عرض الكل
                  </button>
                </div>
              )}
              {(isAllMosques ? allMosquesStudentsResult.isLoading : studentsResult.isLoading) &&
              students.length === 0 ? (
                <div className="mt-6 flex justify-center py-6">
                  <Loader2 className="size-6 animate-spin text-primary" />
                </div>
              ) : filtered.length === 0 ? (
                <p className="mt-6 text-center text-muted-foreground">
                  {students.length === 0
                    ? "لا يوجد طلاب بعد. أضف أول اسم من الأعلى."
                    : onlyHiddenTeachers && hiddenTeachersCount === 0
                      ? "لا يوجد معلمون (حسابات مخفية عن العامة) في هذه القائمة بعد."
                      : onlyHiddenTeachers
                        ? "لا توجد نتائج مطابقة للبحث ضمن المعلمين المخفيين."
                        : "لا توجد نتائج"}
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-border">
                  {filtered.map((s, i) => (
                    <StudentListRow
                      key={`${s.homeMosqueId ?? activeMosqueId ?? ""}:${s.id}`}
                      student={s}
                      index={i}
                      showMosqueBadge={isAllMosques}
                      mosqueLogoUrl={
                        s.homeMosqueId ? (mosqueLogoById.get(s.homeMosqueId) ?? null) : null
                      }
                      isDeleting={deletingStudentId === s.id}
                      isToggling={togglingVisibilityId === s.id}
                      onSelect={setSelectedStudent}
                      onPastDates={openPastDates}
                      onDeletePastAtt={openDeletePastAtt}
                      onEdit={openEdit}
                      onRequestDelete={setConfirmDeleteStudent}
                      onToggleVisibility={handleTogglePublicVisibility}
                    />
                  ))}
                </ul>
              )}
            </section>
          )}

          <AlertDialog
            open={!!confirmDeleteStudent}
            onOpenChange={(open) => {
              if (!open && !deletingStudentId) setConfirmDeleteStudent(null);
            }}
          >
            <AlertDialogContent dir="rtl">
              <AlertDialogHeader>
                <AlertDialogTitle>حذف {confirmDeleteStudent?.full_name}؟</AlertDialogTitle>
                <AlertDialogDescription>
                  سيُحذف الطالب وجميع أيام حضوره. لا يمكن التراجع.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2">
                <AlertDialogCancel disabled={!!deletingStudentId}>إلغاء</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={!!deletingStudentId}
                  onClick={() => {
                    if (!confirmDeleteStudent) return;
                    const target = confirmDeleteStudent;
                    setConfirmDeleteStudent(null);
                    void handleDeleteStudent(target);
                  }}
                >
                  حذف
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={pendingTodayAttendance.length > 0}
            onOpenChange={(open) => {
              if (!open && !markingToday) setPendingTodayAttendance([]);
            }}
          >
            <AlertDialogContent dir="rtl">
              <AlertDialogHeader className="text-right sm:text-right">
                <AlertDialogTitle>
                  {pendingTodayAttendance.length === 1
                    ? "هل تريد وضع حضور له لهذا اليوم؟"
                    : "هل تريد وضع حضور لهم لهذا اليوم؟"}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {pendingTodayAttendance.length === 1
                    ? `تمت إضافة «${pendingTodayAttendance[0]?.full_name}». هل تريد تسجيل حضوره اليوم (${formatDateLong(today)})؟`
                    : `تمت إضافة ${pendingTodayAttendance.length} طلاب. هل تريد تسجيل حضورهم اليوم (${formatDateLong(today)})؟`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2">
                <AlertDialogCancel disabled={markingToday}>لا</AlertDialogCancel>
                <AlertDialogAction
                  disabled={markingToday}
                  onClick={(e) => {
                    e.preventDefault();
                    void confirmTodayAttendance();
                  }}
                >
                  {markingToday ? <Loader2 className="size-4 animate-spin" /> : null}
                  نعم، تسجيل حضور اليوم
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          {isAdmin && (
            <Dialog
              open={!!selectedStudent}
              onOpenChange={(open) => !open && setSelectedStudent(null)}
            >
              <DialogContent
                dir="rtl"
                className="max-h-[85dvh] overflow-y-auto rounded-[2rem] border-border surface"
              >
                <DialogHeader className="pe-8 text-right sm:text-right">
                  <DialogTitle className="font-display text-2xl text-gradient-gold">
                    {selectedStudent?.full_name}
                  </DialogTitle>
                  <DialogDescription>سجل حضور الطالب وأيام الحضور المسجلة</DialogDescription>
                </DialogHeader>

                <div className="flex items-center justify-between rounded-2xl border border-primary/30 bg-primary/10 px-4 py-3">
                  <span className="text-sm font-medium text-foreground">عدد أيام الحضور</span>
                  <span className="rounded-full bg-gradient-gold px-4 py-1 text-lg font-bold text-primary-foreground">
                    {studentAttendance.isLoading
                      ? "..."
                      : `${studentAttendance.data?.length ?? 0} يوم`}
                  </span>
                </div>

                {studentAttendance.isLoading ? (
                  <div className="flex items-center justify-center py-8 text-muted-foreground">
                    <Loader2 className="size-6 animate-spin text-primary" />
                  </div>
                ) : studentAttendance.isError ? (
                  <p className="py-4 text-center text-sm text-destructive">تعذّر تحميل سجل الحضور</p>
                ) : !studentAttendance.data?.length ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    لا توجد أيام حضور مسجلة لهذا الطالب بعد
                  </p>
                ) : (
                  <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-2xl border border-border bg-background/30 px-4">
                    {studentAttendance.data.map((row, idx) => (
                      <li
                        key={row.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-sm"
                      >
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <span className="w-6 text-xs text-muted-foreground">{idx + 1}</span>
                          <span>{formatDateLong(row.attended_on)}</span>
                          {row.recorded_mosque_id &&
                          row.recorded_mosque_id !== selectedStudentMosqueId &&
                          row.recorded_mosque_name ? (
                            <span className="text-xs text-muted-foreground">
                              ({row.recorded_mosque_name})
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground" dir="ltr">
                          {row.attended_on}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`حذف حضور يوم ${row.attended_on}`}
                          title="حذف هذا الحضور"
                          disabled={deletingAttendanceId === row.id}
                          onClick={() =>
                            selectedStudent &&
                            void handleDeletePastAttendance(row, selectedStudent.full_name)
                          }
                          className="size-7 shrink-0 rounded-lg text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                        >
                          {deletingAttendanceId === row.id ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5" />
                          )}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}

                <DialogFooter className="flex-wrap gap-2 sm:justify-start">
                  {selectedStudent && (
                    <>
                      <Button
                        type="button"
                        variant="gold"
                        onClick={() => openPastDates(selectedStudent)}
                      >
                        <CalendarPlus className="size-4" /> تسجيل أيام سابقة
                      </Button>
                      <Button
                        type="button"
                        variant="glass"
                        onClick={() => openEdit(selectedStudent)}
                      >
                        <Pencil className="size-4" /> تعديل الاسم
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            type="button"
                            variant="destructive"
                            disabled={deletingStudentId === selectedStudent.id}
                          >
                            {deletingStudentId === selectedStudent.id ? (
                              <Loader2 className="size-4 animate-spin" />
                            ) : (
                              <Trash2 className="size-4" />
                            )}
                            حذف الطالب
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent dir="rtl">
                          <AlertDialogHeader>
                            <AlertDialogTitle>حذف {selectedStudent.full_name}؟</AlertDialogTitle>
                            <AlertDialogDescription>
                              سيُحذف الطالب وجميع أيام حضوره. لا يمكن التراجع.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter className="gap-2">
                            <AlertDialogCancel>إلغاء</AlertDialogCancel>
                            <AlertDialogAction
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              onClick={() => void handleDeleteStudent(selectedStudent)}
                            >
                              حذف
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </>
                  )}
                  <Button type="button" variant="glass" onClick={() => setSelectedStudent(null)}>
                    إغلاق
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}

          {isAdmin && (
            <Dialog
              open={!!editingStudent}
              onOpenChange={(open) => !open && !savingEdit && setEditingStudent(null)}
            >
              <DialogContent dir="rtl" className="rounded-[2rem] border-border surface">
                <DialogHeader className="pe-8 text-right sm:text-right">
                  <DialogTitle className="font-display text-2xl">تعديل بيانات الطالب</DialogTitle>
                  <DialogDescription>عدّل الاسم الكامل للطالب ثم احفظ التغيير</DialogDescription>
                </DialogHeader>
                <form onSubmit={submitEdit} className="space-y-4">
                  <Input
                    autoFocus
                    value={editName}
                    onChange={(e) => {
                      setEditName(e.target.value);
                      setEditError("");
                    }}
                    placeholder="الاسم والكنية"
                    className="h-12 rounded-xl bg-background/40 text-base"
                    aria-label="اسم الطالب"
                  />
                  {editDuplicate && (
                    <p
                      role="alert"
                      className="flex items-center gap-2 rounded-xl border border-destructive bg-destructive/15 px-3 py-2 text-sm text-destructive"
                    >
                      <AlertTriangle className="size-4 shrink-0" /> اسم مكرر: «
                      {editDuplicate.full_name}» موجود مسبقاً
                    </p>
                  )}
                  {editError && (
                    <p
                      role="alert"
                      className="flex items-center gap-2 rounded-xl border border-destructive bg-destructive/15 px-3 py-2 text-sm text-destructive"
                    >
                      <AlertTriangle className="size-4 shrink-0" /> {editError}
                    </p>
                  )}
                  <DialogFooter className="gap-2 sm:justify-start">
                    <Button
                      type="submit"
                      variant="gold"
                      disabled={
                        savingEdit ||
                        !!editDuplicate ||
                        cleanDisplayName(editName).split(" ").length < 2
                      }
                    >
                      {savingEdit ? <Loader2 className="size-4 animate-spin" /> : null}
                      حفظ التعديل
                    </Button>
                    <Button
                      type="button"
                      variant="glass"
                      disabled={savingEdit}
                      onClick={() => setEditingStudent(null)}
                    >
                      إلغاء
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          )}
          {isAdmin && (
            <Dialog
              open={!!pastDatesStudent}
              onOpenChange={(open) => !open && !savingPastDates && setPastDatesStudent(null)}
            >
              <DialogContent
                dir="rtl"
                className="max-h-[90dvh] overflow-y-auto rounded-[2rem] border-border surface sm:max-w-lg"
              >
                <DialogHeader className="pe-8 text-right sm:text-right">
                  <DialogTitle className="font-display text-2xl text-gradient-gold">
                    تسجيل أيام حضور سابقة
                  </DialogTitle>
                  <DialogDescription>
                    اختر يوماً أو عدة أيام لتسجيل حضور «{pastDatesStudent?.full_name}». الأيام
                    المظللة بالأخضر مسجّلة مسبقاً.
                  </DialogDescription>
                </DialogHeader>

                <div className="flex flex-col items-center gap-4">
                  <div className="w-full overflow-x-auto rounded-2xl border border-border bg-background/40 p-3 flex justify-center">
                    <Calendar
                      mode="multiple"
                      dir="rtl"
                      selected={selectedPastDateKeys.map((k) => parseDateKey(k))}
                      onSelect={(dates) => {
                        const next = Array.from(
                          new Set(
                            (dates ?? [])
                              .map((d) => localDateKey(d))
                              .filter((k) => k <= today && !recordedPastDateSet.has(k)),
                          ),
                        ).sort((a, b) => a.localeCompare(b));
                        setSelectedPastDateKeys(next);
                      }}
                      disabled={(date) => {
                        const k = localDateKey(date);
                        return k > today || recordedPastDateSet.has(k);
                      }}
                      modifiers={{ recorded: recordedPastDateObjects }}
                      modifiersClassNames={{
                        recorded:
                          "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40 rounded-md opacity-100",
                      }}
                      formatters={{
                        formatCaption: (d) =>
                          toEnglishDigits(
                            d.toLocaleDateString("ar-u-nu-latn", {
                              month: "long",
                              year: "numeric",
                            }),
                          ),
                        formatWeekdayName: (d) =>
                          toEnglishDigits(
                            d.toLocaleDateString("ar-u-nu-latn", { weekday: "narrow" }),
                          ),
                      }}
                      className="bg-transparent"
                    />
                  </div>

                  <div className="flex w-full items-center gap-2">
                    <Input
                      type="date"
                      dir="ltr"
                      lang="en"
                      value={manualPastDate}
                      max={today}
                      onChange={(e) => setManualPastDate(e.target.value)}
                      aria-label="إضافة تاريخ محدد"
                      className="h-11 flex-1 rounded-xl bg-background/40 text-center"
                    />
                    <Button
                      type="button"
                      variant="glass"
                      onClick={addManualPastDate}
                      disabled={!manualPastDate || savingPastDates}
                      className="h-11 shrink-0 rounded-xl px-4"
                    >
                      <Plus className="size-4" /> إضافة تاريخ
                    </Button>
                  </div>

                  <div className="w-full rounded-2xl border border-border bg-background/30 p-3">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-foreground">
                        الأيام المحددة ({selectedPastDateKeys.length})
                      </span>
                      {selectedPastDateKeys.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedPastDateKeys([])}
                          disabled={savingPastDates}
                          className="cursor-pointer text-xs text-muted-foreground hover:text-destructive"
                        >
                          مسح التحديد
                        </button>
                      )}
                    </div>
                    {selectedPastDateKeys.length === 0 ? (
                      <p className="mt-2 text-xs text-muted-foreground">
                        اضغط على التواريخ في التقويم أعلاه لتحديد يوم أو أكثر.
                      </p>
                    ) : (
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {selectedPastDateKeys.map((k) => (
                          <span
                            key={k}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/15 px-2.5 py-1 text-xs font-medium text-foreground"
                          >
                            <span>{formatDateShort(k)}</span>
                            <span className="text-[11px] text-muted-foreground" dir="ltr">
                              ({k})
                            </span>
                            <button
                              type="button"
                              aria-label={`إزالة ${k}`}
                              onClick={() =>
                                setSelectedPastDateKeys((prev) => prev.filter((item) => item !== k))
                              }
                              className="cursor-pointer text-muted-foreground hover:text-destructive"
                            >
                              <X className="size-3.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <DialogFooter className="gap-2 sm:justify-start">
                  <Button
                    type="button"
                    variant="gold"
                    disabled={savingPastDates || selectedPastDateKeys.length === 0}
                    onClick={() => void savePastDates()}
                  >
                    {savingPastDates ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <CalendarPlus className="size-4" />
                    )}
                    حفظ الحضور ({selectedPastDateKeys.length})
                  </Button>
                  <Button
                    type="button"
                    variant="glass"
                    disabled={savingPastDates}
                    onClick={() => setPastDatesStudent(null)}
                  >
                    إلغاء
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}

          {isAdmin && (
            <Dialog
              open={!!deleteAttStudent}
              onOpenChange={(open) => !open && !deletingAttendanceId && setDeleteAttStudent(null)}
            >
              <DialogContent
                dir="rtl"
                className="max-h-[85dvh] overflow-y-auto rounded-[2rem] border-border surface"
              >
                <DialogHeader className="pe-8 text-right sm:text-right">
                  <DialogTitle className="font-display flex items-center gap-2 text-2xl text-foreground">
                    <CalendarX2 className="size-6 text-destructive" /> حذف حضور سابق
                  </DialogTitle>
                  <DialogDescription>
                    اختر اليوم الذي تريد حذفه من سجل الطالب «{deleteAttStudent?.full_name}».
                  </DialogDescription>
                </DialogHeader>

                <div className="flex items-center justify-between rounded-2xl border border-primary/30 bg-primary/10 px-4 py-3">
                  <span className="text-sm font-medium text-foreground">الأيام المسجلة</span>
                  <span className="rounded-full bg-gradient-gold px-4 py-1 text-base font-bold text-primary-foreground">
                    {deleteAttQuery.isLoading ? "..." : `${deleteAttQuery.data?.length ?? 0} يوم`}
                  </span>
                </div>

                {deleteAttQuery.isLoading ? (
                  <div className="flex items-center justify-center py-8 text-muted-foreground">
                    <Loader2 className="size-6 animate-spin text-primary" />
                  </div>
                ) : deleteAttQuery.isError ? (
                  <p className="py-4 text-center text-sm text-destructive">تعذّر تحميل سجل الحضور</p>
                ) : !deleteAttQuery.data?.length ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    لا توجد أيام حضور مسجلة لهذا الطالب
                  </p>
                ) : (
                  <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-2xl border border-border bg-background/30 px-4">
                    {deleteAttQuery.data.map((row, idx) => (
                      <li
                        key={row.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-sm"
                      >
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <span className="w-6 text-xs text-muted-foreground">{idx + 1}</span>
                          <span>{formatDateLong(row.attended_on)}</span>
                          {row.recorded_mosque_id &&
                          row.recorded_mosque_id !== deleteAttStudentMosqueId &&
                          row.recorded_mosque_name ? (
                            <span className="text-xs text-muted-foreground">
                              ({row.recorded_mosque_name})
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground" dir="ltr">
                          {row.attended_on}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`حذف حضور يوم ${row.attended_on}`}
                          title="حذف هذا اليوم"
                          disabled={deletingAttendanceId === row.id}
                          onClick={() =>
                            deleteAttStudent &&
                            void handleDeletePastAttendance(row, deleteAttStudent.full_name)
                          }
                          className="size-8 shrink-0 rounded-lg text-destructive hover:bg-destructive/15 hover:text-destructive"
                        >
                          {deletingAttendanceId === row.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Trash2 className="size-4" />
                          )}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}

                <DialogFooter className="gap-2 sm:justify-start">
                  <Button
                    type="button"
                    variant="glass"
                    disabled={!!deletingAttendanceId}
                    onClick={() => setDeleteAttStudent(null)}
                  >
                    إغلاق
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}

          {isPrimaryAdmin && (
            <Dialog
              open={mergeOpen}
              onOpenChange={(open) => !open && !mergingBusy && setMergeOpen(false)}
            >
              <DialogContent
                dir="rtl"
                className="flex max-h-[90dvh] flex-col gap-3 overflow-y-auto overscroll-contain rounded-[2rem] border-border p-5 surface sm:max-w-lg sm:p-6"
              >
                <DialogHeader className="pe-8 text-right sm:text-right">
                  <DialogTitle className="font-display flex items-center gap-2 text-2xl text-gradient-gold">
                    <GitMerge className="size-6 text-primary" /> دمج وتوحيد أسماء الطلاب
                  </DialogTitle>
                  <DialogDescription>
                    اختر الأسماء المكررة لنفس الطالب وحدد الاسم الموحد لجمع جميع أيام حضوره تحته.
                  </DialogDescription>
                </DialogHeader>

                <form onSubmit={submitMerge} className="space-y-3.5">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">
                        1. اختر الأسماء المراد ضمّها ({selectedMergeStudents.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setMergeIncludeAllMosques((v) => !v);
                          setMergeVisibleCount(MERGE_LIST_PAGE_SIZE);
                        }}
                        disabled={mergingBusy}
                        className="cursor-pointer rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/20"
                      >
                        {mergeIncludeAllMosques
                          ? "عرض طلاب المسجد الحالي فقط"
                          : "تضمين طلاب كل المساجد"}
                      </button>
                    </div>

                    {selectedMergeStudents.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-primary/30 bg-primary/10 p-2.5">
                        {selectedMergeStudents.map((s) => (
                          <span
                            key={s.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-background/70 px-2.5 py-1 text-xs font-medium text-foreground"
                          >
                            <span>{s.full_name}</span>
                            {s.homeMosqueId &&
                            s.homeMosqueId !== activeMosqueId &&
                            s.homeMosqueName ? (
                              <span className="text-[11px] text-primary">({s.homeMosqueName})</span>
                            ) : null}
                            <button
                              type="button"
                              aria-label={`إزالة ${s.full_name} من الدمج`}
                              disabled={mergingBusy}
                              onClick={() => toggleMergeStudent(s)}
                              className="cursor-pointer text-muted-foreground hover:text-destructive"
                            >
                              <X className="size-3.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="relative">
                      <Search className="absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={mergeSearch}
                        onChange={(e) => {
                          setMergeSearch(e.target.value);
                          setMergeVisibleCount(MERGE_LIST_PAGE_SIZE);
                        }}
                        placeholder="ابحث عن الأسماء المكررة..."
                        className="h-10 rounded-xl bg-background/40 pr-9 text-sm"
                        disabled={mergingBusy}
                      />
                    </div>

                    {mergeIncludeAllMosques && sharedStudentsResult.isLoading ? (
                      <div className="flex items-center justify-center py-6 text-muted-foreground">
                        <Loader2 className="size-5 animate-spin text-primary" />
                      </div>
                    ) : (
                      <ul
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          if (
                            mergeFiltered.length > mergeVisibleCount &&
                            el.scrollTop + el.clientHeight >= el.scrollHeight - 40
                          ) {
                            setMergeVisibleCount((prev) => prev + MERGE_LIST_PAGE_SIZE);
                          }
                        }}
                        className="relative max-h-52 divide-y divide-border overflow-y-auto overscroll-contain rounded-2xl border border-border bg-background/30"
                      >
                        {mergeFiltered.length === 0 ? (
                          <li className="py-4 text-center text-xs text-muted-foreground">
                            لا توجد أسماء مطابقة
                          </li>
                        ) : (
                          <>
                            {visibleMergeStudents.map((s) => (
                              <MergeStudentRow
                                key={s.id}
                                student={s}
                                checked={selectedMergeIdSet.has(s.id)}
                                disabled={mergingBusy}
                                showMosqueBadge={Boolean(
                                  isAllMosques ||
                                  (s.homeMosqueId && s.homeMosqueId !== activeMosqueId),
                                )}
                                onToggle={toggleMergeStudent}
                              />
                            ))}
                            {mergeFiltered.length > mergeVisibleCount && (
                              <li className="p-2 text-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMergeVisibleCount((prev) => prev + MERGE_LIST_PAGE_SIZE)
                                  }
                                  className="w-full cursor-pointer rounded-xl py-1.5 text-xs font-medium text-primary hover:bg-primary/10"
                                >
                                  عرض المزيد ({mergeFiltered.length - mergeVisibleCount} اسم إضافي)
                                </button>
                              </li>
                            )}
                          </>
                        )}
                      </ul>
                    )}
                  </div>

                  {selectedMergeStudents.length >= 2 && (
                    <div className="space-y-2.5 rounded-2xl border border-primary/25 bg-background/35 p-3.5">
                      <span className="block text-sm font-medium text-foreground">
                        2. اختر الاسم النهائي الموحد أو اكتب الصيغة الصحيحة
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedMergeStudents.map((s) => {
                          const isPrimaryChoice = s.id === mergePrimaryId;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              disabled={mergingBusy}
                              onClick={() => selectMergePrimary(s)}
                              className={`cursor-pointer rounded-xl border px-3 py-1 text-xs font-medium transition-colors ${
                                isPrimaryChoice
                                  ? "border-primary bg-primary/20 text-primary"
                                  : "border-border bg-background/50 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                              }`}
                            >
                              {s.full_name}
                            </button>
                          );
                        })}
                      </div>
                      <Input
                        value={mergeTargetName}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          setMergeSelection((prev) => ({ ...prev, targetName: nextName }));
                          setMergeError("");
                        }}
                        placeholder="الاسم النهائي الموحد (مثال: محمد أحمد العتيبي)"
                        className="h-11 rounded-xl bg-background/50 text-base"
                        aria-label="الاسم النهائي الموحد"
                        disabled={mergingBusy}
                      />
                      <p className="text-xs text-muted-foreground">
                        سيتم الإبقاء على سجل واحد باسم «{cleanDisplayName(mergeTargetName) || "..."}
                        » وتجميع كل أيام حضور الأسماء المحددة تحته وحذف الأسماء المكررة.
                      </p>
                    </div>
                  )}

                  {mergeConflict && (
                    <p
                      role="alert"
                      className="flex items-center gap-2 rounded-xl border border-destructive bg-destructive/15 px-3 py-2 text-sm text-destructive"
                    >
                      <AlertTriangle className="size-4 shrink-0" /> الاسم «{mergeConflict.full_name}
                      » مسجّل لطالب آخر غير محدد في الدمج
                    </p>
                  )}

                  {mergeError && (
                    <p
                      role="alert"
                      className="flex items-center gap-2 rounded-xl border border-destructive bg-destructive/15 px-3 py-2 text-sm text-destructive"
                    >
                      <AlertTriangle className="size-4 shrink-0" /> {mergeError}
                    </p>
                  )}

                  <DialogFooter className="gap-2 sm:justify-start">
                    <Button
                      type="submit"
                      variant="gold"
                      disabled={
                        mergingBusy ||
                        selectedMergeStudents.length < 2 ||
                        !!mergeConflict ||
                        cleanDisplayName(mergeTargetName).split(" ").length < 2
                      }
                    >
                      {mergingBusy ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <GitMerge className="size-4" />
                      )}
                      توحيد ودمج ({selectedMergeStudents.length})
                    </Button>
                    <Button
                      type="button"
                      variant="glass"
                      disabled={mergingBusy}
                      onClick={() => setMergeOpen(false)}
                    >
                      إلغاء
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          )}
        </>
      )}
    </AppShell>
  );
}
