# Enhakkore Travel & Impact — handover

This is the owner's guide: what was built, what was tested, what still needs
your approval or accounts, and how to run the website from your phone.

---

## 1. What has been completed

The site is organised around **four main categories — Explore, Experiences,
Travel, Impact** — with Search, Notifications and your account. The homepage
leads with an interactive globe and the brand message *Travel Further. Connect
Deeper. Create Impact.* The full requirement-by-requirement check is in
`docs/REQUIREMENTS-AUDIT.md`.

| Area | Address | What it does |
|---|---|---|
| Home | `/` | Globe hero (Explore the World · Join Enhakkore · Donate), Discover Enhakkore, What's happening now, Explore by interest, destinations, upcoming experiences and trips, Trending (real engagement only), Impact corner with WSC, Join. Order and visibility in the Homepage editor. |
| Explore | `/explore` | Stays, Food & dining, Venues & event spaces, Places & attractions. Each listing says who supplied its details; sponsored ones are labelled. **Hotel enquiry** and **restaurant reservation** forms, the business's verified WhatsApp, and its own booking link where available. |
| Experiences | `/experiences` | Search and location filters, Plan an event, Publish an activity, eight categories, upcoming and popular. **Gaming** (`/experiences/gaming`): free online tournaments and console sessions with team registration by invite code. **Communities** (`/experiences/communities`). Recurring activities with a separate registration list per session. |
| Travel | `/travel` | Trips with stages (Registration open … Trip confirmed), applications, and a **private real-time group chat** per departure (chat, trip information, itinerary, participants, documents). |
| Impact | `/impact`, `/donate` | WSC, the Mkuranga outreach, volunteering, donations (Selcom 0745341440). |
| Partner | `/partner` | Businesses apply by WhatsApp or form; your team verifies and publishes. |
| Account | `/account` | My experiences, enquiries & reservations, trip applications and groups, saved, notifications, profile. |

**The control centre** at `/admin` — see section 5.

**Your existing content was moved into the database, not lost:**
Arusha Escape (18–20 December 2026, TZS 270,000 / USD 250, 28 places, full itinerary, M-Pesa numbers, photo credits),
Napuru Gateway (24 October 2026, now shown as a **past trip**),
the Mkuranga outreach (completed, all photographs), and every logo and photo
in the media library marked "Original" (protected from deletion).
Old links such as `/packages/arusha-escape` redirect to the new pages.

**Logos.** The header, footer and every page use the original Enhakkore logo
file (`enhakkore-wordmark.webp`) and the original WSC logo (`wsc.webp`). They are
never stretched (sized by height only) and never recoloured. The earlier
recoloured copies are no longer used anywhere.

**Contacts.** Both WhatsApp numbers (+255 745 341 440 and +255 794 279 089),
Instagram (Travel and Impact) and TikTok are shown in the footer, contact page
and menu, and every WhatsApp button carries a message suited to the page.
No email, address or Facebook page is shown, because none was supplied for
the new site — you can add them in Settings → Contacts.

Contacts the **old** website listed, kept here so they are not lost (add any
you still use in Settings → Contacts): Malaysia +60 11-3936 9848,
Tanzania +255 672 302 026, and the contact email shown on the old site
(see `apps/web/src/content/contact.ts` in the git history).

---

## 2. What was tested

- **109 automated API tests pass**, including 16 for this rebuild (hotel and
  restaurant requests and their WhatsApp notice, partnerships, communities,
  tournaments and teams, weekly sessions, member submissions, two-factor
  sign-in, the popularity engine, archived trip groups), and **62 browser checks
  on an emulated Android phone**. The earlier tests: The
  new ones cover: staff can only do what their role allows (checked on the
  server); an activity added in Dar es Salaam and one in Lagos, Nigeria, each
  stored in its own time zone; Basketball as a main category; community
  submissions hidden until published; joining stops at the number of spaces;
  changing the Arusha price from the control centre; apply → approve → record
  payment → confirmed → private group opens, with income in the books; trip
  profit after a cost; event tickets that cannot be oversold, door check-in;
  spam bots refused; the donation account exactly as supplied; donations never
  counted as income; contact settings needing confirmation, with history and
  restore; revoked sessions stop working at once; partner roles see only their
  own listings; Connect requests, privacy and blocking.
- **Browser tests on an emulated Android phone (Pixel 7)**: signing in to the
  control centre, adding an activity in Lagos (including adding the city from
  the form), seeing it on the public site in Lagos time, changing a trip price,
  recording an expense, settings, media library, and opening every admin
  screen; joining as a member, requesting to join an activity, applying for
  Arusha Escape, registering for an event, sending a catering enquiry, saving
  to the wishlist.
- **Every public page** checked on phone and desktop: loads, no sideways
  scrolling, no page errors.
- The website's production build (`next build`) completes.

Not tested here: the real live servers (Render, Vercel, Neon), real
Cloudinary uploads, and real devices — this was done in a development copy.

---

## R28 — Sample owner retired, group logo & cover, new home sections, admin tidy-up

