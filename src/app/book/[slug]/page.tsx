import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { Clock, ChevronRight } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadPublicBookingPage } from '@/lib/calendar/server';
import { BookingFrame } from '@/components/booking/booking-frame';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const booking = await loadPublicBookingPage(supabaseAdmin(), slug);
  return {
    title: booking ? `Book a meeting with ${booking.host.name}` : 'Booking',
    robots: { index: false, follow: false },
  };
}

// A member's booking page: their meeting types (straight to the
// calendar when there's only one).
export default async function BookingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const booking = await loadPublicBookingPage(supabaseAdmin(), slug);
  if (!booking) notFound();
  if (booking.types.length === 1) redirect(`/book/${slug}/${booking.types[0].slug}`);
  const t = await getTranslations('Booking');

  return (
    <BookingFrame branding={booking.branding}>
      <div className="rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <h1 className="text-xl font-semibold text-foreground">{booking.page.title || booking.host.name}</h1>
        {booking.page.welcome_text && (
          <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{booking.page.welcome_text}</p>
        )}
        <p className="mt-5 text-sm font-medium text-foreground">{t('chooseType')}</p>
        <ul className="mt-3 space-y-2">
          {booking.types.map((type) => (
            <li key={type.id}>
              <Link
                href={`/book/${slug}/${type.slug}`}
                className="flex items-center gap-3 rounded-lg border border-border p-4 transition-colors hover:border-primary hover:bg-primary/5"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">{type.name}</p>
                  {type.description && <p className="mt-0.5 text-sm text-muted-foreground">{type.description}</p>}
                  <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock className="size-3.5" /> {t('minutes', { n: type.duration_min })}
                  </p>
                </div>
                <ChevronRight className="size-4 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </BookingFrame>
  );
}
