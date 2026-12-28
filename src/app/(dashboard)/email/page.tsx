import { Suspense } from 'react';
import { EmailView } from '@/components/email/email-view';

export default function EmailPage() {
  return (
    <Suspense fallback={null}>
      <EmailView />
    </Suspense>
  );
}
