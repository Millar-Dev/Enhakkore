# R41 — Experiences banners, Activity Recaps, event categories, chat sending

## Experiences
- Header shows the page title only (logos stay in use elsewhere).
- No category cards on the All view (the chips cover them). Picking a chip shows one
  banner for that category. It uses a real photo from a place in that section
  (credited "Photo: {place}"), or a muted video only when a direct video file
  is attached. With no media it shows an original drawn scene for the category
  (public/media/illustrations), labelled "Illustration".
- API: `GET /xp/showcase` returns `featured` (visited and featured) and `banners`.

## Activity Recaps
- API `/recaps`:
  - Feed: `?activity=&user=&community=&before=&limit=`.
  - `GET /recaps/eligibility/:activityId`.
  - `POST /recaps` takes 1–10 media items (at most 3 videos) and a `clientKey`
    so a retry never creates a duplicate.
  - Reactions, comments, author remove, moderator hide (audited).
  - `POST /recaps/attendance/:activityId` lets the organiser mark attendance.
- Who may post: approved participants, holders of a valid pass, or the organiser.
- "✓ Attended" appears only when a pass was checked in, or the organiser marked
  the participant attended. It is never inferred.
- Visibility:
  - The author's `profileVisibility` applies (HIDDEN / MEMBERS / PUBLIC).
  - Private communities require an active membership.
  - Only recaps shared to the community appear in its feed.
- Uploads use the `RECAP_MEDIA` kind: jpeg, png, webp, mp4, webm or mov, up to 50 MB.
  Cloudinary re-encodes videos to 1280-wide mp4.
- Web:
  - Explore → Activities has the tabs Discover | Upcoming | Recaps (`?view=`).
  - Recaps also appear on the activity page (with a composer for eligible
    users), on profiles and in communities, and at `/recaps/:id`.
  - Hosts have a "Mark attended" button.

## Event categories
- Ten main categories, each with subcategories, plus `EVENT_TAG` tags.
  - Seeded once by the bootstrap key `event-taxonomy.r41`.
  - Unused legacy categories are switched off (DRAFT), never deleted.
- Admin page: Content → Event categories (`/admin/event-categories`). It can
  create, rename, hide, switch off, archive, reorder, and reassign before delete.

## Chat sending
- Messages appear instantly with a "sending" state.
- `Message.clientId` makes resends idempotent.
- The server replies before it sends notifications.
- Ticks:
  - One tick means the server stored the message.
  - Two ticks appear only where read receipts genuinely exist (DMs).
  - There is no "Delivered" state, because it isn't tracked.
