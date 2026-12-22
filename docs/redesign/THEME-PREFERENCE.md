# Theme preference: Light, Dark or System

## Decision

- **Now:** each device remembers its own choice. No database change.
- **Long term:** the choice is saved on the account, so the website and the app
  match. This needs one new database column and **separate approval** before any
  migration is written or run.

## Now: saved on the device (Stage 3)

| | Website | App |
|---|---|---|
| Values | `light`, `dark`, or nothing for System | `light`, `dark` or `system` |
| Stored in | `localStorage`, key `enhakkore.theme` | The encrypted settings store (`src/core/storage/store.ts`), key `settings.theme` |
| Applied | `data-theme` on `<html>`, set before the first paint so there is no flash | The theme provider, before the first screen |
| System | No attribute; the stylesheet follows the device | Follows the device. `userInterfaceStyle` changes from `dark` to `automatic`, which needs a new app build |

- The first-time value is **System**.
- The choice survives signing out, because it belongs to the device.
- If storage is blocked, the page follows the device and still works.
- The control sits in Profile, Settings: Light, Dark, System.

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
