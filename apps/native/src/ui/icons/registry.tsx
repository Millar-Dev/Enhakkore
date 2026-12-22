import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ComponentType } from 'react';
import type { IconName } from './names';

/** What Icon hands every drawing. Lucide icons take exactly these props. */
export interface GlyphProps {
  size: number;
  color: string;
  strokeWidth: number;
  /** 'none' for outline; the colour itself for a filled shape. */
  fill: string;
}

type Ionicon = ComponentProps<typeof Ionicons>['name'];

/**
 * TEMPORARY stand-in. The registry is meant to hold Lucide deep imports
 * (`import Heart from 'lucide-react-native/icons/heart'`), but lucide-react-native
 * is not installed yet. Until it is, each name draws the closest Ionicons glyph
 * (outline, and filled where `fill` is set); Ionicons already ships with the app,
 * so this adds nothing to its size. Swapping in Lucide changes only this file.
 */
const STAND_IN: Record<IconName, readonly [outline: Ionicon, filled: Ionicon]> = {
  compass: ['compass-outline', 'compass'],
  'map-pin': ['location-outline', 'location'],
  'message-circle': ['chatbubble-outline', 'chatbubble'],
  'messages-square': ['chatbubbles-outline', 'chatbubbles'],
  plane: ['airplane-outline', 'airplane'],
  'hand-heart': ['heart-circle-outline', 'heart-circle'],
  target: ['radio-button-on-outline', 'radio-button-on'],
  house: ['home-outline', 'home'],
  map: ['map-outline', 'map'],
  navigation: ['navigate-outline', 'navigate'],
  moon: ['moon-outline', 'moon'],
  globe: ['globe-outline', 'globe'],
  search: ['search-outline', 'search'],
  'sliders-horizontal': ['options-outline', 'options'],
  'list-filter': ['filter-outline', 'filter'],
  plus: ['add', 'add'],
  'circle-plus': ['add-circle-outline', 'add-circle'],
  minus: ['remove', 'remove'],
  x: ['close', 'close'],
  'circle-x': ['close-circle-outline', 'close-circle'],
  check: ['checkmark', 'checkmark'],
  'circle-check': ['checkmark-circle-outline', 'checkmark-circle'],
  'trash-2': ['trash-outline', 'trash'],
  'share-2': ['share-social-outline', 'share-social'],
  copy: ['copy-outline', 'copy'],
  pencil: ['pencil-outline', 'pencil'],
  'square-pen': ['create-outline', 'create'],
  send: ['send-outline', 'send'],
  'external-link': ['open-outline', 'open'],
  'refresh-cw': ['refresh-outline', 'refresh'],
  'log-out': ['log-out-outline', 'log-out'],
  settings: ['settings-outline', 'settings'],
  ellipsis: ['ellipsis-horizontal', 'ellipsis-horizontal'],
  'ellipsis-vertical': ['ellipsis-vertical', 'ellipsis-vertical'],
  play: ['play-outline', 'play'],
  eye: ['eye-outline', 'eye'],
  'eye-off': ['eye-off-outline', 'eye-off'],
  'qr-code': ['qr-code-outline', 'qr-code'],
  'scan-line': ['scan-outline', 'scan'],
  paperclip: ['attach-outline', 'attach'],
  mic: ['mic-outline', 'mic'],
  camera: ['camera-outline', 'camera'],
  video: ['videocam-outline', 'videocam'],
  image: ['image-outline', 'image'],
  images: ['images-outline', 'images'],
  'image-off': ['image-outline', 'image'],
  'chevron-left': ['chevron-back', 'chevron-back'],
  'chevron-right': ['chevron-forward', 'chevron-forward'],
  'chevron-down': ['chevron-down', 'chevron-down'],
  'chevron-up': ['chevron-up', 'chevron-up'],
  'arrow-up': ['arrow-up', 'arrow-up'],
  'arrow-right': ['arrow-forward', 'arrow-forward'],
  'arrow-left': ['arrow-back', 'arrow-back'],
  user: ['person-outline', 'person'],
  users: ['people-outline', 'people'],
  'user-plus': ['person-add-outline', 'person-add'],
  'badge-check': ['checkmark-done-circle-outline', 'checkmark-done-circle'],
  'shield-check': ['shield-checkmark-outline', 'shield-checkmark'],
  lock: ['lock-closed-outline', 'lock-closed'],
  heart: ['heart-outline', 'heart'],
  star: ['star-outline', 'star'],
  bell: ['notifications-outline', 'notifications'],
  'bell-off': ['notifications-off-outline', 'notifications-off'],
  calendar: ['calendar-outline', 'calendar'],
  'calendar-days': ['calendar-number-outline', 'calendar-number'],
  clock: ['time-outline', 'time'],
  ticket: ['ticket-outline', 'ticket'],
  trophy: ['trophy-outline', 'trophy'],
  flag: ['flag-outline', 'flag'],
  wallet: ['wallet-outline', 'wallet'],
  'credit-card': ['card-outline', 'card'],
  mail: ['mail-outline', 'mail'],
  phone: ['call-outline', 'call'],
  smartphone: ['phone-portrait-outline', 'phone-portrait'],
  info: ['information-circle-outline', 'information-circle'],
  'circle-alert': ['alert-circle-outline', 'alert-circle'],
  'triangle-alert': ['warning-outline', 'warning'],
  'wifi-off': ['cloud-offline-outline', 'cloud-offline'],
  sparkles: ['sparkles-outline', 'sparkles'],
  'layout-grid': ['grid-outline', 'grid'],
  dumbbell: ['barbell-outline', 'barbell'],
  'gamepad-2': ['game-controller-outline', 'game-controller'],
  utensils: ['restaurant-outline', 'restaurant'],
  'bed-double': ['bed-outline', 'bed'],
  'building-2': ['business-outline', 'business'],
  mountain: ['image-outline', 'image'],
  landmark: ['library-outline', 'library'],
};

function standIn(name: IconName): ComponentType<GlyphProps> {
  const [outline, filled] = STAND_IN[name];
  return function Glyph({ size, color, fill }: GlyphProps) {
    return <Ionicons name={fill === 'none' ? outline : filled} size={size} color={color} />;
  };
}

/** Name → drawing. Typed so that every name in ./names.ts must have one. */
export const REGISTRY = Object.fromEntries(Object.keys(STAND_IN).map((name) => [name, standIn(name as IconName)])) as Record<
  IconName,
  ComponentType<GlyphProps>
>;
