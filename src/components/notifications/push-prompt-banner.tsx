"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { BellRing, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { PushSetupError, enablePush, getCurrentSubscription, getPushSupport } from "@/lib/push/client";

const DISMISS_KEY = "wacrm:push-banner-dismissed";

/**
 * One-time offer in the inbox to turn on push notifications for this
 * device. Shows only when the browser can do push, the server is set
 * up, this device isn't on yet and the person hasn't said "Not now".
 */
export function PushPromptBanner() {
  const t = useTranslations("PushSettings");
  const pathname = usePathname();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const onInbox = pathname.startsWith("/inbox");

  useEffect(() => {
    if (!onInbox) return;
    let cancelled = false;
    (async () => {
      try {
        if (localStorage.getItem(DISMISS_KEY) === "1") return;
        if (getPushSupport() !== "supported") return;
        if (Notification.permission === "denied") return;
        if (await getCurrentSubscription()) return;
        const res = await fetch("/api/push/subscribe");
        if (!res.ok) return;
        const { configured } = (await res.json()) as { configured: boolean };
        if (configured && !cancelled) setShow(true);
      } catch {
        // Not worth bothering anyone about.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onInbox]);

  if (!show || !onInbox) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {}
    setShow(false);
  };

  const turnOn = async () => {
    setBusy(true);
    try {
      await enablePush();
      toast.success(t("enabledToast"));
      dismiss();
    } catch (err) {
      const code = err instanceof PushSetupError ? err.code : "server";
      if (code === "denied") {
        toast.error(t("deniedToast"), { description: t("deniedHint") });
        dismiss();
      } else {
        toast.error(t("failedToast"), { description: (err as Error).message });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-50 mb-[env(safe-area-inset-bottom)] flex items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4 sm:max-w-sm"
    >
      <BellRing className="size-5 shrink-0 text-primary" />
      <p className="min-w-0 flex-1 text-sm text-foreground">{t("bannerText")}</p>
      <Button size="sm" onClick={() => void turnOn()} disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {t("bannerAction")}
      </Button>
      <Button variant="ghost" size="icon" aria-label={t("bannerDismiss")} onClick={dismiss}>
        <X className="size-4" />
      </Button>
    </div>
  );
}
