"use client";

import { usePermissions } from "@/hooks/use-permissions";
import type { Permission } from "@/lib/auth/permissions";
import { useDuplicateCount } from "@/hooks/use-duplicate-count";
import { BrandMark } from "@/components/brand-mark";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useInstallApp } from "@/hooks/use-install-app";
import { InstallAppDialog } from "@/components/pwa/install-app-dialog";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useUnreadByChannel } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { useTasksDue } from "@/hooks/use-tasks-due";
import { useLeadPool } from "@/hooks/use-lead-pool";
import { useEmailUnread } from "@/hooks/use-email-unread";
import {
  Bell,
  Mail,
  Bot,
  Crown,
  Download,
  GitBranch,
  LayoutDashboard,
  LogOut,
  CalendarDays,
  MessageCircle,
  MessageSquare,
  Radio,
  Settings,
  Shield,
  User,
  UserCog,
  Users,
  UsersRound,
  Workflow,
  X,
  Zap,
  Target,
  Copy,
  ListChecks,
  PhoneCall,
  ListFilter,
  Sun,
  Trophy,
  Smartphone,
  UserPlus,
} from "lucide-react";
import type { AccountRole } from "@/lib/auth/roles";

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces — when a designer
// wants to recolour "agent" rows, this is the one diff.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    // Amber: scarce, immutable, "the boss" — gets visual emphasis.
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-300",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    // Primary-tinted: significant but not as scarce as owner.
    className:
      "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    // Neutral slate: the operational default.
    className:
      "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    // Muted slate: read-only role; visually quieter than agent.
    className:
      "border-border bg-card text-muted-foreground",
  },
};
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  /**
   * When true, the nav row renders a small "Beta" chip after the label.
   * Purely informational — doesn't affect routing or access.
   */
  beta?: boolean;
  /** Shown only to members with this permission. */
  perm?: Permission;
}

const navItems: NavItem[] = [
  { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard, perm: "page.dashboard" },
  { href: "/my-day", labelKey: "myDay", icon: Sun, perm: "page.my_day" },
  { href: "/inbox", labelKey: "inbox", icon: MessageSquare, perm: "page.inbox" },
  { href: "/leads", labelKey: "leads", icon: Target, perm: "page.leads" },
  { href: "/tasks", labelKey: "tasks", icon: ListChecks, perm: "page.tasks" },
  { href: "/calls", labelKey: "calls", icon: PhoneCall, perm: "page.calls" },
  { href: "/filters", labelKey: "filters", icon: ListFilter, perm: "leads.filter" },
  { href: "/app-users", labelKey: "appUsers", icon: Smartphone, perm: "app_users.view" },
  { href: "/accounts-created", labelKey: "accountsCreated", icon: UserPlus, perm: "page.accounts_created" },
  { href: "/leaderboard", labelKey: "leaderboard", icon: Trophy, perm: "leaderboard.view" },
  { href: "/email", labelKey: "email", icon: Mail, perm: "page.email" },
  { href: "/duplicates", labelKey: "duplicates", icon: Copy, perm: "page.duplicates" },
  { href: "/notifications", labelKey: "notifications", icon: Bell },
  { href: "/calendar", labelKey: "calendar", icon: CalendarDays, perm: "page.calendar" },
  { href: "/contacts", labelKey: "contacts", icon: Users, perm: "page.contacts" },
  { href: "/pipelines", labelKey: "pipelines", icon: GitBranch, perm: "page.pipelines" },
  { href: "/broadcasts", labelKey: "broadcasts", icon: Radio, perm: "page.broadcasts" },
  { href: "/automations", labelKey: "automations", icon: Zap, perm: "page.automations" },
  { href: "/flows", labelKey: "flows", icon: Workflow, beta: true, perm: "page.flows" },
  { href: "/agents", labelKey: "aiAgents", icon: Bot, perm: "page.agents" },
];

/** Channel inboxes listed under Inbox, each with its own unread count. */
const inboxChannels = [
  { href: "/inbox/whatsapp", labelKey: "inboxWhatsapp", channel: "whatsapp", color: "#25D366" },
  { href: "/inbox/messenger", labelKey: "inboxMessenger", channel: "messenger", color: "#0866FF" },
] as const;

