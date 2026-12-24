import type { CSSProperties, ReactNode } from 'react';
import { isHexColor, readableOn, shade, withAlpha, luminance, type ResolvedBranding } from '@/lib/branding/branding';

/**
 * Public booking pages wear the host workspace's branding (logo, name,
 * brand color), whatever the visitor's own session would show.
 */
export function BookingFrame({ branding, children }: { branding: ResolvedBranding; children: ReactNode }) {
  const style: Record<string, string> = {};
  const c = branding.brand_color;
  if (c && isHexColor(c)) {
    style['--primary'] = c;
    style['--primary-foreground'] = readableOn(c);
    style['--primary-hover'] = shade(c, luminance(c) < 0.5 ? 0.12 : -0.1);
    style['--primary-soft'] = withAlpha(c, 0.12);
    style['--ring'] = c;
  }
  return (
    <div style={style as CSSProperties} className="min-h-dvh bg-muted/40 px-4 py-8 pb-safe sm:py-14">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex items-center justify-center gap-2">
          {branding.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={branding.logo} alt="" className="h-8 w-auto max-w-40 object-contain" />
          ) : null}
          <span className="text-sm font-semibold text-foreground">{branding.name}</span>
        </div>
        {children}
      </div>
    </div>
  );
}
