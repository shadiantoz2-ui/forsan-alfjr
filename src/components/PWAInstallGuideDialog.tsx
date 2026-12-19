import { Download, Share, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export default function PWAInstallGuideDialog({
  open,
  onOpenChange,
  isIOS,
  isInstallable,
  install,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isIOS: boolean;
  isInstallable: boolean;
  install: () => Promise<"accepted" | "dismissed" | "unavailable">;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="rounded-[2rem] border-border surface sm:max-w-md">
        <DialogHeader className="pe-8 text-right sm:text-right">
          <div className="flex items-center gap-3">
            <img
              src="/pwa-192x192.png?pwa=3"
              alt="أيقونة تطبيق فرسان الفجر"
              className="size-12 shrink-0 rounded-2xl border border-primary/35 object-cover shadow-sm"
            />
            <div className="space-y-1">
              <DialogTitle className="font-display flex items-center gap-2 text-2xl text-gradient-gold">
                <Smartphone className="size-5 text-primary" /> تثبيت تطبيق فرسان الفجر
              </DialogTitle>
              <DialogDescription>
                يمكنك تثبيت الموقع على جهازك للوصول السريع مثل التطبيقات الأصلية
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {isIOS ? (
          <ol className="space-y-2.5 rounded-2xl border border-border bg-background/40 p-4 text-sm text-foreground">
            <li className="flex items-start gap-2">
              <span className="font-bold text-primary">1.</span>
              <span>
                اضغط على زر المشاركة{" "}
                <Share className="mx-0.5 inline size-4 align-text-bottom text-primary" /> في شريط
                متصفح Safari.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-bold text-primary">2.</span>
              <span>مرّر للأسفل واختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-bold text-primary">3.</span>
              <span>اضغط «إضافة» في الزاوية العلوية ليظهر التطبيق على شاشتك.</span>
            </li>
          </ol>
        ) : (
          <ol className="space-y-2.5 rounded-2xl border border-border bg-background/40 p-4 text-sm text-foreground">
            <li className="flex items-start gap-2">
              <span className="font-bold text-primary">1.</span>
              <span>
                افتح قائمة المتصفح (⋮ في الجوال أو أيقونة التثبيت في شريط العنوان على الكمبيوتر).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-bold text-primary">2.</span>
              <span>اختر «تثبيت التطبيق» (Install App) أو «إضافة إلى الشاشة الرئيسية».</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-bold text-primary">3.</span>
              <span>
                إذا كنت تفتح الموقع داخل نافذة معاينة، افتحه في تبويب متصفح مستقل ليظهر خيار التثبيت
                المباشر.
              </span>
            </li>
          </ol>
        )}

        <DialogFooter className="gap-2 sm:justify-start">
          {isInstallable && (
            <Button
              type="button"
              variant="gold"
              onClick={async () => {
                const outcome = await install();
                if (outcome === "accepted") {
                  onOpenChange(false);
                  toast.success("تم تثبيت التطبيق بنجاح");
                }
              }}
            >
              <Download className="size-4" /> تثبيت الآن
            </Button>
          )}
          <Button type="button" variant="glass" onClick={() => onOpenChange(false)}>
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