const bottomNavItems = [
  { href: "/settings", labelKey: "settings", icon: Settings },
];

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
}

import { useTranslations } from "next-intl";

export function Sidebar({ open = false, onClose }: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, signOut } = useAuth();
  const unread = useUnreadByChannel();
  const { platform: installPlatform, install } = useInstallApp();
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const totalUnread = unread.total;
  const unreadNotifications = useUnreadNotifications();
  const leadPool = useLeadPool(!!profile);
  const emailUnread = useEmailUnread(!!profile);
  const duplicateCount = useDuplicateCount(!!profile);
  const tasksDue = useTasksDue(!!profile);
  const { can } = usePermissions();
  // Only surface the account-name strip when it actually carries
  // information. A solo user's personal account is named after them
  // (the 017 signup trigger seeds it from `full_name`), so showing it
  // here would just duplicate the user name in the footer below. Once
  // the account is renamed or the user joins a shared account, the
  // name diverges and the strip becomes meaningful — that's the signal
  // we gate on. Wait for the profile fetch to settle first, otherwise
  // the strip flashes in once the row resolves (a layout jump).
  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose?.();
    // Only pathname drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {/* Backdrop — only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      <aside
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          // brand-chrome: takes the workspace sidebar color (Settings → Branding).
          "brand-chrome fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r border-border bg-card pt-safe pb-safe pl-safe",
          "transition-transform duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          // Desktop: static, always visible — reset all the mobile framing.
          "lg:static lg:z-0 lg:w-60 lg:translate-x-0 lg:transition-none",
        )}
        aria-label={t("primaryNav")}
      >
        {/* Logo row. On mobile we put a close button here; on desktop the
            close button is hidden since the sidebar is always-visible. */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
          <Link href="/dashboard" className="flex items-center gap-2">
            <BrandMark />
            <span className="text-sm font-semibold text-foreground">
              {t("title")}
            </span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Main navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="flex flex-col gap-1">
            {navItems.filter((item) => !item.perm || can(item.perm)).map((item) => {
              // The Inbox row is "All chats": active on /inbox itself, not
              // on the channel inboxes listed under it.
              const isActive =
                item.href === "/inbox"
                  ? pathname === "/inbox"
                  : pathname === item.href ||
                    (item.href !== "/dashboard" && pathname.startsWith(item.href));

              const showUnreadDot =
                item.href === "/inbox" && totalUnread > 0 && !isActive;

              // Unlike the inbox dot, the notifications count stays visible
              // even while the page is active — it reflects unread state
              // (cleared by marking notifications read), not "currently
              // viewing this section".
              const showNotificationBadge =
                item.href === "/notifications" && unreadNotifications > 0;
              const showLeadBadge = item.href === "/leads" && leadPool > 0;
              const showEmailBadge = item.href === "/email" && emailUnread > 0;
              const showDuplicateBadge = item.href === "/duplicates" && duplicateCount > 0;
              const showTasksBadge = item.href === "/tasks" && tasksDue > 0;

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={cn(
                      // Taller on mobile so fingers can hit the row reliably (≥44px).
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    <span className="flex-1">{t(item.labelKey as string)}</span>
                    {item.beta && (
                      <span
                        aria-label={t("beta")}
                        className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-300"
                      >
                        {t("beta")}
                      </span>
                    )}
                    {showUnreadDot && (
                      <span
                        aria-label={t("unreadConversations", { count: totalUnread })}
                        className="relative flex h-2 w-2"
                      >
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                      </span>
                    )}
                    {showNotificationBadge && (
                      <span
                        aria-label={t("unreadNotifications", { count: unreadNotifications })}
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground"
                      >
                        {unreadNotifications > 9 ? "9+" : unreadNotifications}
                      </span>
                    )}
                    {showLeadBadge && (
                      <span
                        aria-label={t("leadsWaiting", { count: leadPool })}
                        title={t("leadsWaiting", { count: leadPool })}
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white"
                      >
                        {leadPool > 99 ? "99+" : leadPool}
                      </span>
                    )}
                    {showTasksBadge && (
                      <span
                        aria-label={t("tasksDue", { count: tasksDue })}
                        title={t("tasksDue", { count: tasksDue })}
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white"
                      >
                        {tasksDue > 99 ? "99+" : tasksDue}
                      </span>
                    )}
                    {showDuplicateBadge && (
                      <span
                        aria-label={t("duplicatesOpen", { count: duplicateCount })}
                        title={t("duplicatesOpen", { count: duplicateCount })}
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white"
                      >
                        {duplicateCount > 99 ? "99+" : duplicateCount}
                      </span>
                    )}
                    {showEmailBadge && (
                      <span
                        aria-label={t("emailsUnread", { count: emailUnread })}
                        title={t("emailsUnread", { count: emailUnread })}
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground"
                      >
                        {emailUnread > 99 ? "99+" : emailUnread}
                      </span>
                    )}
                  </Link>
                  {item.href === "/inbox" && (
                    <ul className="mt-1 flex flex-col gap-1">
                      {inboxChannels.map((ch) => {
                        const chActive = pathname.startsWith(ch.href);
                        const count = unread[ch.channel];
                        return (
                          <li key={ch.href}>
                            <Link
                              href={ch.href}
                              className={cn(
                                "flex items-center gap-3 rounded-lg py-2 pl-9 pr-3 text-sm transition-colors lg:py-1.5",
                                chActive
                                  ? "bg-primary/10 font-medium text-primary"
                                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
                              )}
                            >
                              <MessageCircle
                                className="h-3.5 w-3.5"
                                style={{ color: ch.color }}
                                aria-hidden
                              />
                              <span className="flex-1">{t(ch.labelKey)}</span>
                              {count > 0 && (
                                <span
                                  aria-label={t("unreadConversations", { count })}
                                  className="flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1 text-[10px] font-semibold text-foreground"
                                >
                                  {count > 99 ? "99+" : count}
                                </span>
                              )}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="my-4 border-t border-border" />

          <ul className="flex flex-col gap-1">
            {bottomNavItems.map((item) => {
              const isActive = pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    {t(item.labelKey as string)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* User section */}
        <div className="shrink-0 border-t border-border p-3">
          {/* Account name display — surfaced only when the account
              name differs from the user's own name (see
              `showAccountStrip`). For a default solo account the two
              match, so we hide it to avoid duplicating the user name
              below; for renamed or shared accounts it tells the user
              which account they're acting in. */}
          {showAccountStrip && account?.name ? (
            <div className="mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground">
              <UsersRound className="size-3.5 shrink-0" />
              {/* `title=` exposes the full name on hover when it
                  gets truncated (long account names + narrow
                  sidebars). Cheap a11y win. */}
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole ? (
                // Always render the chip — owners used to be
                // invisible here, which made them indistinguishable
                // from admins at a glance. Now everyone sees their
                // role (with a colour cue) regardless of tier.
                (() => {
                  const meta = ROLE_CHIP[accountRole];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${meta.className}`}
                    >
                      <Icon className="size-3" />
                      {t(meta.labelKey as string)}
                    </span>
                  );
                })()
              ) : null}
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted/60 focus:bg-muted/60 focus:outline-none data-popup-open:bg-muted/60">
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? t("defaultAvatar")}
                  />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">
                  {profile?.full_name ?? t("defaultUser")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {profile?.email ?? ""}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=profile"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <User className="size-4" />
                {t("menuProfile")}
              </DropdownMenuItem>
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=whatsapp"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <Settings className="size-4" />
                {t("menuSettings")}
              </DropdownMenuItem>
              {installPlatform !== "installed" && (
                <DropdownMenuItem
                  onClick={() => {
                    // One-click where the browser allows it; otherwise steps.
                    if (installPlatform === "prompt") void install();
                    else setInstallHelpOpen(true);
                  }}
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                >
                  <Download className="size-4" />
                  {t("menuInstallApp")}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem
                onClick={signOut}
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              >
                <LogOut className="size-4" />
                {t("menuSignOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <InstallAppDialog
            open={installHelpOpen}
            onOpenChange={setInstallHelpOpen}
            platform={installPlatform}
          />
        </div>
      </aside>
    </>
  );
}
