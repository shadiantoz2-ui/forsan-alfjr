import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Lock, RefreshCw, Search, Trophy, WifiOff, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { CompactMosqueLogo, MosqueLogosCluster } from "@/components/MosqueLogosCluster";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizeName } from "@/lib/arabic";
import {
  fetchSignedInSessionUserLazy,
  publicAllMosquesResultsPublicQuery,
} from "@/lib/public-queries";
import {
  fetchAllPublicMosquesResultsViaRest,
  type PublicMosqueResultsPayload,
} from "@/lib/public-rest";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/mosque/all")({
  head: () => ({
    meta: [
      { title: "نتائج حضور جميع المساجد — فرسان الفجر" },
      {
        name: "description",
        content: "عرض والبحث في نتائج حضور طلاب جميع المساجد المشاركة في برنامج فرسان الفجر.",
      },
      { property: "og:type", content: "website" },
    ],
  }),
  loader: async ({ context }) => {
    const key = ["public-results", "__all__"] as const;
    const cached = context.queryClient.getQueryData<PublicMosqueResultsPayload[]>(key);
    if (cached) return { status: "ok" as const, data: cached };
    try {
      const data = await fetchAllPublicMosquesResultsViaRest(6_000);
      context.queryClient.setQueryData(key, data);
      return { status: "ok" as const, data };
    } catch {
      return { status: "error" as const };
    }
  },
  component: AllMosquesPublicResultsPage,
});

