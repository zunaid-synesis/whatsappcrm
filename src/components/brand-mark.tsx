import { MessageSquare } from 'lucide-react';
import { BRAND_LOGO_URL, BRAND_NAME } from '@/lib/brand';
import { cn } from '@/lib/utils';

/**
 * The platform logo: the image from NEXT_PUBLIC_APP_LOGO when set,
 * otherwise the stock chat-bubble mark. `size` matches the containers
 * it replaces (sidebar = sm, auth cards = lg).
 */
export function BrandMark({ size = 'sm', className }: { size?: 'sm' | 'lg'; className?: string }) {
  const box = size === 'lg' ? 'h-12 w-12 rounded-xl' : 'h-8 w-8 rounded-lg';
  if (BRAND_LOGO_URL) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- any URL/format, no loader config needed
      <img
        src={BRAND_LOGO_URL}
        alt={BRAND_NAME}
        // White tile keeps dark logos visible on the dark theme.
        className={cn(box, 'shrink-0 bg-white object-contain p-1', className)}
      />
    );
  }
  return size === 'lg' ? (
    <div className={cn(box, 'flex items-center justify-center bg-primary/10', className)}>
      <MessageSquare className="h-6 w-6 text-primary" />
    </div>
  ) : (
    <div
      className={cn(
        box,
        'flex items-center justify-center bg-primary text-primary-foreground',
        className,
      )}
    >
      <MessageSquare className="h-4 w-4" />
    </div>
  );
}
