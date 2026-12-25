# Enhakkore — Admin User Manual

For the founder and the Enhakkore team. Everything here works from a phone or a
computer. You never need to edit code for routine work.

- **Control centre:** `https://<your website>/admin` (today: https://enhakkore-one.vercel.app/admin)
- **Sign-in page:** `/admin/login` — opening `/admin` while signed out takes you there.
- **This manual inside the website:** Control centre → menu → **Help & manual** (`/admin/help`).

Screens below are from a phone. On a computer the menu is always shown on the left.

---

## 1. Logging in

**First time (the founder only).** There is no default admin account and no public
admin sign-up. The founder's Super Admin account is created once:

1. In Render (the API service) → **Environment**, add `SETUP_TOKEN` = a long random
   secret of at least 24 characters (for example 40 random letters and numbers). Save
   and let it redeploy.
2. On your phone, open `/admin/setup`. This page is not linked anywhere and not
   indexed by search engines.
3. Enter the setup token, your name, your email and a password (12+ characters,
   letters and numbers). Tap **Create my Super Admin account**.
4. You are signed in and taken to **two-factor sign-in** — turn it on (section 2).
5. The setup closes for good the moment your account exists — even if the token
   stays set. Remove `SETUP_TOKEN` from Render afterwards anyway.

![Founder setup](/manual/01-setup.webp)

*Alternative:* `OWNER_EMAIL` and `OWNER_PASSWORD` in Render create the same account
on the next deploy (also once only). Use one method, not both.

**Every time after that:** open `/admin`, enter your email and password, then the
6-digit code from your authenticator app if two-factor sign-in is on.

![Sign in](/manual/02-login.webp)

## 2. Passwords and two-factor sign-in

- **Change or reset your password:** on the sign-in page tap **Forgot password?**
  — a reset link is emailed to you. Emails are sent only once `RESEND_API_KEY` is
  set on the API (see the handover); until then a developer has to reset it.
- **Two-factor sign-in:** menu → **My two-factor sign-in** → *Set up* → add the key
  to Google Authenticator / Microsoft Authenticator / 1Password → type the 6-digit
  code → *Turn on*.
- **Required for some areas:** the owner, and anyone whose role includes finance,
  donations, payment settings, website settings, staff or security, must have
  two-factor sign-in on before those areas open. Until then the control centre shows
  a **Set up two-step sign-in** notice in place of those pages (marked 🔒 in the
  menu) and the API refuses them; everything else (places, events, trips, bookings,
  enquiries and so on) works as usual. Turning it on opens them straight away, with
  no need to sign in again. Turning it off closes them again.
- **Lost phone:** the owner resets a team member's two-factor sign-in from
  **Staff & roles** (this needs the owner's own two-factor sign-in to be on). If the
  owner loses their own phone, the developer uses owner recovery (`OWNER_RECOVERY_TOKEN`
  on Render); the protected areas then wait until the owner sets it up again.

![Two-factor](/manual/21-two-factor.webp)

## 3. Inviting team members

Team accounts are invitation-only — there is no public staff sign-up.

1. Menu → **People & settings → Team & permissions**.
2. **Give someone access** → their email, name and a **role**.
3. If they have no account yet, a **one-time password** is shown once. Send it to
   them privately (WhatsApp). They sign in at `/admin/login`, change it, and turn on
   two-factor sign-in.
4. To remove access, open the person and choose **Revoke access**. To sign them out
   everywhere, use **Security & audit → Sessions**.

![Team](/manual/20-staff.webp)

## 4. How permissions work

Each role is a list of permissions such as *Explore listings: view, create, edit,
publish*. The server checks every action, so hiding a button is never the only
protection. Starting roles: Super Administrator, Finance, Travel, Explore,
Experiences, Gaming, Events, Content, Community, Impact, Customer Support, Business
Partner and Property Manager (partners see only the listings assigned to them).
Customer Support is read-only for bookings and money: it sees trip bookings,
receipts and registrations but cannot approve receipts, record payments or cancel.
Finance checks recorded payments and trip payments; ticket payments are recorded by
Events staff. Edit the grid of any role in **Team & permissions**, or create your own roles.

## 5–7. Hotels, restaurants, destinations and attractions

Menu → **Explore → Explore listings → + Add place**. Choose the **category**
(Hotels, Restaurants, Wedding venues, Attractions…), name, **country** and **city**
(type to search — any city in the world can be chosen; if one is missing tap
*City not in the list? Add it by name*), description, photos, contacts.

![Add a place](/manual/05-add-place.webp)

Important fields:

- **Bookings:** *Enquiries through Enhakkore* + **Enquiry type** = *Room / stay*
  (hotel enquiry form) or *Table reservation* (restaurant form). *Book on their own
  website* shows their link.
- **Room types / Menu / Availability (verified only):** fill only what the business
  confirmed.
- **Who provided these details:** *Verified by Enhakkore*, *Submitted by the
  business* or *Not yet verified*. It is shown on the page.
- **Public source used / Source checked on:** for researched listings.
- **Sponsored listing:** only for paid placements — it is labelled on the website.
- **DEMO record:** tick for example content.
- **Save as draft** or **Save & publish**. **Preview** opens the public page.

Destinations (countries and cities with pages) are under **Content → Countries /
Cities**: feature a city, add a summary and a photo.

## 8–9. Trips and the Arusha Escape

Menu → **Travel & Impact → Travel — trips**. Open a trip to change anything: title,
summary, prices (TZS and other price tiers), inclusions, exclusions, items *still being
confirmed*, accommodation, transport, meeting point, **minimum/maximum group**,
**Trip stage** (Registration open → Trip confirmed → Completed), payment details,
cancellation policy, itinerary days and photos. **Departures** (below the form)
hold each date, seats, price and application deadline.

![Trips](/manual/06-trips.webp)

**Arusha Escape:** open it from the list. When accommodation is booked, edit
*Accommodation*, remove the line from *Still being confirmed*, and set the *Trip
stage*. Change the price in *Headline price* (and the departure's own price if set).

![Arusha Escape](/manual/07-arusha-edit.webp)

## 10. Trip participants

Menu → **Today → Trip applications**. Open one → **Approve** (or Decline) → when the
money arrives, **Record a verified payment**. When paid in full the place is
confirmed automatically and the traveller gets access to the departure's private
group. *Roster & budget* on the departure shows who has paid.

Trip **requests** (the "Request this trip" form) arrive in **All enquiries**, filter
*Trip request*. Reply, then mark the status.

![Applications](/manual/08-applications.webp)

## 11. Group chats (trips, events, activities, communities)

Menu → **Travel & Impact → Group chats**. Trip groups open automatically for
confirmed travellers. Events, activities and communities get a chat only when the
organiser (or a team member) switches **Group chat** on in the listing; members
open it from the listing page or **My account → Group chats**. Switched off, the
history stays readable but nobody can post. In trip groups you can open a group to read it, post
announcements, **pin** messages, **remove** a message or a participant (a reason is
required and recorded), or **Archive** it (read-only, history kept). Groups also
become read-only 30 days after the trip. Only confirmed participants and authorised
team members can open a group.

![Chats](/manual/09-chats.webp)

## 12–13. Events, activities and recurring jogging sessions

Menu → **Experiences → Events & activities → + Add activity**. Member submissions
arrive as **Pending review** (large or paid ones are marked *Enhanced review* —
verify the organiser first; the review note also says when the organiser is not yet
approved for that category). Use **Publish**, **Unpublish** or **Archive**.

Each activity and event has two R6 settings under **Participants**:
**Entry check** (*None* by default; *Enhakkore Pass with QR code*; or *Manual
check-in by reference*) and **Group chat for participants**. Keep *None* for ordinary
free activities — passes are for paid or controlled entry.

![Activities](/manual/10-activities.webp)

**Weekly jogging:** open the *Saturday Community Jog* (draft) → fill in the beach,
distance and meeting instructions → scroll to **Sessions** → first date 06:30 →
*Repeat weekly for* 8 or 12 weeks → **Add session(s)**. Each session has its own
registration list and an **attended** tick. Change or cancel a session there —
everyone registered is told. Then **Publish** the activity.

Ticketed events: **Experiences → Ticketed events**; registrations and door
check-in under **Today → Event registrations** (see *Event tickets* and *Cancelling a
whole event* below for money).

## 14. Gaming tournaments

Menu → **Experiences → Gaming & tournaments → + Add**. Choose the **game** (manage
the list under *Categories & games*, kind *Games*), online or console, format (solo,
duo, squad, team), players per team, slots, date and deadline, rules, disputes,
bracket rows and results. All tournaments are free at launch. **Registrations** are
listed under the form: confirm, waitlist or disqualify entries. The Gaming page
picture is in **Website settings → Gaming**.

![Tournaments](/manual/11-tournaments.webp)

## 15. Communities

Menu → **Experiences → Communities**. Members' applications arrive as *Pending
review*. Open one → publish → use **Members & announcements** to post an
announcement (every member gets a notification), make moderators or remove members.

**Who can join** (section *Membership*): **Free** (anyone joins at once),
**Private** (members send a short request) or **Paid membership** (members send a
request; the fee, period, benefits and terms are shown on the page, kept separate from
the cost of any event). Online payment is **not switched on**, so for paid communities
the team arranges payment directly and then approves. Requests appear in **Members &
announcements** marked *Request* — press **Approve** or **Decline**; the member is
notified either way.

![Communities](/manual/12-communities.webp)

## 16. Posts and media

Photos and videos: menu → **Content → Media library → Upload** (from the camera
roll). Every photo field also has *Upload* and *Choose from library*. Original logos
are protected from deletion. Stories, polls, challenges and banners are under
**Content**.

![Media](/manual/13-media.webp)

## 17. Enhakkore Impact and WSC

WSC — We Save Children is part of Enhakkore Impact (not a separate organisation).
Menu → **Travel & Impact → Impact / WSC projects**: projects, updates, photos. Never
publish figures you have not verified. Donations are recorded under **Donations**
and kept separate from business income.

## 18–19. Hotel enquiries and restaurant reservations

Menu → **Today → Hotel enquiries** / **Restaurant reservations**. Each shows the
reference, dates, guests, room type or time, contact details and whether the
automatic WhatsApp notice was sent. Tap one to **Reply on WhatsApp**, **Call** or
**Email**, write **internal notes**, and set the status: *Contacted → Awaiting
business response → Alternative offered → Confirmed / Declined / Unsuccessful*. The
customer sees the status in their account and gets a notification.

![Hotel enquiries](/manual/14-hotel-enquiries.webp)

## 20. WhatsApp enquiries

- **Automatic notices** go to the team numbers in *Contacts* once the WhatsApp
  Business Platform is connected (handover, section on WhatsApp). Choose which number
  receives which kind of enquiry in **Contacts & social → Routing** (`all`, `1` or `2`).
- Until it is connected, enquiries are **still saved** and marked *Automatic WhatsApp
  not set up*; use the green **Reply on WhatsApp** button. *Try the automatic notice
  again* re-sends once it is connected.
- Every attempt is listed in **People & settings → Notifications**.

![Notifications](/manual/19-notifications.webp)

## 21. Business partnership applications

Menu → **Explore → Business partnerships**. Statuses: *New → Contacted → Negotiating
→ Awaiting verification → Awaiting agreement/payment → Approved → Published /
Declined*. Record what you agreed in **Partner agreements** (kind, commission,
fee, dates). A business is never published by itself — you create its listing.

![Partnerships](/manual/15-partnerships.webp)

## 22. Contacts and social links

Menu → **People & settings → Contacts & social**: WhatsApp numbers, emails, address,
hours, routing; **Social media** for Instagram/TikTok. Changes ask for confirmation
and are recorded; *Change history → Restore previous value* undoes a mistake.

![Contacts](/manual/16-contacts.webp)

## 23. Homepage sections, the globe and page pictures

Menu → **Content → Homepage editor**: hero text and buttons (headline, introduction,
"Explore Now" and "Discover Experiences"), and each section's title, order (↑ ↓) and
on/off switch: Explore Enhakkore (the four main categories and the *Discovering in …
Change* bar), Upcoming Experiences, What's Happening Now, Upcoming Trips, Featured
Destinations, Travel With Purpose, Discover & Review, Enhakkore Impact, Join the
Community, Partner With Enhakkore.

**The globe.** The homepage globe shows every published activity, event, trip,
place, tournament, community and Impact project that has a city or coordinates.
Visitors tap **Locate**, choose one of four groups — **Explore** (stays, food,
venues, attractions), **Experiences** (the eight sections), **Travel** (group,
private, safaris, beach & island, holiday packages, international) and **Impact**
(community projects, children's initiatives, volunteering, donations, stories) —
then a subcategory, and open a card for each pin. Subcategories with nothing on the
map (volunteering, donations, stories, private trips) link to their pages instead.
Scrolling past the globe closes Locate automatically. The subcategory comes from the
listing itself: the category's section, the trip type, or the Impact project. Something
missing from the globe? Give it a city (or exact coordinates for places and projects).

**Page pictures.** The photographs at the top of Explore, Experiences, Travel and
Impact are under **Settings → Page pictures** — upload your own in the Media library
and choose them there.

**Logo on dark backgrounds.** The header, footer and control centre use the original
logo prepared for navy backgrounds (the artwork unchanged, with a light outline).
An official light version from your designer can replace it: **Settings → Brand &
logos → Logo on dark URL**.

![Homepage](/manual/17-homepage.webp)

## 24. Archiving and removing demo records

Demo records show an amber **DEMO** label everywhere. In any list use **DEMO only**,
then **Archive all DEMO** or **Delete all DEMO**, or tick rows and use the bulk bar
(Publish / Unpublish / Archive / Delete). Deleting asks for confirmation and is logged.

## 25. Reports and analytics

Menu → **Money & reports → Reports & analytics**: new members, enquiries by type,
event registrations, and the most viewed/saved/joined listings (each visitor counts
once a day). **Finance** has income, expenses, profit per trip and CSV export.
Whole-site visitor numbers come from Vercel Web Analytics.

![Analytics](/manual/18-analytics.webp)

## 26. Notifications

Members receive in-app notifications (bell icon) for registrations, enquiry updates,
trip and session changes, community announcements and approvals. The team's
WhatsApp/email deliveries are listed in **Notifications**.

## 27. Policies

Menu → **People & settings → Policies**: 25 documents (terms, privacy, gaming,
donations, staff access…). They are drafts until a lawyer reviews them under
Tanzanian law; then tick **Reviewed**. The public Policy Centre is at `/legal`.

![Policies](/manual/22-policies.webp)

## 28. Backup and restore

- **Database:** Neon keeps point-in-time history; restore from the Neon dashboard
  (Branches → Restore). Ask a developer if unsure.
- **Monthly:** export Finance, Donations, Members and the Audit log as CSV and keep
  them safely.
- **Photos:** with Cloudinary connected, media is kept by Cloudinary.
- **Settings:** every settings change can be restored from *Change history*.

## 29. Website settings

Menu → **Website settings**: brand (name, slogan, logos), search engines, menu,
launch city, catering, gaming hero, impact wording and donation confirmation.

## 30. Organiser applications (Host & Organise)

Members apply at **Experiences → Host & Organise** with their legal name, phone,
email, country and city, the categories they want, past experience, a description,
links and agreement to the organiser rules. Menu → **Experiences → Organiser
applications** lists them by status: *Submitted*, *Under review*, *More information
required*, *Approved*, *Rejected*, *Suspended*.

1. Open an application and read it. Press **Mark under review**.
2. **Check identity outside the website** — a phone or video call, or in person,
   where you see an ID. In **How identity was checked**, write only what you did
   (e.g. "Video call 12 Dec, national ID seen by Asha"). **Never type an ID number
   and never upload a document.** Approving is refused until this is filled in.
3. Tick the categories you approve — they may be fewer than asked for. Higher-risk
   categories (large events, paid events, sports with physical risk) deserve more care.
4. **Approve selected**, **Ask for more information** (write the note — the applicant
   sees it), **Reject**, or later **Suspend**. The applicant is notified each time.

Approval does not publish anything by itself: every experience an organiser submits
is still reviewed. Organisers see their submissions, registrations, check-ins and
chats in their **organiser dashboard** on the Host & Organise page.

## 31. Enhakkore Pass and the check-in scanner

A pass is created automatically, only where entry is controlled: an event or
activity with **Entry check** set to QR or manual, a paid event registration, a trip
booking once the trip's stage is **Trip confirmed** or **Departure ready**, and a
hotel or restaurant enquiry once its status is **Confirmed** (that is, after the
business accepted it). Members see passes under **My account → Enhakkore Pass**. The
QR code contains only a random code — no name, phone, email or ID.

If a booking is cancelled the pass shows *Cancelled*. If the date, time or place
changes, the pass is re-issued with a new code and the old QR stops working — ask
people to open the pass again.

**At the entrance:** Menu → **Experiences → Check-in scanner & passes** (the same page
as **My account → Check-in scanner**). Choose the event, then **Scan with camera**
(works in Chrome on Android; other phones type the reference) or type the
**PASS-…** reference. Results:

| Result | Meaning |
|---|---|
| Valid — checked in | Let them in. |
| Already checked in | The pass was used before — the time of first check-in is shown. |
| Needs review | A typed reference for a QR pass. Confirm who they are, then press **Identity confirmed — check in**. |
| Cancelled / Expired | Do not admit on this pass; check their booking. |
| Not found | Wrong event or a fake code. |

**Find someone on the list** searches by name, @username or reference for a manual
check-in. Every scan is recorded with who scanned it and when.

**Offline mode:** before the event, with a connection, switch on **Offline mode** and
press **Download offline list** (valid 12 hours). It holds pass references and short
names only, never QR codes. Results offline are **provisional**. When you are back
online press **Sync** — each scan is checked again on the server and anything that
did not hold (for example someone checked in at another door first) is reported.

Organisers can scan only their own listings. Team members need edit permission for
that kind of listing (events, activities, trips or places).

## 32. Usernames, profiles and privacy

Every member chooses a unique **username** when they sign up (with their country and
city, which become their default discovery location). Other members and the public
see usernames — never phone numbers or emails. Members choose who sees their bio,
interests, location, communities and activities (Everyone / Members / Only me), can
add a cover photo, and can hide their profile from search. A public card lives at
`/u/<username>`. Reserved names (admin, enhakkore, support, staff and similar) cannot
be taken by members.

**Notifications:** members can switch off optional notices (chat messages,
invitations, community announcements, Nearby, Impact updates). Booking, payment,
cancellation, safety and pass notices are always sent.

**Enhakkore Nearby** is off by default. Members can choose 4 m or 10 m, but the
website says plainly that it does not work yet: telling 4 m from 10 m needs Bluetooth
between phones, which browsers do not allow. It needs the future mobile app.

**Invitations:** members can invite friends by link, WhatsApp, their phone's share
sheet or by @username. An invitation is only a notification with a link — it never
registers anyone or holds a place.

## 34. Hotel, restaurant and venue requests (R7)

Customers must **sign in** to send a hotel, restaurant or venue request, so each request
belongs to an account and its status shows in their **Account Centre → My reservations**.
Every request is saved with a reference (ENQ-…), the responsible team members get a
notification in the control centre, and the WhatsApp notice goes to the team numbers
when WhatsApp is connected. WhatsApp is only for follow-up — the customer is never sent
there to make the booking.

Statuses (Menu → **Today → Hotel enquiries / Restaurant reservations**, or **All
enquiries** for venues): **Request submitted → Under review → Supplier contacted →
Awaiting supplier confirmation → Confirmed**, or **Unavailable / rejected** or
**Cancelled**. Press **Confirmed** only after the hotel, restaurant or venue has
confirmed it to you — the website asks you to check, then tells the customer and issues
their Enhakkore Pass. Customers can cancel their own request; you are notified.

Venues use the **venue enquiry** form (event type, date, guests, location, budget,
requirements): set a place's *Enquiry type* to **Venue / event enquiry**.

## 35. Trip deposits and payment receipts (Arusha Escape)

A trip can have a **Booking deposit per person** (Travel → trips → *Booking & payment*).
For the Arusha Escape it is **TZS 5,000**, part of the TZS 270,000 price — the balance
after the deposit is TZS 265,000. It is never charged on top.

The deposit is in **the trip's own currency**. If a traveller chooses a price in another
currency, the deposit does not apply: **the full price is due before the place is
confirmed**. Nothing is ever converted. Someone with the *Confirm without payment*
permission can still confirm earlier; they give a reason, and who did it and when is kept
in the audit log.

**Typing amounts.** Type them the way you would say them: `250`, `250.50`, `1,250` or
`150000`. Under the box you see how the amount was understood ("$250.50"). Dollars and
other currencies with cents use a **dot** for the cents; shillings have none. An amount
that could mean two things, like `250,50`, is refused so you can correct it.

How a traveller books: **Join Trip** on the trip page → details (participants, phone,
terms) → their booking page shows the price, deposit and balance and the payment
methods (from **Payment settings**, scope *Trips*). Automatic mobile-money prompts are
**not connected** (a merchant gateway is needed), so travellers pay by an authorised
method and **upload the receipt** and/or the transaction ID.

Menu → **Travel & Impact → Payments & receipts**:
1. **Open receipt** (private — only the team can open it; opening is logged).
2. Check the money is in the receiving account (M-Pesa statement, bank).
3. **Approve payment** and enter the amount that actually arrived (it starts from what the
   traveller reported, and you can correct it) — it is recorded in
   Finance, and once the deposit is covered the place is **confirmed**, the traveller is
   told and the trip group chat opens to them. Or **Reject** with a reason they will see.

A receipt alone never confirms anything. Only the trip currency can be paid today —
no exchange-rate source is connected, so no converted amount is shown.

### Recording a refund

Send the money back first, then open the booking in **Trip applications → Record a
refund**. The form records the refund; it does not send any money.

- **Amount** — never more than has been paid and not yet given back.
- **How it was sent back** — for mobile money, bank transfer and card, the **transaction
  reference of the money you sent** (not the traveller's original payment). For cash or
  anything else, a **written note**: who handed it over, where, and how the traveller
  acknowledged it.
- **Reason** — always. If the refund closes the booking, the traveller sees it.
- **What happens to the booking** — keep it open, or close it and give its seats back. A
  booking that is already declined, cancelled or completed keeps its status, and no seats
  move.

One transaction reference can be used for one refund only. If a colleague recorded a
refund on the same booking while your form was open, yours is **not** saved: the form shows
the booking as it is now, so you can see whether yours is still needed.

A recorded refund is **waiting for a second check**. Someone else verifies it in Finance
once they have seen that the money left. Until then the traveller sees "Refund recorded,
being checked", not "Refunded".

A refund recorded before proof was required can still be verified or cancelled as it is,
and the audit trail says that no proof was on file. Changing anything else on it, such as
its amount or date, needs the proof first.

### Money to return (trips and tickets)

When a trip booking or an event ticket that has been paid closes for any reason, the money held on it is
listed at once in **Finance → Money to return**. So is money that arrives after a booking
closed, and anything above the price. Switch between trips and tickets at the top. A line leaves the list only when the whole amount
has been given back **and** checked, or when two people have agreed to keep the rest.

- **To send** — still to go back. **Waiting for check** — recorded as sent, waiting for
  the second person. **Finished** — nothing left; the history stays.
- **Overdue** — 14 days without the money going out. It is a reminder for staff only:
  nothing is sent, closed or decided by itself, and the traveller does not see it.
- **Record money sent back** from the line, or **Record a refund** from the booking. A part can be sent now and the
  rest later. If the second person refuses a refund, or it is taken back, or it never
  arrived, the amount is owed again.
- **Keep some under the cancellation terms** — write the reason and the terms that
  apply. Nothing changes until a **different** person with the finance verification
  permission approves it. The person who asked can never approve it.
- **Money is owed back** (on the booking) — for a booking that closed before this list existed. The amount is
  never more than what is still held on that booking.
- **Account deleted** — the person deleted their account; the money is still owed to
  them. The list shows the reference and the amount only. **Show contact** needs a reason
  and is written to the audit trail (who looked, when and why, not the number). It closes
  when the debt is finished. Everywhere else the person stays hidden: bookings, tickets, the
  finance ledger and its download, door lists, receipts and the audit log show "Account
  deleted", "Deleted member" or "Traveller 1", and a search for their old name or number
  finds nothing. Search by the reference instead. Their receipt picture opens in the same
  way as their contact details: Finance only, with a reason, while something is left to settle.

### Event tickets: cancelling, reopening, prices

Open a ticket in **Today → Event registrations**. The sheet shows what was paid at first
(this never changes), what the valid tickets are worth now, what was received, returned,
is being checked, kept, still owed and still to pay, with the whole history below.

- **Cancel this ticket** — closes the whole purchase. What was paid is owed back at once.
- **Cancel some tickets** — choose how many. You see the new value and what is owed back
  before you confirm. Not possible after a pass of that purchase was scanned.
- **Open this ticket again** — only after the ticket holder agreed. Write how and when
  they agreed, and confirm how much of the money owed to them pays for the ticket. Money
  already sent back is never used again. Pass codes are new.
- **Reduce the price** — needs a reason, and only on a ticket paid in full. It must be
  done before money goes back when all tickets stay valid.
- **Record money sent back** (Finance) — the same form and second check as for trips.

Nobody can do any of this on their own ticket. Partner accounts see and check in the
people registered for their own events only; they never see or move ticket money.

### Cancelling a whole event

Open the event and choose **Cancel this event**. You see every ticket, what is owed back
and who needs attention, and type the number of tickets to confirm. All money received is
owed back: nothing is kept, also not what was kept earlier. Everyone gets one message.
If it is interrupted, the page says **Not finished**: press **Finish cancelling**. The
report stays on the event page until all the money is returned and checked. A cancelled
event cannot be published again: duplicate it instead. An upcoming event with tickets
cannot be archived or unpublished; cancel it here.

### To review

**Finance → To review** lists older records whose money cannot be explained: money held on
a closed booking or ticket with no debt, paid tickets on a cancelled or hidden event,
deleted accounts with something paid and still valid, and refunds without proof. Nothing
in the list is decided by the system. Choose **Money is owed**, **Already returned
earlier** (with the evidence), **Nothing is owed** (with the reason) or **Need more
information**. "Already returned" and "Nothing is owed" count only after a different
person agrees.

A closed booking reads **Refunded** only when nothing is waiting to be sent or checked.

### Payments you record

Bank and mobile-money payments need the transaction reference; cash needs a written note
of who paid, who received it and where. If more arrived than was due, enter what really
arrived and switch on **This amount really arrived**: the extra is recorded as owed back.

### Removing a traveller, cancelling a departure

- **Trip applications → the booking → Remove a traveller** asks for a reason, lowers the
  price by that traveller's share, gives one seat back, and lists any money above the new
  price as owed. The last traveller cannot be removed: cancel the booking instead.
- **Departures → the departure → Cancel this departure** closes every open booking on it,
  tells each traveller, and lists what each one is owed. You see how many bookings and
  how much money are involved, and must confirm. It cannot be undone. It does not send any money.

## 36. Official communities and study groups

**Official communities** (marked *Official*) are run by Enhakkore: Jogging & Running,
Football, Basketball, Tennis, Roller Skating, Gaming, Photography, Art & Creativity,
Travel Lovers and Study Groups. Members join once and then see sessions, announcements
and the group chat. Edit the timetable and meeting point under **Experiences →
Communities**; untick **Meeting point verified** to show it as *to be confirmed*. The
jogging community's Saturday 06:30 sessions (Sayansi Bus Stop, proposed route to Mbezi
Beach) are prepared on the draft activity *Saturday Community Jog*: confirm the route,
then publish the activity and its sessions appear on the community page.

**Study groups** (Menu → **Experiences → Study groups**) are created by members without
approval. The creator is the group admin: they approve members of a private group,
appoint moderators, mute or remove members and remove messages. You can open, edit,
unpublish or archive any group, and reported groups and messages arrive in **Reviews &
reports**. Group chats support text, photos, short videos, voice notes and files.

## 37. AI Assistant — Bethany and Ariel

Menu → **Content → AI Assistant** (Super Administrator only).

- **Bethany — working mode** (start with *“Hey Bethany”*): adds draft listings and
  activities, edits titles and descriptions, publishes or hides listings, posts community
  announcements, switches off group chats, removes reported messages and changes
  homepage sections. New listings are always **drafts**. Hiding, archiving,
  announcements, closing chats, removing messages and homepage changes wait for you to
  press **Confirm**.
- **Ariel — reporting mode** (start with *“Hello Ariel”*): reports activity, what is
  waiting, popular listings, recent changes and delivery problems. Ariel cannot change
  anything.

Every request and action is kept in the assistant's history and in the audit log. The
assistant never verifies payments, refunds, deletes records or changes staff
permissions. It needs an Anthropic API key (`ANTHROPIC_API_KEY`) on the API; until then
it says it is not connected and does nothing.

## 38. Your Super Admin account: sign-in, setup and recovery

- **Sign in:** https://enhakkore-one.vercel.app/admin/login (password, then the
  6-digit code once two-factor is on).
- **First setup (once):** with `SETUP_TOKEN` set on the API, open `/admin/setup`,
  enter the token, your name, email and a 12+ character password. Setup then closes
  for good. Delete `SETUP_TOKEN` from Render afterwards. Turn on two-factor at
  `/admin/two-factor`.
- **Forgot the password:** `/forgot-password` works once email is connected. Until
  then: in Render → API service → Environment add `OWNER_RECOVERY_TOKEN` (24+ random
  characters), wait for the redeploy, open `/admin/recover`, enter the token, your
  email and a new password (tick the box if you also lost your authenticator).
  Every session is signed out and the recovery is audited. Delete the variable after.

## 39. Team accounts and roles

Menu → **People & settings → Team & permissions**. Accounts are invitation-only:
**Give someone access** → email, name, one or more **roles** (permissions add up).
A new person gets a one-time link (72 h) to choose their own password — no password
is ever shown to you. Copy the link and send it privately (it is emailed too once email
is connected). Change roles with **Roles ▾**, issue a new **Password link** (24 h),
or **Revoke access**. Built-in roles include General Admin, Travel, Gaming, Community,
Content, Impact and Finance Managers and Moderator. Everything is in Security & audit.

Members who cannot receive the reset email: **Member management** → open the member →
**Password reset link** (2 hours, recorded).

## 40. Gaming

Menu → **Experiences → Gaming**. Member tournaments are published immediately — you
monitor, you do not pre-approve.
- **Tournaments:** filter *Not checked* / *Restricted*. Open one to see the organiser's
  phone and email (viewing is recorded), **Add note**, **Log contact**, **Request
  information** (sent to the organiser), **Mark as checked**, **Restrict registration**,
  **Hide**, **Suspend** (a reason is required and shown to the organiser), **Restore**,
  or **Suspend organiser's account**. Results and fixtures can be corrected from the
  tournament page (the organiser tools appear for the gaming team).
- **Esports organisers:** review history, authority and documents (private; opening is
  recorded); **Verify (12 months)**, **Request more information**, **Reject**,
  **Suspend**, **Mark expired**. Only verified organisers' esports tournaments show the
  ✓ badge; prize claims are always shown as "stated by the organiser".
- **Sessions**, **Squads & guilds** (hide / suspend / restore), **Disputes** (players
  dispute a result; resolve or dismiss), **Invitations** (counts only — no locations).
- **Game directory:** Categories of kind "Game" (button on the Overview tab).
- Entry fees are not available: every tournament is free to enter.

## 41. Communities and study groups created by members

They go live immediately; you are notified. **Community & study-group moderation**:
**Restrict** (no new members), **Suspend** (hidden while you look into it), **Restore**,
**Creator contact** (recorded). Private groups are joined by invitation link or
password; the password is stored scrambled — nobody can read it, the group admin can
reset it.

## 42. Reported messages (restricted)

Menu → **Today → Reported messages**. Private messages are encrypted and the team
never browses inboxes. Open a *reported* message with a written reason (recorded) to
see it and a few around it; then **Remove message & close**, **Remove & suspend
author**, or **Dismiss**. **Messaging settings:** how long members can unsend, and how
many messages a request may contain before it is accepted. Staff reading a group chat
they are not part of is also recorded.

## 43. Nia (member assistant)

Menu → **Content → Nia AI**: switch Nia, text and voice on/off, the daily question limit
per member, and which areas she searches; usage counts (no question text). Conversation
needs `ANTHROPIC_API_KEY` on the API (optional `NIA_MODEL`); without it Nia searches and
lists real results only. Voice uses the member's browser (not every browser can).

## 44. Booking requests: accept or decline

Menu → **Operations → Enquiries**. Open a request that is still waiting. Two buttons:

- **Accept**. For a hotel, restaurant or venue the button says **Accept — confirmed with the business**: press it only after the business has confirmed. The member sees the request move from *Pending* to *Processed → Accepted*. A reservation then shows as **Confirmed** in their **My Reservations**.
- **Decline…**. You can type a reason; the member sees it.

If a colleague decided first, you are told ("Someone has already decided this request") and nothing changes. Who decided, when and why is kept, and the audit log records it. Trip applications work the same way under **Trip applications**: once approved, the same booking appears in the member's **My Trips**, and its deposit or balance under **My Trip Payments**. Record money in **Trip applications → Record payment**: only recorded (verified) payments are ever shown to members as paid.

*Accepted* means the request was agreed; *Completed* means the trip or stay has happened.

## 45. Activities members host (Host & Organise)

Members create activities and events in **Account → Host & organise → Create new**. There are six categories: Activities, Events, Trips & Tours, Gaming, Study Groups, and Communities & Groups. Gaming opens Gaming Sessions and Tournaments.

- **Publishing.** Free activities of up to 50 people go live straight away, and the team gets a bell notification ("New activity published"). **Paid** activities, and those with more than 50 places, wait as *Pending review* in **Experiences → Activities** until you publish them.
- **Schedules.** An activity can be one-time, recurring (weekly or fortnightly on chosen days, monthly, or on chosen dates) or ongoing. Each date of a recurring programme is a separate session with its own registrations and attendance. When the organiser cancels one date, only that date is cancelled and only the people registered for it are told.
- **States.** Draft → Published → Paused / Cancelled / Completed. Paused activities stay visible but take no registrations.
- **Organiser tools.** Approve, waitlist or decline requests; send an announcement; edit (a change of meeting place notifies participants); mark attendance by name or scan QR passes; export a participants CSV (names and usernames only, no phone numbers or emails).
- **Your control.** You can still edit, archive or reject any activity in **Experiences → Activities**. The organiser's phone number is visible to the team only.

Registering for an activity never makes someone a member of a community or group, and joining a group never registers anyone for an activity.

## 46. Discover

**Discover** (in the header, just left of the account icon) is built from the same records as everything else: activities, events, trips, communities, groups, study groups, gaming and places.

- It starts in the member's own city, or Dar es Salaam for visitors. GPS is only used if the visitor chooses it in the location picker.
- Ranking takes into account how well a listing matches the search, the chosen city, how soon it starts, real member counts and real reviews. Page views do not count.
- **Spaces left** is the capacity minus real registrations. A **rating** appears only when published reviews exist.

To keep something off Discover, unpublish or archive it.

## 47. Announcements

Menu → **People & settings → Announcements**.

1. Write a title and message.
2. Choose a category: Announcement, Impact update, System notice and others. It decides which notification filter members find it under.
3. Choose who receives it: all members, a country, a city, a community or group (by its slug), an activity's participants, travellers on one departure, or the team only. The page shows how many people that reaches before you send.

Every recipient gets it in **My Notifications**, plus a push where they allowed push and have that type switched on. The list shows how many inboxes received it and how many people opened it. These are real counts.

**Withdraw** removes it from every inbox. A push already shown on a phone cannot be recalled. **Save as template** keeps wording you reuse.

SMS and WhatsApp messages to members are not connected.

## 48. Nia: what changed

- Nia is a small navy-and-gold orb on the **right** of every public page, above the bottom bar on phones.
- A **tap** opens a compact chat panel beside it.
- **Holding for about two seconds** lets the member drag her anywhere; the position is remembered on that device. The panel's ⋯ menu offers the same move without dragging.
- **Visitors can ask without signing in.** They get public search only, nothing is stored, and there is a limit per hour.
- Signed-in members can also ask about their own trips, requests, reservations and passes. Nia reads only their own records.
- **Voice input** writes what was heard into the box so the member can check it before sending.
- Without `ANTHROPIC_API_KEY` Nia is in **search mode**: she answers greetings, finds real listings and reports the member's records, but cannot hold a free conversation.

## 49. Adding real places from the map (OpenStreetMap)

Menu → **Explore → Add places from the map**.

**Import a city**
1. Choose the country, type a city or town, and choose what to find:
   - hotels, lodges, guesthouses, hostels and apartments;
   - restaurants;
   - cafés;
   - bars, pubs, lounges and nightclubs;
   - attractions.
2. Press **Search**. You see every named place OpenStreetMap has there, with what the map knows about it:
   - address, phone, website and menu link;
   - opening hours;
   - services such as Wi-Fi, outdoor seating, live music, pool or cuisine;
   - whether it has a free photo.

   Places already on Enhakkore are marked and cannot be added twice.
3. Tick the ones you want (or **Select all shown**). Import them as **drafts** to check first, or **publish now**.

What every imported place gets:
- the exact map pin;
- its category in Explore: Hotels, Lodges, Guesthouses, Hostels, Apartments, Restaurants, Cafes, Bars & lounges or Tourist attractions;
- the label **Not yet verified**;
- a credit linking to its map source.

Imported places are real, never demo. Once you have confirmed the details with a business, change *Who provided these details* to **Verified by Enhakkore** in the listing.

**Photos and map pins** (second tab)
- **Find a free photo:** choose a place, then search Wikimedia Commons. Only freely licensed photos appear. Pick one that really shows the place and use it as the cover or add it to the gallery; the photographer's credit is saved and shown on the listing.
- **Your own photos:** upload them in **Explore listings** → the place → Cover image / Gallery.
- **Exact pin:** open the place in Google Maps, copy the full link from the browser's address bar, and paste it here. Only the coordinates are read. Short `maps.app.goo.gl` links must be opened first.

**What is never copied.** Booking.com, Airbnb and Google listings, photos, reviews and prices belong to those companies and the owners. Copying them breaks their terms and copyright, so the importer never does it.

**Menus.** A restaurant's own menu link comes in when the map has one. The full menu is added only when the restaurant gives it to you.

**How much at once.** The public map services allow one search at a time. Work city by city; a search covers up to 500 places.

## 50. Communities, groups and their chats

**Creating a group.**
- Every community, group or study group a member creates is **live at once**. There is no approval step, and the team gets a bell notice.
- When creating one, the member chooses how people join:
  - **Public — join instantly:** one tap, and they are straight in the chat.
  - **Public — admins approve new members:** people ask; the group's admins and moderators see **Join requests** on the group page and accept or decline.
  - **Private:** joined with an invitation link or the group password.

**Joining.** As soon as someone joins, the group chat opens for them. Members see **Open chat** and **＋ Invite** on the group page. Invite uses the phone's share sheet, or copies the link; for a private group it creates a 7-day invitation link.

**Your view.** Menu → **Communities & groups** lists every community, group and study group with:
- its join type, member count and waiting requests;
- when it was created;
- a **Latest joins** feed.

Restrict, suspend or restore any group from there. Communities stuck in the old review flow were published automatically when this update went live.

**Chats.**
- Group and private chats now look and work like WhatsApp: the conversation fills the screen on phones, the typing bar sits at the bottom, and Send is a round button.
- Tap a message to react, reply, report, block, pin or delete. The ⋮ menu holds group details, shared files, and switching the chat on or off.
- You and other team members with access can open and post in any group chat.
- If the live connection drops, new messages still appear within a few seconds.

## 51. Adding a place: from a link, the map, or by hand

Menu → **Explore → Add places (link, map or by hand)**. The page has four tabs.

**Add a place**
1. Paste a link:
   - **Google Maps link:** gives the exact pin and the name. Only those are taken from Google.
   - **The business's own website:** gives its description, phone, email, address, position, opening hours, menu link, Instagram, TikTok and Facebook, and suggested photos.
   - **Instagram or TikTok link:** saved for visitors to open; those sites are not read.
   - Booking.com, Airbnb and review sites are refused.
2. Check and complete every field: choose the category, and set or adjust the pin by tapping the map or dragging the gold pin. Add Instagram, TikTok, Facebook, X, YouTube, WhatsApp, the website and the menu.
3. Photos: upload your own, or tap suggested photos from the business's website — only after it allowed you to use them (there is a box to confirm that).
4. Tick **I confirmed these details with the business** to **Publish to Explore** (shown as "Verified by Enhakkore"), or **Save as draft**.

**Import a city** (OpenStreetMap)
- The same as before, with modern picture tiles instead of drop-down lists.
- Imports are **always drafts**.
- If the map service cannot be reached, the message now says exactly why, and two backup servers are tried.

**Check & publish** lists imported drafts. For each one:
- confirm the details with the business;
- check the photo, or remove it;
- press **Verified — publish**.

A place imported from the map cannot be published any other way until it is verified.

**Photos & map pins** works as before.

## 52. Maps, directions and the Explore globe

- **Every place with a pin** shows its location on the Enhakkore globe. It opens from space and flies down to the place; there is no outside map.
- **My location** shows the visitor's position, if they allow it in their browser. Their position is not stored.
- **Directions** draws the way there on the same map, by car or on foot, with distance, time and step-by-step turns. Road routes use an OpenStreetMap routing service. If it is unavailable, the map shows the straight line and distance and says so; it never invents a road.
- **Full screen** opens a larger map.
- **Explore** opens like the homepage: the globe turns slowly behind the title, search and filters. Every few seconds it flies to a trending place (one with a pin, ranked by real visits and freshness) and shows its card for 4 seconds. It scrolls away with the page and pauses when off screen.
- **Place cards** on Explore show the address (📍) and a **Directions** button when the place has a pin.
- **Turn-by-turn directions.** Directions (on a card, or "Directions, turn by turn" on a place page) asks the visitor to turn on their location, scrolls the page back to the globe, fades the words away, pins the visitor and the place, and draws the route. A banner at the top says the next turn ("In 200 m — Turn left onto Toure Drive", roundabout exits, forks), and it updates as they move. It announces arrival, finds a new route if they leave the road by more than about 60 m, can read instructions aloud (Voice), and switches between Drive and Walk. The globe can be dragged and zoomed meanwhile; Recentre follows the visitor again, and End brings the Explore page back. The position stays in the browser and is only sent to work out the route; it is not stored. Without the routing service it shows a straight line and says so.

## 53. Speed

The API runs on Render's free plan, which sleeps after 15 minutes without visitors and then takes up to a minute to wake. A scheduled GitHub job (`.github/workflows/keep-warm.yml`) now checks the API every 10 minutes, so visitors rarely hit a sleeping server. If GitHub Actions is turned off for the repository, the job does not run.

The fully reliable fix is Render's paid Starter plan (never sleeps). After upgrading, delete that workflow file.

## 54. Joining is instant unless the creator chooses approval

Every community, group, study group, activity and gaming squad, guild or team now has a setting **When someone taps Join**:

- **Accept automatically** (the default): the person is in at once and goes straight to the group chat. Nobody waits.
- **Approve each person first**: Join becomes **Request to join**; the creator (or the group's admins, moderators or captains) accepts or declines.

Where it is chosen and changed:

- Communities: on the **Start a community** form.
- Groups and study groups: on the create form, and later in the group's settings.
- Activities: in the **Create activity** wizard, and later on the activity's page in **Host & Organise** (with the group-chat switch). Staff can set it on the activity form in Admin.
- Gaming squads, guilds and teams: on the create form in **Account → Gaming**, and on the group's page for the owner and captains.

Activities with limited spaces still count them: when the last space is taken, the next person goes on the waitlist. Private groups are still joined only with an invitation link or password; paid communities still need the team's approval. Existing activities and squads were set to **Accept automatically**.

## 55. Gaming Hub — games, guilds, matches and moderation

The Gaming Hub (Experiences → Gaming Hub) is for discovery; each member's own area is Account → Gaming Hub. Both use the same records and the same chat system. Manage everything in **Admin → Gaming**.

**Games** (tab *Games*)
- Add a game, then open it to set: enabled, featured, **Has guilds** (Free Fire, PUBG Mobile, COD Mobile and Mobile Legends start with guilds; eFootball, EA SPORTS FC and Fortnite do not and show Gaming Communities instead), competition modes (one per line, `KEY=Label`, e.g. `CS=Clash Squad`), what the game calls a player ID and a guild ID, and the statistics members may show on their card (`key=Label`).
- Upload artwork you have the right to publish. Until then, a game shows a coloured tile with its initials — no copied game art is used.

**Guild applications** (tab *Guild applications*)
- Only a guild that already exists in the game can be registered, by its Leader or an Elder the Leader authorised. Each application has two private screenshots: the guild (name, Guild ID, leadership) and the applicant's own profile (player ID and role). Opening one is recorded in the audit log.
- Duplicates are blocked twice: an in-game guild (game + Guild ID) can be listed once, and only one application per guild can be under review. The card warns when a guild is already listed or similar applications exist.
- **Approve & verify** lists it in the Guild Directory with a verified badge and makes the applicant its Leader (or an Elder with every permission, if they applied as an Elder — use *Set as Leader* in *Verified guilds* once the real Leader joins). **Request more evidence** and **Reject** need a reason, which the applicant receives. Pending guilds are never shown as verified.

**Verified guilds** (tab *Verified guilds*)
- See every member, their role and past members (left, removed, moved to another guild). Suspend or restore a guild, or record who leads it.
- In the guild itself: the Leader accepts requests, makes or removes Elders, chooses exactly what each Elder may do (answer requests, remove members, run competitions, invite), removes members and can hand the leadership over. A member is in one verified guild per game; accepting someone already in another guild of that game moves them, and only one guild can win if two accept at the same moment. Removed or departed members keep their gaming card and match history; the guild disappears from their card at once, and its chat becomes read-only history for them.

**Matches & results** (tab *Matches & results*)
- Match Finder (players, 18+) and guild-versus-guild matches work the same way: the other side accepts, a match chat opens, both sides agree the time; for guild matches each side picks its players privately, and the public match card appears only when both guilds agree.
- One side reports the score; it counts only when the other side confirms it. A different score, or a dispute, comes here: open the evidence, then **Verify a score** or **Void the result** with a note to both sides. A countdown ending never decides a winner.

**Ranking rules** (tab *Ranking rules*): points for a win, draw and loss, and the methodology text shown on the leaderboard. Only confirmed or verified guild-match results count.

**Gaming chats**: guild, tournament, community, competition and match chats all use the normal group chats, listed for members under Account → Gaming Hub → Gaming Chats. Reports from those chats arrive like any other chat report; team members opening a chat they are not part of is written to the audit log.

## 56. Gaming Hub — recruiting, players' chats, game icons and the game-zone look

**Recruiting members into a guild (Leader, or an Elder allowed to invite)** — on the guild page, the *Recruit* panel:
- **Invite link**: *Create invite link*, then *Copy link*, *Share…* or *WhatsApp*. Anyone who opens the link and signs in joins straight away, with no approval, even if the guild is invitation-only. The one-guild-per-game rule still applies: someone in another guild of that game is asked to confirm the move. *New link* stops the old link working; *Turn off* disables it.
- **Add players**: search by Enhakkore username, name, or in-game name or ID (from gaming cards). *Add* sends an invitation and a notification; nobody joins until they tap *Accept invitation*. Members who blocked the Leader cannot be found or added.
- **Invited**: open invitations, each with *Cancel*.
- **Recruiting / Not recruiting** switch (Leader): what the Guild Directory shows.

**At registration**: the guild form has a *Members* step. The applicant may list their members' Enhakkore usernames; each is checked as it is added ("✓ found" or "not on Enhakkore yet"). In *Guild applications* the team sees "Members to invite on approval". On approval those members are invited automatically. The Leader's notification says how many were invited and how many usernames were not found; those players can join later with the invite link.

**Players' chats**
- **Tournament**: the tournament page has a *Players' chat* panel. Registered players, their team members and the organiser open it; anyone else is asked to register first.
- **Gaming sessions**: joining a session takes the player straight into the session chat with the organiser. Leaving the session removes them from it.
- **Gaming activities**: an activity in the Gaming section also shows its chat under Gaming Hub → Chats.
- Account → Gaming Hub → Chats has the filters *Guilds*, *Tournaments*, *Competitions*, *Communities*, *Activities & sessions*, *Matches*, *Unread* and *Archived*.

**Game icons and more games**
- Every game has an emblem: an original, simple drawing of a motif players associate with the game, in its familiar colours (for example a flame for Free Fire, a parachute for PUBG Mobile, a crosshair for Call of Duty, a ball for football games). These are Enhakkore's own drawings, not the games' logos or artwork. To show real cover art instead, upload it under Control centre → Gaming → Games (only artwork you have the right to use).
- Games added in this update, each with modes, ID labels and whether it has guilds or clans: Honor of Kings, Blood Strike, Clash of Clans, Clash Royale, Valorant, Dream League Soccer, 8 Ball Pool, Stumble Guys, Roblox, Minecraft and Genshin Impact. Games the team already edited are never changed. Switch a game off or edit it under Gaming → Games.

**Look**: all Gaming Hub pages, the tournament pages and Account → Gaming Hub now use the game-zone style: neon cyan, magenta and lime on near-black, with a light grid. The rest of the website keeps the Enhakkore navy and gold.

## 57. Sign in, create account, interests, passwords and demo events

**The account pages** (sign in, create account, forgot password, reset password, choose interests) have one design: a white card in the middle, a softly blurred picture of a crowd behind a black fade, and a small Enhakkore mark with the name at the bottom.
- The default picture is an original drawing of people at an evening gathering, made for Enhakkore. To use a real photo of your community, upload it at **Settings → Pages → Sign-in background image**. Use only a photo you have the right to use, ideally with people not clearly identifiable. Leave it empty to keep the drawing.
- The control-centre sign-in (`/admin/login`) uses the same page, titled "Control centre", without the "Create account" button.

**Choosing interests (new members)**: after creating an account, the member chooses at least 3 interests (travel, sports, gaming, going out, learning and more) before using the site. A signed-in member with no interests is sent to that page first, then back to where they were. Team accounts (Admin, Staff) are never stopped. Members change their interests any time in their profile.

**Staying signed in**: "Keep me signed in" is ticked by default. Members then stay signed in on that device for 90 days, even after closing the browser, until they sign out. Unticked, they are signed out when the browser closes. Team accounts always keep the standard 7-day session. The forms are marked so browsers (Chrome, Safari, Edge, Android, iPhone) offer to save and fill the password; Enhakkore itself never stores the password in readable form.

**Forgot password — code by email**: the member enters their email and gets an email with a **6-digit code** (and a link). They type the code and a new password on the same page. Codes last 30 minutes and work once, only the newest one works, and 5 wrong codes stop it (they ask for a new email). The page never says whether an address has an account.
- **Important:** emails only go out when the email service (Resend) is connected: `RESEND_API_KEY` on the API service in Render. Until then, the page tells the member plainly that emails are not switched on and asks them to contact the team. The team can then create a one-time "set your password" link from the member's record in the control centre.

**Change password**: Account → Settings → Password & security (current password, then the new one). Every other device is signed out; this one stays signed in. "Forgot your current password? Get a code" leads to the code flow.

**Demo events**: eight demonstration events (beach party, silent disco, live music, cultural food festival, board games, networking mixer, comedy night, costume party) are listed so the events pages look complete. Each is titled "(demo)", carries the DEMO label and an explanation, uses an example venue, and **cannot be registered for**. Delete them or replace them with real events in **Events** once real ones are listed.

## 58. Explore: restaurants, hotels, bars and lounges in every town (automatic)

**Control centre → Add places → All towns (automatic).** Every few minutes Enhakkore takes the next town in the chosen countries, largest first. It adds the town's named **hotels, lodges, guesthouses and other stays, restaurants, cafés, and bars, pubs, lounges and nightclubs** from **OpenStreetMap**, the open world map that anyone may reuse with credit.
- Each listing has what the map holds: name, category, address and area, map pin, phone, email, website, menu link, opening hours and stated facilities (Wi-Fi, outdoor seating, live music, pool…). Where a free Wikimedia Commons photo is linked it is used, with its credit.
- Where a place has a website, Enhakkore reads **that website** for social links, a missing phone, email or menu, and a short description. Its pictures are never taken: they need the owner's permission.
- Listings are published at once and say **"Not yet verified"**, with the map source linked, until the team checks them. Untick "Publish at once" to keep new ones as drafts instead.
- **Google Maps and booking sites are never copied.** Their listings, photos, ratings and reviews belong to them, and their terms forbid copying. To set an exact pin from Google Maps, paste its long link on the place (Photos & map pins).
- Settings:
  - countries, as two-letter codes in order (default TZ, KE, UG, RW; add any other, e.g. ZA, NG, AE);
  - the smallest town to include (default 20,000 people);
  - the most listings per kind per town (default 60);
  - which kinds to import;
  - whether to read websites.
  - **Import the next town now** runs one town immediately.
- Progress lists each town with how many listings were added and how many were already listed. A town whose search fails is tried again later (waiting longer each time, up to six tries), then shown with the error. The import only runs while the API is awake; on the free hosting plan it sleeps when nobody visits.
- To stop it: untick "Import automatically" and save. (`PLACES_AUTO_IMPORT=off` on the API switches it off completely.)

**Missing information** (same page): imported listings not yet verified that still lack a phone, website, email, address, opening hours, photo or a real description. Filter by what is missing or by city. **Read website** tries the place's website again; **Edit** opens the listing so you can add what you found. When a listing has been checked with the business, set its information source to **Verified**.

**Header and footer**: the full logo appears in the header on the homepage only; other pages show a quiet ENHAKKORE wordmark that leads home. The footer uses the clean logo with the name in text. On Gaming Hub pages the footer takes the game-zone colours.

## 59. Explore: photo-first listings, Google photos, endless scrolling

**What visitors see.** Explore now works like the reference app:
- A search pill ("Start your search") and category chips: All, Stays, Food & dining, Venues, Attractions.
- Choosing a category shows its subcategory chips:
  - **Stays:** Hotels, Airbnb stays, Apartments, Lodges, Resorts and the rest.
  - **Attractions:** National parks, Parks & gardens, Beaches, Museums & heritage, Viewpoints, Zoos & wildlife and the rest.
- Rows of photo cards ("Places to stay in Arusha", "Things to see in Mwanza", one row per subcategory), each card with a **pink heart** that saves to the wishlist.
- Below the rows, an endless list that keeps loading as you scroll (no page numbers).
- On Explore there is no footer; the icon bar sits at the bottom of the screen.
- A listing opens with a swipeable photo carousel ("1 / 12"), a centred title, a rating / verification / reviews strip, "What this place offers", opening hours, location, reviews and a pink Reserve/Enquire button at the bottom.

**Only places with photos are listed.** A place without any photo stays published but hidden from Explore until it has one; the *Missing information* list and the photo counts on *All towns (automatic)* show which. Photos come from:
1. **The place's own photos**: uploaded by your team or the business (cover + gallery in the listing form). This is always the best option.
2. **Google Places** (once connected): places without their own photo are matched to their Google Maps listing. Their Google photos are then shown live, with "Photos: Google" and the photographers' names, as Google's terms require. Only Google's ID for the place is stored, never the photos. On those listings the map shown is Google's (as their terms require), or an "Open in Google Maps" button.

**Connecting Google (paid by you).** On console.cloud.google.com:
1. Create a project, add a billing account and **set a budget alert** (Billing → Budgets).
2. Enable **Places API (New)** and **Maps Embed API**.
3. Create two API keys:
   - **Server key:** restrict it to "Places API (New)". Put it on Render → enhakkore API service → Environment as `GOOGLE_MAPS_API_KEY`.
   - **Browser key:** restrict it to "Maps Embed API" and to the websites `enhakkore-one.vercel.app/*` (and your domain). Put it on Vercel → project enhakkore_ → Settings → Environment Variables as `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`.
4. Redeploy both. Then, under *Add places → All towns (automatic) → Photos*, set **Most Google lookups per day** (default 150) and press **Find photos now**.

Never paste keys into chats or emails.

Each lookup and each photo shown is billed by Google: check their current prices on the Google Maps Platform pricing page. The daily limit keeps the cost predictable.

**Airbnb.** Airbnb's listings and photos cannot be copied (their terms, and the photos belong to the hosts). "Airbnb stays" is a subcategory for stays whose owners list them with Enhakkore: with their own photos, and their Airbnb link as the booking link.

## 60. Explore rows, wishlists, free photos and Tanzania listings

**Rows that follow what is tapped.** Explore's home shows, in order: *Recently viewed* (what this visitor opened, kept only in their own browser), *Because you viewed …* (more of the same subcategory), *Destinations for you* (towns with the most listings, each with one of its pictures), *Trending on Enhakkore* (only places with real views, saves, shares or enquiries in the last weeks; the row is hidden until there are at least three), then rows per town. Tap a category and every row is about that category; tap a subcategory (e.g. Restaurants) and the rows become "Restaurants in Zanzibar", "Restaurants in Arusha" and so on. There is no "available this weekend" row: Enhakkore has no live availability, so it never claims any.

**Faster category taps.** A tapped category shows a grey outline at once while its places load. Place cards no longer pre-load in the background, which used to queue dozens of requests ahead of the category you tapped.

**Wishlists (members).** The first heart opens *Save to wishlist*: pick a list (cover picture, name, "N saved") or *Create wishlist* — the place is saved as soon as the list is made. Later hearts save to the last list used and show "Saved to … · Change"; *Change* moves it to another list. Account Centre → Wishlist shows each list; open one to see its places, rename it or delete it (deleting removes what was saved in it). Lists are private to the member.

**Free photos (automatic).** Every few minutes the server looks for a freely licensed photo for listings without one: the photo the map links to, the place's Wikidata image, or a Wikimedia Commons photo taken within 300 m whose title names the place. Each place is checked once. The credit is shown on the listing. *Places import → Free photos and Tanzania landmarks → Find free photos now* runs a batch at once.

**Tanzania landmarks and demos.** The server also lists well-known Tanzanian places — national parks, beaches, heritage sites, markets, viewpoints — but only when Wikidata places them in Tanzania with coordinates and a free photo. They are marked "Not yet verified" and carry no fees or opening hours. It also adds about 25 **demo** stays, food spots and venues, titled "(demo)", with a black *Demo* badge, an "Example listing" line and a notice; they cannot be enquired about or booked, and their photos are credited Commons pictures that do not show the demo business. To remove demos later, use the Places list filter for demo records and archive them.

## 61. Experiences: six categories, communities and groups, Social & Nightlife, Chats

**Bottom bar.** Six buttons on every page: Home, Explore, Experiences, Travel, **Chats** (pink, with a pink dot when something new is waiting) and Impact. My Account stays at the top right. Chats holds every conversation in one place: private messages and requests, communities, groups, events, activities, study groups, gaming chats and trip groups (filters: Personal, Groups, Requests, and by category). The Account Centre no longer lists chats.

**Experiences page.** Search, then the six categories (Sports & Fitness, Entertainment, Arts & Creativity, Learning & Skills, Events, Social & Nightlife), Recommended for You (signed-in members, from their interests and city), Upcoming, Discover More and Trending. Every row reads the same records; Popular uses real participation (approved participants, confirmed registrations, Going answers). Nothing is padded with example content — the live site has no demo listings any more (old demo records were archived, not deleted).

**Communities.** Sport (or interest) → national community → local groups. In each supported country Enhakkore runs Football, Running & Jogging, Basketball, Tennis, Volleyball, Cycling, Swimming, Gym & Fitness and Movies communities, each with a ready-made group for every state or region (or the 20 biggest towns where a country has very many small districts). They are owned by the Enhakkore admin account, start empty and get a freely licensed, credited cover photo. Change the countries under **Admin → Experiences → National communities** (default: Tanzania, Kenya, Uganda, Rwanda, Nigeria, United Kingdom).

- Any member creates a **group** inside a community and becomes its Group Admin. Members cannot create main communities: they **suggest** one (Admin → Experiences → Suggestions); accepting creates it, owned by Enhakkore. Duplicates are caught.
- **Roles.** Only Enhakkore (Super Admin and permitted staff) appoints, promotes, demotes or removes community admins (Admin → Experiences → Communities → Appoint, or the member list on the community page). Group admins appoint moderators and remove members; community admins and staff can override any group admin. Every change is in the audit log.
- **Announcements** are posted by community admins and reach every member in Chats, even while the community chat is closed (closed by default; admins can open it).
- **Activities** are created only from inside a group (Create Activity on the group page). Sport, community, group, country, city and organiser are filled in; the group's chat is used.

**Teams & Clubs.** Only verified, published clubs are listed (Admin → Experiences → Teams & Clubs). Leagues (EPL, Bundesliga, La Liga, Serie A, Ligue 1, CAF and UEFA competitions, East African and Nigerian leagues) power the filters. "Supporter community" creates "<Club> Fans Worldwide" with country groups — a fan community, never presented as the official club.

**Social & Nightlife.** Members publish house parties, club nights, rooftops, lounges, brunches, meetups and more **at once**, with up to three photos (the chosen cover becomes the page background). Public, link-only or invitation-only (the host approves guests; only approved guests see the exact address). Guests answer Going / Maybe / Can't go; capacity is enforced with a waiting list; only Going counts. The host can switch on a chat, which opens in Chats. Moderators see reports and can hide or remove listings (Admin → Experiences → Social & Nightlife); hosts are told.

## 62. Sports & Fitness, Communities, Activities and Teams & Clubs (app screens)

**App screens.** Experiences pages now look like the mobile app: no website header or footer, just a top bar (back, title, notifications bell, account) and the six-button bottom bar. Chats uses the same screen.

**Sports & Fitness.** Search, three shortcuts (Activities, Communities, Teams & Clubs) and **Browse Sports** (Football, Running, Basketball, Tennis, Gym & Fitness, Cycling, then More: Volleyball, Swimming, Badminton, Athletics, Boxing, Hiking…). Tapping a sport shows that sport's communities and activities. To add a sport tile: **Admin → Categories**, create an Activity category with Experience section "Sports & Fitness" and tick "Show as a main category". Rows: **Featured** (only what the team features), **Recommended** (from the member's interests and city), **Upcoming**, **Popular** (real participation), **Discover More**. Empty rows say so; nothing is padded.

**Featured activities.** Admin → Experiences → **Activities**: search and press Feature / Unfeature. Audited.

**Communities directory.** Search plus filters All · Sports & Fitness ▾ · Teams & Clubs ▾ · Country ▾ (each a small searchable list; picking one filters at once). One continuous two-column grid. Each card: cover, member count, heart (save to a wishlist), name, Enhakkore tick, short description. Change a description under Admin → Experiences → Communities → **Description**; cover under **Cover photo**.

**Community page.** Cover, name and tick, description, country, member count, Public/Approval/Private. Buttons: Join Community, Notifications on/off (members), Invite. Tabs: Overview, **Groups**, Posts (announcements), Events, Members. Joining a community does **not** join its groups: each group has its own Join Group button and joining one opens its chat in Chats. National communities have ready-made topic groups (for football: Matchmaking, Players Network, Training & Tips, General Football, Leagues & Tournaments) as well as a group for every region. Members can create groups. In **Chats → Communities** members pick a community, see its groups and join them there too.

**Activities directory and page.** Filters All · Upcoming · Following (organised by people you follow or in your groups) · Country ▾ · Date ▾ (Today, Tomorrow, This weekend, Next 7 days, or a range) · Sport ▾. The activity page shows date, start and end time, meeting point with Directions, confirmed participants and places left, organiser and group, requirements and notes, Share and Save. **Join Activity** reserves a place only (once per person, capacity enforced, waiting list when full); it does not join a community or group and does not start a chat.

**Teams & Clubs (live).** Live scores, fixtures by date and competition, results, standings (Pos, Team, P, W, D, L, GD, Pts), leagues, competitions, team pages with upcoming matches, recent results, competitions and squad. All of it comes from the live sports data service (API-Football). **No communities here** — fan communities are in Communities (old club pages now open the Communities list filtered by that club). Until the service is connected every screen says "Live scores aren’t available right now"; nothing is ever entered by hand or invented. Check the connection under Admin → Experiences → **Live sports** (Test the connection). To connect, a developer adds the provider key as `API_FOOTBALL_KEY` on the API service (Render) — never in chat or email.

## 63. Listings form, Explore Editor, club communities, members, safety filter, Gaming Hub

**Adding a hotel, lodge, restaurant, bar, venue or attraction** (Admin → Places → New). One form: first choose what the place is, and the form shows only what matters for it.
- *Stays* (hotel, lodge, guest house, resort, apartment, camp): star rating, facilities, **Rooms** (single, double, twin, triple, family, suite, dormitory, tent… with beds, guests, size, price and currency, what the price covers, number of rooms, room amenities and room photos), and **House rules** (check-in/out times, children, pets, smoking, parties, cancellation, payment accepted, languages).
- *Restaurants and cafés*: cuisine, meals, features, price range, seats, dress code, menu and opening hours. *Bars and lounges*: also entry fee, age limit and music. *Venues*: seated/standing capacity, events hosted, facilities. *Attractions*: entry fee, typical visit, best time, what to bring.
- Nothing is compulsory. Save a draft at any time and finish later (an unnamed draft is saved as “Untitled place”). A website can be typed without https://.
- **Photos**: tap “Add photos” or drop them in. Only this listing’s photos appear there. Any format works (iPhone HEIC too); photos are resized and converted automatically. The first photo is the cover; use ‹ › to reorder.
- **Reservations**: enter the place’s own WhatsApp number. With “Open the place’s own WhatsApp” chosen (the default), Reserve — and “Reserve this room” on each room — opens a WhatsApp chat with the place itself, with the message “Hello …, I saw you on Enhakkore Travel & Impact and would like to book a room…”. Without a number, guests get Enhakkore’s request form instead.

**Explore Editor (a team member who only manages Explore).** Admin → Staff & roles → “Give someone access” → role **Explore Editor**. They can add, edit and publish Explore listings and upload their photos — nothing else in the dashboard. They receive a one-time link to choose their own password (no password is ever shown to you).

**Uploads are kept.** Photos and files are now also stored in the database, so they survive redeploys even without the image service. Connecting Cloudinary is still recommended for speed.

**Worldwide club communities** (Admin → Experiences → Club records → Worldwide club communities). Enhakkore creates one worldwide fan community per club (“<Club> Fans Worldwide”) for the sports you tick, with the club’s badge downloaded and kept on our servers. You own every one of them. Clubs come from TheSportsDB a few leagues at a time; the free key lists only part of each league’s teams — add a paid key as THESPORTSDB_KEY on the API service for every team. They appear in Communities → Teams & Clubs filter.

**Members, WhatsApp style.** On any community or group → Members: search members; owners, admins and moderators tap a person for *Make admin / Dismiss as admin / Make moderator / Remove*, and use **Add members** to add people by username (they are told and can leave). The owner manages everyone; community admins appoint moderators and remove members; only Enhakkore (or the owner) makes admins. Removed members also leave the chat.

**Safety filter** (Admin → Experiences → Safety filter). Sexual content in community, group, activity, event and trip chats is held before anyone sees it: explicit words and adult-site links always; photos by an AI image check when ANTHROPIC_API_KEY is set on the API service. A held message waits for a moderator in Content moderation → Review queue (kind: Chat message) and reaches the chat only if approved; rejected, it is never shown. The sender is told it is waiting for review, and the team gets an alert that the queue has something in it. Nobody is removed automatically: removing a member is a moderator’s decision. The Safety filter list shows every catch. Videos and voice notes are not scanned; members can report them.

**Gaming Hub additions.** Games directory, Guild Competitions (upcoming / live / completed), Nearby Finder (opt-in; distance band and city only), and the blueprint’s addresses (/experiences/gaming/tournaments/…, /guilds/…, /matches) now open the right pages. In the account: My Gaming Sessions and a “Chats, alerts & history” tab; gaming chats are in Chats → Gaming with Guild, Tournament, Competition, Match, Community and Session filters.

**Page changes.** Tapping a link slides in a light sketch of the next page with a pink progress line until it is ready.

## 64. Leagues & Competitions (Teams & Clubs)

Sports & Fitness → Teams & Clubs opens **Leagues & Competitions**: search, four shortcuts (All Leagues, Competitions, Fixtures & Results, Standings), Featured Leagues, Upcoming Matches with a **Remind** bell, Popular Competitions and Discover More (Browse All Leagues, Create Competition).
- **All Leagues**: International (World Cup, AFCON, Club World Cup), Continental (UEFA and CAF competitions) and National leagues (England, Spain, Italy, Germany, France, Tanzania incl. the TFF Championship, Kenya, Uganda, Nigeria, South Africa). Logos, tables and fixtures come from the live data service once `API_FOOTBALL_KEY` is set.
- **Competitions**: Cups (FA Cup, Copa del Rey, Coppa Italia, DFB-Pokal, Coupe de France, Tanzania FA Cup) and **local competitions** that members run on Enhakkore — Knockout Cup, Club Tournament, School/College, Community Tournament, Open Competition, Friendly Challenge.
- **No member editing**: members only view. Teams, fixtures, results, tables and live scores come from the live data service, like a live-score app. Creating competitions, adding teams and entering scores is limited to the Enhakkore team (staff with communities or activities rights); the Create Competition button is gone and its old address goes to Competitions.
- **Fixtures & Results**: one list of professional fixtures (when connected) and local ones, by league or local competition, Today / This Week / Next or Last Week.
- **Remind**: members tap the bell on a match and get a notification about 30 minutes before kick-off.
- **Moderation**: Admin → Experiences → Live sports → Local competitions — feature (shown first under Popular Competitions), hide or restore.

## 65. Live scores (real time)

Teams & Clubs now works like a live-score app. The hub opens on **Matches**: a day strip (a week back to a week ahead) with every match of the followed competitions grouped by league, live first, and filters All / Live / Finished / Scheduled; today's list updates by itself. Each league shows its fixtures, results, table and all its teams; each team its matches, results and squad. While someone has a live page open, the server checks the live data service about every 15 seconds — once for everybody, never once per viewer — and pushes only what changed (score, minute, status) to the open pages. A goal flashes the row and shows a short **⚽ Goal!** banner. When nobody is watching, nothing is fetched.
- **Live Now** (`/experiences/sports/clubs/live`): sport chips — Football, Basketball, Volleyball, Rugby, Ice Hockey, Handball, Baseball, American Football and Local competitions. Live matches are grouped by competition. A green dot means updates are arriving; amber means the page is reconnecting and refreshes every 20 seconds instead.
- **Match page** (tap any match): score and minute, Summary (goals, cards, substitutions, VAR), Statistics bars and Lineups (published about an hour before kick-off). It updates by itself.
- **Other sports** (`/experiences/sports/clubs/sport/<sport>`): live games, games by day (yesterday to four days ahead) and tables for the followed leagues (e.g. NBA, EuroLeague, Basketball Africa League).
- **Competitions kept by the Enhakkore team are live straight away**: a staff member opens the competition, and under *Enter results* taps **+ Team** for each goal (or **−** to correct it). The first goal marks the match LIVE. Every viewer sees the new score instantly; **Save result** finishes the match.
- **What the owner must set (Render → Environment)**: `API_FOOTBALL_KEY` (api-sports.io). Real-time updates need a **paid plan** — the free plan's 100 requests a day runs out within an hour of live polling — and each sport (football, basketball, …) is a separate api-sports product that must be included in the plan. Without the key, pages say live data is not connected; nothing is made up. Optional `LIVE_SCORES_INTERVAL_MS` (default 15000) changes how often the server checks.

## 66. Big clubs, the Explore desk and the one listing form

**Big clubs: one worldwide community each.** The world's big clubs (about 120: Real Madrid, Barcelona, Manchester United, Liverpool, Bayern, PSG, Juventus… Simba SC, Young Africans, Azam FC, Al Ahly, Kaizer Chiefs… Boca Juniors, Flamengo… the Lakers, Celtics… Dallas Cowboys, Yankees, Mumbai Indians…) each have exactly **one** community for fans everywhere: “<Club> Fans Worldwide”. There are no per-country copies. They are created by themselves when the API starts, owned by your account, with no made-up members. Badges are fetched in the background from TheSportsDB and kept on our servers; a club without a badge yet shows a sport icon until it arrives.
- Members find them in **Communities → Teams & Clubs → Big clubs worldwide** (biggest clubs first), or by picking one club in that list.
- With a country filter on, members see that country's own communities first, then the fan communities of that country's clubs (e.g. Tanzania → Football shows Enhakkore Football, Football Tanzania, then Simba SC, Young Africans SC, Azam FC) — not every club in the world.
- To add a club to the list, ask a developer to add it to `packages/shared/src/topClubs.ts`.

**A team member who only adds places (Explore Editor).** You never need to share a password:
1. Admin → **Staff & roles** → **Give someone access** → enter their name and email → role **Explore Editor** → Send.
2. They get an email with a one-time link and choose their own password (and can turn on two-factor sign-in).
3. When they sign in at `/admin`, they see only the **Explore desk**: a search bar for places, **Add a place to Explore** with every type (Hotels, Lodges, Restaurants, Bars & lounges, Venues, Attractions…), and their recent work. They cannot open members, money, communities or anything else.
To stop their access: Staff & roles → the person → Revoke.

**The one listing form.** Choose the type on the desk (or on the form) and the form shows only what matters:
- *Hotels, lodges and other stays*: star rating, price range, **total number of rooms**, floors/buildings, facilities, each **room type** (beds, guests, size, price and currency, what the price covers, how many of that room, amenities, photos) and house rules.
- *Restaurants, cafés, bars*: cuisine, meals, features, price range, seats, menu, opening hours (bars also entry fee, age limit, music). *Venues*: capacity and events hosted. *Attractions*: entry fee, typical visit, best time.
- **Fill from a link** (top of the form): paste a Google Maps link, the place's own website or Instagram, or a Booking.com/Airbnb link, and tap **Fill**. Google Maps gives the pin, name, address, city and country. The place's own website can give phone, email, opening hours and a description. Only empty boxes are filled; check before saving.
- **Booking.com and Airbnb** links are saved as the place's booking link (Reserve opens it). Their pages, prices, reviews and photos are **not** copied — they belong to those sites. Type the room prices the place gives you and add your own photos.
- **Location**, three ways: **Map link** (in Google Maps: tap the place → Share → Copy link → paste; short phone links work too), **Coordinates** (type latitude and longitude, or tap **Use where I am** while standing at the place; **Find address** fills the address), or **Type it** (country, city, area, street address and a landmark). “Check on the map” opens the pin to confirm it.
- **Drop-down lists** open as a small white list right under the box, with a search box for long lists — never a dark full-screen picker.
- **Photos**: any format — JPG, PNG, WebP, iPhone HEIC, AVIF, GIF (animation kept), TIFF, BMP, ICO and SVG. Everything is resized and converted to WebP automatically.

## 67. Worldwide communities, course communities, Get Started and the new home

**Worldwide communities (created automatically).** Enhakkore now owns one worldwide community per area. Nobody needs to create them, and running the job again never duplicates them.
- **Games:** one community for each enabled game in the Gaming Hub, for example "eFootball Community". Each has the groups General Chat, Find Teammates, Tips & Strategies, Clips & Highlights and Updates & News.
- **Entertainment:** Movies, TV Series, Anime & Manga, Animation & Cartoons, Music, Comedy & Theatre, and **Bongo Movies & Swahili Entertainment**. Each has General Chat, Reviews & Recommendations, New Releases & Updates, Discussions and Watch Together, plus groups for the main genres (for example Shonen and Slice of Life in Anime).
- **Tanzanian course communities:** one community per course (for example "Nursing & Midwifery Students Tanzania") in 12 sectors: Health, Engineering, ICT, Business, Law, Education, Agriculture, Social sciences, Media, Science, Tourism and Transport. They are listed on **Experiences → Study Groups → Course communities**. Students create groups inside them for their own college; the form offers the list of Tanzanian universities and colleges, and each group shows its college with 🎓.

They are created a few at a time in the background. To create them sooner, open **Experiences → National communities → Create the next ones now**; each press also creates the next worldwide ones and reports how many are left. Member counts are real; the Enhakkore account is the owner and is not counted as a gamer.

**Gaming Hub: communities first.** Tournaments and the leaderboard stay closed to members until the gaming communities have **10,000 members** in total. Until then the hub shows Communities, and the Tournaments and Leaderboard tiles show "Opens at 10,000 members" with the real count. Staff can still create tournaments. To change the number, open **Settings → Gaming Hub → Members needed before tournaments open**. Set it to 0 to open them now.

**Friends from member lists.** In any community or group, the Members tab shows **Add friend** next to other members. When the request is accepted, both people appear in each other's **Messages**. Pending requests appear at the top of Messages with Accept and Decline.

**Get Started and interests.** After sign-up, members see the Get Started collage. The centre card is a real upcoming event, never an invented one. They can tap **Next** to choose interests (picture tiles, like Pinterest) or **Skip**. **Done** saves their interests, which order the "Recommended" and "Coming up" rows.

**The home page** now uses the Experiences look. It shows the globe in a card, four small shortcuts, what is happening today, recommendations, communities to explore, then Travel and Impact. It has no footer. The **Homepage sections** editor no longer changes the home page; the hero text, banners (placement HOME) and globe categories still do.

## 68. Dropdowns, “Around you”, community requests and the new control-centre look

- **Dropdowns.** Every drop-down on the website and in this control centre now opens as a small card under the field (with a search box for long lists). Phones no longer show the full-screen system list.
- **Location on Get Started.** Sign-up does not ask for a location. Right after sign-up, the Get Started page asks **Where are you?**: the member taps **Use my current location** (the phone asks to turn location on; only the nearest town is saved, never the exact position) or picks a country from the list, then taps **Continue**. The page fits on one screen, in calm dark grey with glass tiles around one real upcoming event. The next step, **Choose your interests**, shows every main category (Sports & Fitness, Entertainment, Arts & Creativity, Learning & Skills, Events, Social & Nightlife, Gaming, Travel & Impact) as small photo tiles, three to a row. Tapping one opens a sheet of its options to tick, with **Select all**; the picks show underneath, and **Continue** saves them as the member’s interests. It powers the **Around you in …** row on the home page: published activities and events in the member’s country, their city first. Visitors and members without a country see a prompt to add one in their profile. Nothing is shown when there is nothing real nearby.
- **Requests for new communities.** Members use **Request a Community** (Experiences, Study Groups, Gaming communities). They can choose a country or **🌍 Worldwide**, and Gaming as a section. Requests arrive in **Experiences → Suggestions** and as a staff notification titled “Community request: …”. Accepting a worldwide request creates a worldwide community; a Gaming request is linked to the matching game.
- **Names.** Communities are no longer called “Enhakkore …”; existing ones were renamed once (their links did not change). **GTA 6** is now a game, with its worldwide community created by the communities job.
- **Gaming.** The Gaming Hub is no longer in the Account Centre. Game communities use the same listing style as other Experiences communities.
- **Control centre look.** White sidebar and header with pink highlights, in the Experiences colours.
- **Bethany and Ariel** (Assistant page, owner only) need `ANTHROPIC_API_KEY` set on the API service in Render. If the page says the assistant is not connected, add the key there (never paste it in a chat).
- **Nia** steps aside while a page is scrolling and returns two seconds after scrolling stops. Hold her for one second to move her.

## 69. Sample owner retired, group pictures, home sections and tidier control centre

- **The sample owner account.** The database setup created a sample owner, **Amani Mushi** (`admin@enhakkore.com`), with a known setup password. Once a real owner account exists (Jessie Nia), that sample account loses its owner role and staff roles, is suspended, its password is replaced with a random one and all its sign-ins are ended. This runs on every API start, so it cannot come back. Only real staff remain on **Staff**.
- **Group pictures.** Creating a group now needs a **Group logo** and a **Cover photo**. The cover shows across the top of the group card and the logo sits beside the name. The group's admins (and staff) can change both with **🖼️ Cover & logo** on the group page.
- **Home page sections.** Below the existing rows: **More in Entertainment** (upcoming activities and communities), **Gaming Hub** (game communities with **Open the Hub**), **Group trips & weekends away** (published trips with date and price) and **Charity & volunteering** (Impact projects plus **Volunteer with us**). A section with nothing published shows one card linking to its page; nothing is invented.
- **Control centre look.** Menu headings are grey bars with a gold dot, the sidebar shows the navy-and-gold Enhakkore emblem (no pink), and small actions such as **Edit permissions** and **Delete** are small outlined buttons (red outline for delete).

## 70. New Chats look, team sign-in links and sending email to everyone

- **Chats.** Messages opens with three tabs: **Personal Chats**, **Communities** and **Requests**. Communities lists the communities a member joined (with new announcements), then their group and activity chats. Tapping a community opens its page inside Chats: cover photo, logo, **Joined**, and **Announcements** (news, upcoming activities, guidelines), **Chat** and **Groups**. In a chat, your messages are pink with ticks, others show their picture and name in colour, and admins are marked **(Admin)**. A shared activity link shows as a card with **View Activity**.
- **Team sign-in links.** **Staff → Password link** (and **Give someone access**) now opens a pop-up with the link and **Copy link**, **Send on WhatsApp** and **Send from my email app**. Send it to the person privately; they open it, choose a password and sign in at `/admin/login`.
- **Emails to members and staff.** Until a sending domain is verified in Resend, Resend only delivers to the account owner's own address, so password-reset and invitation emails to anyone else are refused. To fix it: in Resend → **Domains**, add `theenhakkore.com`, copy the DNS records it shows into Hostinger DNS, wait until Resend shows **Verified**, then in Render (API service) → **Environment** set `EMAIL_FROM` = `Enhakkore <no-reply@theenhakkore.com>` and save.
- **Live sports.** Live scores, fixtures and tables use API-Football: in Render → **Environment** add `API_FOOTBALL_KEY` with the key from your API-Football dashboard. Club badges use TheSportsDB; a paid TheSportsDB key goes in `THESPORTSDB_KEY`.

## 71. You own every community; members, groups and safer chats

**You are the owner of every community.** Each time the website is deployed it makes your owner account the Owner of every main community. Anyone else who was marked Owner becomes an Admin there. Groups that members create keep their own admins; as the owner of the community above them, you can still manage them.

**Invisible or visible.** On the admin home page, the switch **Your presence in communities** chooses how members see you:

- **Invisible** (the default): you do not appear in member lists or the admin team, and your messages in community chats show as **Enhakkore** with the Enhakkore logo. Members see only the admins.
- **Visible:** you appear as **Owner** in member lists and your messages show your name.

Your powers are the same either way. Only the owner account sees or changes this switch.

**A community in Chats** now has four tabs:

- **Members.** Tap someone to see Add friend (or Message, once you are friends), Report and Block. Community owners and admins also see **Remove**, **Make moderator**, and (owner or Enhakkore's team only) **Make admin** / **Dismiss as admin**.
- **Announcements.**
- **Chat.**
- **Groups.** "My groups" are the groups you are in, and "More groups" are the ones you have not joined. **Create new group** starts a group inside the community, and its creator becomes the group's admin.

**Find people.** The search box at the top of Chats also finds anyone on Enhakkore by name or @username, worldwide. People who hid their profile are not listed. Tap a person to add them as a friend; once they accept, the chat appears in Personal Chats.

**Messages.**

- **Message options.** Tap or hold a message for: React, Reply, Copy, Forward (to any of your chats), Share, Pin (moderators), Report and Delete.
- **Deleting.** Members delete their own messages. Moderators and admins can delete anyone's.
- **Emoji.** The 😊 button in the typing bar opens emoji.
- **No browser pop-ups.** Reports, confirmations and reasons now open in Enhakkore's own sheet, with a box to type the reason, instead of the browser's black pop-up showing the website address. This applies across the whole site and the admin pages.

**Safety in communities and groups.**

- **Links.** Links to other websites are refused, with a friendly message. Links to Enhakkore itself and its pages are fine. Enhakkore's team can still post links.
- **Photos and files.** They must be uploaded from the member's device. Pictures linked from other websites are refused, and uploads are re-encoded on the way in.
- **Sexual content.** Messages with sexual words, adult sites or sexual photos are held for a moderator and reach the chat only if approved. Nobody is removed automatically. The photo check needs `ANTHROPIC_API_KEY` in Render.

**Category pages.** In Sports, Entertainment, Arts, Learning and Events, every category (for example Anime & Manga) now opens its own page with its communities, groups and activities.

## 72. Theme Management: which looks people can choose

Control centre → **People & settings → Theme Management**.

- Every theme that is built into Enhakkore is listed with a small picture of it:
  **Monochrome**, **Raspberry Pink**, **Midnight Horizon** (navy blue) and
  **Champagne Night**. A theme added later by a developer appears here by itself.
- **ON**: people can choose it, on the website and in the app.
- **OFF**: it disappears from both. Everyone who was using it moves to Monochrome.
  Nothing else on their account changes. Turning it on again does not move them back.
- **Monochrome** is the default. It is always on, so there is always a theme to use.
- One switch covers the website and the app. An open website page or app
  notices the change when the person comes back to it.
- A message confirms each change. If something goes wrong, the switch goes back
  and the message says why.
- Who can change it: roles with permission to edit settings. Roles that may only
  view settings see the page with the switches locked. Each change is in the audit log.

Members choose their theme, and Light, Dark or System, under **My account → Settings → Appearance**.
Red (delete, sign out) and green (verified) stay the same meaning in every theme.

## 33. Troubleshooting

| Problem | What to do |
|---|---|
| Website slow the first time in a while | The free API plan sleeps; the first visit wakes it (30–60 s). Upgrade Render to Starter to avoid this. |
| "Setup is closed" on `/admin/setup` | The founder account exists. Sign in at `/admin/login`. |
| Lost the authenticator phone | Ask a developer to switch off two-factor sign-in for your account, then set it up again. Keep your authenticator backed up (1Password or Authy). |
| Enquiries not arriving on WhatsApp | Check **Notifications** — "not configured" means the WhatsApp Business Platform is not connected yet. |
| Uploaded photos disappeared after a deploy | Connect Cloudinary (handover). |
| A page shows old content | Changes appear within about a minute. |
| A member says their pass QR "does not work" | Ask them to reopen the pass: if the date or place changed, a new code was issued. Otherwise check in by reference. |
| A customer cannot send a hotel request | They must be signed in — the form shows Sign in / Create account. |
| A traveller uploaded a receipt but is not confirmed | Correct: approve it under Payments & receipts after checking the money arrived. |
| I cannot sign in to the control centre | Section 38: setup, or recovery with OWNER_RECOVERY_TOKEN. |
| Pages are slow the first time | The API is on Render's free plan and sleeps after 15 minutes; the first visit wakes it (up to a minute). The Starter plan removes this. |
| A member was logged out of private messages history | Never change JWT_SECRET unless MESSAGE_ENCRYPTION_KEY is set. |
| The assistant says “not connected” | Add ANTHROPIC_API_KEY to the API service on Render and redeploy. |
| Camera scanning does not start | That phone's browser cannot read QR codes. Type the reference instead, or use Chrome on Android. |
| Someone needs to be removed quickly | Security & audit → sign them out everywhere; Team & permissions → revoke. |