function AllMosquesPublicResultsPage() {
  const loaderState = Route.useLoaderData();
  const [authCheckReady, setAuthCheckReady] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMosqueFilter, setSelectedMosqueFilter] = useState<string>("__all__");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setAuthCheckReady(true), 600);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      const id = window.requestAnimationFrame(() => searchInputRef.current?.focus());
      return () => window.cancelAnimationFrame(id);
    }
  }, [searchOpen]);

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    ...publicAllMosquesResultsPublicQuery(),
    ...(loaderState.status === "ok"
      ? { initialData: loaderState.data, initialDataUpdatedAt: Date.now() }
      : {}),
  });

  const authQuery = useQuery({
    queryKey: ["public-auth-check"],
    queryFn: fetchSignedInSessionUserLazy,
    enabled: authCheckReady,
    retry: false,
    staleTime: 60_000,
  });

  const sessionUser = authQuery.data ?? null;
  const allPayloads = useMemo(() => data ?? [], [data]);
  const openMosques = useMemo(() => allPayloads.filter((p) => p.open), [allPayloads]);
  const closedMosques = useMemo(() => allPayloads.filter((p) => !p.open), [allPayloads]);

  const normalizedQuery = normalizeName(searchQuery);

  const visibleSections = useMemo(() => {
    const base =
      selectedMosqueFilter === "__all__"
        ? openMosques
        : openMosques.filter((p) => p.mosque.id === selectedMosqueFilter);

    return base
      .map((entry) => {
        const ranked = entry.rows.map((r, i) => ({ ...r, rank: i + 1 }));
        const matched = normalizedQuery
          ? ranked.filter((r) => normalizeName(r.full_name).includes(normalizedQuery))
          : ranked;
        return {
          mosque: entry.mosque,
          totalRows: ranked.length,
          rows: matched,
        };
      })
      .filter((sec) => !normalizedQuery || sec.rows.length > 0);
  }, [openMosques, selectedMosqueFilter, normalizedQuery]);

  const totalMatches = useMemo(
    () => visibleSections.reduce((sum, sec) => sum + sec.rows.length, 0),
    [visibleSections],
  );

  return (
    <AppShell
      role={sessionUser?.role ?? null}
      userName={sessionUser?.name}
      isPrimaryAdmin={sessionUser?.isPrimaryAdmin ?? false}
      mosqueId={sessionUser?.mosqueId ?? null}
      mosqueName={null}
      mosqueLogoUrl={null}
      showBackToMosques
      hideWorkspaceSwitcher
    >
      {isLoading ? (
        <div className="space-y-4">
          <div className="h-28 animate-pulse rounded-[2rem] surface" />
          <div className="h-44 animate-pulse rounded-[2rem] surface" />
        </div>
      ) : isError ? (
        <section className="rounded-[2rem] p-8 text-center surface">
          <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-destructive/35 bg-destructive/10 text-destructive">
            <WifiOff className="size-8" />
          </div>
          <h2 className="font-display mt-4 text-2xl text-foreground">تعذّر تحميل نتائج المساجد</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            يبدو أن الاتصال بطيء أو منقطع مؤقتاً. اضغط لإعادة المحاولة.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <Button
              type="button"
              variant="gold"
              disabled={isFetching}
              onClick={() => void refetch()}
              className="rounded-xl"
            >
              <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} /> إعادة المحاولة
            </Button>
            <Button asChild variant="glass" className="rounded-xl">
              <Link to="/">
                <ArrowRight className="size-4" /> الصفحة الرئيسية
              </Link>
            </Button>
          </div>
        </section>
      ) : openMosques.length === 0 ? (
        <section className="overflow-hidden rounded-[2rem] border border-primary/25 bg-[#0b1222] text-center shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)]">
          <div className="px-6 py-10">
            <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-primary/35 bg-[#0e1629]/95 shadow-[0_12px_32px_rgba(0,0,0,0.6)]">
              <Lock className="size-7 text-primary" strokeWidth={1.9} />
            </div>
            <h2 className="font-display mt-5 text-3xl font-bold text-foreground sm:text-4xl">
              النتائج العامة مغلقة حالياً
            </h2>
            <p className="mx-auto mt-3 max-w-lg text-base leading-relaxed text-muted-foreground">
              لم يتم فتح لوحة النتائج العامة لأي مسجد في الوقت الحالي. ستظهر نتائج المساجد هنا فور
              تفعيلها من الإدارة.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button asChild variant="glass" className="rounded-xl">
                <Link to="/">
                  <ArrowRight className="size-4" /> العودة للمساجد
                </Link>
              </Button>
              {!sessionUser && (
                <Button asChild variant="gold" className="rounded-xl">
                  <Link to="/auth">دخول الإدارة</Link>
                </Button>
              )}
            </div>
          </div>
        </section>
      ) : (
        <div className="space-y-5">
          {/* Header & Search Control */}
          <section className="rounded-[2rem] border border-primary/25 p-5 surface sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <MosqueLogosCluster
                  mosques={openMosques.map((p) => p.mosque)}
                  maxVisible={4}
                  size="sm"
                />
                <div className="min-w-0">
                  <h2 className="font-display flex items-center gap-2 text-2xl text-foreground">
                    <Trophy className="size-6 shrink-0 text-primary" /> نتائج جميع المساجد
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    عرض {openMosques.length} من {allPayloads.length} مسجد متاح للعامة
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSearchOpen((prev) => !prev)}
                  aria-label="بحث عن اسم طالب في جميع المساجد"
                  aria-expanded={searchOpen}
                  title="بحث عن اسم طالب"
                  className={cn(
                    "relative inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
                    searchOpen || normalizedQuery
                      ? "border-primary/70 bg-primary/20 text-primary shadow-gold"
                      : "border-primary/35 bg-background/45 text-foreground hover:border-primary/60 hover:text-primary",
                  )}
                >
                  <Search className="size-4.5" />
                  {normalizedQuery && (
                    <span className="absolute -top-0.5 -left-0.5 size-2.5 rounded-full border border-background bg-primary" />
                  )}
                </button>
                <Link
                  to="/"
                  className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary"
                >
                  <ArrowRight className="size-3.5" /> الرئيسية
                </Link>
              </div>
            </div>

            {searchOpen && (
              <div className="mt-4">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-primary" />
                  <Input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ابحث عن اسم طالب في جميع المساجد..."
                    aria-label="ابحث عن اسم طالب في جميع المساجد"
                    className="h-12 rounded-2xl border-primary/35 bg-background/50 pr-10 pl-10 text-base focus-visible:border-primary [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        searchInputRef.current?.focus();
                      }}
                      aria-label="مسح البحث"
                      className="absolute top-1/2 left-3 -translate-y-1/2 cursor-pointer rounded-md p-1 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-4" />
                    </button>
                  )}
                </div>
                {normalizedQuery && (
                  <p className="mt-2 text-xs text-muted-foreground tabular-nums">
                    إجمالي المطابقات:{" "}
                    <span className="font-semibold text-primary">{totalMatches}</span> في{" "}
                    {visibleSections.length} مسجد
                  </p>
                )}
              </div>
            )}

            {openMosques.length > 1 && (
              <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedMosqueFilter("__all__")}
                  className={cn(
                    "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all",
                    selectedMosqueFilter === "__all__"
                      ? "border-primary/70 bg-primary/20 text-primary shadow-gold"
                      : "border-border bg-background/40 text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  )}
                >
                  جميع المساجد ({openMosques.length})
                </button>
                {openMosques.map((entry) => {
                  const active = selectedMosqueFilter === entry.mosque.id;
                  return (
                    <button
                      key={entry.mosque.id}
                      type="button"
                      onClick={() => setSelectedMosqueFilter(entry.mosque.id)}
                      className={cn(
                        "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium transition-all",
                        active
                          ? "border-primary/70 bg-primary/20 text-primary shadow-gold"
                          : "border-border bg-background/40 text-muted-foreground hover:border-primary/40 hover:text-foreground",
                      )}
                    >
                      <CompactMosqueLogo
                        src={entry.mosque.logoUrl}
                        alt={entry.mosque.name}
                        className="size-5 rounded-full"
                      />
                      <span>{entry.mosque.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Per-Mosque Result Cards */}
          {visibleSections.length === 0 ? (
            <section className="rounded-[2rem] border border-border p-8 text-center surface">
              <p className="text-base text-muted-foreground">
                لا يوجد طالب مطابق للبحث «{searchQuery.trim()}»
              </p>
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedMosqueFilter("__all__");
                }}
                className="mt-3 rounded-xl"
              >
                عرض جميع النتائج
              </Button>
            </section>
          ) : (
            visibleSections.map((sec) => (
              <section
                key={sec.mosque.id}
                className="rounded-[2rem] border border-primary/20 p-5 surface sm:p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <CompactMosqueLogo
                      src={sec.mosque.logoUrl}
                      alt={sec.mosque.name}
                      className="size-10 rounded-xl"
                    />
                    <div className="min-w-0">
                      <h3 className="font-display truncate text-xl font-bold text-foreground">
                        {sec.mosque.name}
                      </h3>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {normalizedQuery
                          ? `مطابقة ${sec.rows.length} من ${sec.totalRows} طالب`
                          : `${sec.totalRows} طالب`}
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/mosque/$mosqueId"
                    params={{ mosqueId: sec.mosque.id }}
                    className="inline-flex items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
                  >
                    <span>صفحة المسجد</span>
                    <ArrowLeft className="size-3.5" />
                  </Link>
                </div>

                {sec.rows.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    لا يوجد طلاب مسجلون في هذا المسجد بعد
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-border/80">
                    {sec.rows.map((r) => (
                      <li
                        key={`${sec.mosque.id}-${r.full_name}-${r.rank}`}
                        className="flex items-center gap-3 py-3"
                      >
                        <span className="w-8 text-center text-sm text-muted-foreground tabular-nums">
                          {r.rank}
                        </span>
                        <span className="flex-1 font-medium">{r.full_name}</span>
                        <span className="text-sm font-bold text-primary tabular-nums">
                          {Number(r.days)} يوم
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))
          )}

          {closedMosques.length > 0 && selectedMosqueFilter === "__all__" && !normalizedQuery && (
            <section className="rounded-2xl border border-border/70 bg-background/35 px-4 py-3 text-center text-xs text-muted-foreground">
              <Lock className="me-1 inline size-3.5 text-muted-foreground" />
              النتائج مغلقة حالياً في:{" "}
              <span className="font-medium text-foreground/80">
                {closedMosques.map((c) => c.mosque.name).join("، ")}
              </span>
            </section>
          )}
        </div>
      )}
    </AppShell>
  );
}
