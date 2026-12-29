import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { maskEmail, verifyUnsubscribe } from '@/lib/bulk-email/unsubscribe';
import { UnsubscribeButton } from './unsubscribe-button';

export const metadata: Metadata = { title: 'Unsubscribe', robots: { index: false } };

// CC12: public page behind the unsubscribe link in bulk emails.
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const t = await getTranslations('Unsubscribe');
  const { t: token } = await searchParams;
  const claims = verifyUnsubscribe(token);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/30 p-4">
      <div className="w-full max-w-sm space-y-4 rounded-xl border border-border bg-card p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold">{t('title')}</h1>
        {claims ? (
          <>
            <p className="text-sm text-muted-foreground">{t('question', { email: maskEmail(claims.email) })}</p>
            <UnsubscribeButton token={token as string} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t('invalid')}</p>
        )}
      </div>
    </main>
  );
}
