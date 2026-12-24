"use client";

import { Download, MonitorDown, Share, SquarePlus } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { InstallPlatform } from "@/hooks/use-install-app";
import { useBranding } from "@/components/branding-provider";

/** Install steps for browsers that can't show a one-click prompt. */
export function InstallAppDialog({
  open,
  onOpenChange,
  platform,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  platform: InstallPlatform;
}) {
  const t = useTranslations("InstallApp");
  const { name } = useBranding();
  const steps =
    platform === "ios"
      ? [
          { icon: Share, text: t("iosStep1") },
          { icon: SquarePlus, text: t("iosStep2") },
          { icon: Download, text: t("iosStep3", { name }) },
        ]
      : [
          { icon: MonitorDown, text: t("desktopStep1") },
          { icon: Download, text: t("desktopStep2") },
          { icon: Share, text: t("androidStep") },
        ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-popover sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title", { name })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <ol className="space-y-3">
          {steps.map(({ icon: Icon, text }, i) => (
            <li key={i} className="flex items-start gap-3 text-sm text-foreground">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                <Icon className="h-4 w-4" />
              </span>
              <span className="pt-1.5">{text}</span>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
