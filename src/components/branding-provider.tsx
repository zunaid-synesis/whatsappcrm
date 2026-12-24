"use client";

import { createContext, useContext, type ReactNode } from "react";
import { resolveBranding, type ResolvedBranding } from "@/lib/branding/branding";

/**
 * The workspace branding the root layout rendered for this request
 * (name, logo, colors, font). Client components read it here instead of
 * the build-time NEXT_PUBLIC_APP_* constants, so a change in
 * Settings → Branding shows up without a redeploy.
 */
const BrandingContext = createContext<ResolvedBranding>(resolveBranding(null));

export function BrandingProvider({
  value,
  children,
}: {
  value: ResolvedBranding;
  children: ReactNode;
}) {
  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding(): ResolvedBranding {
  return useContext(BrandingContext);
}
