import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Pencil,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";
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
import {
  createStaffAccountApi,
  deleteStaffAccountApi,
  primaryAdminsQuery,
  updateStaffAccountApi,
} from "@/lib/data";
import { STAFF_LIMITS, validateStaffAccountInput } from "@/lib/firebase/domain";
import { formatFirestoreErrorMessage } from "@/lib/firebase/client";
import type { StaffAccountView } from "@/lib/types";
import { cn } from "@/lib/utils";

export function PrimaryAdminsPanel({
  isBootstrapAdmin,
  currentUserUid,
  currentUserEmail,
  className,
}: {
  isBootstrapAdmin?: boolean;
  currentUserUid?: string | null;
  currentUserEmail?: string | null;
  className?: string;
}) {
  const qc = useQueryClient();
  const primaryAdmins = useQuery(primaryAdminsQuery());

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

  return (
    <>
      <section className={cn("rounded-[2rem] border border-primary/25 p-6 surface", className)}>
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
    </>
  );
}
