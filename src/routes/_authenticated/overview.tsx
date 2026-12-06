import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  ImagePlus,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCog,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AlGhufranLogo } from "@/components/AlGhufranLogo";
import { AppShell } from "@/components/AppShell";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateLong, localDateKey, normalizeName } from "@/lib/arabic";
import {
  createMosqueApi,
  createStaffAccountApi,
  deleteMosqueApi,
  deleteStaffAccountApi,
  exportMultiMosqueAttendanceApi,
  exportUnifiedDatabaseApi,
  platformOverviewQuery,
  primaryAdminsQuery,
  updateMosqueApi,
  updateStaffAccountApi,
} from "@/lib/data";
import { downloadMultiMosqueAttendanceExcel } from "@/lib/export-excel";
import {
  formatAttendanceRecorderLabel,
  MOSQUE_LIMITS,
  STAFF_LIMITS,
  validateMosqueInput,
  validateStaffAccountInput,
} from "@/lib/firebase/domain";
import { formatFirestoreErrorMessage } from "@/lib/firebase/client";
import { setActiveMosqueId } from "@/lib/mosque-context";
import type { MosqueOverviewItem, StaffAccountView } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/overview")({
  head: () => ({
    meta: [
      { title: "لوحة المدير الأساسي — جميع المساجد" },
      {
        name: "description",
        content: "متابعة جميع المساجد وطلابها ومعلميها وحضورها اليومي وإضافة مساجد جديدة.",
      },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!context.isPrimaryAdmin) throw redirect({ to: "/checkin" });
  },
  component: PrimaryAdminOverviewPage,
});

