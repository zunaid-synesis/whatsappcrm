import { CallScreen } from '@/components/call-screen/call-screen';

export default async function LeadCallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CallScreen key={id} leadId={id} />;
}
