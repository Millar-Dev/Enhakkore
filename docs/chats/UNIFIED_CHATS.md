# Unified chats: Activities & Events

One conversation per activity or event. The same conversation id is used on the
activity/event page (Chat tab), in Chats → Activities & Events, and in the app.
(`Conversation.subjectType + subjectId` is unique.)

## Migration `20261214052402_group_chat_controls`

Additive only. Every new column has a default or is nullable, so existing rows
and the currently deployed API keep working before and after it runs.

| Table | Column | Type / default | Meaning |
|---|---|---|---|
| Activity | chatAfterEnd | TEXT, default `OPEN` | `OPEN` or `READ_ONLY` once the activity has ended |
| Event | chatAccess | TEXT, default `CONFIRMED` | `CONFIRMED` or `REGISTERED` (who gets the chat) |
| Event | chatAfterEnd | TEXT, default `OPEN` | as above |
| ConversationMember | bannedAt | TIMESTAMP, nullable | removed by an organiser/moderator |
| ConversationMember | bannedById | TEXT, nullable | who removed them |
| ConversationMember | silencedUntil | TIMESTAMP, nullable | muted in this chat until |

No data is changed, no column is dropped or renamed. `ConversationMember.role`
now also accepts `MODERATOR` (it is a free-text column, so no schema change).

Rollback: the old API ignores the new columns, so redeploying the previous
build is enough. The columns can stay. If they must go, drop the six columns
above (only after a backup); nothing else depends on them.

Production: run only after a verified Neon backup branch, with explicit approval.

## Who can open the chat (checked on the server for every request)

| Listing | Access |
|---|---|
| Activity, instant join | joined participants |
| Activity, approval needed | only after the organiser approves |
| Free event | confirmed registration (or, with `REGISTERED`, a registration that owes nothing) |
| Paid event | only after payment is confirmed; an unpaid ticket never qualifies under either policy |
| Organiser / co-hosts / staff | always |

- The Chat tab and the Chats row appear only when the server says `canOpen`.
- Losing access (leaving, rejected, cancelled registration, removal) sets
  `leftAt`: the person keeps read-only history up to that moment, cannot post,
  and is disconnected from the live socket room at once.
- Re-joining clears `leftAt`, unless the person was removed (`bannedAt`).
- Blocking applies: blocked people are hidden from participant lists.
  Age-safety rules from earlier rounds still apply to every chat.
- The organiser never sees members' private (direct) messages.

## Organiser and moderator controls

| Action | Organiser | Moderator | Audited |
|---|---|---|---|
| Remove / let back in | yes | yes, not other moderators | yes |
| Mute in chat (24h, lift) | yes | yes, not other moderators | yes |
| Make / stand down moderator | yes | no | yes |
| Pin, announcements | yes | yes | yes |
| Chat on/off, who gets it, after-end mode | yes | no | yes (before/after) |
| Archive | yes | no | yes |

Nobody can act on the organiser.

## Lifecycle

`UPCOMING → ONGOING → COMPLETED`, or `CANCELLED`, or `ARCHIVED`.
Cancelled and archived chats are read-only. Completed chats are read-only when
`chatAfterEnd = READ_ONLY`, otherwise they stay open.

## Endpoints (under `/api/v1/experience-chats`)

- `GET /subject?type=ACTIVITY|EVENT&id=` – can I open it, why not, lifecycle, settings (organisers)
- `GET /subject/people` – participants/attendees (usernames and pictures only)
- `GET /subject/updates` – announcements
- `POST /open` – join and get the conversation id
- `POST /settings` – organiser settings
- `POST /:id/members/:userId/remove | silence | role`

## Notifications

One "the group chat is open to you" notification per person (deduplicated),
sent when access is granted. Members who muted the chat get no message pushes.

## Tests

`apps/api/tests/r46-unified-chats.test.ts` covers the 16 scenarios in the brief.
