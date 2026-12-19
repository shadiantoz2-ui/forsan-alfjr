import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ArrowLeft, Building2, Check, ChevronDown, Globe, Loader2, Lock } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CompactMosqueLogo, MosqueLogosCluster } from "@/components/MosqueLogosCluster";
import { localDateKey } from "@/lib/arabic";
import { platformOverviewQuery } from "@/lib/data";
import { ALL_MOSQUES_ID, isAllMosquesId } from "@/lib/mosque-context";
import type { PublicMosqueSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function MosqueSwitcherDropdown({
  mosques,
  value,
  onChange,
}: {
  mosques: ReadonlyArray<PublicMosqueSummary>;
  value: string | null;
  onChange: (nextId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const isAllSelected = isAllMosquesId(value);
  const today = localDateKey();

  const overviewQuery = useQuery({
    ...platformOverviewQuery(today),
    enabled: open || isAllSelected,
  });

  const selectedMosque = useMemo(
    () => (isAllSelected ? null : (mosques.find((m) => m.id === value) ?? null)),
    [isAllSelected, mosques, value],
  );

  const overviewByMosqueId = useMemo(() => {
    const map = new Map<
      string,
      { studentsCount: number; attendanceCountOnDate: number; resultsPublic: boolean }
    >();
    for (const item of overviewQuery.data?.mosques ?? []) {
      map.set(item.mosque.id, {
        studentsCount: item.studentsCount,
        attendanceCountOnDate: item.attendanceCountOnDate,
        resultsPublic: item.mosque.resultsPublic,
      });
    }
    return map;
  }, [overviewQuery.data?.mosques]);

  const totals = overviewQuery.data?.totals;
  const selectedStats = selectedMosque ? overviewByMosqueId.get(selectedMosque.id) : null;

  const handleSelect = (nextId: string) => {
    setOpen(false);
    if (nextId === value) return;
    onChange(nextId);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="اختيار المسجد النشط"
          aria-expanded={open}
          className={cn(
            "group flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-2xl border px-3 py-2 text-right transition-all duration-200",
            "border-primary/35 bg-card/75 shadow-[0_8px_24px_-14px_rgba(0,0,0,0.75)] backdrop-blur-md",
            "hover:border-primary/60 hover:bg-card/95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
            open && "border-primary/70 bg-card/95 shadow-gold",
            "sm:w-auto sm:min-w-[14.5rem] sm:max-w-[19rem]",
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {isAllSelected ? (
              <MosqueLogosCluster mosques={mosques} maxVisible={3} size="xs" />
            ) : selectedMosque ? (
              <CompactMosqueLogo
                src={selectedMosque.logoUrl}
                alt={selectedMosque.name}
                className="size-8 rounded-xl"
              />
            ) : (
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/15 text-primary">
                <Building2 className="size-4" />
              </span>
            )}
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-foreground">
                  {isAllSelected ? "كل المساجد" : (selectedMosque?.name ?? "اختر مسجداً")}
                </span>
                {isAllSelected && (
                  <span className="shrink-0 rounded-full bg-primary/20 px-1.5 py-0.5 text-[10px] font-bold text-primary tabular-nums">
                    {mosques.length}
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground tabular-nums">
                {isAllSelected ? (
                  totals ? (
                    <>
                      الطلاب:{" "}
                      <span className="font-semibold text-foreground">{totals.studentsCount}</span>
                      {" · "}
                      الحضور اليوم:{" "}
                      <span className="font-semibold text-primary">
                        {totals.attendanceOnDateCount}
                      </span>
                    </>
                  ) : (
                    `عرض موحّد لـ ${mosques.length} مساجد`
                  )
                ) : selectedStats ? (
                  <>
                    الطلاب:{" "}
                    <span className="font-semibold text-foreground">
                      {selectedStats.studentsCount}
                    </span>
                    {" · "}
                    اليوم:{" "}
                    <span className="font-semibold text-primary">
                      {selectedStats.attendanceCountOnDate}
                    </span>
                  </>
                ) : selectedMosque ? (
                  selectedMosque.resultsPublic ? (
                    "النتائج مفتوحة للعامة · اضغط للتبديل"
                  ) : (
                    "النتائج مغلقة · اضغط للتبديل"
                  )
                ) : (
                  "اضغط لاختيار المسجد"
                )}
              </p>
            </div>
          </div>
          <span
            className={cn(
              "inline-flex size-7 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-background/40 text-muted-foreground transition-all",
              "group-hover:border-primary/40 group-hover:text-primary",
              open && "border-primary/45 bg-primary/15 text-primary",
            )}
          >
            <ChevronDown
              className={cn("size-4 transition-transform duration-200", open && "rotate-180")}
            />
          </span>
        </button>
      </PopoverTrigger>

      <PopoverContent
        dir="rtl"
        align="start"
        sideOffset={8}
        className="w-[min(calc(100vw-2rem),22.5rem)] rounded-[1.5rem] border border-primary/35 bg-[#0c1a30]/95 p-2 shadow-[0_28px_64px_-16px_rgba(0,0,0,0.88)] backdrop-blur-xl"
      >
        <div className="flex items-center justify-between px-2.5 pt-1.5 pb-2">
          <span className="text-xs font-semibold text-primary">اختيار نطاق المساجد</span>
          {overviewQuery.isFetching && (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
          )}
        </div>

        {/* All Mosques Option */}
        <button
          type="button"
          onClick={() => handleSelect(ALL_MOSQUES_ID)}
          className={cn(
            "flex w-full cursor-pointer flex-col gap-2.5 rounded-2xl border p-3 text-right transition-all",
            isAllSelected
              ? "border-primary/55 bg-gradient-to-l from-primary/20 via-primary/10 to-transparent shadow-[0_6px_18px_-10px_rgba(245,184,65,0.45)]"
              : "border-primary/20 bg-background/35 hover:border-primary/45 hover:bg-primary/10",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <MosqueLogosCluster mosques={mosques} maxVisible={4} size="xs" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-bold text-foreground">كل المساجد</span>
                  <span className="rounded-full border border-primary/35 bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary tabular-nums">
                    {mosques.length} مساجد
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  عرض موحّد لجميع المساجد مع شعاراتها
                </p>
              </div>
            </div>
            <span
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full border transition-colors",
                isAllSelected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border/80 bg-background/40 text-transparent",
              )}
            >
              <Check className="size-3.5 stroke-[2.5]" />
            </span>
          </div>
        </button>

        <div className="my-2 h-px bg-gradient-to-l from-transparent via-border to-transparent" />

        {/* Individual Mosques List */}
        <ul className="max-h-64 space-y-1 overflow-y-auto overscroll-contain pe-0.5">
          {mosques.map((mosque) => {
            const active = !isAllSelected && mosque.id === value;
            const stats = overviewByMosqueId.get(mosque.id);
            const isPublic = stats ? stats.resultsPublic : mosque.resultsPublic;
            return (
              <li key={mosque.id}>
                <button
                  type="button"
                  onClick={() => handleSelect(mosque.id)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-2.5 py-2 text-right transition-all",
                    active
                      ? "border-primary/50 bg-primary/15 text-foreground"
                      : "border-transparent bg-transparent text-foreground hover:border-border/70 hover:bg-background/45",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <CompactMosqueLogo
                      src={mosque.logoUrl}
                      alt={mosque.name}
                      className="size-9 rounded-xl"
                    />
                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {mosque.name}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1",
                            isPublic ? "text-emerald-400" : "text-muted-foreground",
                          )}
                        >
                          {isPublic ? <Globe className="size-3" /> : <Lock className="size-3" />}
                          {isPublic ? "مفتوحة" : "مغلقة"}
                        </span>
                        {stats && (
                          <>
                            <span>
                              الطلاب:{" "}
                              <strong className="font-semibold text-foreground">
                                {stats.studentsCount}
                              </strong>
                            </span>
                            <span>
                              اليوم:{" "}
                              <strong className="font-semibold text-primary">
                                {stats.attendanceCountOnDate}
                              </strong>
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <span
                    className={cn(
                      "grid size-5 shrink-0 place-items-center rounded-full border transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border/60 bg-transparent text-transparent",
                    )}
                  >
                    <Check className="size-3 stroke-[2.75]" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="mt-2 border-t border-border/70 pt-2">
          <Link
            to="/overview"
            onClick={() => setOpen(false)}
            className="flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
          >
            <span className="flex items-center gap-2">
              <Building2 className="size-4 text-primary" />
              إدارة جميع المساجد والإحصاءات
            </span>
            <ArrowLeft className="size-3.5" />
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
