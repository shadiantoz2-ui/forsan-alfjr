import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, type ReactNode } from "react";
import {
  Building2,
  CalendarClock,
  Home,
  LogIn,
  LogOut,
  Mic,
  ShieldCheck,
  Trophy,
  UserPlus,
  Users,
} from "lucide-react";
import { AlGhufranLogo } from "@/components/AlGhufranLogo";
import { CompactMosqueLogo } from "@/components/MosqueLogosCluster";
import { PWAInstallButton } from "@/components/PWAInstallButton";
import { publicMosquesPublicQuery } from "@/lib/public-queries";
import { isAllMosquesId, setActiveMosqueId, useActiveMosqueId } from "@/lib/mosque-context";
import { cn } from "@/lib/utils";

const MosqueSwitcherDropdown = lazy(() => import("@/components/MosqueSwitcherDropdown"));

type Role = "admin" | "teacher" | null;

const WORKSPACE_NAV = [
  { to: "/checkin", label: "الحضور", icon: Mic, roles: ["admin", "teacher"] },
  { to: "/students", label: "الطلاب", icon: Users, roles: ["admin", "teacher"] },
  { to: "/records", label: "السجل", icon: CalendarClock, roles: ["admin"] },
  { to: "/admin", label: "الإدارة", icon: ShieldCheck, roles: ["admin"] },
] as const;

