import type { Metadata } from 'next';
import { ManageBooking } from '@/components/booking/manage-booking';

export const metadata: Metadata = {
  title: 'Your booking',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function ManageBookingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className="min-h-dvh bg-muted/40 px-4 py-8 pb-safe sm:py-14">
      <div className="mx-auto max-w-2xl">
        <ManageBooking token={token} />
      </div>
    </div>
  );
}
