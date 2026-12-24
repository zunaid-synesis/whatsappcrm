import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { BRAND_LOGO_URL, BRAND_NAME } from '@/lib/brand';
import { Hind_Siliguri, Inter, Lato, Nunito, Open_Sans, Poppins, Roboto } from "next/font/google";
import { getRequestBranding } from "@/lib/branding/server";
import { brandingCss, brandingHtmlAttributes } from "@/lib/branding/branding";
import { BrandingProvider } from "@/components/branding-provider";
import { ServiceWorkerRegister } from "@/components/pwa/service-worker-register";
import Script from "next/script";
import "./globals.css";
import { ThemeProvider } from "@/hooks/use-theme";
import { ThemedToaster } from "@/components/themed-toaster";
import {
  DEFAULT_MODE,
  DEFAULT_THEME,
  MODE_STORAGE_KEY,
  MODES,
  STORAGE_KEY,
  THEME_IDS,
} from "@/lib/themes";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

// Fonts a workspace can pick in Settings → Branding. Not preloaded: the
// browser only downloads the one the workspace actually uses.
const roboto = Roboto({ variable: "--font-roboto", subsets: ["latin"], preload: false });
const openSans = Open_Sans({ variable: "--font-open-sans", subsets: ["latin"], preload: false });
const lato = Lato({ variable: "--font-lato", subsets: ["latin"], weight: ["400", "700"], preload: false });
const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  preload: false,
});
const nunito = Nunito({ variable: "--font-nunito", subsets: ["latin"], preload: false });
const hindSiliguri = Hind_Siliguri({
  variable: "--font-hind-siliguri",
  subsets: ["bengali", "latin"],
  weight: ["400", "500", "600", "700"],
  preload: false,
});
const FONT_VARIABLES = [roboto, openSans, lato, poppins, nunito, hindSiliguri]
  .map((f) => f.variable)
  .join(" ");

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");
  const branding = await getRequestBranding();
  return {
    ...metadata,
    title: { default: branding.name, template: `%s — ${branding.name}` },
    icons: {
      icon: [{ url: branding.logo ?? "/icon" }],
      // Home-screen icon on iPhone / iPad.
      apple: [{ url: "/app-icon/180", sizes: "180x180", type: "image/png" }],
    },
    // Installed on iOS: full screen, branded title, status bar over content.
    appleWebApp: { capable: true, title: branding.name, statusBarStyle: "black-translucent" },
    applicationName: branding.name,
    description: t("description"),
  };
}

const metadata: Metadata = {
  title: {
    default: BRAND_NAME,
    template: `%s — ${BRAND_NAME}`,
  },
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [{ url: BRAND_LOGO_URL ?? "/icon" }],
  },
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
};

export async function generateViewport(): Promise<Viewport> {
  const branding = await getRequestBranding();
  return {
    // Browser / installed-app title bar color.
    themeColor: branding.chrome_color ?? "#020617",
    colorScheme: "dark light",
    width: "device-width",
    initialScale: 1,
    // Let the app draw under the notch / home bar; safe-area padding
    // keeps content clear of them.
    viewportFit: "cover",
  };
}

// Inline boot script — runs before React hydrates so the user's
// chosen accent (data-theme) AND mode (data-mode) are on the <html>
// element before first paint. Without this every page load flashes
// the server-rendered defaults for a frame before the React tree
// mounts and applies the picked values.
//
// Kept dependency-free (no imports, no JSX) — must be a string the
// browser can run as a single <script>. Knowledge of valid ids is
// sourced from the THEME_IDS / MODES constants so adding one doesn't
// silently break the boot path.
const THEME_BOOT_SCRIPT = `
(function(){
  var d = document.documentElement;
  try {
    var THEME_KEY = ${JSON.stringify(STORAGE_KEY)};
    var THEME_DEFAULT = ${JSON.stringify(DEFAULT_THEME)};
    var THEMES = ${JSON.stringify(THEME_IDS)};
    var savedTheme = localStorage.getItem(THEME_KEY);
    d.dataset.theme = THEMES.indexOf(savedTheme) !== -1 ? savedTheme : THEME_DEFAULT;

    var MODE_KEY = ${JSON.stringify(MODE_STORAGE_KEY)};
    var MODE_DEFAULT = ${JSON.stringify(DEFAULT_MODE)};
    var MODES = ${JSON.stringify(MODES)};
    var savedMode = localStorage.getItem(MODE_KEY);
    // No personal choice: the workspace default (Settings → Branding),
    // where "system" follows the device.
    var wsMode = d.dataset.defaultMode;
    if (wsMode === "system") {
      wsMode = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    if (MODES.indexOf(wsMode) !== -1) MODE_DEFAULT = wsMode;
    d.dataset.mode = MODES.indexOf(savedMode) !== -1 ? savedMode : MODE_DEFAULT;
  } catch (_e) {
    d.dataset.theme = ${JSON.stringify(DEFAULT_THEME)};
    d.dataset.mode = ${JSON.stringify(DEFAULT_MODE)};
  }
})();
`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages();
  const branding = await getRequestBranding();
  const brandCss = brandingCss(branding);
  const serverMode =
    branding.default_mode === "light" || branding.default_mode === "dark"
      ? branding.default_mode
      : DEFAULT_MODE;

  return (
    <html
      lang={locale}
      data-theme={DEFAULT_THEME}
      data-mode={serverMode}
      {...brandingHtmlAttributes(branding)}
      className={`${inter.variable} ${FONT_VARIABLES} h-full antialiased`}
      // The `theme-boot` script below rewrites `data-theme` and
      // `data-mode` on <html> from localStorage before React hydrates,
      // so for any non-default choice the client DOM intentionally
      // differs from the server-rendered defaults. suppressHydration-
      // Warning silences the expected mismatch — it only applies to
      // this element's own attributes, so genuine mismatches in
      // children still surface.
      suppressHydrationWarning
    >
      <head>
        {brandCss && (
          // Workspace colors / font / size. Values are validated hex
          // colors and fixed ids (lib/branding), never free text.
          <style id="brand-css" dangerouslySetInnerHTML={{ __html: brandCss }} />
        )}
        <Script
          id="theme-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
        />
      </head>
      <body className="min-h-full bg-background text-foreground font-sans">
        <NextIntlClientProvider messages={messages} locale={locale}>
          <BrandingProvider value={branding}>
            <ThemeProvider>
              {children}
              <ThemedToaster />
              <ServiceWorkerRegister />
            </ThemeProvider>
          </BrandingProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
