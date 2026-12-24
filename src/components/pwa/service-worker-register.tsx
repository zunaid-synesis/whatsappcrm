"use client";

import { useEffect } from "react";

/** Registers /sw.js in production so the app is installable and shows an
 *  offline page instead of the browser's error when the network drops. */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => {
      console.warn("[pwa] service worker registration failed:", err);
    });
  }, []);
  return null;
}
