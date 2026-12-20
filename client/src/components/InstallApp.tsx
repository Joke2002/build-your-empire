import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button, toast } from "./ui";
import { useT } from "../i18n";

interface PromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferred: PromptEvent | null = null;
if (typeof window !== "undefined") window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as PromptEvent; });

/** "Install as an app" — Android/desktop Chrome get the real prompt; iPhone gets instructions. */
export function InstallAppButton({ className }: { className?: string }) {
  const { t } = useT();
  const [, force] = useState(0);
  useEffect(() => { const h = () => force((x) => x + 1); window.addEventListener("beforeinstallprompt", h); return () => window.removeEventListener("beforeinstallprompt", h); }, []);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone;
  if (standalone) return null;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return (
    <Button variant="secondary" className={className} data-testid="install-app" onClick={async () => {
      if (deferred) { await deferred.prompt(); deferred = null; force((x) => x + 1); return; }
      toast(ios ? t("installIos") : t("installOther"), "info");
    }}><Download className="size-4" /> {t("installApp")}</Button>
  );
}
