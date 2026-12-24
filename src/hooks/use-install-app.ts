"use client";

import { useCallback, useEffect, useState } from "react";

/** Chrome / Edge / Android's deferred install prompt. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type InstallPlatform = "prompt" | "ios" | "manual" | "installed";

/** iPhone / iPad Safari (iPadOS reports itself as a Mac with touch). */
export function isIosDevice(ua: string, maxTouchPoints: number): boolean {
  return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && maxTouchPoints > 1);
}

/**
 * How this browser can install the app:
 *  - "prompt": Chrome/Edge/Android gave us an install prompt to show.
 *  - "ios": Safari on iPhone/iPad, installed via Share → Add to Home Screen.
 *  - "manual": no prompt (yet); the browser menu may still offer it.
 *  - "installed": already running as the installed app.
 */
export function useInstallApp() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [platform, setPlatform] = useState<InstallPlatform>("manual");

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const initial: InstallPlatform = standalone
      ? "installed"
      : isIosDevice(navigator.userAgent, navigator.maxTouchPoints)
        ? "ios"
        : "manual";
    // Browser-only facts, read once after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlatform(initial);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      setPlatform("prompt");
    };
    const onInstalled = () => {
      setDeferred(null);
      setPlatform("installed");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    if (!deferred) return false;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    setDeferred(null);
    if (outcome === "accepted") setPlatform("installed");
    return outcome === "accepted";
  }, [deferred]);

  return { platform, install };
}
