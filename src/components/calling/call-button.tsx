"use client";

import { useEffect, useState } from "react";
import { Copy, Loader2, Phone, PhoneCall, PhoneOutgoing } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCalling } from "@/hooks/use-calling";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import {
  buildCallLink,
  cleanNumber,
  formatNumber,
  hasCallableNumber,
  isTouchDevice,
} from "@/lib/calling/calling";
import { cn } from "@/lib/utils";
import { setPendingCall } from "@/lib/calls/pending";

type Method = "softphone" | "phone" | "copy" | "integration";

/**
 * "Call" for a contact.
 *  - PC: opens the workspace's softphone link; with a phone-system
 *    integration, a menu offers "Call from my desk phone" too.
 *  - Phone / tablet: a menu with "Call with phone" (tel:) and "Copy number".
 * Hidden for contacts without a number (Messenger-only) and for viewers.
 * Pass appUserId (instead of contactId) for someone from Accounts created.
 */
export function CallButton({
  contactId,
  appUserId,
  phone,
  conversationId,
  leadId,
  variant = "icon",
  className,
  onCalled,
}: {
  contactId?: string | null;
  /** A person from Accounts created (used when there is no contact). */
  appUserId?: string | null;
  phone: string | null | undefined;
  conversationId?: string | null;
  /** The lead this call is about (else the contact's newest open lead). */
  leadId?: string | null;
  variant?: "icon" | "label";
  className?: string;
  /** Told the call's id once it is recorded (calling lists use it). */
  onCalled?: (callId: string) => void;
}) {
  const t = useTranslations("CallButton");
  const state = useCalling();
  const { accountRole } = useAuth();
  const [touch, setTouch] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Device type is only known in the browser.
    setTouch(isTouchDevice(navigator.userAgent, navigator.maxTouchPoints));
  }, []);

  if (!state || (!contactId && !appUserId) || !hasCallableNumber(phone) || !accountRole || !hasMinRole(accountRole, "agent")) {
    return null;
  }
  const { calling } = state;
  const number = phone as string;
  const link = buildCallLink(number, calling);
  const integration = calling.enabled && calling.integration_enabled;
  // PC without calling turned on: no button. Phones always get copy/dial.
  if (!touch && !link && !integration) return null;

  const shown = calling.enabled ? formatNumber(number, calling) : cleanNumber(number);
  const label = t("callNumber", { number: shown });

  // Records the call; the after-call card then asks how it went.
  const log = async (method: Method) => {
    const res = await fetch("/api/calling/call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(contactId ? { contact_id: contactId } : { app_user_id: appUserId }),
        conversation_id: conversationId ?? null,
        lead_id: leadId ?? null,
        method,
      }),
    });
    const j = (await res.json().catch(() => ({}))) as {
      error?: string;
      call_id?: string | null;
      lead_id?: string | null;
      contact_name?: string | null;
    };
    if (res.ok && j.call_id) {
      setPendingCall({ id: j.call_id, leadId: j.lead_id ?? null, contactName: j.contact_name ?? null, startedAt: Date.now() });
      onCalled?.(j.call_id);
    }
    return { ok: res.ok, error: j.error };
  };

  const openLink = (href: string, method: Method) => {
    if (calling.enabled) void log(method).catch(() => {});
    // An anchor click hands custom schemes (sip:, msteams:) to the OS
    // without navigating the CRM away.
    const a = document.createElement("a");
    a.href = href;
    a.rel = "noopener";
    a.click();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown);
      toast.success(t("copied", { number: shown }));
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  const viaIntegration = async () => {
    setBusy(true);
    try {
      const r = await log("integration");
      if (r.ok) toast.success(t("ringing"));
      else toast.error(r.error ?? t("callFailed"));
    } catch {
      toast.error(t("callFailed"));
    } finally {
      setBusy(false);
    }
  };

  const content = (
    <>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
      {variant === "label" && <span>{t("call")}</span>}
    </>
  );
  const btnClass = cn(variant === "label" && "gap-2", className);
  const size = variant === "label" ? "sm" : "icon-sm";

  // PC with only a softphone: one click.
  if (!touch && link && !integration) {
    return (
      <Button
        type="button"
        variant="ghost"
        size={size}
        className={btnClass}
        title={label}
        aria-label={label}
        onClick={() => openLink(link, "softphone")}
      >
        {content}
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size={size}
            className={btnClass}
            disabled={busy}
            aria-label={label}
            title={label}
          />
        }
      >
        {content}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52 bg-popover text-popover-foreground">
        {touch ? (
          <DropdownMenuItem
            onClick={() => openLink(`tel:${encodeURIComponent(cleanNumber(number))}`, "phone")}
          >
            <PhoneCall className="size-4" />
            {t("callWithPhone")}
          </DropdownMenuItem>
        ) : (
          <>
            {integration && (
              <DropdownMenuItem onClick={() => void viaIntegration()}>
                <PhoneOutgoing className="size-4" />
                {t("callViaSystem")}
              </DropdownMenuItem>
            )}
            {link && (
              <DropdownMenuItem onClick={() => openLink(link, "softphone")}>
                <PhoneCall className="size-4" />
                {t("callWithSoftphone")}
              </DropdownMenuItem>
            )}
          </>
        )}
        <DropdownMenuItem onClick={() => void copy()}>
          <Copy className="size-4" />
          {t("copyNumber")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
