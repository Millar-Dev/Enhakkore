# Theme preference: Light, Dark or System

## Decision

- **Now:** each device remembers its own choice. No database change.
- **Long term:** the choice is saved on the account, so the website and the app
  match. This needs one new database column and **separate approval** before any
  migration is written or run.

## Now: saved on the device (built in Stage 3A)

| | Website | App |
|---|---|---|
| Values | `light`, `dark`, or nothing for System | The same |
| Stored in | `localStorage`, key `enhakkore.theme` | The encrypted settings store (`src/core/storage/store.ts`), key `settings.theme` |
| Applied | `data-theme` on `<html>`, set by a small script before the first paint so there is no flash | The saved value is read before the first screen is drawn |
| System | No attribute; the stylesheet follows the device | Follows the phone, also when it changes while the app is open |
| Code | `components/redesign/theme.tsx` | `src/redesign/themeChoice.ts`, `themePicker.tsx` |

The rules both share are in `packages/design-tokens/src/redesign/themeChoice.ts`.

- The first-time value is **System**.
- The choice survives signing out, because it belongs to the device.
- An open tab on the website follows a change made in another tab.
- If storage is blocked, the choice works until the page or app is closed.

### It is hidden for now

The control is only on the private test page and in the private test app. No live
screen shows it, reads it or changes colour because of it. Today's screens
support one theme each, so a control there would do nothing or break them.

To turn it on, once the actual screens support both themes:

1. Website: put `themeBootScript` in the root layout, call `useChosenTheme()` in
   the shell, and add `ThemePicker` to Profile, Settings.
2. App: call `applySavedTheme()` after `openStore()`, wrap the app in
   `RedesignThemeProvider`, add `ThemePicker` to Profile, Settings, and change
   `userInterfaceStyle` from `dark` to `automatic`, which needs a new app build.
3. Words: English "Light", "Dark", "System". The Swahili words are to be agreed
   with the owner before they are added.

## Later: saved on the account (not approved, not started)

The language setting already works this way (`User.locale`), so this follows it.

1. **Database:** one nullable column, `User.theme`. Additive only: no existing
   row changes, and empty means "never chosen".
2. **Server:** accept `theme` (`light`, `dark` or `system`) in the existing
   profile update, and return it with the signed-in member. No new route.
3. **Website and app:** keep the device copy as the instant value. After signing in:
   - the account has a choice: use it and update the device copy;
   - the account has none: keep the device's choice, and save it to the account
     only when the person next changes the setting.
4. **Changing it:** apply at once on the device, then save in the background.
   If saving fails, the device keeps the choice and tries again later.
5. **Two devices:** the last change wins. Other devices pick it up when they next
   refresh the member's details.
6. **Signed out:** device only, as now.

Undoing it is safe: older versions ignore the column, and the device copy keeps working.

Before starting, the owner approves the migration, then its release to production.
