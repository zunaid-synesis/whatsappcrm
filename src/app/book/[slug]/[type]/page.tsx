import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ChevronLeft, Clock, Video } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadPublicBookingPage, resolveLinkedGuest } from '@/lib/calendar/server';
import { BookingFrame } from '@/components/booking/booking-frame';
import { BookingWidget } from '@/components/booking/booking-widget';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string; type: string }> }): Promise<Metadata> {
  const { slug, type } = await params;
  const booking = await loadPublicBookingPage(supabaseAdmin(), slug);
  const mt = booking?.types.find((t) => t.slug === type);
  return {
    title: booking && mt ? `${mt.name} with ${booking.host.name}` : 'Booking',
    robots: { index: false, follow: false },
  };
}

export default async function BookTypePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; type: string }>;
  searchParams: Promise<{ t?: string | string[] }>;
}) {
  const { slug, type: typeSlug } = await params;
  const { t: linkParam } = await searchParams;
  const db = supabaseAdmin();
  const booking = await loadPublicBookingPage(db, slug);
  const type = booking?.types.find((t) => t.slug === typeSlug);
  if (!booking || !type) notFound();
  // A personal link sent from a chat: pre-fill the form for that contact.
  const linkToken = typeof linkParam === 'string' ? linkParam : undefined;
  const linked = linkToken ? await resolveLinkedGuest(db, booking.host.account_id, linkToken) : null;
  const t = await getTranslations('Booking');
  const initials = booking.host.name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <BookingFrame branding={booking.branding}>
      <div className="grid overflow-hidden rounded-2xl border border-border bg-card shadow-sm md:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="border-b border-border p-6 md:border-r md:border-b-0">
          {booking.types.length > 1 && (
            <Link href={`/book/${slug}`} className="mb-4 flex items-center gap-1 text-sm text-primary">
              <ChevronLeft className="size-4" /> {t('allTypes')}
            </Link>
          )}
          <div className="flex items-center gap-3">
            {booking.host.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={booking.host.avatar_url} alt="" className="size-10 rounded-full object-cover" />
            ) : (
              <div className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                {initials}
              </div>
            )}
            <p className="text-sm text-muted-foreground">{booking.host.name}</p>
          </div>
          <h1 className="mt-4 text-xl font-semibold text-foreground">{type.name}</h1>
          <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            <Clock className="size-4" /> {t('minutes', { n: type.duration_min })}
          </p>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            <Video className="size-4" /> {t('onlineMeeting')}
          </p>
          {type.description && <p className="mt-4 whitespace-pre-line text-sm text-muted-foreground">{type.description}</p>}
          {booking.page.welcome_text && !type.description && (
            <p className="mt-4 whitespace-pre-line text-sm text-muted-foreground">{booking.page.welcome_text}</p>
          )}
        </aside>
        <section className="p-6">
          <h2 className="mb-4 text-base font-semibold text-foreground">{t('pickTime')}</h2>
          <BookingWidget
            pageSlug={slug}
            hostName={booking.host.name}
            prefill={linked?.prefill}
            link={linked ? linkToken : undefined}
            type={{
              slug: type.slug,
              name: type.name,
              description: type.description,
              duration_min: type.duration_min,
              require_email: type.require_email,
              ask_company: type.ask_company,
            }}
          />
        </section>
      </div>
    </BookingFrame>
  );
}
