import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Building2, Lock, RefreshCw, Search, Trophy, WifiOff, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api-client";
import { normalizeName } from "@/lib/arabic";
import { fetchSignedInSessionUserLazy, publicMosqueResultsPublicQuery } from "@/lib/public-queries";
import {
  fetchPublicMosqueResultsViaRest,
  type PublicMosqueResultsPayload,
} from "@/lib/public-rest";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/mosque/$mosqueId")({
  head: () => ({
    meta: [
      { title: "نتائج حضور المسجد — فرسان الفجر" },
      { name: "description", content: "عدد أيام حضور كل طالب في المسجد ضمن برنامج فرسان الفجر." },
      { property: "og:type", content: "website" },
    ],
  }),
  loader: async ({ context, params }) => {
    const key = ["public-results", params.mosqueId] as const;
    const cached = context.queryClient.getQueryData<PublicMosqueResultsPayload>(key);
    if (cached) return { status: "ok" as const, data: cached };
    try {
      const data = await fetchPublicMosqueResultsViaRest(params.mosqueId, 5_000);
      context.queryClient.setQueryData(key, data);
      return { status: "ok" as const, data };
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return { status: "not_found" as const };
      }
      return { status: "error" as const };
    }
  },
  component: MosquePublicResultsPage,
});

function MosquePublicResultsPage() {
  const { mosqueId } = Route.useParams();
  const loaderState = Route.useLoaderData();
  const [authCheckReady, setAuthCheckReady] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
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

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    ...publicMosqueResultsPublicQuery(mosqueId),
    ...(loaderState.status === "ok"
      ? { initialData: loaderState.data, initialDataUpdatedAt: Date.now() }
      : {}),
    enabled: loaderState.status !== "not_found",
  });
  const authQuery = useQuery({
    queryKey: ["public-auth-check"],
    queryFn: fetchSignedInSessionUserLazy,
    enabled: authCheckReady,
    retry: false,
    staleTime: 60_000,
  });

  const sessionUser = authQuery.data ?? null;
  const isNotFound =
    loaderState.status === "not_found" || (error instanceof ApiError && error.status === 404);

  const normalizedQuery = normalizeName(searchQuery);
  const rankedRows = useMemo(
    () => (data?.rows ?? []).map((r, i) => ({ ...r, rank: i + 1 })),
    [data?.rows],
  );
  const filteredRows = useMemo(() => {
    if (!normalizedQuery) return rankedRows;
    return rankedRows.filter((r) => normalizeName(r.full_name).includes(normalizedQuery));
  }, [rankedRows, normalizedQuery]);

  return (
    <AppShell
      role={sessionUser?.role ?? null}
      userName={sessionUser?.name}
      isPrimaryAdmin={sessionUser?.isPrimaryAdmin ?? false}
      mosqueId={mosqueId}
      mosqueName={data?.mosque.name ?? null}
      mosqueLogoUrl={data?.mosque.logoUrl ?? null}
      loginMosqueId={mosqueId}
      showBackToMosques
    >
      {isNotFound ? (
        <section className="rounded-[2rem] p-8 text-center surface">
          <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-primary/35 bg-primary/10 text-primary">
            <Building2 className="size-8" />
          </div>
          <h2 className="font-display mt-4 text-2xl text-foreground">المسجد غير موجود</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            تأكد من اختيار المسجد الصحيح من الصفحة الرئيسية.
          </p>
          <Button asChild variant="gold" className="mt-5 rounded-xl">
            <Link to="/">
              <ArrowRight className="size-4" /> العودة إلى جميع المساجد
            </Link>
          </Button>
        </section>
      ) : isLoading ? (
        <div className="h-44 animate-pulse rounded-[2rem] surface" />
      ) : isError || !data ? (
        <section className="rounded-[2rem] p-8 text-center surface">
          <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-destructive/35 bg-destructive/10 text-destructive">
            <WifiOff className="size-8" />
          </div>
          <h2 className="font-display mt-4 text-2xl text-foreground">تعذّر تحميل بيانات المسجد</h2>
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
                <ArrowRight className="size-4" /> جميع المساجد
              </Link>
            </Button>
          </div>
        </section>
      ) : !data.open ? (
        <section className="overflow-hidden rounded-[2rem] border border-primary/25 bg-[#0b1222] text-center shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)]">
          <div className="px-6 py-10">
            <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-primary/35 bg-[#0e1629]/95 shadow-[0_12px_32px_rgba(0,0,0,0.6)]">
              <Lock className="size-7 text-primary" strokeWidth={1.9} />
            </div>
            <h2 className="font-display mt-5 text-3xl font-bold text-foreground sm:text-4xl">
              النتائج غير متاحة حالياً
            </h2>
            <p className="mx-auto mt-3 max-w-lg text-base leading-relaxed text-muted-foreground">
              {data.mosque.name} • تم إغلاق لوحة الشرف مؤقتاً من قِبل الإدارة وسيتم إتاحتها للجمهور
              والطلاب فور اعتماد النتائج.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button asChild variant="glass" className="rounded-xl">
                <Link to="/">
                  <ArrowRight className="size-4" /> جميع المساجد
                </Link>
              </Button>
              {!sessionUser && (
                <Button asChild variant="gold" className="rounded-xl">
                  <Link to="/auth" search={{ mosqueId }}>
                    دخول الإدارة
                  </Link>
                </Button>
              )}
            </div>
          </div>
        </section>
      ) : (
        <section className="rounded-[2rem] p-5 surface sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display flex items-center gap-2 text-2xl">
              <Trophy className="size-6 text-primary" /> نتائج الحضور — {data.mosque.name}
            </h2>
            <div className="flex items-center gap-2">
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary"
              >
                <ArrowRight className="size-3.5" /> كل المساجد
              </Link>
              {data.rows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSearchOpen((prev) => !prev)}
                  aria-label="بحث عن اسم طالب"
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
              )}
            </div>
          </div>

          {searchOpen && data.rows.length > 0 && (
            <div className="mt-4">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-primary" />
                <Input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث عن اسم الطالب..."
                  aria-label="ابحث عن اسم الطالب"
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
                  عدد النتائج المطابقة:{" "}
                  <span className="font-semibold text-primary">{filteredRows.length}</span> من{" "}
                  {rankedRows.length}
                </p>
              )}
            </div>
          )}

          {data.rows.length === 0 ? (
            <p className="mt-8 text-center text-muted-foreground">
              لا يوجد طلاب مسجلون في هذا المسجد بعد
            </p>
          ) : filteredRows.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-border bg-background/30 px-5 py-8 text-center">
              <p className="text-sm text-muted-foreground">
                لا يوجد طالب مطابق للبحث «{searchQuery.trim()}»
              </p>
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={() => setSearchQuery("")}
                className="mt-3 rounded-xl"
              >
                عرض جميع الطلاب
              </Button>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-border">
              {filteredRows.map((r) => (
                <li key={`${r.full_name}-${r.rank}`} className="flex items-center gap-3 py-3">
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
      )}
    </AppShell>
  );
}
