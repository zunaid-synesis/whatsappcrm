import { InboxView } from "../inbox-view";

// WhatsApp chats only. All three inbox pages share one view.
export default function InboxPage() {
  return <InboxView channel="whatsapp" />;
}
