import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, GradientFill, ImageWithFallback, Text, useGutter, useTheme, type GradientStop } from '@/ui';

/** The WSC logo file is 512 × 289. */
const LOGO_RATIO = 512 / 289;
const LOGO_WIDTH = 104;
/** The photo's box: 4:3, the shape the outreach photographs were taken in. */
const PHOTO_RATIO = 4 / 3;
/** Where the words start, as a share of the photo's height: the faces stay clear above it. */
const TEXT_START = 0.6;

export interface ImpactHeroProps {
  /** The WSC logo (a full address). */
  logo: string;
  /** The site's WSC introduction; nothing is shown in its place when it is not set. */
  intro?: string | null;
  /** A project's own cover photograph, or null for a plain slate panel. */
  photo: string | null;
  /** What the photo shows, for screen readers ("Photograph from Mkuranga Community Outreach"). */
  photoLabel?: string;
  /** The column's full width, edge to edge (the hero runs under the gutters). */
  width: number;
  onDonate: () => void;
  onGetInvolved: () => void;
}

/**
 * The Impact introduction: a real project photograph across the top, fading
 * into the page, the WSC logo on its own light tile, the Enhakkore Impact
 * kicker, the headline, the WSC introduction and the two ways in: Donate
 * (gold) and Get involved (outline). Only the words are over the photo's
 * darkest part, so they keep their contrast whatever the photograph.
 */
export function ImpactHero({ logo, intro, photo, photoLabel, width, onDonate, onGetInvolved }: ImpactHeroProps) {
  const t = useTheme();
  const gutter = useGutter();
  const { t: tr } = useTranslation();
  const photoHeight = Math.round(width / PHOTO_RATIO);
  const logoHeight = Math.round(LOGO_WIDTH / LOGO_RATIO);
  const tilePadV = t.space[3] - 2;
  const tilePadH = t.space[4] - 2;
  const top = t.space[4];
  const tileBottom = top + logoHeight + tilePadV * 2;
  // The words start low on the photo, and always a little below the logo.
  const textTop = Math.max(Math.round(photoHeight * TEXT_START), tileBottom + t.space[4]);
  const bg = t.colors.background;
  // Clear across the faces, then quickly dark enough (the scrim's 0.72 and more) for words, then the page itself.
  const veil: GradientStop[] = [
    { offset: 0, color: bg, opacity: 0.4 },
    { offset: 0.14, color: bg, opacity: 0.06 },
    { offset: 0.42, color: bg, opacity: 0.12 },
    { offset: TEXT_START - 0.04, color: bg, opacity: 0.76 },
    { offset: TEXT_START + 0.1, color: bg, opacity: 0.9 },
    { offset: 0.86, color: bg, opacity: 0.97 },
    { offset: 1, color: bg, opacity: 1 },
  ];

  return (
    <View testID="impact-hero" style={{ marginHorizontal: -gutter, marginTop: -t.space[4] }}>
      <View style={{ position: 'absolute', top: 0, left: 0, width, height: photoHeight }}>
        <ImageWithFallback
          uri={photo}
          width={width}
          ratio={PHOTO_RATIO}
          radius={0}
          fallback="gradient"
          priority="high"
          label={photo ? photoLabel : undefined}
          testID="impact-hero-photo"
        />
        <GradientFill stops={veil} />
      </View>

      <View style={{ paddingHorizontal: gutter, paddingTop: top }}>
        <View
          style={{
            alignSelf: 'flex-start',
            paddingVertical: tilePadV,
            paddingHorizontal: tilePadH,
            borderRadius: t.radius.button,
            backgroundColor: t.colors.surfaceInverse,
            ...t.elevation.raised,
          }}
        >
          <ImageWithFallback
            uri={logo}
            width={LOGO_WIDTH}
            ratio={LOGO_RATIO}
            radius={0}
            contentFit="contain"
            fallback="gradient"
            label={tr('impact.wscName')}
            style={{ backgroundColor: t.colors.surfaceInverse }}
            testID="impact-logo"
          />
        </View>

        <View style={{ marginTop: textTop - tileBottom, gap: t.space[2] }}>
          <Text variant="micro" weight="bold" tone="gold" style={{ textTransform: 'uppercase', letterSpacing: 1 }}>
            {tr('impact.kicker')}
          </Text>
          <Text variant="section" weight="bold" tone="onImage" accessibilityRole="header" testID="impact-headline">
            {tr('impact.headline')}
          </Text>
          {intro ? (
            <Text tone="muted" testID="impact-intro">
              {intro}
            </Text>
          ) : null}
        </View>

        {/* Side by side when both fit; on a narrow phone or with large text, one above the other. */}
        <View style={{ marginTop: t.space[5], flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
          <View style={{ flexGrow: 1 }}>
            <Button label={tr('impact.donate')} icon="heart" iconPosition="end" onPress={onDonate} testID="impact-donate" />
          </View>
          <View style={{ flexGrow: 1 }}>
            <Button label={tr('impact.getInvolved')} variant="outline" icon="arrow-right" iconPosition="end" onPress={onGetInvolved} testID="impact-get-involved" />
          </View>
        </View>
      </View>
    </View>
  );
}
