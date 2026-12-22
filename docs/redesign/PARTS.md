# Shared parts (redesign, Stage 2)

The reusable pieces every redesigned screen is built from. The website and the
app have the same parts, names, words and rules; each has its own layout.

**No existing page or screen uses them yet.** That starts in Stage 4, once approved.

| | Website | App |
|---|---|---|
| Parts | `apps/web/src/components/redesign` | `apps/native/src/redesign` |
| Private test page | `/design-lab` (`apps/web/src/app/design-lab`) | `apps/native/design-lab/index.tsx` |
| Colours, sizes, icons, springs | `packages/design-tokens/src/redesign` | the same files |
| Shared rules (who may see faces, counts, search, dragging) | `.../redesign/behaviour.ts` | the same file |

## The parts

- **Buttons**: `Button` (main, quiet, text, danger; busy keeps its size), `IconButton` (with an unread count), `ToggleButton` (like and save; tapping again mid-way turns it round), `HoldButton` (one-second hold to delete; keyboard and screen readers are asked to confirm instead).
- **Cards**: `Card` (`tall`, `side`, `feature`), `Photo`, `Tag`, `Surface`. Facts that are not known are left out, never guessed.
- **People**: `Avatar`, `AvatarStack`. See "What needs the server".
- **Tabs**: `Tabs`, `Segments`, `Chip`, `ChipRow`, and the main navigation: `MainNav` (website), `MainTabBar` (app). The six destinations live once, in `destinations`; Travel is its own.
- **Sheets**: `Sheet`. Can be caught, dragged, thrown away or put back. Always also closes from a button, Escape or Android's back, unless `dismissible={false}`.
- **Fields**: `TextField`, `SearchField`, `Switch`, `Stepper`, `PickField` (and `TextArea` on the website; in the app, `TextField multiline`).
- **Rows**: `Row`, `RowList`.
- **Loading**: `Loading` (first visit only; the shape of what is coming), `Refreshing` (saved content stays up while it updates).
- **Theme**: `ThemePicker`, three small screens to choose from: Light, Dark, System. Hidden from people for now; see [THEME-PREFERENCE.md](THEME-PREFERENCE.md).
- **States**: `EmptyState`, `ErrorState` (`offline`, `failed`, `missing`, `locked`), `Notice`.

## Where the two differ on purpose

- Website: keyboard arrows, hover, sheets become a centred dialog on wide screens, the six destinations become a row at the top.
- App: vibration on choices, safe areas, Android's back button, the screen reader's escape gesture, a bottom bar of six tabs.
- Hold to delete with a keyboard on the website: hold the key for a second. In the app: press twice.

## Rules for using them

1. Words come from the screen, in both languages. The parts only bring "Close", "Clear" and "Loading" (app).
2. One `main` button on a screen.
3. On a return visit, show what was saved and use `Refreshing`. Never a full-screen loader.
4. Only pass `people` the server sent for this viewer. Never build the list on the device.
5. Colour never says anything alone: a `Tag` or `Notice` always has words.
6. New colours, sizes and springs go in the tokens, then `npm run redesign:css` in `packages/design-tokens`.

## Opening the private test pages

- Website: `npm run dev` in `apps/web`, then `/design-lab`. On a production build it is "not found" unless it was built with `DESIGN_LAB=1`; branch previews show it. It is not linked and asks search engines not to list it.
- App on a real phone: the separate test app, [TEST-APP.md](TEST-APP.md).
- App in a browser: from `apps/native`,
  `npx expo export:embed --platform web --dev false --entry-file design-lab/index.tsx --bundle-output <folder>/app.js --assets-dest <folder>`,
  then serve that folder with a page that has `<div id="root">` and loads `/app.js`. In a browser the hold button always behaves as with a screen reader, because the browser stand-in reports one; try the hold on a phone. The real app starts from expo-router and has no route to it.

Both use made-up samples and never call the server.

## What needs the server (not built; each needs its own approval)

| Need | Today | To add |
|---|---|---|
| Signed-in members see visible profiles of people who have joined | `GET /subject/people` gives names only to people who joined, the organiser and staff; other members get a count | Change who the route answers, keeping hidden profiles, blocks and age safety as they are |
| Faces on cards in lists | Lists send a count | A short preview list per item, under the same privacy rules |
| "Who's going" on trips | The trip page answer already lists confirmed travellers, to signed-out visitors too | No new route: signed-out visitors must get the count only |
| Theme saved to the account | Nothing stored | One database field and a setting; until then the choice stays on the device |

Until then `AvatarStack` shows the count alone wherever the server sends only a count.

## App dependency

`react-native-gesture-handler` 3.5.1 is now listed in `apps/native/package.json`. It was already installed and built into the app through expo-router, at the same version; listing it lets our own code use it.
