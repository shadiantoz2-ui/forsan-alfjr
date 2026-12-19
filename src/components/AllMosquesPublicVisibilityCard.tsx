import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Eye, EyeOff, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { setAllMosquesResultsPublic } from "@/lib/data";
import { cn } from "@/lib/utils";

export function AllMosquesPublicVisibilityCard({
  mosques,
  className,
}: {
  mosques: ReadonlyArray<{ id: string; resultsPublic: boolean }>;
  className?: string;
}) {
  const qc = useQueryClient();
  const [toggling, setToggling] = useState(false);

  const totalCount = mosques.length;
  const openCount = mosques.filter((m) => m.resultsPublic).length;
  const allOpen = totalCount > 0 && openCount === totalCount;
  const someOpen = openCount > 0 && openCount < totalCount;

  const handleToggleAll = async (nextOpen: boolean) => {
    if (totalCount === 0 || toggling) return;
    setToggling(true);
    try {
      const res = await setAllMosquesResultsPublic(nextOpen);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["mosques"] }),
        qc.invalidateQueries({ queryKey: ["settings"] }),
        qc.invalidateQueries({ queryKey: ["public-results"] }),
        qc.invalidateQueries({ queryKey: ["platform-overview"] }),
      ]);
      if (res.failedCount > 0) {
        toast.warning(
          `تم تحديث ${res.updatedCount} مسجد وتعذّر تحديث ${res.failedCount} مسجد. حاول مجدداً.`,
        );
      } else {
        toast.success(
          nextOpen
            ? "تم تفعيل ظهور النتائج العامة لجميع المساجد"
            : "تم إغلاق عرض النتائج العامة لجميع المساجد",
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تحديث حالة ظهور النتائج");
    } finally {
      setToggling(false);
    }
  };

  return (
    <section
      className={cn(
        "rounded-[2rem] border p-5 surface transition-colors sm:p-6",
        allOpen ? "border-success/40" : someOpen ? "border-primary/45" : "border-primary/25",
        className,
      )}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div
            className={cn(
              "grid size-12 shrink-0 place-items-center rounded-2xl border",
              openCount > 0
                ? "border-success/40 bg-success/15 text-success"
                : "border-primary/30 bg-primary/10 text-primary",
            )}
          >
            {openCount > 0 ? <Eye className="size-6" /> : <EyeOff className="size-6" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl text-foreground">
                إظهار نتائج جميع المساجد للعامة
              </h2>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-0.5 text-xs font-semibold tabular-nums",
                  allOpen
                    ? "bg-success/15 text-success"
                    : someOpen
                      ? "bg-primary/20 text-primary"
                      : "bg-primary/15 text-primary",
                )}
              >
                <span
                  className={cn("size-2 rounded-full", allOpen ? "bg-success" : "bg-primary")}
                />
                {totalCount === 0
                  ? "لا توجد مساجد"
                  : allOpen
                    ? `مفتوحة للكل (${openCount}/${totalCount})`
                    : someOpen
                      ? `مفتوحة جزئياً (${openCount}/${totalCount})`
                      : "مغلقة لجميع المساجد"}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {allOpen
                ? "زر نتائج جميع المساجد فعّال وتظهر نتائج كل المساجد للزوار والطلاب"
                : "تحكّم بفتح أو إغلاق زر عرض النتائج العامة لجميع المساجد بضغطة واحدة"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-end sm:self-center">
          <Switch
            checked={allOpen}
            disabled={totalCount === 0 || toggling}
            onCheckedChange={(checked) => void handleToggleAll(checked)}
            aria-label="إظهار نتائج جميع المساجد للعامة"
          />
          <Button
            type="button"
            variant={allOpen ? "glass" : "gold"}
            size="lg"
            disabled={totalCount === 0 || toggling}
            onClick={() => void handleToggleAll(!allOpen)}
            className={cn(
              "min-w-[11.5rem] rounded-xl font-semibold",
              allOpen && "border-destructive/40 text-destructive hover:bg-destructive/15",
            )}
          >
            {toggling ? (
              <Loader2 className="size-4 animate-spin" />
            ) : allOpen ? (
              <EyeOff className="size-4" />
            ) : (
              <Eye className="size-4" />
            )}
            {allOpen ? "إغلاق الكل للعامة" : "تفعيل الظهور للكل"}
          </Button>
        </div>
      </div>
      <div className="mt-4 flex justify-end border-t border-border/60 pt-3">
        <Link
          to="/mosque/all"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary"
        >
          <ExternalLink className="size-3.5" /> معاينة صفحة نتائج جميع المساجد للعامة
        </Link>
      </div>
    </section>
  );
}
