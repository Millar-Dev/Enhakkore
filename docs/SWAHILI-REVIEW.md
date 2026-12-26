# Swahili wording — native-speaker review sheet

**Status:** for review. The owner decided (docs/OWNER-DECISION-REVIEW.md, decision 3) to keep all 20 phrases below **unchanged** until a native Swahili speaker has reviewed them. Nothing in this sheet has been changed in the app.

**Source:** copied from `apps/native/src/core/i18n/locales/en.json` and `sw.json` on 26 December 2026. Every Swahili cell matches the app file exactly.

## How to review

For each row, read the English and the Swahili together, picturing where the member sees it (the "Where" column).

- If the Swahili is right, write **OK** in the *Verdict* column.
- If it should change, write the better Swahili in *Suggested wording* and a few words on why.
- Keep `{{email}}` exactly as it is: the app puts the member's email address there.
- The tone across the app is plain, friendly and short. Use "wewe" forms (speaking to one member), with no slang.

Things worth a second look:
- **Held posts (rows 2–10).** "Chapisho" (a post) is treated as class 5/6 (li-/ya-), for example *Linasubiri*, *Limechapishwa*. Please confirm the agreement.
- **"Msimamizi"** is used for "moderator". Is it clear that this is a person who checks posts, and not a group or shop manager?
- **"Msimbo wa tarakimu 6"** is used for "6-digit code". Please confirm this is how people in Tanzania would say it.
- **"Barua pepe"** is used for "email". Please confirm it is the everyday word, rather than "imeili".

## The 20 phrases

| # | Key | Where the member sees it | English | Swahili (current) | Verdict | Suggested wording |
|---|-----|--------------------------|---------|-------------------|---------|-------------------|
| 1 | `errors.held_for_review` | Chat: notice shown to the sender when their message is held for a moderator | Your message is waiting for a moderator to review it. It will appear once it is approved. | Ujumbe wako unasubiri msimamizi aukague. Utaonekana pindi utakapoidhinishwa. | | |
| 2 | `heldPosts.withdrawn` | Account → Held posts: confirmation after the member withdraws a held post | Withdrawn. It will not be published. | Limeondolewa. Halitachapishwa. | | |
| 3 | `heldPosts.status.PENDING` | Account → Held posts: status label on each post | Waiting for review | Linasubiri ukaguzi | | |
| 4 | `heldPosts.line.PENDING` | Account → Held posts: explanation under each post | Your post is waiting for a moderator to review it. It will appear once it is approved. | Chapisho lako linasubiri msimamizi alikague. Litaonekana pindi litakapoidhinishwa. | | |
| 5 | `heldPosts.status.APPROVED` | Account → Held posts: status label on each post | Published | Limechapishwa | | |
| 6 | `heldPosts.line.APPROVED` | Account → Held posts: explanation under each post | A moderator reviewed your post and it is now live. | Msimamizi amekagua chapisho lako na sasa linaonekana. | | |
| 7 | `heldPosts.status.REJECTED` | Account → Held posts: status label on each post | Not published | Halikuchapishwa | | |
| 8 | `heldPosts.line.REJECTED` | Account → Held posts: explanation under each post | Your post was not published because it breaks the community guidelines. You can write it again without that language. | Chapisho lako halikuchapishwa kwa sababu linakiuka kanuni za jumuiya. Unaweza kuliandika upya bila maneno hayo. | | |
| 9 | `heldPosts.status.WITHDRAWN` | Account → Held posts: status label on each post | Withdrawn | Limeondolewa | | |
| 10 | `heldPosts.line.WITHDRAWN` | Account → Held posts: explanation under each post | You withdrew this post. It was not published. | Uliondoa chapisho hili. Halikuchapishwa. | | |
| 11 | `verifyEmail.title` | Email confirmation card (Account) and the confirmation sheet over money, hosting and voting screens | Confirm your email | Thibitisha barua pepe yako | | |
| 12 | `verifyEmail.body` | Email confirmation card (Account) and the confirmation sheet over money, hosting and voting screens | Type the 6-digit code we emailed to {{email}}. | Andika msimbo wa tarakimu 6 tuliotuma kwa {{email}}. | | |
| 13 | `verifyEmail.confirm` | Email confirmation card (Account) and the confirmation sheet over money, hosting and voting screens | Confirm | Thibitisha | | |
| 14 | `verifyEmail.resend` | Email confirmation card (Account) and the confirmation sheet over money, hosting and voting screens | Send a new code | Tuma msimbo mpya | | |
| 15 | `verifyEmail.sent` | Email confirmation card (Account) and the confirmation sheet over money, hosting and voting screens | We sent a new code to {{email}}. | Tumetuma msimbo mpya kwa {{email}}. | | |
| 16 | `errors.verify_invalid` | Email confirmation: message when a code cannot be accepted | That code is not right. Check the latest email from Enhakkore. | Msimbo huo si sahihi. Angalia barua pepe ya karibuni kutoka Enhakkore. | | |
| 17 | `errors.verify_expired` | Email confirmation: message when a code cannot be accepted | This code has expired. Ask for a new one. | Muda wa msimbo huu umeisha. Omba mpya. | | |
| 18 | `errors.verify_locked` | Email confirmation: message when a code cannot be accepted | Too many wrong codes. Ask for a new email. | Misimbo mingi isiyo sahihi. Omba barua pepe mpya. | | |
| 19 | `errors.verify_cooldown` | Email confirmation: message when a code cannot be accepted | Wait a minute before asking for another code. | Subiri dakika moja kabla ya kuomba msimbo mwingine. | | |
| 20 | `errors.verify_hourly_limit` | Email confirmation: message when a code cannot be accepted | Too many codes asked for in the last hour. Try again later. | Umeomba misimbo mingi ndani ya saa moja iliyopita. Jaribu tena baadaye. | | |

## After the review

1. Send the completed sheet back to the owner.
2. Change only the rows the owner approves, in both `apps/native/src/core/i18n/locales/sw.json` and (where it repeats) the website text, in one commit that lists the rows changed.
3. Run the app's language test (`npx jest test/i18n` in `apps/native`), which checks that English and Swahili still have the same keys.

No other Swahili wording is to be added without the owner's approval.