- `src/lib/sampleOwner.ts` `retireSampleOwner()` runs at the end of `prisma/bootstrap.ts`: when a non-demo ADMIN exists, every `isDemo` ADMIN (the seed's `admin@enhakkore.com`) becomes a suspended TRAVELER with a random password, no admin roles and revoked sessions.
- `Community.logoUrl` (migration `20261202113521_r28_community_logo`). Group creation requires `coverImage` and `logoUrl`; cards return `logo`. `POST /community/xp/communities/:slug/look` lets group admins/owners (or staff) change them.
- Home (`apps/web/src/app/page.tsx`): More in Entertainment, Gaming Hub band, Group trips & weekends away, Charity & volunteering (`SectionHead`, `PictureCard`).
- Admin: highlighted menu headings, navy/gold logo, `btn.small` / `btn.smallDanger` replacing underlined text actions.
- Tests: `tests/r28.test.ts`; full API suite 277/277 on PostgreSQL.

## R31 — Owner everywhere (invisible), community tabs, chat sheets, safer chats

- `services/ownerPresence.ts`:
  - `ensureOwnerEverywhere()`, run by the bootstrap, makes real ADMIN accounts the OWNER of every `kind: COMMUNITY`. Any other OWNER becomes an ADMIN.
  - The `owner.visibleInCommunities` PlatformSetting is off by default.
  - While it is off, the owner is filtered from `team`, `/people`, `/members` (except for staff) and chat `adminIds`/`members`, and chat `author()` returns "Enhakkore".
  - Admin API: `GET`/`POST /cc/xp/owner-presence`, owner only.
- `services/safety.ts`: `outsideLink()` and `uploadedFile()`. Group chat posts:
  - refuse attachments not uploaded through Enhakkore (400);
  - refuse outside links in COMMUNITY chats with 422 `link_blocked` (staff are exempt).
- Chat detail adds `roles`, `viewerRole` and `isStaff`, which the member sheet uses.
- Web:
  - `components/chat/Sheets.tsx`: Sheet, ReportSheet, ConfirmSheet, MemberSheet, ForwardSheet, EmojiTray.
  - `components/ui/AskSheet.tsx`: `askConfirm`, `askText` and `tell`, mounted in the root layout. These replace every `window.confirm`, `window.prompt` and `window.alert`.
- Community home in Chats: Members, Announcements, Chat and Groups tabs (My groups / More groups / Create new group).
- Chats: communities use `CommunityTile`, and people search uses `/social/players`.
- Category pages: `/experiences/{section}/[category]` for all sections except Nightlife.
- Tests: `tests/r31.test.ts`.

## Design (latest)

The whole site follows the navy-and-gold references (no purple anywhere: DEMO labels
are amber, trip badges navy and gold): a dark header with the original
emblem (prepared for dark backgrounds, artwork unchanged), a homepage hero whose
background is a real WebGL globe (NASA night-Earth imagery served from the site, gold
city lights and arcs, drag/pinch/wheel zoom), **Locate** mode with four groups and their subcategories,
pins and detail cards, alternating navy and ivory sections, an Explore page with photo
tiles, filters and a worldwide country → city location picker (also on Experiences,
Travel, Gaming, Communities and Search), and a navy-and-gold control centre.

## R6 — members, organisers, passes and chats

- **Accounts:** sign-up asks for a unique **username**, country and city (the default
  discovery location, changeable any time). Members are shown by @username; phone and
  email are never shown. Profiles have a cover photo, image cropping, and per-field
  visibility (Everyone / Members / Only me). Public card: `/u/<username>`.
- **Account Centre** (`/account`): My Enhakkore, Messages, Host & organise, Profile &
  settings — including **Notifications & Nearby** (optional notices, quiet hours) and
  **Password & security**.
- **Globe Locate**: four groups (Explore, Experiences, Travel, Impact) with
  subcategories; leaves Locate automatically when the visitor scrolls on.
- **Homepage**: Explore Enhakkore (four categories) with a *Discovering in … · Change*
  bar; Discover & Review now comes before Enhakkore Impact.
- **Experiences**: hero "Discover. Join. Create. Experience More." with three actions —
  **Discover Experiences** (`/experiences/discover`, filters for date, category,
  subcategory, free/paid, online/in person, age, availability, sort), **Host &
  Organise** (`/experiences/host`: organiser application, status and dashboard) and
  **Plan an Event with Enhakkore**. Category pages list the R6 subcategories.
- **Create an experience** is a four-step form: details → participation & safety →
  entry check (None / QR pass / manual) → review and submit for approval.
- **Organiser applications** with per-category approval and a recorded identity check
  (no ID numbers or documents stored) — control centre → Experiences.
- **Enhakkore Pass** with QR (random token only), issued only where entry is controlled;
  **check-in scanner** with camera (where the browser supports it), typed references,
  attendee search, audit trail and a signed 12-hour **offline list** that syncs later.
- **Group chats** for events, activities and communities on the same system as trip
  groups; organisers switch them on/off; report, block, pin, remove, close.
- **Invite friends**: copy link, WhatsApp, the phone's share sheet, or by @username.
  An invitation never registers anyone.
- **Communities**: free, private (request) or paid (request; online payment is not
  switched on — the team approves after arranging payment).
- **Reservations**: sending the same request twice returns the first reference; the
  WhatsApp follow-up link is pre-filled with the reference and a summary.
- **Explore**: "Explore Places Worth Knowing", per-section hero text, filters for
  facilities, cuisine and price range (matched against what listings state), and a
  **Member rating** sort (published member reviews only).
- New manuals: [TEAM-MANUAL.md](TEAM-MANUAL.md) and [INTEGRATIONS.md](INTEGRATIONS.md).

## R7 — reservations, deposits, communities, study groups and the assistant

- **Explore** has exactly four categories (Stays & Accommodation, Food & Dining,
  Venues & Event Spaces, Places & Attractions), each with its own page, filters and
  *Featured in [city]* rows.
- **Reservations** need an account. Hotel, restaurant and new **venue** requests get a
  reference, appear in *My reservations*, notify the responsible team members, and use
  the statuses Request submitted → Under review → Supplier contacted → Awaiting
  supplier confirmation → Confirmed / Unavailable / Cancelled. Only staff confirm.
- **Arusha Escape deposit**: TZS 5,000 per person, part of the TZS 270,000 price
  (balance TZS 265,000). Travellers upload a receipt or transaction ID; finance
  verifies and approves it under **Payments & receipts**; the booking is confirmed
  only then, and the traveller joins the trip group chat. Receipts are private and
  every view and decision is audited. Mobile-money prompts are not connected.
- **Official starter communities** (10), personalised recommendations by interests and
  city, and the **Saturday jogging community** (06:30, Sayansi Bus Stop, proposed route
  to Mbezi Beach — marked *to be confirmed*; its weekly sessions stay draft until you
  verify the route and publish the activity).
- **Study groups** under Workshops & Learning: any member can create one; group chat
  with text, photos, video, voice notes and files, shared files, announcements,
  moderators, mute/remove, private-group approval, reporting and posting limits.
  Phone numbers are never shown to other members.
- **Account Centre** lists every section requested, with Sign out.
- **AI Assistant** for the Super Administrator: *Hey Bethany* (working — drafts and
  edits; sensitive changes wait for your Confirm) and *Hello Ariel* (read-only
  reports). It acts only through checked backend operations and keeps a history.
  It needs `ANTHROPIC_API_KEY`; until then it says it is not connected.
- **WhatsApp test** button under Notifications.
- Tested: 144 API tests (SQLite and PostgreSQL), 20 browser checks for R7 and 25 for
  R6, and a responsive audit of the new pages.

## R8 — Account Centre phases 1A–1H

- **Admin access:** `/admin/setup` (one-time, `SETUP_TOKEN` — set for you on Render),
  `/admin/login`, `/admin/recover` (`OWNER_RECOVERY_TOKEN`). Invitation-only team
  accounts with several roles each; password links instead of shown passwords.
- **Accounts:** date of birth at sign-up (13+; under-18s hidden from discovery, no
  nearby features, messages only with friends), signed-in devices, privacy switches.
- **My Messages:** friends, or mutual follows with a request the recipient accepts;
  text, photos, videos, documents, links, replies, reactions, read receipts (both must
  allow), search, shared media, mute, archive, block, report, delete for me, unsend
  (time limit set by the team). Encrypted at rest. Voice notes not in private messages.
- **Communities & study groups:** members create and publish immediately; public join
  instantly; private by invitation link or password (hashed); sessions with RSVP and
  reminders; notes, files and links; meaning-aware search ("human heart" → cardiology).
  My Study Groups is the conversation inbox with Discover and a gold +.
- **Gaming Hub:** My Tournaments and Game Friends. Tournaments publish immediately with
  category and organiser type; single/double elimination, league, round-robin with
  fixtures, results, standings and disputes; esports organiser verification; gaming
  sessions; squads inside guilds, teams; friend requests; nearby invitations (adults who
  opted in, 2 km, approximate positions only, atomic places, declines never shown);
  friends invitations; outside links that return to the invitation after sign-up;
  temporary chats that block coordinates and map pins.
- **My Group Chats** (communities, study, teams, tournaments, temporary gaming chats),
  **Trip Group Chats** kept separate.
- **Notifications & Activity Centre:** All/Unread/Messages/Requests/Updates/Archived,
  search, mark read, archive, no duplicates, browser push, quiet hours, per-type
  settings; Activity history.
- **Nia:** navy-and-gold orb (no face), history (new, rename, reopen, delete, clear, off),
  voice where the browser supports it, real records only, actions confirmed by the member.
- **Admin:** Gaming, Reported messages, Nia, Community moderation, Team roles.
- **Speed:** compressed API responses, short public caching, early connection and a
  background wake-up of the API, and members are no longer signed out when the API is
  slow to wake.
- **Tested:** 159 API tests (SQLite and PostgreSQL with migrations), 44 browser checks
  of the new journeys, 504 layout runs of the new pages.

## R9 — Notifications, Host & Organise, Discover, booking pages, Nia

**Account Centre: Bookings & trips.** Six separate pages, each reading the member's own existing records. Nothing is copied: one booking shown in Requests, Trips and Payments is the same row.

- **My Reservations** (`/account/reservations`): All, Upcoming, Completed.
- **My Booking Requests** (`/account/requests`): Pending and Processed.
- **My Trips** (`/account/trips`): All, Upcoming, Completed.
- **My Trip Payments** (`/account/payments`): To complete and Paid. Only verified payments show as paid.
- **My Passes** (`/account/passes`): All, Upcoming, Used.
- **Wishlist** (`/account/saved`): picture cards with a heart to unsave.

Every page has a plain empty state.

**Request workflow.**
- The admin Accept and Decline buttons only work while a request is pending, so two people deciding at once cannot both succeed; the second gets a clear message.
- Who decided, when and why is stored, and the member is notified once.
- Trip application approval is protected the same way, and seats can no longer be released twice.

**Host & Organise** (`/account/host`).
- One dashboard: live activities, requests waiting, participants, check-ins, events, trips, gaming, groups.
- **Create New** has exactly six categories; Gaming opens Sessions and Tournaments.
- A four-step activity wizard: Details → Schedule → Settings → Publish.
  - Schedules: one-time, recurring (weekly or fortnightly on chosen days, monthly, or chosen dates; one session per date) or ongoing.
  - Save as a draft or publish.
  - Paid activities, or those over 50 places, are reviewed by the team first.
- Managing an activity: publish, unpublish, pause, resume, cancel, complete; cancel a single date; add dates; edit (participants are told when the time or place changes); announcements; approve or waitlist; attendance by name with no double check-in; QR scanner; CSV export with no contact details.
- Members can now create a **Group** as well as a Community.

**Discover** (`/discovery`). Discover sits in the header immediately left of the account icon, on phones and computers.
- The page has a location picker (Dar es Salaam by default and no GPS prompt), a universal search with synonyms ("jogging" finds "jog" and "running"), eight category shortcuts and filters for date, price, online or in person, and availability.
- Sections: Happening near you, Recommended (from profile interests), Trips & tours, Popular communities & groups (real member counts), Explore more (place categories in the city), and Beyond your location.
- Join on public groups works directly. A visitor who tries to join or save is sent to sign in and brought back to the same page.

**Notifications.**
- Filters: All, Unread, Messages, Friend Requests, Gaming, Trips & Bookings, Communities, Study Groups, Experiences & Events, Impact & Announcements, plus Archived.
- Archived notifications can be deleted.
- New admin **Announcements** module: audience, category, reach preview, templates, delivered and opened counts, withdraw.

**Nia.**
- **Why she seemed broken:** the orb was on the left and only linked to a separate page, and asking required signing in.
- **Now:**
  - She sits on the right, opens a compact panel (about 80% of a phone's width, never full screen), and can be held two seconds and dragged; her position is remembered.
  - Visitors can ask.
  - Members can ask about their own bookings.
  - Voice input is shown for review before sending, and microphone errors are explained.
  - She answers greetings in search mode instead of saying "nothing found".

**Database.**
- Migration `20261128174102_host_discover_requests` is additive only: activity schedule fields, enquiry decision fields and the Announcement table.
- A stale web redirect from `/account/trips` to `/account/applications` was removed.

**Tests.**
- API: 167 of 167 pass on SQLite and on PostgreSQL. 8 new tests cover accept and decline races, request → trip → payment, recurring schedules, the hosted activity life cycle, Discover filters, Nia for visitors and announcements.
- Browser: 29 of 29 new checks pass (Nia panel and drag, Discover, the six pages through admin accept and decline, the hosting wizard, notification filters), plus 49 of 49 from the previous round.
- Layout: 357 runs at phone, tablet and desktop sizes, landscape, 125% zoom and 150% text, with 0 issues.

**Still limited, honestly.**
- Events created by members are stored as activities with an event category; the separate Event records stay team-managed.
- Co-hosts are not built yet.
- Trips & Tours in Create New goes to the organiser application, because trips are reviewed by the travel team.
- Distance filtering needs coordinates, which only places have.
- SMS and WhatsApp to members are not connected.

## R9b — Real places from the map

Menu → Explore → **Add places from the map** (`/admin/places-import`).

**What it does**
- Searches a city on OpenStreetMap (open data, free to reuse with credit) for:
  - hotels, lodges, guesthouses, hostels and apartments;
  - restaurants;
  - cafés;
  - bars, pubs, lounges and nightclubs;
  - attractions.
- Shows a preview, then imports the places you choose, each with:
  - the exact map pin, address, phone and website;
  - the menu link and opening hours, when the map has them;
  - services that are actually tagged (Wi-Fi, outdoor seating, live music, pool, cuisine…);
  - a freely licensed Wikimedia Commons photo with its credit, when the map links one.
- The second tab finds free photos for any listed place (staff choose) and sets the exact pin from a pasted Google Maps link.

**How imports are marked**
- Real, never demo.
- Labelled "Not yet verified" with "© OpenStreetMap contributors", until your team confirms them.
- Booking.com, Airbnb and Google content is never copied.

**Where it runs, and testing**
- It runs on the live API server, which can reach the map services. This development environment cannot (the network change was declined), so it was tested with recorded sample answers: 5 new tests.
- Full API suite: 172 of 172 pass on SQLite and PostgreSQL.
- The first real fetch happens when your team uses it.

**Database:** migration `20261129050901_explore_import` adds `Place.imageCredit` and `Place.osmRef` (unique). It is additive only.

## R10 — Working chats, instant groups, places from links, globe directions, speed

**Chats.**
- **No message box:** only group members could post. The Super Admin, and creators of groups made in the admin dashboard, were not members. Team members with access can now post too.
- **Stuck on "reconnecting":** the live connection only let in people already registered on the chat. Everyone allowed in is now added automatically.
- **"0 in the chat":** it counted chat visitors. The header now shows the group's member count.
- **New screen:** group and private chats are full-screen on phones, like WhatsApp: header at the top, typing bar fixed at the bottom, a round send button, messages grouped by day, and tap-a-message actions.
- **Fallback:** if the live connection drops, new messages are fetched every 4 seconds.

**Groups.**
- Every creation path is live immediately; the old review form now publishes too. One-time step `communities-live.v10` published anything still waiting.
- Join type chosen on creation: join instantly, admins approve, or private.
- Joining opens the group chat.
- Members get Open chat and ＋ Invite. Admins get Join requests.
- The admin list shows every type and status, member and request counts, and the latest joins.

**Places.**
- New **Add a place** form. It reads a pasted link with protections: public addresses only, small downloads, booking and review sites refused, social networks not read.
- Any change of pin, social links and photos requires confirmation; publishing requires the details to be confirmed with the business.
- Map imports are now always drafts. They are published through **Check & publish**, and the editor refuses to publish an unverified import.
- The map importer now prefers IPv4, tries backup Overpass servers and a backup geocoder, and reports the real cause of a failure.
- Place pages show Instagram, TikTok, Facebook and website buttons.

**Maps.**
- Place location on the Enhakkore globe, with My location, driving and walking directions (OpenStreetMap routing, or an honest straight-line fallback) and full screen.
- The Explore hero globe tours trending places, with 4-second cards.
- New endpoints: `/public/explore/spotlight` and `/public/route`.

**Speed.** A keep-warm GitHub workflow pings the API every 10 minutes.

**Tests.**
- API: 182 of 182 pass on SQLite and PostgreSQL, including 14 new tests: groups and chats, approval mode, reading links (with a stand-in website), private-address blocking, manual add, spotlight and route, and drafts with verification.
- Browser: 21 of 21 new checks pass (join → chat, sending, Super Admin posting, the bottom bar, approval, add from a Google Maps link, Instagram on the card, globe directions, the Explore globe tour), and the earlier suites still pass (29 of 29 and 49 of 49).
- Layout: 189 runs on the changed screens, 0 issues.
- No database migration was needed this round.

**Known limits.**
- Road directions depend on the public OpenStreetMap routing service; heavy use may need a paid routing provider.
- The map importer was tested with recorded sample answers; this development environment cannot reach the map services.
- Trip group chats (`/account/groups/…`) keep their earlier layout.

## 3. What still needs you (approval, accounts or decisions)

1. **Create your founder (Super Admin) account — once.** No default admin
   account exists and there is no public admin sign-up. In Render → the API
   service → Environment, add `SETUP_TOKEN` (a random secret of 24+
   characters) and let it redeploy. Then open `/admin/setup` on the website,
   enter the token, your name, email and a 12+ character password. The setup
   closes permanently as soon as your account exists; remove `SETUP_TOKEN`
   afterwards. (Alternative: `OWNER_EMAIL` + `OWNER_PASSWORD`, also once only.)
   Then turn on two-factor sign-in at `/admin/two-factor`. Full steps with
   screenshots: **Admin User Manual** — `docs/ADMIN-MANUAL.md`, the control
   centre's **Help & manual** page (`/admin/help`) and the PDF at
   `/manual/Enhakkore-Admin-Manual.pdf`.
2. **Arusha Escape is published** with registration open. Accommodation and some
   transport/meal details are still listed under "Still being confirmed" — update
   them in Travel — trips when booked.
3. **Demo content must go before launch.** Example activities, 8 gaming
   tournaments, 4 communities and a draft demo trip are marked **DEMO** everywhere,
   cannot be joined, and never count as popular. In any list: *DEMO only* →
   *Archive all DEMO* or *Delete all DEMO*.
4. **Researched Explore listings** (11 real places in Dar es Salaam, Arusha and
   Zanzibar) show their public source and check date and are marked "Not yet
   verified". No phone numbers, hours or prices were added. Contact each business
   before calling anything a partnership.
5. **Saturday Community Jog** is a draft (demo version is shown meanwhile). Add the
   beach, distance and meeting point, add weekly sessions, then publish.
6. **Automatic WhatsApp notices** need the WhatsApp Business Platform (Meta):
   a Meta Business account, a number registered for the Cloud API, a permanent
   access token and an approved template with one body variable. Set
   `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and
   `WHATSAPP_TEMPLATE_NAME` on the API. Until then enquiries are still saved and
   marked "Automatic WhatsApp not set up". Which number gets which enquiry type:
   Contacts & social → Routing.
7. **Password-reset emails** need `RESEND_API_KEY` on the API (Resend, free plan).
8. **Connect Cloudinary** (free plan) so uploaded photos, videos and chat files
   survive deploys — `docs/DEPLOYMENT.md` Part G.
9. **Confirm the donation account** (Settings → Impact & donations) and have the
   **25 policy documents** reviewed by a lawyer under Tanzanian law (Settings →
   Policies), then tick "Reviewed". They are drafts — not legal advice.
10. **Send the missing media**: Mkuranga videos, Meru Eco Camp, Cultural Heritage
    and AIM Mall photos and their dates; a photo for the Napuru Gateway day.
11. **Seats already sold off-site**: set "Seats taken" on the departure.
12. **Visitor analytics**: Vercel → project → Analytics → Enable.
13. **Logo for dark backgrounds (optional).** The phone header is dark navy, as
    in your mockups. Your original logo is navy, so it sits on a small cream
    badge there. If your designer supplies an official light/gold version, upload
    it in the Media library and paste its address into Settings → Brand & logos →
    "Logo on dark URL"; the phone header and footer will use it.
14. **Duplicate Vercel project.** Two Vercel projects build from this repository:
    `enhakkore_` (the live site, enhakkore-one.vercel.app) and `enhakkore`. The
    second one only uses up build time — delete it in Vercel → Settings.

## 4. Paid services

Nothing new is required. What the platform uses:

| Service | Used for | Cost |
|---|---|---|
| Vercel | Website | Free Hobby plan is fine to start; Pro ($20/month) for commercial use and more traffic. |
| Render | API | Free plan sleeps when idle (first visit after a quiet spell takes ~30–60 s). Starter ($7/month) keeps it awake — recommended once you take real applications. |
| Neon | Database | Free plan; paid plans add longer backup history. |
| Cloudinary | Photos and videos | Free plan (25 credits/month) is plenty to start. |
| Domain | Your own address | Whatever your registrar charges. |
| Optional: Resend | Password-reset emails | Free up to 3,000 emails/month. |

No payment gateway is connected and none is pretended: customers pay by the
methods you list, and you record verified payments.

## 5. Running the website from your phone

Sign in at **`/signin`**, then open **`/admin`** (or tap your name → Control centre).
The ☰ button opens the menu; the search box at the top finds any section by
name ("WhatsApp", "prices", "expenses").

- **Add an activity anywhere (e.g. Nigeria):** Activities → Add → title,
  category, description, organiser → Country "Nigeria" → City → "+ Add a new
  city…" if needed → date and time *in that city's local time* → **Save &
  publish**.
- **Community submissions:** people send details on WhatsApp → you add the
  activity with "Who organises it: A community member" and status *Pending
  review* → check the safety list on the right → publish. Link the organiser's
  Enhakkore account and they can approve participants themselves
  (`/account/hosting`).
- **Change a trip price or date:** Travel — trips → the trip → Price /
  Departure dates → Save. Each date has its own seats, price, deadline and
  private group.
- **Trip applications:** Trip applications → open one → Approve → when money
  arrives, **Record a verified payment** (it also goes into Finance). When paid
  in full the booking confirms itself and the traveller can open the departure's
  private group. *Roster & budget* shows who has paid, costs and profit.
- **Publish an event:** Events → Add → poster, date/time, ticket types →
  Save & publish. Registrations → record payments; at the door type the
  reference to check people in.
- **Update a business listing:** Discover — places → the place → edit → Save.
  Set "Who provided these details" honestly.
- **Photos:** Media library → Upload (from your camera roll). Any photo field
  lets you upload or reuse library photos.
- **Money:** Finance → + Income / + Expense (attach a receipt photo). Reports
  show totals, monthly, by division, per trip and per event, outstanding
  payments — **per currency**. *Export CSV* opens in Excel.
- **Donations:** Donations → Record → verify only after checking the statement.
- **Homepage, contacts, WhatsApp messages, logos, menu, policies:** Website
  settings. Every change is logged; *Change history* → *Restore previous value*
  undoes a mistake.
- **Payment details:** Payment settings — bank/mobile-money accounts and where
  each is shown (trips, events, experiences, catering, donations).
- **Your team:** Staff & roles → Give someone access → choose a role. Edit what
  each role can do in the permissions grid. Revoke access any time.
- **Security:** Security & audit → who changed what, active sessions (sign
  anyone out), failed sign-ins.

## 6. Connecting your own domain

1. Vercel → your project → Settings → Domains → Add `yourdomain.com` (and
   `www.yourdomain.com`). Vercel shows the DNS records to add.
2. At your registrar, add those records (usually an A record and a CNAME).
3. Render → enhakkore-api → Environment → `CORS_ORIGIN`: add
   `https://yourdomain.com,https://www.yourdomain.com` (comma-separated,
   keep the old Vercel address too while switching). Redeploy.
4. Vercel → Environment Variables → add `SITE_URL=https://yourdomain.com`
   (used for link previews), redeploy.

## 7. Backups, security and maintenance

- **Backups:** Neon keeps point-in-time history (length depends on plan) —
  restore from Neon's dashboard. Once a month, export Finance, Donations,
  Members and the Audit log as CSV and keep them safely.
- **Passwords:** long and unique for the owner; staff get a one-time password
  and should change it. Everyone with team access should turn on two-factor sign-in (`/admin/two-factor`).
- **If a phone is lost or an account is misused:** Security → sign that person
  out everywhere; suspend or revoke access; reset the password.
- **Permissions are enforced by the server**, not just hidden buttons. Only the
  owner can create roles or give access.
- **Keep it updated:** ask a developer every few months to update dependencies
  (`npm audit`) and redeploy.

## 8. Known limitations (honest list)

- No online card or mobile-money payment processing — payments are recorded by
  hand after checking. Third-party bookings are enquiries only.
- No live hotel room availability — listings say availability must be
  confirmed with the property.
- No private chat between individual members; trip departures, events,
  activities and communities have group chats.
- **Enhakkore Nearby** does not work on the website: browsers cannot detect nearby
  phones and GPS cannot tell 4 m from 10 m. The preference is saved for a future
  mobile app, and the page says so.
- Camera QR scanning works where the browser has a built-in QR detector (Chrome on
  Android). On other phones, staff type the pass reference.
- The offline check-in list is kept in the browser's storage on that device (hashed
  pass codes and short names only, valid 12 hours); it is not separately encrypted.
