# Redesign foundations (Stage 1)

The shared colours, type, spacing, motion and icons for the approved redesign
direction. **Nothing uses them yet.** The website and the phone app look exactly
as they did. Later stages switch screens over one at a time, each with its own
approval.

## Where things are

| What | Where |
|---|---|
| Colours, type, spacing, corners, springs | `packages/design-tokens/src/redesign/tokens.ts` |
| Icons (Phosphor, MIT) | `packages/design-tokens/src/redesign/icons.ts`, made by `scripts/redesign-icons.mjs` |
| Website copy of the tokens | `apps/web/src/app/redesign.css`, made by `npm run redesign:css` |
| Website typeface (Mona Sans, OFL) | `apps/web/public/fonts/mona-sans/` |
| App typeface | `apps/native/src/redesign/fonts.ts` and `apps/native/assets/fonts/` |
| Checks | `packages/design-tokens/test/redesign.test.ts`, `apps/native/test/redesign-foundations.test.ts` |

There is one source, the token file. The website stylesheet is generated from it,
and a test fails if the two drift apart.

## Rules the tests hold

- Every text colour reaches 4.5:1 on every ground it may sit on, in both themes.
  Icons, control outlines and raspberry marks reach 3:1.
- Raspberry `#E0186B` is identical in light and dark. It is never a text colour.
- Light is pure white. Dark is a neutral charcoal. No beige, navy, gold or orange grounds.
- Nothing is smaller than 13, except the six tab labels at 12.
- Touch areas are at least 44. Deleting needs a one-second hold.
- Every icon name the app uses today has a drawing in the new set, so no icon is lost.

## Not in Stage 1

- **Logo.** No logo file is added or replaced until one is finally approved.
- **Themes.** The app stays dark and the website stays as it is. See `THEME-PREFERENCE.md`.
- **Screens, navigation, server, database.** Unchanged.

## Turning them on (later stages)

- Website: import `redesign.css` in `apps/web/src/app/layout.tsx`.
- App: export `./redesign` from `packages/design-tokens/src/index.ts` and add
  `REDESIGN_FONT_FILES` to the fonts loaded at start-up.

`EnhakkoreTab-SemiBold.ttf` is a narrow cut of Mona Sans for the tab labels,
because the app cannot adjust a variable font. The font licence requires a
changed version to have another name.
