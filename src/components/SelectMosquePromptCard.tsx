import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { CompactMosqueLogo, MosqueLogosCluster } from "@/components/MosqueLogosCluster";
import { Button } from "@/components/ui/button";
import { publicMosquesPublicQuery } from "@/lib/public-queries";
import { setActiveMosqueId } from "@/lib/mosque-context";

export function SelectMosquePromptCard({
  title = "اختر مسجداً محدداً للمتابعة",
  description = "أنت حالياً على عرض «كل المساجد». اختر أحد المساجد أدناه لفتح هذه الصفحة الخاصة بالمسجد.",
}: {
  title?: string;
  description?: string;
}) {
  const { data: mosques = [] } = useQuery(publicMosquesPublicQuery());

  return (
    <section className="rounded-[2rem] border border-primary/25 p-6 text-center surface sm:p-8">
      <div className="mx-auto flex justify-center">
        <MosqueLogosCluster mosques={mosques} maxVisible={5} size="md" />
      </div>
      <h2 className="font-display mt-4 text-2xl text-foreground">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{description}</p>

      {mosques.length > 0 && (
        <div className="mx-auto mt-5 grid max-w-xl grid-cols-1 gap-2.5 sm:grid-cols-2">
          {mosques.map((mosque) => (
            <button
              key={mosque.id}
              type="button"
              onClick={() => setActiveMosqueId(mosque.id)}
              className="flex cursor-pointer items-center gap-3 rounded-2xl border border-primary/25 bg-background/40 p-3 text-right transition-all hover:border-primary/60 hover:bg-primary/10"
            >
              <CompactMosqueLogo
                src={mosque.logoUrl}
                alt={mosque.name}
                className="size-10 rounded-xl"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-foreground">{mosque.name}</p>
                <p className="text-[11px] text-muted-foreground">اضغط للانتقال إلى هذا المسجد</p>
              </div>
            </button>
          ))}
        </div>
      )}

      <Button asChild variant="glass" className="mt-5 rounded-xl">
        <Link to="/overview">
          <Building2 className="size-4 text-primary" /> لوحة جميع المساجد
        </Link>
      </Button>
    </section>
  );
}