- Identity checks for organisers happen outside the website; only a note of how it
  was checked is stored.
- Member notifications are in-app. The team gets WhatsApp notices once the
  WhatsApp Business Platform is connected; emails are only password resets.
- Currency conversion is not done — every total is shown per currency, and trip
  payments are accepted only in the trip's own currency.
- Render free plan: the API sleeps after 15 minutes idle; the first request after that
  can take up to a minute. Upgrading the API service to Starter removes this.
- Background jobs (session reminders, expiring invitations) run while the API is awake;
  invitations also expire when opened, so nothing depends on the timer alone.
- Semantic search uses a built-in concept map, not an AI embedding service.
- Chat photos/files are stored with unguessable addresses (public CDN), not encrypted;
  message text is encrypted at rest. Encryption is server-side, not end-to-end.
- Google/Apple sign-in, SMS/WhatsApp to members and paid tournaments are not available.
- Trip deposits are verified by hand from uploaded receipts; a receipt never confirms
  a booking by itself.
- No new Tanzanian businesses were researched in R7; existing listings are unchanged
  and unverified ones stay marked as such.
- Study groups have no age verification (no date of birth is collected); safety
  relies on accounts, moderators, reporting, muting and the team's review.
- The older "Ask Enhakkore" question box was removed from public pages because
  it answered from fixed files and could quote out-of-date prices now that
  prices are edited in the control centre.
