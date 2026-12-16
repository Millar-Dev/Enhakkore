import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { AccountButton, BackButton } from './AccountButton';
import { useGutter } from './layout';
import { Text } from './Text';
import { useTheme } from './theme';

export type ScreenHeaderVariant = 'large' | 'compact';

export interface ScreenHeaderProps {
  /**
   * 'large': the top of a tab's own screen (Explore, Chats, Travel...): a serif page title,
   * a line about the page under it, and the screen's actions with the account button on the right.
   * 'compact': a 56-point bar for screens opened from somewhere else: back, a short title, actions.
   */
  variant: ScreenHeaderVariant;
  title: string;
  /** A line under the title, in silver mist. */
  subtitle?: string;
  /** A few words above the title, in small gold capitals. */
  kicker?: string;
  /** true: the app's back button (back, or to Explore when the screen was opened from a link). A function: runs instead. */
  back?: boolean | (() => void);
  /** This screen's own buttons (IconButtons, a country picker), on the right before the account button. */
  actions?: ReactNode;
  /** The account button at the far right. Default: shown on 'large', hidden on 'compact'. */
  account?: boolean;
  /** On the header; the title gets `${testID}-title`, the subtitle `${testID}-subtitle`. */
  testID?: string;
  /** The outer box (margins, or a padding to change). */
  style?: StyleProp<ViewStyle>;
}

/** Height kept for the row a back button sits in, so the bar does not jump with the font size. */
const BAR_ROW = 44;
/** How far a large title may shrink to stay on one line beside the actions (a long word on a narrow phone). */
const LARGE_TITLE_MIN_SCALE = 0.7;
/** Large titles are big already: they grow with the phone's text size, but less than body text. */
const LARGE_TITLE_MAX_SCALE = 1.2;

/**
 * The top of a screen: its title, the way back and its actions, the same everywhere.
 * It pads itself with the screen's gutter, so put it in Screen's `header` slot or at the
 * very top of a screen, not inside content that already has side padding.
 */
export function ScreenHeader({ variant, title, subtitle, kicker, back, actions, account, testID, style }: ScreenHeaderProps) {
  const t = useTheme();
  const gutter = useGutter();
  const large = variant === 'large';
  const showAccount = account ?? large;
  const backButton = back ? <BackButton onPress={typeof back === 'function' ? back : undefined} /> : null;
  const trailing =
    actions || showAccount ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], flexShrink: 0 }}>
        {actions}
        {showAccount ? <AccountButton /> : null}
      </View>
    ) : null;
  const kickerLine = kicker ? (
    <Text variant="micro" weight="bold" tone="gold" numberOfLines={1} style={{ textTransform: 'uppercase', letterSpacing: 0.6 }}>
      {kicker}
    </Text>
  ) : null;
  const titleId = testID ? `${testID}-title` : undefined;
  const subtitleId = testID ? `${testID}-subtitle` : undefined;

  if (!large) {
    return (
      <View
        testID={testID}
        style={[
          {
            minHeight: t.layout.headerCompact,
            paddingHorizontal: gutter,
            paddingVertical: t.space[1],
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.space[2],
          },
          style,
        ]}
      >
        {backButton}
        <View style={{ flex: 1, minWidth: 0 }}>
          {kickerLine}
          <Text variant="heading" accessibilityRole="header" numberOfLines={1} testID={titleId}>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="caption" tone="muted" numberOfLines={1} testID={subtitleId}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {trailing}
      </View>
    );
  }

  return (
    <View testID={testID} style={[{ paddingHorizontal: gutter, paddingTop: t.space[3], paddingBottom: t.space[1], gap: t.space[1] }, style]}>
      {/* With a way back, back and the actions share a bar above the title (as large titles do on phones). */}
      {backButton ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: BAR_ROW, marginBottom: t.space[1] }}>
          {backButton}
          {trailing}
        </View>
      ) : null}
      {kickerLine}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <Text
          variant="title"
          accessibilityRole="header"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={LARGE_TITLE_MIN_SCALE}
          maxFontSizeMultiplier={LARGE_TITLE_MAX_SCALE}
          testID={titleId}
          style={{ flex: 1, minWidth: 0 }}
        >
          {title}
        </Text>
        {backButton ? null : trailing}
      </View>
      {subtitle ? (
        <Text tone="muted" testID={subtitleId}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}
