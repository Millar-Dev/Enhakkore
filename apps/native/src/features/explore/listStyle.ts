import type { ViewStyle } from 'react-native';
import type { Theme } from '@/ui';

/**
 * The content padding of every list under the Explore tab: Discover, Upcoming,
 * Communities, Events (ExploreScreen), Recaps (RecapFeed) and Voting
 * (VotingList). They all render the same header, so they must pad it the same
 * way, or the title, search field and chips jump when the view changes.
 *
 * No top padding: the header (TopBar) brings its own. The sides are the
 * screen's gutter, which ExploreScreen passes to its Screen; the feeds inside
 * that Screen read the same number with useGutter().
 */
export function exploreListStyle(t: Theme, gutter: number): ViewStyle {
  return { paddingHorizontal: gutter, paddingBottom: t.space[8], gap: t.layout.cardGap };
}