- The third-party tour-operator marketplace is a later phase. Its screens were
  removed from the website and operator sign-up is closed; the database and API
  keep the groundwork (set `ENABLE_MARKETPLACE=true` on the API to reopen it).
- The mobile app is not built; the API is ready to serve one.
- The globe's close-up street map uses CARTO's free map tiles (© OpenStreetMap,
  © CARTO) loaded from the internet; country outlines are bundled. Phones
  without WebGL get a simpler animated globe.
- Worldwide city choice uses the GeoNames dataset (≈135,000 places, CC BY 4.0);
  a missing village can be added by name.
- Scheduled publishing dates are not available — publish by hand.
- The 25 policy documents are drafts and have not been reviewed by a lawyer.
- "Stay connected" sign-ups arrive as enquiries marked "Updates sign-up" in All
  enquiries; there is no separate mailing-list service.
- Responsive testing: 49 pages × 20 screen configurations (11 sizes from 320×568
  to 2560×1080, phone and tablet landscape, browser zoom 80/125/150 %, larger
  text) checked automatically for sideways scrolling, cut-off text, covered
  controls, distorted images and tap-target size. Real phones were not
  available; emulated devices were used.

## R10b — Explore hero globe with turn-by-turn directions

- `components/maps/ExploreGlobe.tsx` is now the Explore hero: the globe is the background and the page's hero content is its children, which fade out while navigating.
- `components/maps/navigation.ts`: route fetching, distances, off-route check, instruction wording (turns, roundabout exits, forks, ramps) and `requestDirections()` (a window event the hero globe listens for).
- `components/maps/DirectionsButton.tsx` on place cards; outside Explore it opens `/explore?go=<slug>`. Place pages link there too.
- `/public/route` steps include `exit` and `at` (the manoeuvre's point) so the guidance can advance as the visitor moves.
- Only the latest route request is applied (stale answers are ignored), and the same Directions tap is not started twice.
- The visitor's position is never stored; it is sent only in the route request.

## R11 — Instant join with the creator's choice

- `Activity.joinMode` and `GamingGroup.joinMode` (`INSTANT` default | `APPROVAL`), migration `20261129070319_instant_join`. Communities and groups keep using `Community.accessType` (`FREE` = instant, `APPROVAL`).
- `services/subjectChat.ts` `addToSubjectChat()` adds a member to a subject's group chat (idempotent) and returns its id.
- Join endpoints return `{ joined, status, chatId }`: `/community/activities/:slug/join` (instant uses `decideParticipant` so capacity is enforced; full → waitlist), `/community/communities/:slug/join`, `/community/groups/:slug/join`, `/gaming/groups/:slug/join`. The web opens `/account/chats/<chatId>` straight away.
- Settings: `PATCH /host/activities/:id {joinMode, chatEnabled}`, `POST /gaming/groups/:slug/settings {joinMode, privacy}` (owner/captain), `joinMode` on `/community/communities/apply`, `/community/study-groups`, `/gaming/groups`, `/host/activities`.
- Tests: `tests/r11.test.ts`.

## R12 — Gaming Hub

**Reused, not duplicated:** member accounts (one login), games as `Category` kind `GAME`, `GamingGroup`/`GamingGroupMember` (verified guilds are guilds with `verification = VERIFIED`), tournaments, gaming sessions, communities (gaming communities are communities whose category is a game), the group-chat system (`Conversation`, `ConversationMember`, socket.io `/realtime`), notifications, uploads (`services/storage`), audit log, Admin → Gaming.

**Data (migration `20261129…_gaming_hub`):**
- New: `GameConfig` (per game: guilds yes/no, modes, ID labels, card stats, artwork, enabled/featured), `GamingProfile` (one card per member per game), `GuildApplication` (`activeKey` unique while pending/approved), `GamingMembershipEvent` (membership history), `GameMatch` (+ `GameMatchRoster`) for Match Finder and guild-vs-guild.
- Changed: `GamingGroup` (+ `verification`, `gameId`, `gameGuildId`, unique `guildKey`, `logoUrl`, `countryId`, `city`, `modes`, `foundedOn`, `recruiting`, `verifiedAt`), `GamingGroupMember` (+ `permissions`, unique `activeGameKey` = one active verified guild per game, `leftAt`; leaving/removal keeps the row), `ConversationMember` (+ `leftAt`: read-only history).
- Upload kinds `GAMING_CARD` (public) and `GAMING_EVIDENCE` (private). Notification types `GUILD_UPDATE`, `MATCH_UPDATE`. Bootstrap `gaming-hub.v12` gives each game its settings.

**Routes:**
- Public: `/public/gaming/hub`, `/public/gaming/games/:slug`, `/public/gaming/guilds`, `/public/gaming/communities`, `/public/gaming/leaderboards`, `/public/gaming/challenges/:id`, `/public/gaming/groups/:slug` (extended).
- Member: `/gaming/cards` (`PUT`, `GET mine`, `GET :id`, `DELETE :id`), `/gaming/players` (Match Finder), `/gaming/guild-applications` (+ `mine`, `PATCH :id`), `/gaming/challenges` (+ `mine`, `:id/respond|cancel|schedule|roster|publish|result|confirm|evidence/:i`), `/gaming/me`, `/gaming/groups/:slug/join|members/:userId|leader|leave|settings|invite` (rewritten on `services/guilds.ts`).
- Admin: `/cc/gaming/games`, `/cc/gaming/guild-applications` (+ evidence, decision), `/cc/gaming/guilds` (+ action), `/cc/gaming/matches` (+ evidence, verify), `/cc/gaming/ranking`.
- Chats: subject `GAME_MATCH`; `/experience-chats?type=GAMING` lists every gaming chat plus read-only history; the socket refuses members who left.
- Jobs: `sendMatchReminders` (about an hour before an agreed match time).

**Web:** `/experiences/gaming` (rebuilt), `/experiences/gaming/games/[slug]`, `/guilds`, `/guilds/register`, `/communities`, `/match-finder`, `/matches/[id]`, `/leaderboards`, `/groups/[slug]` (new `GuildPage`); Account → Gaming Hub tabs (Gaming Chats, Cards, Guilds, Tournaments, Matches, Guild Competitions, Game Friends); Profile links to Gaming Profiles; Admin → Gaming tabs (Games, Guild applications, Verified guilds, Matches & results, Ranking rules). Shared UI in `components/gaming/HubUI.tsx`, `HubClient.tsx`, `GuildPage.tsx`, `components/admin/GamingHubAdmin.tsx`. Nia's floating button now fades and lets taps through when a form field is under it.

**Tests:** `apps/api/tests/r12.test.ts` (cards, registration + duplicates, roles/permissions/removal, transfer race, chat history, Match Finder, guild matches, disputes, leaderboards) on SQLite and PostgreSQL; browser journeys A–G (34 checks).

**Limits, stated honestly:** card statistics are what members state (no game publisher API is connected); game artwork must be uploaded by the team; match reminders run while the API is awake; members who are known to be under 18 are not listed in Match Finder and cannot send or receive challenges there.

## R13 — Game zone, game emblems, recruiting and players' chats

- **Schema** (migration `guild_recruiting`): `GamingGroup.inviteCode` (unique, nullable) and `GuildApplication.inviteUsernames` (JSON list). Bootstrap step `gaming-games.v13` adds 11 games with `GameConfig`. It skips games that already exist and never edits existing ones.
- **API**:
  - `POST /gaming/groups/:slug/invite-link` `{action: create|reset|off}` (INVITE authority).
  - `GET /public/gaming/groups/:slug/invite/:code` (valid or not; nothing about members).
  - `POST /gaming/groups/:slug/join` accepts `invite` (a valid code acts as an invitation: no approval, invite-only bypassed, one-guild-per-game kept).
  - `POST /gaming/groups/:slug/invite` takes `userId` or `username` (any active member, blocks respected, no longer friends-only; rate-limited to 60 per hour).
  - `GET /gaming/groups/:slug/find-players?q=` (usernames, names, gaming cards of that game; INVITE authority).
  - Members action `uninvite`. Guild detail returns `invited` and `inviteCode` to viewers who may invite.
  - On approval, listed usernames are invited and the Leader is told how many were not found.
- **Chats**: new subject `GAMING_SESSION`. Joining a session returns `chatId`; leaving removes the player. Activities whose category is in the Gaming section are flagged `gaming`. New filter "Activities & sessions".
- **Web**:
  - `components/gaming/GameEmblem.tsx`: original SVG emblems per game slug, with keyword fallback. `GameArt` uses them when there is no `coverImage`.
  - The `.zone` theme in `globals.css` remaps the brand CSS variables inside gaming pages. Fonts: Rajdhani via `next/font`.
  - `RecruitPanel` in `GuildPage.tsx`; the Members step in `GuildRegister`; `TournamentChat` in `Tournaments.tsx`; a session chat button and join-to-chat in `Social.tsx`.
- **Bug fixed**: the create-tournament form crashed for signed-in members since commit 7ab08bc (it read `items` from `/public/gaming/game-settings`, which returns `games`).
- **Tests**:
  - API: `tests/r13.test.ts`. 201 tests pass on SQLite and on PostgreSQL.
  - Browser (e2e): R13 14/14, R12 34/34, R8 49/49, R9 29/29, R10 21/21, R11 7/7, navigation 12/12.
  - Responsive audit of the gaming pages: 567 runs, 0 issues.

## R14 — Account pages, interests onboarding, reset by code, staying signed in, demo events

- **Web**:
  - `components/auth/`:
    - `AuthShell` (server; background from `settings.pages.signInBackgroundImage`, else the original `CommunityScene` SVG; black fade; small emblem and name in the footer).
    - `AuthUI` (title, field, button styles), `SignInForm`, `JoinForm`, `ForgotPasswordForm` (email, then code and new password), `InterestsPicker` (`/welcome/interests`, minimum 3), `OnboardingGate` (in the root layout; sends members with no interests to the picker; never ADMIN or STAFF), `passwords.tsx` (show/hide toggle; `navigator.credentials.store` for Chrome's save prompt).
  - Forms use named fields with `autocomplete` username, current-password and new-password.
  - `lib/api.ts` `setToken(token, { remember })`: remembered tokens go to localStorage, otherwise sessionStorage. Later token updates keep the same place.
- **API**:
  - `POST /auth/login` accepts `remember` (default true). `issueSession(user, req, { remember })` gives members a 90-day session and JWT (`REMEMBERED_SESSION_MS`); ADMIN and STAFF keep `JWT_EXPIRES_IN`. Sign-up and code resets are remembered.
  - `PasswordResetToken.codeHash` and `attempts` (migration `reset_codes`). The reset email now includes a 6-digit code (hash bound to the user id). `POST /auth/reset-password/code {email, code, password}` locks after 5 wrong codes.
  - `/auth/forgot-password` returns `emailConnected`. `/health` reports `email.connected`; the startup banner shows the email status.
- **Settings**: `pages.signInBackgroundImage` (shared settings default '').
- **Bootstrap**: `demo-events.v14` adds 8 demo events (isDemo, "(demo)" in the title, registration refused by the existing demo rule).
- **Tests**:
  - API: `tests/r14.test.ts`. 206/206 pass on SQLite.
  - Browser (e2e): R14 12/12. R8 49/49 (updated for the interests step). R9 29/29, R10 21/21, R11 7/7, R13 14/14 and navigation 12/12 pass.
  - R12 locally: 31–33/34. The failing step changes between runs: hub listing capacity versus accumulated local test matches, and timing. The failing Match Finder step passes when run on its own.
  - Responsive audit of the new pages: 147 runs, 0 issues.
- **Email**: production email delivery depends on `RESEND_API_KEY`. Without it, no reset code arrives; the page says so.

## R15 — Automatic Explore import, header logo, gaming footer

- **API**:
  - `services/placeImport.ts`: `createPlaceFromCandidate` (shared by the manual import, which stays drafts, and the auto import), `enrichFromWebsite` (social links, missing phone, email and menu, and a description from the place's own site; never images), `missingFields`.
  - `services/placesAutoImport.ts`: setting `places.autoImport` (enabled, countries, minPopulation, perKind, kinds, publish, enrichWebsites, done). Takes one town per run, largest first, from the GeoNames list (`citiesOf` in `routes/geo.ts`), with a search box around the town (3–25 km by population). Overpass searches the stays, restaurants, bars and cafés kinds; places are published `infoSource: UNVERIFIED`. A failed town is retried once.
  - `startAutoImport()` runs every 4 minutes (the first run 1 minute after start); `PLACES_AUTO_IMPORT=off` disables it.
  - Endpoints: `GET`/`PUT /cc/places-import/auto`, `POST /cc/places-import/auto/run`, `GET /cc/places-import/missing`, `POST /cc/places/:id/enrich`.
- **Web**:
  - `admin/places-import` gains the "All towns (automatic)" and "Missing information" tabs.
  - Header: the clean light mark (`/brand/refined/enhakkore-mark-header.webp`, cropped from `partners/enhakkore-mark-light.webp`, no halo) plus a typographic wordmark on the homepage only; other pages show the text wordmark. The footer uses the same mark and text.
  - The gaming footer is restyled by `body:has(.zone) .site-footer` in `globals.css`.
  - `Countdown` has `suppressHydrationWarning`: its minute can differ between server and browser, which caused the intermittent React error #418.
- **Tests**:
  - API: `tests/r15.test.ts` (recorded OpenStreetMap answers). 210/210 pass.
  - Browser (e2e): navigation 12/12, R14 12/12, R13 14/14, R9 29/29.
  - Responsive audit of the changed pages: 105 runs, 0 issues.

## R27 — Modern dropdowns, Around you, community requests, admin look

- `apps/web/src/components/ui/Select.tsx`: drop-in replacement for native `<select>` (options as children, hidden input for forms, portal popover, search, keyboard). Used everywhere; `form.tsx` imports it as `UiSelect`.
- Location is chosen on Get Started (`GetStarted.tsx`: geolocation → `/public/geo/nearest` → `PATCH /me` country/city; exact coordinates are not stored; page is one screen, `h-[100svh]`, no scroll). Both steps share `WELCOME_BG`, `GLASS` and `CONTINUE` (muted dark styles exported from `GetStarted.tsx`). `InterestsPicker` shows all main categories as a 3-column grid of photo tiles (covers from `/public/xp/interest-covers`), each opening a bottom sheet of pill options (`EXPERIENCE_CATEGORIES` + Gaming from `/public/gaming/communities` + Travel & Impact) to tick; `/me` accepts up to 80 interests); `POST /auth/register` keeps `country` optional. `GET /public/xp/around-me` returns `{place, items, inCity}` from the viewer’s country/city; `AroundYouRow` on the home page.
- Suggestions accept `section: GAMING` and `countryCode: WORLD`; accepting creates `scope: GLOBAL` communities, GAMING ones linked to the game category.
- Bootstrap once-steps `community-names.v27` (drops the “Enhakkore ” prefix from names, slugs kept) and `gaming-games.v27` (adds GTA 6).
- Gaming Hub removed from the Account Centre; `GameCommunityCard` uses the Experiences tile look.
- `.admin-theme` tokens + `AdminShell` restyle (white/pink). `.bleed` utility for full-width hero bands (XpIntro, home globe hero, league heroes).
- Nia: hides on scroll (back after 2 s), hold-to-move 1 s.
- Tests: `apps/api/tests/r27.test.ts`; full suite 275/275 on SQLite and PostgreSQL.

## R26 — Worldwide & course communities, communities-first Gaming Hub, Get Started, new home

- **Data** (no migration): `packages/shared/src/globalCommunities.ts` — `GLOBAL_ENTERTAINMENT` (incl. `swahili`), `GAME_COMMUNITY_GROUPS`, `COURSE_COMMUNITY_GROUPS`, `TZ_COURSE_SECTORS`, `TZ_INSTITUTIONS`, `globalKey()`/`courseKey()`, `ONBOARDING_INTERESTS`. `services/globalCommunities.ts` `runGlobalCommunitiesOnce(batch)` creates one GLOBAL community per enabled game, the entertainment ones and the TZ course communities (scope COUNTRY, category Study Groups) with topic groups, idempotent via `defaultKey`; state in setting `experiences.global`. Called from `placesAutoImport` and `/cc/xp/defaults/run` (returns `global`).
- **Gaming unlock**: setting `gaming.competitionsUnlockMembers` (default 10000; 0 opens). `services/gamingUnlock.ts` counts distinct active members of GAME communities, excluding the owner account (5 min cache). `/gaming/hub` and `/gaming/communities` return `unlock`; POST `/gaming/tournaments` is 403 for non-staff while locked (checked before validation). Hub/communities lists show main communities only, official first, then members, then game `sortOrder`; `genre` filter is exact. Web: `LockedTile`, `UnlockGate` (tournaments, new tournament, leaderboards), Game communities section.
- **Courses**: `GET /public/xp/courses?q=`; group create accepts `institution` and inherits `course`/`subject`/`scope`. Web: Study Groups “Course communities”, college picker in `NewGroupForm`.
- **Friends**: `social.ts` `openFriendConversation()` opens/accepts the DIRECT conversation on accept; request notifications link to `/account/messages?box=friends`. Web: `FriendButton` in community member lists; `FriendRequests` panel in Messages.
- **Onboarding**: `/welcome` (`GetStarted.tsx`) → `/welcome/interests` (`InterestsPicker.tsx`, covers from `GET /public/xp/interest-covers`) → home. `OnboardingGate` sends new members to `/welcome` unless skipped (`lib/welcome.ts`). Upcoming rows put interest matches first.
- **Home** (`app/page.tsx`): Experiences look, `GlobeHero variant="card"`, no footer; no longer reads the Homepage sections setting. `MobileTabBar`: Chats is pink only when active.
- **Tests**: `tests/r26.test.ts` (8). Suite 271/271 on SQLite and PostgreSQL. Browser e2e: R26 9/9, R25 5/5, R23 9/9, R20 18/18, R19 24/24.

## R25 — Big clubs (one worldwide community each), Explore desk, one listing form

- **Big clubs**: `packages/shared/src/topClubs.ts` (`TOP_CLUBS`, ~120 clubs across football, basketball, NFL, MLB, NHL, rugby, IPL; `TOP_CLUB_SOURCE_SPORT`). `Club.topRank` (migration `20261202050900_r25_top_clubs`). `services/worldClubs.ts`: `ensureTopClubs()` (find by name+sport or create, set `topRank`, then `ensureClubCommunity` — exactly one `scope: GLOBAL` community per club, idempotent), `fillTopClubLogos()` (TheSportsDB `searchteams.php` → `storeLogo`, sets community cover), `startTopClubs()` (20 s after boot, then every 3 min until every big club has a badge); the league import queue now puts big leagues first. Started in `server.ts`.
- **Directory**: `/public/xp/clubs` includes `topRank` clubs, ordered by `topRank` then name; `/public/xp/communities?club=all` lists worldwide club communities by `topRank`; a `country` filter now includes worldwide club communities only for clubs of that country, and non-club communities sort before club ones. `/public/communities` ranks general communities just above club ones. Web: “Big clubs worldwide” option in the Teams & Clubs filter.
- **Explore desk**: `components/admin/ExploreDesk.tsx` (search → `/admin/r/places?q=`, add-by-type links `/admin/r/places/new?category=<id>`, recent and drafts). `admin/page.tsx` shows only the desk to Explore-only staff (`places.create` and none of the other module views); other staff with places access see it below their dashboard. `ResourceList` reads `?q=`.
- **Listing form** (`PlaceEditor.tsx`): types grouped by Explore section; “Fill from a link” (POST `/cc/places-import/read-link`; Booking/Airbnb/Expedia/Agoda/Vrbo/Tripadvisor only set `bookingUrl` + `bookingMode: EXTERNAL`, never fetched); location tabs Map link / Coordinates (geolocation, reverse geocode via a `google.com/maps?q=lat,lng` link — no Google request is made) / Type it (`details.directions`); stays add `details.totalRooms`, `details.floors`; more currencies. `linkReader.ts` follows `maps.app.goo.gl` short links (redirects only, each host checked).
- **Dropdowns**: `components/admin/Picker.tsx` — anchored light popover, search from 8 options, keyboard support. Used by PlaceEditor and `Fields.tsx` (select, currency, category, place and reference pickers).
- **Images**: `storage/legacyImage.ts` decodes BMP (1–32 bit) and ICO (PNG or BMP inside); `processImage` sniffs BMP/ICO bytes, rasterises SVG to WebP (no SVG is stored, so no scripts are served), converts GIF to animated WebP. Uploaders accept `.bmp,.ico,.tif,.tiff,.svg,.avif,.jxl` too.
- **Tests**: `tests/r25.test.ts` (one community per big club, idempotent; ordering and `club=all`; badges stored; all formats → WebP with colours kept; short Maps link; booking sites never read). Suite 263/263 on SQLite and PostgreSQL. Browser e2e: R25 5/5, R23 9/9, R20 18/18, R19 24/24.

## R24 — Read-only Teams & Clubs (live-score style)

- Members can no longer create competitions, add teams or enter scores: `localSportsMember` `/sports/competitions*` requires staff (`staff()`), and `isOrganiser` is staff only. `/competitions/new` redirects to Competitions; Create buttons removed; wording says results are entered by the Enhakkore team.
- Hub opens on `MatchesByDay` (`LiveScores.tsx`): 15-day strip, grouped by league, live first, All/Live/Finished/Scheduled filters, today's list subscribed to `live:football`. "Local" chips removed from Live Now and the hub. Live pages show a loading state before deciding the service is not connected.
- Tests: r22/r23 updated (members get 403); suite 257/257; e2e r23 9/9, r20 18/18, r19 24/24.

## R23 — Real-time live scores (every sport) and live local scores

- **Provider** `services/liveSports.ts`: `get(path, ttl, base)` per-sport base URLs; live TTL 12 s, today 20 s; `matchDetail(id)` (fixture, events, lineups, statistics); `OTHER_SPORTS` (basketball, volleyball, rugby, hockey, handball, baseball, american-football) with league ids resolved by search and kept in setting `sports.ids.<sport>` (only found ids are stored); `sportGamesOn/sportLive/sportLeagues/sportStandings` (points are left empty when the provider has none).
- **Push** `realtime/socket.ts`: public namespace `/sports` (no sign-in) — clients `watch`/`unwatch` `live:<sport>`, `match:<sport>:<id>`, `local:<slug>` (≤12 rooms). `services/liveFeed.ts`: `liveTick()` polls only watched rooms, `pushLive()` diffs and emits `scores` `{sport, items, changed, goals, ended, at}`; match rooms get `match`; errors `unavailable`. Started by `startLiveFeed()` (`LIVE_SCORES_INTERVAL_MS`, default 15000).
- **API**: `GET /public/sports/match/:id`, `/public/sports/sports`, `/public/sports/s/:sport/{live,games,leagues,standings/:slug}`; organiser `POST /community/sports/competitions/:slug/matches/:matchId/score {side, delta}` (sets LIVE, never below 0); match PATCH and /score emit `local` and `scores` (`live:local`). Live public paths send `Cache-Control: no-cache` (other public GETs stay cached 30 s).
- **Web** `components/xp/LiveScores.tsx`: `sportsSocket`, `useLiveRoom` (socket + 20 s polling fallback), `GoalBanner`, `LiveRow`, `LiveBoard`, `LiveNow`, `SportPage`, `MatchCentre`. Routes `/experiences/sports/clubs/live`, `/match/[id]`, `/sport/[sport]`. Hub sport chips; fixture/result cards and match rows open the match page; live cards show the score; the local competition page subscribes to `local:<slug>`; organiser +/− goal buttons.
- **Tests**: `tests/r23.test.ts` (4: push diff + goal, match centre REST + push, other sports, organiser live score); suite 257/257 on SQLite and PostgreSQL; e2e r23 7/7, r20 18/18, r19 24/24.
- **Needs from the owner**: `API_FOOTBALL_KEY` on a paid api-sports.io plan that includes each sport wanted.

## R22 — Leagues & Competitions redesign (Teams & Clubs)

- **Shared**: FOOTBALL_LEAGUES adds TFF Championship, six national cups (level `CUP`) and three international tournaments (`INTERNATIONAL`); `LEAGUE_LEVEL_LABEL`. Bootstrap `leagues.v22`.
- **Live data**: known provider ids for the cups and international tournaments; Tanzanian competitions resolved by country, type and name (`LOOKUP`).
- **Schema** (`r22_sports_competitions`): `SportsCompetition`, `SportsCompetitionTeam`, `SportsCompetitionMatch`, `MatchReminder`.
- **API** `routes/sportsLocal.ts`: `GET /public/sports/competitions?type=all|cups|tournaments|challenges`, `GET /public/sports/local/:slug` (teams, fixtures, results, table), `GET /public/sports/schedule?mode&range&league` (provider + local), member `POST/PATCH /community/sports/competitions…` (organiser only: teams, matches, results), reminders `GET/POST/DELETE /community/sports/reminders`, admin `GET /cc/sports/competitions`, `POST …/:slug/moderate`. `services/matchReminders.ts` sends reminders every minute (~30 min before kick-off).
- **Web** `components/xp/LeaguesHub.tsx` (hero, tiles, featured leagues, fixture/result cards with Remind, All Leagues, Competitions, Fixtures & Results, Standings) and `LocalCompetition.tsx` (competition page with organiser tools; Create Competition). Routes under `/experiences/sports/clubs`: `/`, `/leagues`, `/competitions`, `/competitions/new`, `/fixtures`, `/standings`, `/c/[slug]`; league and team pages unchanged.
- **Tests**: `tests/r22.test.ts` (4); suite 253/253 on SQLite and PostgreSQL; e2e r19 24/24, r20 18/18.

## R21 — Durable uploads, listing form, Explore Editor, world clubs, member management, safety filter, Gaming Hub gaps

- **Schema** (`r21_storage_rooms_moderation`): `StoredFile` (bytes in the DB), `ModerationStrike`, `Place.details` (JSON), `Message.moderatedAt/moderationReason`, `Club.externalId/leagueName`.
- **Storage**: `services/storage/db.ts` (`processImage`: any image incl. HEIC via `heic-convert` → WebP ≤2000px; `put/getStoredFile`). The local adapter writes disk + DB and is now durable; `/uploads/*` falls back to the DB (always mounted); private links fall back too. Image kinds accept any `image/*`.
- **Listings**: shared `listing.ts` (`listingKindOf`, room kinds, facility lists, `reserveMessage`, `roomsOf/detailsOf`); engine gains a `json` field type, lenient URLs, untitled drafts; place `roomTypes` is a repeater, `details` json, `bookingMode` adds `WHATSAPP` (default). Web `components/admin/PlaceEditor.tsx` (used for places in `/admin/r/places/*`) with `PhotoUploader`; the public place page shows Rooms, facts and House rules, and Reserve opens the place’s WhatsApp.
- **Roles**: `Explore Editor` (places.*, media.view/create) via `roles.v21`; MEDIA_IMAGE uploads allowed with places permissions.
- **World clubs**: `services/worldClubs.ts` (TheSportsDB, `THESPORTSDB_KEY`, `WORLD_CLUBS=off` to disable; logos stored via `storeLogo`), run from the import timer; admin `GET/PUT /cc/xp/world-clubs`, `POST …/run`. Public club lists include imported clubs; the Communities club filter searches the server.
- **Members**: `POST /community/xp/communities/:slug/add`; roles: OWNER manages all, community ADMIN appoints moderators/removes; REMOVE also ends chat membership. `CommunityView` Members tab rewritten (WhatsApp-style sheet + Add members).
- **Safety**: `services/safety.ts` (`sexualText`, `sexualImages` via Claude `SAFETY_MODEL` default claude-haiku-5-5, `strike`); wired into `groupChats` POST; SYSTEM ⚠️ notices rendered in the chat screen; admin `GET /cc/xp/safety`.
- **Gaming**: `GET /public/gaming/competitions`, `GET /gaming/nearby`; pages `/experiences/gaming/{games,competitions,nearby,matches}`, aliases `tournaments/[slug]`, `guilds/[slug]`, `/account/gaming/chats`, `/account/gaming/guilds/[id]/members`; account tabs Sessions and “Chats, alerts & history”; Chats gaming sub-filters (`?section=GAMING&kind=…`).
- **Web**: `PageTransition` (slide-in sketch + progress line, reduced-motion aware); redirects `/signup`, `/register` → `/join`, `/login` → `/signin`; dates in gaming cards fixed to East Africa time (hydration).
- **Tests**: `tests/r21.test.ts` (8); suite 249/249 on SQLite and PostgreSQL.
- **Needs from the owner**: `ANTHROPIC_API_KEY` on Render for photo checks; optional `THESPORTSDB_KEY` for every club; Cloudinary still recommended for a CDN.

## R20 — App screens, Sports & Fitness, Communities & Activities directories, live Teams & Clubs

- **App shell**: `PublicShell app` hides banners, Header, Footer and the WhatsApp button and always shows the bottom bar; `components/layout/AppBar.tsx` (back, title, bell with unread dot, account). Used across Experiences (landing, sections, sports, communities, activities, forms, nightlife), `/activities/[slug]` and `/chats`. Gaming keeps its own zone design.
- **Shared**: SPORTS subcategories (13), `DEFAULT_TOPIC_GROUPS` / `TOPIC_KIND`; category resource gains `experienceSection`.
- **Bootstrap**: `experiences-taxonomy.v20`, `sports-tiles.v20` (only canonical sports are tiles; admin-featured extras added).
- **API**:
  - `routes/xp.ts`: `GET /public/xp/activities` (all/upcoming/following, section, category, country, q, from/to; paging), community paging (`page`, `pageSize`, `hasMore`) and `club` filter; member routes `GET /community/xp/communities/:slug/people`, `GET/POST …/notifications` (mutes the community conversation), `GET /community/xp/my-communities`; admin `GET /cc/xp/activities`, `POST /cc/xp/activities/:id/feature`, `POST /cc/xp/communities/:slug/details` (audited). Admin community list returns `description`.
  - `public.ts` activity detail returns `host.group` (+ parent) and `host.organiser` (first name; omitted for hidden profiles). `community.ts` saves `COMMUNITY` items.
  - `services/defaultCommunities.ensureTopicGroups(limit)` (stable `…:topic:<slug>` keys), run from the import timer.
  - `services/liveSports.ts` (API-Football v3, `API_FOOTBALL_KEY`, in-memory TTL cache, last-good fallback, league ids resolved once into setting `sports.leagueIds`) and `routes/sports.ts` mounted on `/public`: `/sports/status`, `/sports/leagues`, `/sports/live`, `/sports/fixtures`, `/sports/leagues/:slug`, `/sports/standings/:slug`, `/sports/teams/:id`, `/sports/search`. Without a key or on provider errors they answer `{available:false, reason}`.
- **Web**: `components/xp/Directory.tsx` (`FilterDropdown`, `CommunitiesDirectory`, `ActivitiesDirectory`, URL-synced filters, infinite scroll), `DirectoryPages.tsx`, `SportsUI.tsx`, `ActivityJoin.tsx`, `LiveSports.tsx` (`SportsCenter`, `LeagueView`, `TeamView`, standings table, live refresh every minute); rewritten `experiences/sports/page.tsx`, `activities/[slug]/page.tsx`, `CommunityView` (tabs Overview/Groups/Posts/Events/Members, notifications toggle, inline Join Group → chat); routes `/experiences/sports/clubs`, `/clubs/[league]`, `/clubs/team/[id]`; `/experiences/clubs/[slug]` redirects to `/experiences/communities?club=`. `ChatsInbox` gains a Communities tab. Admin → Experiences gains Activities and Live sports tabs and a Description action.
- **Behaviour change**: Join Activity no longer opens a chat (it shows "You’re going"; a Chat link appears only if the activity has its own chat). Joining a group still opens its chat.
- **Tests**: `tests/r20.test.ts` (12; sports provider mocked with `setSportsFetch`); suite 241/241 on SQLite and PostgreSQL. e2e `e2e-r20.js` journeys A–C (18/18); older harnesses updated for the new screens and all green.
- **Needs from the owner**: `API_FOOTBALL_KEY` on Render (api-sports.io plan covering the followed leagues; the free plan has a low daily limit and limited seasons). Until then Teams & Clubs shows the unavailable state.

## R19 — Experiences restructure, unified Chats, communities with groups, Social & Nightlife

- **Chats (R19-A)**: `MobileTabBar` six items with the pink Chats button and unread dot (`GET /messages/summary`, one SQL count). `/chats` (`ChatsInbox`) merges `/messages`, `/messages?box=requests`, `/experience-chats` and `/conversations`; chats open in the existing screens. Chat entries removed from the Account Centre and gaming account page; `/account/chats` and `/account/groups` redirect to `/chats`.
- **Schema** (`experiences_r19`): `Category.experienceSection`; `Community.parentId/defaultKey/scope/region/clubId/coverCredit`; `CommunitySuggestion`, `Club`, `League`, `ClubLeague`, `Gathering`, `GatheringRsvp`, `GatheringUpdate`. Upload kind `EXPERIENCE_PHOTO`.
- **Shared**: `EXPERIENCE_CATEGORIES` (six, with subcategories), `DEFAULT_COMMUNITIES`, `DEFAULT_COMMUNITY_COUNTRIES`, `FOOTBALL_LEAGUES`, `NIGHTLIFE_MAIN`.
- **Bootstrap**: `experiences-taxonomy.v19` (categories + mapping of older ones), `leagues.v19`, `no-demos.v19` (production only: demo records archived).
- **API** `routes/xp.ts`: discovery (`/public/xp/home`, `/public/xp/sections/:section`), communities and groups, roles, announcements, chat toggle, activities from groups, suggestions, clubs/leagues, gatherings (create, RSVP, guests, updates, edit/cancel, report), admin (`/cc/xp/*`). `services/defaultCommunities.ts` (background, from the import timer), `services/owner.ts`. Group chats: `GATHERING` subject; closed community chats open read-only; joined communities always listed. Discover hides ready-made regional groups.
- **Web**: `components/xp/*` (XpUI, SectionPage, CommunitiesPage, CommunityView, XpForms, Nightlife); routes `/experiences/{sports,entertainment,arts,learning,events,nightlife}`, `/experiences/sports/{activities,communities,clubs}`, `/experiences/clubs/[slug]`, `/experiences/communities/[slug]` (+ `/group/new`, `/activity/new`; study groups keep `LegacyCommunity`), `/experiences/nightlife/{new,more,[slug]}`, `/experiences/create`, `/experiences/suggest`, `/admin/experiences`. `/experiences/c/[section]` redirects; `/experiences/communities/new` → suggest.
- **Tests**: `tests/r19.test.ts`; e2e `e2e-r19a.js` (13), `e2e-r19.js` (24).
- **Not done / next**: older member-made top-level communities (and gaming communities created from the Gaming Hub) stay as they are; the earlier "Enhakkore Football"-style starter communities remain alongside the new national ones and can be archived from Admin → Experiences.

## R18 — Faster sign-in; every country's states, regions and cities in location pickers

- **Sign-in speed**: the page no longer waits for the browser's "Save password?" prompt before moving on (sign-in, sign-up, reset). Auth pages wake the API on open (`useWakeApi`). Server: bcrypt cost 10 (`lib/passwords.ts`, OWASP minimum) for new passwords; older cost-12 hashes are re-saved after a successful sign-in; session and account payload are built in parallel and the sign-in record is written after answering.
- **Location pickers** (`CountryCity`): 250 countries; the City field is named after the country's divisions ("City or state" for Nigeria, "City or county" for Kenya) and lists, before any typing, the country's states/regions (bundled `country-region-data`, MIT) plus its 25 biggest towns; any of the ~135,000 GeoNames towns can be searched; a town that is not listed can be typed and used ("Use “…”", Enter, or tapping away). Used in sign-up, profile, guild registration, gaming community creation and organiser applications.
- Guild applications accept `countryCode` (the bundled list), so the form works even when the API's country list has not loaded.
- e2e harness `e2e-r18.js` (10 checks).

## R17 — Explore rows, named wishlists, free photos, Tanzania landmarks and demos

- **API**:
  - Migration `wishlists_photos`: `Wishlist` model, `SavedItem.wishlistId` (SetNull), `Place.wikidataId`, `Place.photoCheckedAt`.
  - `community.ts`: `GET/POST /community/wishlists`, `PATCH/DELETE /community/wishlists/:id`; `POST /community/saved` takes `wishlistId` (moves a saved item) and returns the list it went to (the most recently used list by default); `GET /community/saved` items carry `wishlistId`.
  - `osm.ts`: `wikidataImage(qid)`, `commonsNearby(lat, lng, name)` (300 m, every distinctive word of the name in the file title), `wikidataFind(name, countryQid)`; `OsmCandidate.wikidata`.
  - `placeImport.findFreePhotos()` and `placesAutoImport.runFreePhotosOnce()` on the import timer; `POST /cc/places-import/photos/run`.
  - `services/tanzaniaSeed.ts`: `LANDMARKS` (checked on Wikidata: Tanzania, coordinates, free photo) and `DEMOS` (isDemo, "(demo)", bookingMode NONE, Commons photo); progress in setting `places.tanzaniaSeed`; runs from the timer until done; `GET /cc/places-import/tanzania`, `POST /cc/places-import/tanzania/run`.
  - `/public/places?sort=trending`: places ranked by engagement score (no freshness boost), only those with a score.
- **Web**:
  - `BnbClient`: `WishHeart` (first save → sheet, later → toast with Change), `WishlistHost` (sheet + toast, mounted on Explore and listing pages), `RememberView`, `PersonalRows` (Recently viewed, Because you viewed), `ChipRow` (keeps the chosen chip in view).
  - `BnbUI`: `DestinationCard`, Demo badge, cards with `prefetch={false}`.
  - Explore rows follow section/subcategory; `explore/loading.tsx` and `explore/[slug]/loading.tsx` skeletons; subcategory chips with vertical room (no clipping).
  - Account Centre Wishlist grouped by list (rename, delete). Admin import page panel for free photos and Tanzania seed.
  - Demo listing pages show "Demo listing — an example only" instead of the enquire bar.
- **Tests**: `tests/r17.test.ts`; e2e harness `e2e-r17.js` (17 checks).

## R16 — Airbnb-style Explore, photos-only listings, Google Places photos

- **Shared**: `EXPLORE_SECTIONS` kinds gain "Airbnb stays", "National parks", "Parks & gardens", "Beaches", "Museums & heritage", "Viewpoints" and "Zoos & wildlife". Bootstrap `explore-kinds.v16` creates the missing PLACE categories.
- **API**:
  - `Place.googlePlaceId`, `googlePhotoCount`, `googleCheckedAt` (migration `google_places`).
  - `services/googlePlaces.ts`: Places API (New) text search match by name and distance (≤600 m); live photos (in-memory for 10 minutes); `photoUri` via `skipHttpRedirect`; credits.
  - `matchPlacesBatch` runs from the auto-import timer under the daily limit (`places.autoImport.googleDailyLimit`).
  - `/public/places` lists only places with an image (own, or Google when the key is set); cards get `coverImage` = `/public/places/:slug/photo/0` for Google photos, plus `photoSource` and `photoCount`.
  - `/public/places/:slug` returns `photos`, `photoSource` and `photoCredits`. `/public/places/:slug/photo/:i` redirects (302) to Google's temporary image; the key stays on the server.
  - `POST /cc/places-import/google/run`.
  - OSM kinds `parks`, `nationalParks` and `beaches`, plus finer attraction categories.
- **Web**:
  - `components/explore/BnbUI.tsx` (card, row, icons) and `BnbClient.tsx` (`WishHeart` with a shared saved-ids cache, `InfiniteFeed` with IntersectionObserver, `PhotoCarousel`).
  - `app/explore/page.tsx` rewritten (search pill, category and subcategory chips, rows by town and subcategory, infinite feed). `?go=` still opens the globe directions.
  - Place page restyled (carousel, centred title, stats strip, offers list, pink CTA). For Google-photo listings it shows a Google Maps Embed iframe (`NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`) or an "Open in Google Maps" link instead of MapLibre.
  - The `.bnb` scoped theme is in `globals.css`. The `PublicShell` `bottomBar="always"` light tab bar shows on Explore with no footer. `SaveButton` is now a heart.
- **Tests**:
  - API: `tests/r16.test.ts`. 213/213 pass.
  - Browser (e2e): R16 10/10. R10 and navigation were updated for the new Explore (19/19 and 9/9). R9 29/29.
  - Responsive audit of Explore: 84 runs, 0 issues.