async function compressLogoFileToDataUrl(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
    throw new Error("اختر صورة بصيغة PNG أو JPG أو WebP");
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error("حجم الصورة كبير جداً (الحد الأقصى 8 ميجابايت قبل الضغط)");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
      el.src = objectUrl;
    });

    const maxSide = 360;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("تعذّر معالجة الصورة");
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL("image/webp", 0.85);
    if (!dataUrl.startsWith("data:image/webp")) {
      dataUrl = canvas.toDataURL("image/png");
    }
    if (dataUrl.length > MOSQUE_LIMITS.LOGO_MAX_LENGTH) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.72);
    }
    if (dataUrl.length > MOSQUE_LIMITS.LOGO_MAX_LENGTH) {
      throw new Error("حجم الشعار بعد الضغط ما زال كبيراً، اختر صورة أصغر");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function PrimaryAdminOverviewPage() {
  const {
    role,
    userName,
    uid: currentUserUid,
    email: currentUserEmail,
    isPrimaryAdmin,
    isBootstrapAdmin,
  } = Route.useRouteContext();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const today = localDateKey();
  const [selectedDate, setSelectedDate] = useState(today);

  // Add mosque form
  const [newName, setNewName] = useState("");
  const [newLogoUrl, setNewLogoUrl] = useState("");
  const [creating, setCreating] = useState(false);
  const [processingLogo, setProcessingLogo] = useState(false);
  const addFileRef = useRef<HTMLInputElement | null>(null);

  // Primary admins management
  const [addAdminOpen, setAddAdminOpen] = useState(false);
  const [adminName, setAdminName] = useState("");
  const [adminUsername, setAdminUsername] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [creatingAdmin, setCreatingAdmin] = useState(false);

  const [editingAdmin, setEditingAdmin] = useState<StaffAccountView | null>(null);
  const [editAdminName, setEditAdminName] = useState("");
  const [editAdminUsername, setEditAdminUsername] = useState("");
  const [editAdminPassword, setEditAdminPassword] = useState("");
  const [showEditAdminPassword, setShowEditAdminPassword] = useState(false);
  const [editAdminError, setEditAdminError] = useState("");
  const [savingAdminEdit, setSavingAdminEdit] = useState(false);

  const [deletingAdmin, setDeletingAdmin] = useState<StaffAccountView | null>(null);
  const [deletingAdminBusy, setDeletingAdminBusy] = useState(false);

  // Edit mosque modal
  const [editingMosque, setEditingMosque] = useState<MosqueOverviewItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editLogoUrl, setEditLogoUrl] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const editFileRef = useRef<HTMLInputElement | null>(null);

  // Delete mosque confirm
  const [deletingMosque, setDeletingMosque] = useState<MosqueOverviewItem | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Expanded attendance lists per mosque
  const [expandedAttendanceIds, setExpandedAttendanceIds] = useState<Record<string, boolean>>({});
  const [exportingDb, setExportingDb] = useState(false);

  // All-mosques today attendance modal + search
  const [todayAttendanceModalOpen, setTodayAttendanceModalOpen] = useState(false);
  const [attendanceSearch, setAttendanceSearch] = useState("");

  // Multi-mosque attendance Excel export
  const [exportExcelModalOpen, setExportExcelModalOpen] = useState(false);
  const [excelStartDate, setExcelStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split("T")[0]!;
  });
  const [excelEndDate, setExcelEndDate] = useState(today);
  const [excelSelectedMosques, setExcelSelectedMosques] = useState<Record<string, boolean>>({});
  const [exportingExcel, setExportingExcel] = useState(false);

  const openExcelExportModal = () => {
    const all: Record<string, boolean> = {};
    overview?.mosques.forEach((m) => {
      all[m.mosque.id] = true;
    });
    setExcelSelectedMosques(all);
    setExportExcelModalOpen(true);
  };

  const handleExportExcel = async () => {
    if (excelStartDate > excelEndDate) {
      toast.error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      return;
    }
    const selectedIds = Object.entries(excelSelectedMosques)
      .filter(([_, v]) => v)
      .map(([id]) => id);

    if (selectedIds.length === 0) {
      toast.error("اختر مسجداً واحداً على الأقل");
      return;
    }

    setExportingExcel(true);
    try {
      const reports = await exportMultiMosqueAttendanceApi(
        selectedIds,
        excelStartDate,
        excelEndDate,
      );
      if (reports.length === 0) {
        toast.error("لا توجد بيانات حضور للمساجد المحددة في هذه الفترة");
        return;
      }
      await downloadMultiMosqueAttendanceExcel(reports, excelStartDate, excelEndDate);
      toast.success("تم تنزيل تقرير الحضور بنجاح");
      setExportExcelModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تنزيل تقرير الحضور");
    } finally {
      setExportingExcel(false);
    }
  };

  const overviewQuery = useQuery(platformOverviewQuery(selectedDate));
  const overview = overviewQuery.data;
  const primaryAdmins = useQuery(primaryAdminsQuery());

  const isCurrentAdminAccount = (account: StaffAccountView | null | undefined) => {
    if (!account) return false;
    if (currentUserUid && (account.uid === currentUserUid || account.id === currentUserUid)) {
      return true;
    }
    if (
      currentUserEmail &&
      account.email &&
      account.email.toLowerCase() === currentUserEmail.toLowerCase()
    ) {
      return true;
    }
    return false;
  };

  const canEditAdminCredentials =
    Boolean(editingAdmin) &&
    !editingAdmin?.isBootstrapAdmin &&
    !isCurrentAdminAccount(editingAdmin);

  const handleCreatePrimaryAdmin = async (e: FormEvent) => {
    e.preventDefault();
    if (!isBootstrapAdmin) {
      toast.error("إضافة مدراء أساسيين متاح للحساب الرئيسي فقط");
      return;
    }
    const check = validateStaffAccountInput({
      name: adminName,
      username: adminUsername.trim(),
      password: adminPassword,
      role: "admin",
      requirePassword: true,
    });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }

    setCreatingAdmin(true);
    try {
      await createStaffAccountApi({
        name: adminName,
        username: adminUsername.trim(),
        password: adminPassword,
        role: "admin",
        isPrimaryAdmin: true,
      });
      toast.success("تم إنشاء حساب المدير الأساسي بنجاح");
      setAdminName("");
      setAdminUsername("");
      setAdminPassword("");
      setAddAdminOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["primary-admins"] }),
        qc.invalidateQueries({ queryKey: ["staff-accounts"] }),
        qc.invalidateQueries({ queryKey: ["platform-overview"] }),
      ]);
    } catch (err) {
      toast.error(formatFirestoreErrorMessage(err, "تعذّر إنشاء حساب المدير الأساسي"));
    } finally {
      setCreatingAdmin(false);
    }
  };

  const openEditAdminDialog = (account: StaffAccountView) => {
    setEditingAdmin(account);
    setEditAdminName(account.name);
    setEditAdminUsername(account.username);
    setEditAdminPassword("");
    setShowEditAdminPassword(false);
    setEditAdminError("");
  };

  const handleSaveAdminEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingAdmin) return;
    setEditAdminError("");

    const targetUsername = canEditAdminCredentials
      ? editAdminUsername.trim()
      : editingAdmin.username;
    const hasNewPassword = canEditAdminCredentials && editAdminPassword.length > 0;
    if (hasNewPassword && !editAdminPassword.trim()) {
      setEditAdminError("كلمة المرور يجب أن تكون 6 أحرف على الأقل");
      return;
    }

    const check = validateStaffAccountInput({
      name: editAdminName,
      username: targetUsername,
      ...(hasNewPassword ? { password: editAdminPassword } : {}),
      role: "admin",
      requirePassword: hasNewPassword,
    });
    if (!check.ok) {
      setEditAdminError(check.error);
      return;
    }

    setSavingAdminEdit(true);
    try {
      const updated = await updateStaffAccountApi(editingAdmin.id, {
        name: editAdminName,
        ...(canEditAdminCredentials
          ? {
              username: check.username,
              ...(hasNewPassword ? { password: editAdminPassword } : {}),
            }
          : {}),
      });
      if (isCurrentAdminAccount(editingAdmin)) {
        qc.setQueryData(["staff-session"], (prev: Record<string, unknown> | undefined) =>
          prev
            ? {
                ...prev,
                username: updated.username,
                email: updated.email ?? currentUserEmail ?? null,
                firebaseLinked: updated.firebaseLinked ?? false,
                userName: updated.name,
              }
            : prev,
        );
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["primary-admins"] }),
        qc.invalidateQueries({ queryKey: ["staff-accounts"] }),
        qc.invalidateQueries({ queryKey: ["platform-overview"] }),
      ]);
      toast.success("تم تحديث بيانات المدير الأساسي");
      setEditingAdmin(null);
    } catch (err) {
      setEditAdminError(formatFirestoreErrorMessage(err, "تعذّر تعديل بيانات الحساب"));
    } finally {
      setSavingAdminEdit(false);
    }
  };

  const handleDeletePrimaryAdmin = async () => {
    if (!deletingAdmin) return;
    setDeletingAdminBusy(true);
    try {
      await deleteStaffAccountApi(deletingAdmin.id);
      toast.success("تم حذف حساب المدير الأساسي من قاعدة البيانات بنجاح");
      setDeletingAdmin(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["primary-admins"] }),
        qc.invalidateQueries({ queryKey: ["staff-accounts"] }),
        qc.invalidateQueries({ queryKey: ["platform-overview"] }),
      ]);
    } catch (err) {
      toast.error(formatFirestoreErrorMessage(err, "تعذّر حذف الحساب"));
    } finally {
      setDeletingAdminBusy(false);
    }
  };

  const allDateAttendance = useMemo(() => {
    if (!overview?.mosques.length) return [];
    return overview.mosques
      .flatMap((item) =>
        item.attendanceOnDate.map((att) => ({
          ...att,
          recordedMosqueId: item.mosque.id,
          recordedMosqueName: item.mosque.name,
        })),
      )
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) ||
          a.studentName.localeCompare(b.studentName, "ar"),
      );
  }, [overview]);

  const normalizedAttendanceQuery = normalizeName(attendanceSearch);
  const filteredDateAttendance = useMemo(() => {
    if (!normalizedAttendanceQuery) return allDateAttendance;
    return allDateAttendance.filter((row) =>
      normalizeName(row.studentName).includes(normalizedAttendanceQuery),
    );
  }, [allDateAttendance, normalizedAttendanceQuery]);

  const handleAddLogoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProcessingLogo(true);
    try {
      const dataUrl = await compressLogoFileToDataUrl(file);
      setNewLogoUrl(dataUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر رفع الشعار");
    } finally {
      setProcessingLogo(false);
      if (addFileRef.current) addFileRef.current.value = "";
    }
  };

  const handleEditLogoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProcessingLogo(true);
    try {
      const dataUrl = await compressLogoFileToDataUrl(file);
      setEditLogoUrl(dataUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر رفع الشعار");
    } finally {
      setProcessingLogo(false);
      if (editFileRef.current) editFileRef.current.value = "";
    }
  };

  const handleCreateMosque = async (e: FormEvent) => {
    e.preventDefault();
    const check = validateMosqueInput({ name: newName, logoUrl: newLogoUrl });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }

    setCreating(true);
    try {
      const created = await createMosqueApi({
        name: check.name,
        logoUrl: check.logoUrl,
      });
      setActiveMosqueId(created.id);
      setNewName("");
      setNewLogoUrl("");
      toast.success(`تم إنشاء مسجد «${created.name}» وقاعدة بياناته الخاصة`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["mosques"] }),
        qc.invalidateQueries({ queryKey: ["platform-overview"] }),
      ]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر إنشاء المسجد");
    } finally {
      setCreating(false);
    }
  };

  const openEditDialog = (item: MosqueOverviewItem) => {
    setEditingMosque(item);
    setEditName(item.mosque.name);
    setEditLogoUrl(item.mosque.logoUrl);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingMosque) return;
    const check = validateMosqueInput({ name: editName, logoUrl: editLogoUrl });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    setSavingEdit(true);
    try {
      await updateMosqueApi(editingMosque.mosque.id, {
        name: check.name,
        logoUrl: check.logoUrl,
      });
      toast.success("تم تحديث بيانات المسجد");
      setEditingMosque(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["mosques"] }),
        qc.invalidateQueries({ queryKey: ["platform-overview"] }),
        qc.invalidateQueries({ queryKey: ["public-results"] }),
      ]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تحديث المسجد");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteMosque = async () => {
    if (!deletingMosque) return;
    setDeletingBusy(true);
    try {
      await deleteMosqueApi(deletingMosque.mosque.id);
      toast.success(`تم حذف مسجد «${deletingMosque.mosque.name}»`);
      setDeletingMosque(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["mosques"] }),
        qc.invalidateQueries({ queryKey: ["platform-overview"] }),
        qc.invalidateQueries({ queryKey: ["public-results"] }),
      ]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حذف المسجد");
    } finally {
      setDeletingBusy(false);
    }
  };

  const enterMosqueWorkspace = (
    mosqueId: string,
    to: "/checkin" | "/admin" | "/students" | "/records",
  ) => {
    setActiveMosqueId(mosqueId);
    void navigate({ to });
  };

  const handleExportDatabase = async () => {
    setExportingDb(true);
    try {
      const dump = await exportUnifiedDatabaseApi();
      const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mosques-database-${selectedDate}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("تم تحميل قاعدة بيانات المساجد الموحدة");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تصدير قاعدة البيانات");
    } finally {
      setExportingDb(false);
    }
  };

  const toggleAttendanceExpand = (mosqueId: string) => {
    setExpandedAttendanceIds((prev) => ({
      ...prev,
      [mosqueId]: !prev[mosqueId],
    }));
  };

  return (
    <AppShell
      compact
      role={role}
      userName={userName}
      isPrimaryAdmin={isPrimaryAdmin}
      mosqueName={null}
      mosqueLogoUrl={null}
      hideWorkspaceSwitcher
    >
      {/* Create Mosque Section */}
      <section className="rounded-[2rem] border border-primary/25 p-6 surface">
        <h2 className="font-display flex items-center gap-2 text-2xl text-foreground">
          <Plus className="size-6 text-primary" /> إضافة مسجد جديد
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          أدخل اسم المسجد واختر شعاره ليتم إنشاء صفحة عامة خاصة به وقاعدة بيانات مستقلة تماماً.
        </p>

        <form onSubmit={handleCreateMosque} className="mt-5 grid gap-4 sm:grid-cols-[auto_1fr]">
          <div className="flex flex-col items-center gap-2">
            <AlGhufranLogo src={newLogoUrl || null} alt={newName || "شعار المسجد"} size="md" />
            <input
              ref={addFileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleAddLogoChange}
              className="sr-only"
            />
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="glass"
                size="sm"
                disabled={processingLogo || creating}
                onClick={() => addFileRef.current?.click()}
                className="h-8 gap-1.5 rounded-xl text-xs"
              >
                {processingLogo ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="size-3.5 text-primary" />
                )}
                {newLogoUrl ? "تغيير الشعار" : "رفع الشعار"}
              </Button>
              {newLogoUrl && (
                <button
                  type="button"
                  onClick={() => setNewLogoUrl("")}
                  aria-label="إزالة الشعار"
                  className="cursor-pointer rounded-lg p-1 text-muted-foreground hover:text-destructive"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="new-mosque-name" className="text-muted-foreground">
                اسم المسجد
              </Label>
              <Input
                id="new-mosque-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="مثال: جامع سعد بن الربيع"
                className="h-12 rounded-xl bg-background/45 text-base"
                maxLength={MOSQUE_LIMITS.NAME_MAX}
                required
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                يدعم PNG أو JPG أو WebP (يمكن ترك الشعار فارغاً لاستخدام الشعار الافتراضي)
              </span>
              <Button
                type="submit"
                variant="gold"
                size="lg"
                disabled={creating || processingLogo}
                className="rounded-xl px-6"
              >
                {creating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
                إنشاء المسجد والصفحة
              </Button>
            </div>
          </div>
        </form>
      </section>

      {/* Primary Admins Management Section */}
      <section className="mt-6 rounded-[2rem] border border-primary/25 p-6 surface">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display flex items-center gap-2 text-2xl text-foreground">
              <ShieldCheck className="size-6 text-primary" /> المدراء الأساسيون
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {isBootstrapAdmin
                ? "أضف مدراء أساسيين آخرين بصلاحية كاملة على جميع المساجد والحسابات."
                : "قائمة حسابات المدراء الأساسيين (إضافة مدراء أساسيين متاح للحساب الرئيسي فقط)."}
            </p>
          </div>
          {isBootstrapAdmin && (
            <Button
              type="button"
              variant={addAdminOpen ? "glass" : "gold"}
              size="sm"
              onClick={() => setAddAdminOpen((v) => !v)}
              className="h-10 gap-1.5 self-start rounded-xl px-4 sm:self-center"
            >
              {addAdminOpen ? (
                <>
                  <X className="size-4" /> إغلاق النموذج
                </>
              ) : (
                <>
                  <UserPlus className="size-4" /> إضافة مدير أساسي
                </>
              )}
            </Button>
          )}
        </div>

        {isBootstrapAdmin && addAdminOpen && (
          <form
            onSubmit={handleCreatePrimaryAdmin}
            className="mt-5 grid gap-3 rounded-2xl border border-primary/20 bg-background/35 p-4 sm:grid-cols-3"
          >
            <div className="grid gap-1.5">
              <Label htmlFor="primary-admin-name" className="text-muted-foreground">
                الاسم (للترحيب)
              </Label>
              <Input
                id="primary-admin-name"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="مثال: محمد أحمد"
                className="h-11 rounded-xl bg-background/45"
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="primary-admin-username" className="text-muted-foreground">
                اسم المستخدم (للدخول)
              </Label>
              <Input
                id="primary-admin-username"
                value={adminUsername}
                onChange={(e) => setAdminUsername(e.target.value)}
                placeholder="superadmin2"
                dir="ltr"
                autoComplete="off"
                className="h-11 rounded-xl bg-background/45"
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="primary-admin-password" className="text-muted-foreground">
                كلمة المرور (6 أحرف على الأقل)
              </Label>
              <div className="relative" dir="ltr">
                <Input
                  id="primary-admin-password"
                  type={showAdminPassword ? "text" : "password"}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="••••••"
                  autoComplete="new-password"
                  minLength={STAFF_LIMITS.PASSWORD_MIN}
                  className="h-11 rounded-xl bg-background/45 pe-11"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowAdminPassword((v) => !v)}
                  aria-label={showAdminPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                  className="absolute inset-y-0 end-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground"
                >
                  {showAdminPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
              <span className="text-[11px] text-muted-foreground">
                اسم المستخدم بالإنجليزية (حروف وأرقام أو . _ - فقط)
              </span>
              <Button
                type="submit"
                variant="gold"
                disabled={creatingAdmin}
                className="rounded-xl px-6"
              >
                {creatingAdmin ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <UserPlus className="size-4" />
                )}
                إنشاء حساب مدير أساسي
              </Button>
            </div>
          </form>
        )}

        <div className="mt-4">
          {primaryAdmins.isLoading ? (
            <div className="h-16 animate-pulse rounded-2xl bg-secondary/40" />
          ) : primaryAdmins.isError ? (
            <p
              role="alert"
              className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              تعذّر تحميل قائمة المدراء الأساسيين
            </p>
          ) : !(primaryAdmins.data ?? []).length ? (
            <p className="text-center text-sm text-muted-foreground">لا يوجد مدراء أساسيون بعد</p>
          ) : (
            <ul className="divide-y divide-border rounded-2xl border border-border bg-background/30 px-4">
              {(primaryAdmins.data ?? []).map((a) => {
                const isSelf = isCurrentAdminAccount(a);
                const canEdit = !a.isBootstrapAdmin || isSelf;
                const canDelete = !a.isBootstrapAdmin && !isSelf;
                return (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{a.name}</span>
                        <span className="rounded-md bg-primary/20 px-2 py-0.5 text-[11px] font-medium text-primary">
                          المدير الأساسي
                        </span>
                        {a.isBootstrapAdmin && (
                          <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                            الحساب الرئيسي
                          </span>
                        )}
                        {isSelf && (
                          <span className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground">
                            أنت
                          </span>
                        )}
                        <span
                          className={cn(
                            "rounded-md px-2 py-0.5 text-[11px] font-medium",
                            a.firebaseLinked
                              ? "bg-success/15 text-success"
                              : "bg-primary/15 text-primary",
                          )}
                        >
                          {a.firebaseLinked ? "مفعّل" : "قيد الإعداد"}
                        </span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground" dir="ltr">
                        {a.username}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {canEdit && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`تعديل حساب ${a.name}`}
                          title="تعديل بيانات الحساب"
                          className="text-muted-foreground hover:text-primary"
                          onClick={() => openEditAdminDialog(a)}
                        >
                          <Pencil className="size-4" />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`حذف ${a.name}`}
                          title="حذف الحساب"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => setDeletingAdmin(a)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Date Filter & Platform Totals */}
      <section className="mt-6 rounded-[2rem] p-6 surface">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display flex items-center gap-2 text-2xl text-foreground">
              <Building2 className="size-6 text-primary" /> متابعة جميع المساجد
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              اعرض إحصائيات كل مسجد على حدة وحضوره في أي يوم تختاره
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <div className="grid gap-1">
              <Label htmlFor="overview-date-picker" className="text-xs text-muted-foreground">
                اختر اليوم لعرض الحضور
              </Label>
              <Input
                id="overview-date-picker"
                type="date"
                dir="ltr"
                lang="en"
                max={today}
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value || today)}
                className="h-11 rounded-xl bg-background/45 text-center"
              />
            </div>
            <Button
              type="button"
              variant="glass"
              size="lg"
              disabled={exportingDb}
              onClick={() => void handleExportDatabase()}
              className="h-11 gap-2 rounded-xl"
            >
              {exportingDb ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Database className="size-4 text-primary" />
              )}
              تصدير قاعدة البيانات الموحدة
            </Button>
            <Button
              type="button"
              variant="glass"
              size="lg"
              disabled={exportingExcel}
              onClick={openExcelExportModal}
              className="h-11 gap-2 rounded-xl"
            >
              <FileSpreadsheet className="size-4 text-primary" />
              تنزيل تقرير الحضور (Excel)
            </Button>
          </div>
        </div>

        <p className="mt-3 text-xs font-medium text-primary">
          <CalendarDays className="me-1 inline size-3.5" />
          التاريخ المحدد: {formatDateLong(selectedDate)}
        </p>

        {overview && (
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            <div className="rounded-2xl border border-border bg-background/35 px-3 py-3 text-center">
              <p className="text-xs text-muted-foreground">المساجد</p>
              <p className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                {overview.totals.mosquesCount}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-background/35 px-3 py-3 text-center">
              <p className="text-xs text-muted-foreground">إجمالي الطلاب</p>
              <p className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                {overview.totals.studentsCount}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-background/35 px-3 py-3 text-center">
              <p className="text-xs text-muted-foreground">إجمالي المعلمين</p>
              <p className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                {overview.totals.teachersCount}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-background/35 px-3 py-3 text-center">
              <p className="text-xs text-muted-foreground">المدراء الفرعيون</p>
              <p className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                {overview.totals.subAdminsCount}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAttendanceSearch("");
                setTodayAttendanceModalOpen(true);
              }}
              aria-label="عرض جميع طلاب حضور اليوم والمسجد الذي سجل فيه كل طالب"
              className="col-span-2 cursor-pointer rounded-2xl border border-primary/35 bg-primary/10 px-3 py-3 text-center transition-colors hover:border-primary/65 hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:col-span-1"
            >
              <p className="text-xs font-medium text-primary underline decoration-primary/45 underline-offset-4">
                حضور اليوم
              </p>
              <p className="mt-1 text-2xl font-bold text-primary tabular-nums">
                {overview.totals.attendanceOnDateCount}
              </p>
            </button>
          </div>
        )}
      </section>

      {/* Individual Mosque Cards */}
      <div className="mt-6 space-y-5">
        {overviewQuery.isLoading ? (
          <div className="h-48 animate-pulse rounded-[2rem] surface" />
        ) : overviewQuery.isError ? (
          <div className="rounded-[2rem] border border-destructive/40 bg-destructive/10 p-6 text-center text-sm text-destructive">
            تعذّر تحميل بيانات المساجد، حاول تحديث الصفحة.
          </div>
        ) : !overview || overview.mosques.length === 0 ? (
          <div className="rounded-[2rem] p-8 text-center surface">
            <p className="font-display text-xl text-foreground">لم يتم إضافة أي مسجد بعد</p>
            <p className="mt-1 text-sm text-muted-foreground">
              أضف أول مسجد من النموذج في الأعلى لبدء إدارة طلابه ومعلميه وحضوره.
            </p>
          </div>
        ) : (
          overview.mosques.map((item) => {
            const m = item.mosque;
            const isExpanded =
              expandedAttendanceIds[m.id] ??
              (item.attendanceCountOnDate > 0 && item.attendanceCountOnDate <= 10);

            return (
              <section
                key={m.id}
                className="rounded-[2rem] border border-primary/25 p-5 surface sm:p-6"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <AlGhufranLogo src={m.logoUrl} alt={m.name} size="sm" />
                    <div className="min-w-0">
                      <h3 className="font-display truncate text-xl font-bold text-foreground sm:text-2xl">
                        {m.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        النتائج العامة: {m.resultsPublic ? "مفتوحة" : "مغلقة"} · إدخال المعلمين:{" "}
                        {m.teacherEntryEnabled ? "مفعّل" : "موقوف"}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="gold"
                      size="sm"
                      onClick={() => enterMosqueWorkspace(m.id, "/checkin")}
                      className="rounded-xl"
                    >
                      لوحة المسجد
                    </Button>
                    <Button
                      type="button"
                      variant="glass"
                      size="sm"
                      onClick={() => enterMosqueWorkspace(m.id, "/admin")}
                      className="rounded-xl"
                    >
                      الطاقم والإعدادات
                    </Button>
                    <Button asChild variant="ghost" size="sm" className="rounded-xl">
                      <Link to="/mosque/$mosqueId" params={{ mosqueId: m.id }}>
                        <ExternalLink className="size-3.5" />
                        <span className="hidden sm:inline">الصفحة العامة</span>
                      </Link>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`تعديل ${m.name}`}
                      onClick={() => openEditDialog(item)}
                      className="text-muted-foreground hover:text-primary"
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`حذف ${m.name}`}
                      onClick={() => setDeletingMosque(item)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>

                {/* Per-mosque separate metrics */}
                <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-2xl border border-border bg-background/35 px-3.5 py-3">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Users className="size-3.5 text-primary" />
                      <span>الطلاب</span>
                    </div>
                    <p className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                      {item.studentsCount}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-border bg-background/35 px-3.5 py-3">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <UserCog className="size-3.5 text-primary" />
                      <span>المعلمون</span>
                    </div>
                    <p className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                      {item.teachersCount}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-border bg-background/35 px-3.5 py-3">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <ShieldCheck className="size-3.5 text-primary" />
                      <span>المدراء الفرعيون</span>
                    </div>
                    <p className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                      {item.subAdminsCount}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-primary/35 bg-primary/10 px-3.5 py-3">
                    <div className="flex items-center gap-1.5 text-xs text-primary">
                      <CalendarDays className="size-3.5" />
                      <span>حضور {selectedDate}</span>
                    </div>
                    <p className="mt-1 text-2xl font-bold text-primary tabular-nums">
                      {item.attendanceCountOnDate}
                    </p>
                  </div>
                </div>

                {/* Attendance list on selected date for THIS mosque */}
                <div className="mt-4 rounded-2xl border border-border bg-background/30 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-foreground">
                      سجل الحضور في هذا المسجد ليوم {formatDateLong(selectedDate)}
                    </span>
                    {item.attendanceCountOnDate > 0 && (
                      <button
                        type="button"
                        onClick={() => toggleAttendanceExpand(m.id)}
                        className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        {isExpanded ? (
                          <>
                            إخفاء الأسماء <ChevronUp className="size-3.5" />
                          </>
                        ) : (
                          <>
                            عرض الأسماء ({item.attendanceCountOnDate}){" "}
                            <ChevronDown className="size-3.5" />
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {item.attendanceCountOnDate === 0 ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      لا يوجد حضور مسجّل في هذا المسجد بتاريخ {selectedDate}.
                    </p>
                  ) : (
                    isExpanded && (
                      <ul className="mt-3 max-h-60 divide-y divide-border/70 overflow-y-auto text-sm">
                        {item.attendanceOnDate.map((att, idx) => (
                          <li key={att.id} className="flex items-center justify-between gap-2 py-2">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="w-6 shrink-0 text-xs text-muted-foreground tabular-nums">
                                {idx + 1}
                              </span>
                              <span className="truncate font-medium text-foreground">
                                {att.studentName}
                                {att.homeMosqueId &&
                                att.homeMosqueId !== m.id &&
                                att.homeMosqueName ? (
                                  <span className="ms-1.5 text-xs font-normal text-muted-foreground">
                                    ({att.homeMosqueName})
                                  </span>
                                ) : null}
                              </span>
                            </span>
                            <span className="shrink-0 text-xs text-muted-foreground">
                              سجّله: {att.recordedByName}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )
                  )}
                </div>
              </section>
            );
          })
        )}
      </div>

      {/* Edit Mosque Dialog */}
      <Dialog
        open={!!editingMosque}
        onOpenChange={(open) => !open && !savingEdit && setEditingMosque(null)}
      >
        <DialogContent dir="rtl" className="rounded-[2rem] border-border surface sm:max-w-md">
          <DialogHeader className="pe-8 text-right sm:text-right">
            <DialogTitle className="font-display text-2xl text-gradient-gold">
              تعديل بيانات المسجد
            </DialogTitle>
            <DialogDescription>حدّث اسم المسجد أو شعاره</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="grid gap-4">
            <div className="flex flex-col items-center gap-2">
              <AlGhufranLogo src={editLogoUrl || null} alt={editName || "شعار المسجد"} size="md" />
              <input
                ref={editFileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleEditLogoChange}
                className="sr-only"
              />
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="glass"
                  size="sm"
                  disabled={processingLogo || savingEdit}
                  onClick={() => editFileRef.current?.click()}
                  className="rounded-xl text-xs"
                >
                  <ImagePlus className="size-3.5 text-primary" />
                  {editLogoUrl ? "تغيير الشعار" : "اختيار شعار"}
                </Button>
                {editLogoUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={savingEdit}
                    onClick={() => setEditLogoUrl("")}
                    className="rounded-xl text-xs text-destructive"
                  >
                    إزالة الشعار
                  </Button>
                )}
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="edit-mosque-name" className="text-muted-foreground">
                اسم المسجد
              </Label>
              <Input
                id="edit-mosque-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="h-11 rounded-xl bg-background/40"
                maxLength={MOSQUE_LIMITS.NAME_MAX}
                required
              />
            </div>

            <DialogFooter className="gap-2 sm:justify-start">
              <Button type="submit" variant="gold" disabled={savingEdit || processingLogo}>
                {savingEdit ? <Loader2 className="size-4 animate-spin" /> : null}
                حفظ التعديلات
              </Button>
              <Button
                type="button"
                variant="glass"
                disabled={savingEdit}
                onClick={() => setEditingMosque(null)}
              >
                إلغاء
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Mosque Confirmation */}
      <AlertDialog
        open={!!deletingMosque}
        onOpenChange={(open) => !open && !deletingBusy && setDeletingMosque(null)}
      >
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle>حذف مسجد {deletingMosque?.mosque.name}؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيؤدي حذف المسجد إلى حذف قاعدة بياناته بالكامل (الطلاب، سجلات الحضور، وحسابات المعلمين
              والمديرين الفرعيين المرتبطة به). لا يمكن التراجع عن هذه العملية.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel disabled={deletingBusy}>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingBusy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void handleDeleteMosque();
              }}
            >
              {deletingBusy ? <Loader2 className="size-4 animate-spin" /> : null}
              حذف المسجد نهائياً
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Multi-Mosque Attendance Excel Export Dialog */}
      <Dialog
        open={exportExcelModalOpen}
        onOpenChange={(open) => !open && !exportingExcel && setExportExcelModalOpen(false)}
      >
        <DialogContent dir="rtl" className="rounded-[2rem] border-border surface sm:max-w-lg">
          <DialogHeader className="pe-8 text-right sm:text-right">
            <DialogTitle className="font-display flex items-center gap-2 text-2xl text-gradient-gold">
              <FileSpreadsheet className="size-6 text-primary" /> تنزيل تقرير حضور المساجد (Excel)
            </DialogTitle>
            <DialogDescription>
              اختر فترة زمنية والمساجد المطلوبة لتصدير تقرير الحضور كملف إكسل مخصص.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="excel-start-date" className="text-muted-foreground">
                  تاريخ البداية
                </Label>
                <Input
                  id="excel-start-date"
                  type="date"
                  dir="ltr"
                  lang="en"
                  max={today}
                  value={excelStartDate}
                  onChange={(e) => setExcelStartDate(e.target.value)}
                  className="h-11 rounded-xl bg-background/40 text-center"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="excel-end-date" className="text-muted-foreground">
                  تاريخ النهاية
                </Label>
                <Input
                  id="excel-end-date"
                  type="date"
                  dir="ltr"
                  lang="en"
                  max={today}
                  value={excelEndDate}
                  onChange={(e) => setExcelEndDate(e.target.value)}
                  className="h-11 rounded-xl bg-background/40 text-center"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-muted-foreground">اختر المساجد المطلوبة</Label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const all: Record<string, boolean> = {};
                      overview?.mosques.forEach((m) => {
                        all[m.mosque.id] = true;
                      });
                      setExcelSelectedMosques(all);
                    }}
                    className="cursor-pointer text-xs text-primary hover:underline"
                  >
                    تحديد الكل
                  </button>
                  <span className="text-muted-foreground">·</span>
                  <button
                    type="button"
                    onClick={() => setExcelSelectedMosques({})}
                    className="cursor-pointer text-xs text-muted-foreground hover:underline"
                  >
                    إلغاء التحديد
                  </button>
                </div>
              </div>

              <div className="max-h-56 divide-y divide-border/70 overflow-y-auto rounded-xl border border-border bg-background/30 p-2">
                {overview?.mosques.length === 0 ? (
                  <p className="p-4 text-center text-xs text-muted-foreground">
                    لا توجد مساجد متاحة
                  </p>
                ) : (
                  overview?.mosques.map((item) => {
                    const mId = item.mosque.id;
                    const checked = excelSelectedMosques[mId] ?? true;
                    return (
                      <label
                        key={mId}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2.5 hover:bg-muted/30"
                      >
                        <span className="truncate text-sm font-medium text-foreground">
                          {item.mosque.name}
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setExcelSelectedMosques((prev) => ({
                              ...prev,
                              [mId]: e.target.checked,
                            }))
                          }
                          className="size-4 cursor-pointer rounded border-border accent-primary"
                        />
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              type="button"
              variant="gold"
              disabled={exportingExcel || !overview?.mosques.length}
              onClick={() => void handleExportExcel()}
            >
              {exportingExcel ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="size-4" />
              )}
              تنزيل ملف الإكسل
            </Button>
            <Button
              type="button"
              variant="glass"
              disabled={exportingExcel}
              onClick={() => setExportExcelModalOpen(false)}
            >
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* All-Mosques Day Attendance Dialog */}
      <Dialog
        open={todayAttendanceModalOpen}
        onOpenChange={(open) => {
          setTodayAttendanceModalOpen(open);
          if (!open) setAttendanceSearch("");
        }}
      >
        <DialogContent dir="rtl" className="rounded-[2rem] border-border surface sm:max-w-2xl">
          <DialogHeader className="pe-8 text-right sm:text-right">
            <DialogTitle className="font-display flex items-center gap-2 text-2xl text-gradient-gold">
              <CalendarDays className="size-6 text-primary" /> حضور اليوم — جميع المساجد
            </DialogTitle>
            <DialogDescription>
              {formatDateLong(selectedDate)} · جميع الطلاب المسجلين والمسجد الذي سجل فيه كل طالب
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="overview-attendance-student-search"
                  type="search"
                  value={attendanceSearch}
                  onChange={(e) => setAttendanceSearch(e.target.value)}
                  placeholder="ابحث عن اسم طالب..."
                  aria-label="ابحث عن اسم طالب"
                  className="h-11 rounded-xl bg-background/45 pr-9 pl-9"
                />
                {attendanceSearch && (
                  <button
                    type="button"
                    onClick={() => setAttendanceSearch("")}
                    aria-label="مسح البحث"
                    className="absolute top-1/2 left-2.5 -translate-y-1/2 cursor-pointer rounded-md p-1 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <span className="shrink-0 rounded-full bg-gradient-gold px-3.5 py-1 text-sm font-bold text-primary-foreground tabular-nums">
                {normalizedAttendanceQuery
                  ? `${filteredDateAttendance.length} / ${allDateAttendance.length}`
                  : `${allDateAttendance.length} طالب`}
              </span>
            </div>

            {allDateAttendance.length === 0 ? (
              <p className="rounded-2xl border border-border bg-background/30 py-8 text-center text-sm text-muted-foreground">
                لا يوجد حضور مسجّل في هذا اليوم.
              </p>
            ) : filteredDateAttendance.length === 0 ? (
              <p className="rounded-2xl border border-border bg-background/30 py-8 text-center text-sm text-muted-foreground">
                لا توجد نتائج مطابقة للبحث «{attendanceSearch.trim()}»
              </p>
            ) : (
              <ul className="max-h-[55dvh] divide-y divide-border/70 overflow-y-auto rounded-2xl border border-border bg-background/30 px-4">
                {filteredDateAttendance.map((row, idx) => {
                  const recorderName = formatAttendanceRecorderLabel(row.recordedByName);
                  const isCrossMosque =
                    row.homeMosqueId &&
                    row.homeMosqueId !== row.recordedMosqueId &&
                    row.homeMosqueName;
                  return (
                    <li
                      key={`${row.recordedMosqueId}-${row.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <span className="mt-0.5 w-6 shrink-0 text-xs text-muted-foreground tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-foreground">{row.studentName}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                            <span>سجّله: {recorderName}</span>
                            {isCrossMosque ? <span>· منتسب إلى: {row.homeMosqueName}</span> : null}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-xl border border-primary/35 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                          <Building2 className="size-3.5 shrink-0" />
                          {row.recordedMosqueName}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums" dir="ltr">
                          {new Date(row.createdAt).toLocaleTimeString("en-GB", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              type="button"
              variant="glass"
              onClick={() => setTodayAttendanceModalOpen(false)}
            >
              إغلاق
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Primary Admin Dialog */}
      <Dialog
        open={!!editingAdmin}
        onOpenChange={(open) => !open && !savingAdminEdit && setEditingAdmin(null)}
      >
        <DialogContent dir="rtl" className="rounded-[2rem] border-border surface sm:max-w-md">
          <DialogHeader className="pe-8 text-right sm:text-right">
            <DialogTitle className="font-display flex items-center gap-2 text-2xl text-gradient-gold">
              <KeyRound className="size-5 text-primary" /> تعديل بيانات المدير الأساسي
            </DialogTitle>
            <DialogDescription>
              الحساب:{" "}
              <span dir="ltr" className="font-medium text-foreground">
                {editingAdmin?.username}
              </span>
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveAdminEdit} className="grid gap-3.5">
            {editAdminError && (
              <p
                role="alert"
                className="rounded-xl border border-destructive bg-destructive/15 px-3 py-2 text-sm text-destructive"
              >
                {editAdminError}
              </p>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="edit-primary-admin-name" className="text-muted-foreground">
                الاسم (للترحيب)
              </Label>
              <Input
                id="edit-primary-admin-name"
                value={editAdminName}
                onChange={(e) => setEditAdminName(e.target.value)}
                className="h-11 rounded-xl bg-background/40"
                required
              />
            </div>

            {canEditAdminCredentials && (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="edit-primary-admin-username" className="text-muted-foreground">
                    اسم المستخدم (للدخول)
                  </Label>
                  <Input
                    id="edit-primary-admin-username"
                    value={editAdminUsername}
                    onChange={(e) => setEditAdminUsername(e.target.value)}
                    dir="ltr"
                    autoComplete="off"
                    className="h-11 rounded-xl bg-background/40"
                    required
                  />
                  <span className="text-[11px] text-muted-foreground">
                    حروف إنجليزية أو أرقام أو (. _ -) بدون مسافات
                  </span>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="edit-primary-admin-password" className="text-muted-foreground">
                    كلمة المرور الجديدة (اختياري — اتركها فارغة للإبقاء على الحالية)
                  </Label>
                  <div className="relative" dir="ltr">
                    <Input
                      id="edit-primary-admin-password"
                      type={showEditAdminPassword ? "text" : "password"}
                      value={editAdminPassword}
                      onChange={(e) => setEditAdminPassword(e.target.value)}
                      placeholder="••••••"
                      autoComplete="new-password"
                      minLength={
                        editAdminPassword.length > 0 ? STAFF_LIMITS.PASSWORD_MIN : undefined
                      }
                      className="h-11 rounded-xl bg-background/40 pe-11"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEditAdminPassword((v) => !v)}
                      aria-label={showEditAdminPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                      className="absolute inset-y-0 end-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground"
                    >
                      {showEditAdminPassword ? (
                        <EyeOff className="size-4" />
                      ) : (
                        <Eye className="size-4" />
                      )}
                    </button>
                  </div>
                </div>
              </>
            )}

            <DialogFooter className="gap-2 pt-2 sm:justify-start">
              <Button type="submit" variant="gold" disabled={savingAdminEdit}>
                {savingAdminEdit ? <Loader2 className="size-4 animate-spin" /> : null}
                حفظ التعديلات
              </Button>
              <Button
                type="button"
                variant="glass"
                disabled={savingAdminEdit}
                onClick={() => setEditingAdmin(null)}
              >
                إلغاء
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Primary Admin Confirmation */}
      <AlertDialog
        open={!!deletingAdmin}
        onOpenChange={(open) => !open && !deletingAdminBusy && setDeletingAdmin(null)}
      >
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle>حذف حساب المدير الأساسي {deletingAdmin?.name}؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيتم حذف حساب{" "}
              <span dir="ltr" className="font-medium text-foreground">
                {deletingAdmin?.username}
              </span>{" "}
              وبياناته من قاعدة البيانات وإلغاء صلاحية الدخول فوراً.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel disabled={deletingAdminBusy}>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingAdminBusy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void handleDeletePrimaryAdmin();
              }}
            >
              {deletingAdminBusy ? <Loader2 className="size-4 animate-spin" /> : null}
              حذف الحساب
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
