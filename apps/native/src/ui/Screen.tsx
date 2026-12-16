import { layout } from '@enhakkore/design-tokens';
import type { ReactElement, ReactNode } from 'react';
import { Platform, RefreshControl, ScrollView, View, useWindowDimensions, type RefreshControlProps, type ViewStyle } from 'react-native';
import { KeyboardAvoidingView, KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { OfflineBanner } from './Banner';
import { GutterContext, gutterFor } from './layout';
import { useTheme } from './theme';

/**
 * 'scroll': the content scrolls, padded by the gutter (the default).
 * 'static': the content stays put, padded by the gutter.
 * 'list': the content is a FlatList or SectionList that scrolls itself. Screen adds no
 * padding; the list pads itself with useGutter() and takes useRefreshControl() for pull to refresh.
 */
export type ScreenVariant = 'scroll' | 'static' | 'list';

/** Pull to refresh: exactly what usePullRefresh() returns. */
export interface ScreenRefresh {
  refreshing: boolean;
  onRefresh: () => void;
}

export interface ScreenProps {
  children: ReactNode;
  /** Kept for existing screens: false is the same as variant 'static'. */
  scroll?: boolean;
  /** Safe-area edges to pad. Default top and bottom; top only with `tabRoot`. */
  edges?: Edge[];
  /** A screen with text fields: the focused field is always scrolled clear of the keyboard. */
  keyboard?: boolean;
  /** Fixed at the top, above the content and under the offline note: usually a ScreenHeader. */
  header?: ReactNode;
  /** Default 'scroll' ('static' when `scroll` is false). */
  variant?: ScreenVariant;
  /** Pull to refresh for a 'scroll' screen. A 'list' passes useRefreshControl(refresh) to its own list instead. */
  refresh?: ScreenRefresh;
  /** Side padding. Default 20 on phones, 24 from 600 points wide (layout.gutter / gutterWide). */
  gutter?: number;
  /**
   * The widest the content gets, not counting the gutters; it is centred on tablets and the web.
   * Default layout.maxContent (720); null lets it use the whole width.
   */
  maxWidth?: number | null;
  /** A tab's own screen: the tab bar sits below it, so only the top edge is padded. */
  tabRoot?: boolean;
  /** On the content: the scroll view, the static box, or the box around the list. */
  testID?: string;
}

/**
 * Pull to refresh in the app's colours: an ivory spinner (on a slate disc on Android).
 * For lists: `<FlatList refreshControl={useRefreshControl(usePullRefresh(refetch))} />`.
 */
export function useRefreshControl(refresh: ScreenRefresh | undefined): ReactElement<RefreshControlProps> | undefined {
  const t = useTheme();
  if (!refresh) return undefined;
  return (
    <RefreshControl
      refreshing={refresh.refreshing}
      onRefresh={refresh.onRefresh}
      tintColor={t.colors.primary}
      colors={[t.colors.primary]}
      progressBackgroundColor={t.colors.surfaceRaised}
    />
  );
}

/**
 * A whole screen: safe areas, the offline note, an optional fixed header and the content,
 * padded by the gutter and centred in a readable column on wide screens. Everything inside
 * can read the gutter with useGutter() (rails use it to run to the screen edges).
 */
export function Screen({
  children,
  scroll = true,
  edges,
  keyboard,
  header,
  variant,
  refresh,
  gutter,
  maxWidth = layout.maxContent,
  tabRoot,
  testID,
}: ScreenProps) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const side = gutter ?? gutterFor(width);
  const kind: ScreenVariant = variant ?? (scroll ? 'scroll' : 'static');
  const refreshControl = useRefreshControl(kind === 'scroll' ? refresh : undefined);
  // The column: full width on phones; on wide screens no wider than maxWidth plus its gutters, centred.
  const column: ViewStyle = maxWidth == null ? {} : { width: '100%', maxWidth: maxWidth + side * 2, alignSelf: 'center' };
  const padded: ViewStyle = { paddingHorizontal: side, paddingVertical: t.space[5], gap: t.space[4] };

  let body: ReactElement;
  if (kind === 'scroll') {
    const scrollProps = {
      testID,
      keyboardShouldPersistTaps: 'handled' as const,
      refreshControl,
      contentContainerStyle: [padded, { flexGrow: 1 }, column],
    };
    // On phones the focused field is kept 24 points clear of the keyboard. Browsers already
    // scroll a focused field into view, so the web keeps a plain ScrollView.
    body =
      keyboard && Platform.OS !== 'web' ? (
        <KeyboardAwareScrollView {...scrollProps} bottomOffset={t.space[6]}>
          {children}
        </KeyboardAwareScrollView>
      ) : (
        <ScrollView {...scrollProps}>{children}</ScrollView>
      );
  } else {
    const box = (
      <View testID={testID} style={[{ flex: 1 }, kind === 'static' ? padded : null, column]}>
        {children}
      </View>
    );
    body = keyboard ? (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        {box}
      </KeyboardAvoidingView>
    ) : (
      box
    );
  }

  return (
    <SafeAreaView edges={edges ?? (tabRoot ? ['top'] : ['top', 'bottom'])} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <GutterContext.Provider value={side}>
        {header ? <View style={column}>{header}</View> : null}
        {body}
      </GutterContext.Provider>
    </SafeAreaView>
  );
}
