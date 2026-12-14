import type { TravellerBadge } from '@enhakkore/shared';
import { type ViewerGroup, appearsTo } from './ageSafety';
import { locationShown } from './social';

/**
 * How a traveller or reviewer appears on public trip and place pages (age safety and location privacy).
 *
 *  - A member who may not appear to the viewer by age (an under-16, to a signed-out visitor or a 16+
 *    member; anyone, to a viewer inside the pause after a change of category) is not named: null for
 *    lists that can omit them, or an anonymous "Traveller" with no id, picture or country.
 *  - A hidden profile is anonymised the same way.
 *  - The country is shown only when the member's location setting allows this audience.
 */
export type TravellerUser = { id: string; name: string; avatarUrl: string | null; country: string | null; dateOfBirth: Date | null; profileVisibility: string; profileFields: string | null };

export const ANONYMOUS_TRAVELLER: TravellerBadge = { id: '', name: 'Traveller', avatarUrl: null, country: null };

export function travellerBadgeFor(user: TravellerUser, viewer: { id: string | null; group: ViewerGroup; seesAll?: boolean }): TravellerBadge | null {
  if (viewer.seesAll || user.id === viewer.id) return { id: user.id, name: user.name, avatarUrl: user.avatarUrl, country: user.country };
  if (!appearsTo(viewer.group, user.dateOfBirth)) return null;
  if (user.profileVisibility === 'HIDDEN') return ANONYMOUS_TRAVELLER;
  return { id: user.id, name: user.name, avatarUrl: user.avatarUrl, country: locationShown(user, viewer.id ? 'MEMBERS' : 'PUBLIC') ? user.country : null };
}

export const TRAVELLER_SELECT = { id: true, name: true, avatarUrl: true, country: true, dateOfBirth: true, profileVisibility: true, profileFields: true } as const;
