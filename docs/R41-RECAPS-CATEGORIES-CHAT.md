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

## R42 — Experiences photo banners and Chats

- **Category photos.** `apps/api/src/services/experienceBanners.ts` picks one freely licensed photo per category (Restaurants & Cuisine, Hotels & Stays, Venues & Spaces, Places & Attractions) from Wikimedia Commons: public domain, CC0, CC BY or CC BY-SA only, at least 1600 px wide, landscape. It prefers Commons "Quality images". Each photo is downloaded once at deploy (bootstrap), converted to WebP and stored in our own file store (`public/enhakkore/experience-banners/…`). The setting `experiences.banners.v1` records the author, licence and source page, and every banner shows that credit. These are general category pictures, never labelled as Enhakkore visits. If no photo is stored, the drawn illustration is shown and labelled "Illustration".
- **Staff endpoints.** `GET /api/cc/experience-banners`, `POST /fill`, `POST /:key/next` (skip to the next photo), `PUT /:key {url, credit}` (use your own uploaded photo). All are audited; there is no admin screen yet.
- **Message requests.** Each request has Accept / Delete / Block / Report buttons. Accept moves the chat to Personal; Block uses `/community/blocks`, after which the sender gets a 403.
- **Personal rows.** Rows show @username and a muted icon. Online status is not shown, because members' presence is not tracked.
- **Realtime inbox.** Each signed-in socket joins `user:<id>`. Every stored chat message emits `inbox:changed` to the members' devices. `MessageBuzz` listens for it and refreshes the badge and the Chats inbox; the 20-second polling stays as a fallback.
- **Typing.** Private and group chats show "typing…" (`useTyping`).
- **Composer.** The composer sends what is in the box, then clears it, and ignores the keyboard re-inserting the last word.
- **Group chats.** Replies and @mentions notify that person. Members who blocked the sender are not notified. Muted members are not notified.
- **Notification centre filters.** The filters now include Predictions, and also activity, event-reminder and travel updates.
