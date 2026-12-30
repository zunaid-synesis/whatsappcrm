"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { usePermissions } from "@/hooks/use-permissions";
import { firstAllowedPage, pagePermissionFor } from "@/lib/auth/permissions";
import { useTranslations } from "next-intl";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";
import { PushPromptBanner } from "@/components/notifications/push-prompt-banner";
import { AfterCallCard } from "@/components/calling/after-call-card";
import { TwoStepGate } from "@/components/auth/two-step-gate";
import { InstallPromptBanner } from "@/components/pwa/install-prompt-banner";

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

/** Pages the member's role doesn't include: say so instead of showing them. */
function PageGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { loaded, permissions, can } = usePermissions();
  const t = useTranslations("DashboardShell");
  const need = pagePermissionFor(pathname);
  if (!need) return <>{children}</>;
  if (!loaded) {
    return (
      <div className="flex justify-center py-16">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }
  if (can(need)) return <>{children}</>;
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-lg font-semibold">{t("noAccessTitle")}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t("noAccessBody")}</p>
      <Link href={firstAllowedPage(permissions)} className="mt-4 inline-block text-sm font-medium text-primary hover:underline">
        {t("noAccessLink")}
      </Link>
    </div>
  );
}

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const t = useTranslations("DashboardShell");

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  // h-dvh, not h-screen: on phones 100vh includes the area behind the
  // browser's address bar, which hid the composer and bottom of pages.
  return (
    <TwoStepGate>
    <div className="flex h-dvh overflow-hidden bg-background">
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      {/* Desktop alerts for new customer messages (opt-in via Settings →
          Notifications). Headless — renders nothing. */}
      <BrowserNotificationsListener />
      {/* One-time offer to turn on push for this device (inbox only). */}
      <PushPromptBanner />
      {/* "How did the call go?" after each Call click (Sprint 12). */}
      <AfterCallCard />
      <Sidebar open={sidebarOpen} onClose={closeSidebar} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header onOpenSidebar={() => setSidebarOpen(true)} />
        {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          {/* Above every page: writes are being rejected and here's why.
              Renders nothing unless the account/role failed to resolve. */}
          <AccountAccessAlert />
          <PageGuard>{children}</PageGuard>
        </main>
      </div>
      {/* Offer to install the app on this phone or computer. */}
      <InstallPromptBanner />
    </div>
    </TwoStepGate>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DashboardShellInner>{children}</DashboardShellInner>
    </AuthProvider>
  );
}