export function AppShell({
  children,
  compact = false,
  role = null,
  userName,
  isPrimaryAdmin = false,
  mosqueId = null,
  mosqueName = null,
  mosqueLogoUrl = null,
  loginMosqueId,
  showBackToMosques = false,
  hideWorkspaceSwitcher = false,
  hideMosqueTitle = false,
}: {
  children: ReactNode;
  compact?: boolean | undefined;
  role?: Role | undefined;
  userName?: string | null | undefined;
  isPrimaryAdmin?: boolean | undefined;
  mosqueId?: string | null | undefined;
  mosqueName?: string | null | undefined;
  mosqueLogoUrl?: string | null | undefined;
  loginMosqueId?: string | undefined;
  showBackToMosques?: boolean | undefined;
  hideWorkspaceSwitcher?: boolean | undefined;
  hideMosqueTitle?: boolean | undefined;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const activeMosqueId = useActiveMosqueId();

  const mosquesListQuery = useQuery({
    ...publicMosquesPublicQuery(),
    enabled: Boolean(role && isPrimaryAdmin),
  });

  const resolvedMosqueId = mosqueId ?? activeMosqueId;
  const isAllMosquesSelected = isPrimaryAdmin && isAllMosquesId(resolvedMosqueId);
  const allMosques = mosquesListQuery.data ?? [];
  const matchedMosque = isAllMosquesSelected
    ? undefined
    : allMosques.find((m) => m.id === resolvedMosqueId);
  const displayMosqueName = isAllMosquesSelected
    ? "كل المساجد"
    : (mosqueName ?? matchedMosque?.name ?? null);
  const displayMosqueLogo = isAllMosquesSelected
    ? null
    : (mosqueLogoUrl ?? matchedMosque?.logoUrl ?? null);
  const showSwitcher = Boolean(
    role && isPrimaryAdmin && !hideWorkspaceSwitcher && allMosques.length > 0,
  );
  const specificMosqueId = isAllMosquesSelected ? null : resolvedMosqueId;

  const baseNav = role
    ? WORKSPACE_NAV.filter((n) => (n.roles as readonly string[]).includes(role)).map((item) =>
        item.to === "/students" && role === "teacher"
          ? { ...item, label: "إضافة طالب", icon: UserPlus }
          : item,
      )
    : [];

  const nav =
    role && isPrimaryAdmin
      ? [{ to: "/overview" as const, label: "المساجد", icon: Building2 }, ...baseNav]
      : baseNav;

  const signOut = async () => {
    await qc.cancelQueries();
    const { logoutSession } = await import("@/lib/data");
    await logoutSession().catch(() => {});
    qc.clear();
    navigate({ to: "/auth", replace: true });
  };

  const handleMosqueSwitch = (nextId: string) => {
    if (!nextId || nextId === resolvedMosqueId) return;
    setActiveMosqueId(nextId);
  };

  return (
    <div
      className={cn(
        "relative min-h-dvh overflow-x-hidden pb-12",
        nav.length > 1 && "pb-28 md:pb-12",
      )}
    >
      <div aria-hidden className="stars pointer-events-none fixed inset-0 opacity-80" />

      <div className="relative mx-auto max-w-4xl px-4 pt-3.5 text-sm">
        {role ? (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-primary/30 bg-primary/10 px-2 text-[11px] font-semibold text-primary">
                  {isPrimaryAdmin ? "المدير الأساسي" : role === "admin" ? "المدير" : "المعلم"}
                </span>
                {userName && (
                  <span className="min-w-0 truncate text-xs font-medium text-foreground/90 sm:text-sm">
                    {userName}
                  </span>
                )}
              </div>

              {showSwitcher && (
                <div className="hidden md:block">
                  <Suspense
                    fallback={
                      <div className="h-[3.25rem] w-[15.5rem] animate-pulse rounded-2xl border border-primary/25 bg-card/60" />
                    }
                  >
                    <MosqueSwitcherDropdown
                      mosques={allMosques}
                      value={resolvedMosqueId}
                      onChange={handleMosqueSwitch}
                    />
                  </Suspense>
                </div>
              )}

              <div className="flex shrink-0 items-center gap-1">
                <PWAInstallButton compact />
                {isPrimaryAdmin && (
                  <Link
                    to="/overview"
                    title="لوحة جميع المساجد"
                    aria-label="لوحة جميع المساجد"
                    className="flex size-8 items-center justify-center rounded-xl border border-border/60 bg-card/45 text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary sm:h-8 sm:w-auto sm:gap-1.5 sm:px-2.5"
                  >
                    <Building2 className="size-4" />
                    <span className="hidden text-xs sm:inline">المساجد</span>
                  </Link>
                )}
                {specificMosqueId ? (
                  <Link
                    to="/mosque/$mosqueId"
                    params={{ mosqueId: specificMosqueId }}
                    title="صفحة النتائج"
                    aria-label="صفحة النتائج"
                    className="flex size-8 items-center justify-center rounded-xl border border-border/60 bg-card/45 text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary sm:h-8 sm:w-auto sm:gap-1.5 sm:px-2.5"
                  >
                    <Trophy className="size-4" />
                    <span className="hidden text-xs sm:inline">النتائج</span>
                  </Link>
                ) : (
                  <Link
                    to="/"
                    title="الرئيسية"
                    aria-label="الرئيسية"
                    className="flex size-8 items-center justify-center rounded-xl border border-border/60 bg-card/45 text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary sm:h-8 sm:w-auto sm:gap-1.5 sm:px-2.5"
                  >
                    <Home className="size-4" />
                    <span className="hidden text-xs sm:inline">الرئيسية</span>
                  </Link>
                )}
                <button
                  type="button"
                  onClick={signOut}
                  title="خروج"
                  aria-label="خروج"
                  className="flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-border/60 bg-card/45 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                >
                  <LogOut className="size-3.5" />
                  <span className="hidden sm:inline">خروج</span>
                </button>
              </div>
            </div>

            {showSwitcher && (
              <div className="md:hidden">
                <Suspense
                  fallback={
                    <div className="h-[3.25rem] w-full animate-pulse rounded-2xl border border-primary/25 bg-card/60" />
                  }
                >
                  <MosqueSwitcherDropdown
                    mosques={allMosques}
                    value={resolvedMosqueId}
                    onChange={handleMosqueSwitch}
                  />
                </Suspense>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PWAInstallButton />
              {showBackToMosques && (
                <Link
                  to="/"
                  className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-muted-foreground hover:text-primary"
                >
                  <Home className="size-4" />
                  <span>كل المساجد</span>
                </Link>
              )}
            </div>
            <Link
              to="/auth"
              search={loginMosqueId ? { mosqueId: loginMosqueId } : {}}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-primary/35 bg-primary/10 px-3.5 py-1.5 font-medium text-primary transition-colors hover:bg-primary/20"
            >
              <LogIn className="size-4" /> دخول الإدارة
            </Link>
          </div>
        )}
      </div>

      <header className="relative mx-auto flex max-w-4xl flex-col items-center px-5 pt-4 text-center">
        <Link to="/" className="group flex flex-col items-center">
          {isAllMosquesSelected && !hideMosqueTitle && allMosques.length > 0 ? (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {allMosques.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-col items-center gap-1 transition-transform duration-300 group-hover:scale-[1.03]"
                >
                  <CompactMosqueLogo
                    src={m.logoUrl}
                    alt={m.name}
                    className={cn(
                      "rounded-2xl border-primary/40 shadow-[0_10px_28px_-12px_rgba(0,0,0,0.7)]",
                      compact ? "size-14 sm:size-16" : "size-16 sm:size-20",
                    )}
                  />
                </div>
              ))}
            </div>
          ) : (
            <AlGhufranLogo
              src={displayMosqueLogo || "/assets/aistudio/5810063434425504094_120_6cb7dc45.jpg"}
              alt={hideMosqueTitle ? "فرسان الفجر" : (displayMosqueName ?? "فرسان الفجر")}
              compact={compact}
              className="transition-transform duration-500 group-hover:scale-[1.03]"
            />
          )}
          <h1
            className={cn(
              // Generous line height + bottom padding: gradient-clipped text otherwise cuts off the letters' tails.
              "font-display text-gradient-gold leading-[1.6] pb-1",
              compact ? "mt-1.5 text-3xl" : "mt-3 text-4xl md:text-5xl",
            )}
          >
            {hideMosqueTitle ? "فرسان الفجر" : (displayMosqueName ?? "فرسان الفجر")}
          </h1>
          {!hideMosqueTitle && displayMosqueName && (
            <p className="-mt-1 text-xs font-medium text-muted-foreground">
              {isAllMosquesSelected
                ? `برنامج فرسان الفجر · ${allMosques.length} مساجد`
                : "برنامج فرسان الفجر"}
            </p>
          )}
        </Link>
        {nav.length > 1 && (
          <nav className="mt-5 hidden gap-1.5 rounded-full p-1.5 surface md:flex">
            {nav.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="flex items-center gap-2 rounded-full px-4 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
                activeProps={{
                  className: "!bg-gradient-gold !text-primary-foreground font-semibold shadow-gold",
                }}
              >
                <item.icon className="size-4" />
                {item.label}
              </Link>
            ))}
          </nav>
        )}
      </header>

      <main className="relative mx-auto mt-6 max-w-4xl px-4">{children}</main>

      {nav.length > 1 && (
        <nav
          className="fixed inset-x-3 bottom-3 z-40 grid gap-1 rounded-3xl p-1.5 surface md:hidden"
          style={{ gridTemplateColumns: `repeat(${nav.length}, minmax(0, 1fr))` }}
        >
          {nav.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="flex flex-col items-center gap-1 rounded-2xl py-2 text-[10px] text-muted-foreground transition-colors sm:text-[11px]"
              activeProps={{
                className: "!bg-gradient-gold !text-primary-foreground font-semibold",
              }}
            >
              <item.icon className="size-4 sm:size-5" />
              {item.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
