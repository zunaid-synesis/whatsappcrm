import { InboxView } from "../inbox-view";

// Facebook Messenger chats only. All three inbox pages share one view.
export default function InboxPage() {
  return <InboxView channel="messenger" />;
}
