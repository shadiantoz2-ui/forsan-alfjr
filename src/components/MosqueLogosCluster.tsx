import { Building2 } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

const FALLBACK_LOGO = "/assets/aistudio/5810063434425504094_120_6cb7dc45.jpg";

export function CompactMosqueLogo({
  src,
  alt,
  className,
}: {
  src?: string | null;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const cleanSrc = src?.trim() || FALLBACK_LOGO;

  if (failed || !cleanSrc) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-card text-primary",
          className,
        )}
        aria-label={alt}
      >
        <Building2 className="size-[55%]" />
      </span>
    );
  }

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-primary/30 bg-white/95 shadow-sm",
        className,
      )}
    >
      <img
        src={cleanSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        draggable={false}
        decoding="async"
        onError={() => setFailed(true)}
        className="size-full object-contain p-[8%]"
      />
    </span>
  );
}

export function MosqueLogosCluster({
  mosques,
  maxVisible = 4,
  size = "sm",
  className,
}: {
  mosques: ReadonlyArray<{ id: string; name: string; logoUrl?: string | null }>;
  maxVisible?: number;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  if (mosques.length === 0) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-primary/15 text-primary",
          size === "xs" ? "size-6" : size === "sm" ? "size-8" : "size-11",
          className,
        )}
      >
        <Building2 className="size-1/2" />
      </span>
    );
  }

  const visible = mosques.slice(0, maxVisible);
  const overflow = mosques.length - visible.length;
  const tileClass =
    size === "xs"
      ? "size-6 rounded-full"
      : size === "sm"
        ? "size-7 rounded-full"
        : "size-11 rounded-2xl";
  const overlapClass = size === "xs" ? "-space-x-2" : size === "sm" ? "-space-x-2.5" : "-space-x-3";

  return (
    <div
      dir="ltr"
      className={cn("inline-flex shrink-0 items-center", overlapClass, className)}
      aria-label={`شعارات ${mosques.length} مساجد`}
    >
      {visible.map((mosque, idx) => (
        <CompactMosqueLogo
          key={mosque.id}
          src={mosque.logoUrl}
          alt={mosque.name}
          className={cn(
            tileClass,
            "ring-2 ring-background/95 transition-transform",
            idx === 0 && "z-10",
            idx === 1 && "z-20",
            idx === 2 && "z-30",
            idx >= 3 && "z-40",
          )}
        />
      ))}
      {overflow > 0 && (
        <span
          className={cn(
            "relative z-50 inline-flex shrink-0 items-center justify-center border border-primary/50 bg-card text-[10px] font-bold text-primary ring-2 ring-background/95 tabular-nums",
            tileClass,
          )}
        >
          +{overflow}
        </span>
      )}
    </div>
  );
}
