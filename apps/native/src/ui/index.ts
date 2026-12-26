/*
 * The app's design system ("Midnight Horizon"). Screens import from '@/ui'.
 * Kept out on purpose: CrashScreen (the error boundary, imported by path so it stays
 * dependency-free), fonts.ts (only the root layout loads fonts), icons/registry.tsx
 * (the drawings behind Icon) and TabIcons.tsx (retired; the tab bar uses Icon).
 */
import * as haptics from './haptics';

// Theme, type, icons and motion.
export { ThemeProvider, useTheme, buildTheme, followScheme, useDarkSide, useOtherSide, type Theme } from './theme';
export { Text, type AppTextProps } from './Text';
export { Icon, ICON_NAMES, type IconName, type IconProps } from './Icon';
export { WhatsAppIcon, type WhatsAppIconProps } from './icons/WhatsAppIcon';
export { PressableScale, type PressableScaleProps, type PressableScaleHandle } from './PressableScale';
export { timing, spring, useReducedMotion, useRiseIn, lightTap } from './motion';
/** Taps back from the phone: haptics.selection(), .impactLight(), .success(), .warning(). */
export { haptics };
export { GutterContext, useGutter, gutterFor } from './layout';
export { usePullRefresh } from './usePullRefresh';

// Screens and headers.
export { Screen, useRefreshControl, type ScreenProps, type ScreenVariant, type ScreenRefresh } from './Screen';
export { StatusShade } from './StatusShade';
export { ScreenHeader, type ScreenHeaderProps, type ScreenHeaderVariant } from './ScreenHeader';
export { SectionHeader, type SectionHeaderProps, type SectionHeaderAction } from './SectionHeader';
export { AccountButton, BackButton } from './AccountButton';
export { TabBar, tabIcon, TAB_LABEL_MAX_SCALE } from './TabBar';

// Buttons, fields and choices.
export { Button, buttonLook, type ButtonProps, type ButtonVariant, type ButtonSize, type ButtonShape, type ButtonLook } from './Button';
export { IconButton, iconButtonLook, CountBadge, badgeText, type IconButtonProps, type IconButtonVariant, type IconButtonSize, type IconButtonLook, type CountBadgeProps } from './IconButton';
export { FavouriteButton, type FavouriteButtonProps } from './FavouriteButton';
export { Switch } from './Switch';
export { TextField, type TextFieldProps, type TextFieldHandle } from './TextField';
export { SearchField, type SearchFieldProps, type SearchFieldHandle } from './SearchField';
export { Chip, chipLook, type ChipProps, type ChipTone, type ChipSize, type ChipLook } from './Chip';
export { FilterChips, type FilterChipsProps, type FilterChipItem } from './FilterChips';
export { SegmentedTabs, type SegmentedTabsProps, type SegmentedTabItem, type SegmentedTabsVariant, type SegmentedTabsSize } from './SegmentedTabs';
export { HRail, useItemLayouts, type HRailProps, type HRailHandle, type RailSpan } from './HRail';

// Cards, photos, people and status.
export { statusColours, type StatusTone } from './statusColours';
export { HeaderPanel, InversePanel } from './HeaderPanel';
export { Card, cardLook, type CardProps, type CardVariant, type CardPadding } from './Card';
export { MediaCard, MediaMeta, CATEGORY_ICON, useOnImage, type MediaCardProps, type MediaMetaProps, type MediaCardFavourite, type MediaCardLayout } from './MediaCard';
export { ImageWithFallback, type ImageWithFallbackProps } from './ImageWithFallback';
export { ImageScrim, GradientFill, scrimStops, splitAlpha, type ImageScrimProps, type GradientFillProps, type GradientStop } from './ImageScrim';
export { Avatar, initialsOf, type AvatarProps, type AvatarSize } from './Avatar';
export { AvatarStack, stackCounts, type AvatarStackProps, type AvatarStackPerson } from './AvatarStack';
export { Badge, badgeColors, type BadgeProps, type BadgeTone, type BadgeVariant, type BadgeColors } from './Badge';
export { StatusPill, STATUS_TONE, type StatusPillProps, type PillStatus } from './StatusPill';
export { AnimatedCounter, decimalsOf, type AnimatedCounterProps } from './AnimatedCounter';
export { Banner, OfflineBanner, bannerColors, type BannerProps, type BannerTone } from './Banner';

// Loading, empty and error states.
export { Skeleton, SkeletonCard, SkeletonRow, SkeletonMedia, type SkeletonProps, type SkeletonCardProps, type SkeletonRowProps, type SkeletonMediaProps } from './Skeleton';
export { EmptyState, type EmptyStateProps, type StateAction, type StateTone } from './EmptyState';
export { ErrorState, type ErrorStateProps } from './ErrorState';

// Overlays: sheets, dialogs, confirmations and toasts.
export { Sheet, type SheetProps, type SheetSnap } from './Sheet';
export { Dialog, DialogFrame, OverlayScrim, useOverlayMotion, DIALOG_RADIUS, type DialogProps, type DialogAction, type DialogFrameProps, type OverlayScrimProps, type OverlayMotion } from './Dialog';
export { Confirmation, type ConfirmationProps, type ConfirmationAction } from './Confirmation';
export { ConfirmProvider, useConfirm, type Confirm, type ConfirmOptions } from './useConfirm';
export { ToastProvider, useToast, useToastInset, ToastOutlet, TOAST_DURATION, type ToastApi, type ToastOptions, type ToastAction, type ToastTone } from './Toast';
export { ReportSheet, type ReportReason } from './ReportSheet';

// Brand.
export { Logo, BrandMark, Wordmark } from './Logo';
export { BrandIntro, INTRO_MARK, INTRO_PLAY } from './BrandIntro';
export { Aurora, starField, type Star } from './Aurora';

// The phone's clock and signs, following the app's theme.
export { IntroShowing, barStyleFor, stackStatusBar, useBarStyle, type BarStyle } from './statusBar';
