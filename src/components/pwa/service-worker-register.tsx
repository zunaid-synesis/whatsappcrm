"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Registers /sw.js in production so the app is installable, shows an
 *  offline page instead of the browser's error when the network drops,
 *  and can receive push notifications. */
export function ServiceWorkerRegister() {
  const router = useRouter();

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => {
      console.warn("[pwa] service worker registration failed:", err);
    });

    // A notification click on a window that can't be navigated directly.
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; url?: string } | null;
      if (data?.type !== "open-url" || typeof data.url !== "string") return;
      const url = new URL(data.url, window.location.origin);
      if (url.origin === window.location.origin) router.push(url.pathname + url.search);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);

    // The app-icon badge counts messages since you last looked.
    const clearBadge = () => {
      if (document.visibilityState !== "visible") return;
      const nav = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
      nav.clearAppBadge?.().catch(() => {});
    };
    clearBadge();
    document.addEventListener("visibilitychange", clearBadge);

    return () => {
      navigator.serviceWorker.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", clearBadge);
    };
  }, [router]);
  return null;
}
