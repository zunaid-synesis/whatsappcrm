# Softphone connection per person

Each agent has their own connection to the phone system, because the phone
system tracks calls per user. This guide is for whoever sets up the phone
system (or the small bridge between it and the CRM).

## Who sets it up

- **The person themselves**, in Settings → Calling → *Your softphone
  connection*, while *People set up their own* is on (the default).
- **Anyone with "Manage others' softphone settings"** (Settings → Roles;
  Admin and Team lead have it, owners and admins always do), in Settings →
  Calling → *Team softphone connections*. Turning *People set up their own*
  off leaves set-up to them only. Only owners and admins can change the
  owner's connection.

Each connection holds:

| Field | What it is |
|---|---|
| Phone system | A name for your reference (3CX, Twilio, …). |
| User id / extension | The person's id on the phone system. It must be unique in the workspace: call events use it to find the person. |
| API key / API secret | The person's own credentials. Stored encrypted (AES-GCM). Never shown again: the screen shows only the last 4 characters. |

## Placing calls (CRM → phone system)

When an agent presses **Call** and Settings → Calling uses the phone-system
integration, the CRM POSTs to your integration URL, signed with the
integration secret (`X-Wacrm-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<body>">`):

```json
{
  "event": "call.requested",
  "crm_call_id": "6f0c…",
  "requested_at": "2026-12-29T10:00:00.000Z",
  "number": "+8801712345678",
  "contact": { "id": "…", "name": "Ana" },
  "agent": {
    "id": "…", "name": "Ann", "email": "…", "extension": "201",
    "connection": { "provider": "3CX", "user_id": "201", "api_key": "…", "api_secret": null }
  },
  "conversation_id": null
}
```

`agent.connection` is that agent's own connection (null if they have none,
or it is paused). Use it to place the call as that person. Keep
`crm_call_id` and send it back in call events.

## Call events (phone system → CRM)

```
POST https://<your CRM>/api/phone/events?account=<workspace id>
Content-Type: application/json
X-Wacrm-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(integration secret, "<t>.<raw body>")>
```

The full URL, with your workspace id, is shown in Settings → Calling →
*Team softphone connections*. The signature uses the same integration
secret as the requests above, and must be under 5 minutes old.

```json
{
  "event": "call.ended",
  "call_id": "pbx-98765",
  "agent": "201",
  "crm_call_id": "6f0c…",
  "direction": "outbound",
  "number": "+8801712345678",
  "started_at": "2026-12-29T10:00:02Z",
  "answered_at": "2026-12-29T10:00:09Z",
  "ended_at": "2026-12-29T10:01:12Z",
  "duration_seconds": 63,
  "recording_url": "https://pbx.example.com/recordings/98765.mp3"
}
```

| Field | |
|---|---|
| `event` | `call.started`, `call.answered`, `call.ended` or `call.recording`. |
| `call_id` | Required. The phone system's id for the call; events with the same id update one call. |
| `agent` | The person's user id / extension (as set in the CRM). Also accepted as `{ "user_id": … }` or `{ "extension": … }`. Required unless `crm_call_id` is sent. |
| `crm_call_id` | For calls started from the CRM: the id from `call.requested`. |
| `direction`, `number` | `outbound` / `inbound`; the customer's number. A call made or taken outside the CRM is tied to the contact (and their lead) with this number. |
| times | ISO 8601, or Unix seconds / milliseconds. |
| `duration_seconds` | Talk time. |
| `recording_url` | An `https` link to the recording (a public host; audio, up to 100 MB). The CRM downloads a copy into private storage right after answering; it is played only by the call's agent and people with "Listen to recordings and do QA". If the download fails, the reason shows on the call and the phone system's own link is used. |

Answers: `200 {"ok":true,"call_id":"…","created":false}`; `401` bad or old
signature; `400` bad body; `404` no one has that user id. A call stays with
the person who made it; the event's agent is recorded on new calls.
