import { lazy, Suspense, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { usePWAInstall } from "@/hooks/usePWAInstall";
import { cn } from "@/lib/utils";

const PWAInstallGuideDialog = lazy(() => import("./PWAInstallGuideDialog"));

export function PWAInstallButton({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      try {
        const result = await install();
        if (result === "accepted") {
          toast.success("تم تثبيت التطبيق بنجاح");
          return;
        }
        if (result === "dismissed") {
          return;
        }
      } catch {
        // Fall through to manual guide dialog if native prompt throws
      }
    }
    setGuideOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label="تثبيت الموقع كتطبيق"
        className={cn(
          "inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-primary/35 bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/25 whitespace-nowrap shrink-0",
          className,
        )}
      >
        <Download className="size-3.5 shrink-0" />
        <span className={compact ? "hidden sm:inline" : ""}>تثبيت التطبيق</span>
        {compact && <span className="sm:hidden">تثبيت</span>}
      </button>

      {guideOpen && (
        <Suspense fallback={null}>
          <PWAInstallGuideDialog
            open={guideOpen}
            onOpenChange={setGuideOpen}
            isIOS={isIOS}
            isInstallable={isInstallable}
            install={install}
          />
        </Suspense>
      )}
    </>
  );
}
