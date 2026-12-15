import CompassIcon from 'lucide-react-native/icons/compass';
import MapPinIcon from 'lucide-react-native/icons/map-pin';
import MessageCircleIcon from 'lucide-react-native/icons/message-circle';
import MessagesSquareIcon from 'lucide-react-native/icons/messages-square';
import PlaneIcon from 'lucide-react-native/icons/plane';
import HandHeartIcon from 'lucide-react-native/icons/hand-heart';
import TargetIcon from 'lucide-react-native/icons/target';
import HouseIcon from 'lucide-react-native/icons/house';
import MapIcon from 'lucide-react-native/icons/map';
import NavigationIcon from 'lucide-react-native/icons/navigation';
import GlobeIcon from 'lucide-react-native/icons/globe';
import SearchIcon from 'lucide-react-native/icons/search';
import SlidersHorizontalIcon from 'lucide-react-native/icons/sliders-horizontal';
import ListFilterIcon from 'lucide-react-native/icons/list-filter';
import PlusIcon from 'lucide-react-native/icons/plus';
import CirclePlusIcon from 'lucide-react-native/icons/circle-plus';
import MinusIcon from 'lucide-react-native/icons/minus';
import XIcon from 'lucide-react-native/icons/x';
import CircleXIcon from 'lucide-react-native/icons/circle-x';
import CheckIcon from 'lucide-react-native/icons/check';
import CircleCheckIcon from 'lucide-react-native/icons/circle-check';
import Trash2Icon from 'lucide-react-native/icons/trash-2';
import Share2Icon from 'lucide-react-native/icons/share-2';
import CopyIcon from 'lucide-react-native/icons/copy';
import PencilIcon from 'lucide-react-native/icons/pencil';
import SquarePenIcon from 'lucide-react-native/icons/square-pen';
import SendIcon from 'lucide-react-native/icons/send';
import ExternalLinkIcon from 'lucide-react-native/icons/external-link';
import RefreshCwIcon from 'lucide-react-native/icons/refresh-cw';
import LogOutIcon from 'lucide-react-native/icons/log-out';
import SettingsIcon from 'lucide-react-native/icons/settings';
import EllipsisIcon from 'lucide-react-native/icons/ellipsis';
import EllipsisVerticalIcon from 'lucide-react-native/icons/ellipsis-vertical';
import PlayIcon from 'lucide-react-native/icons/play';
import EyeIcon from 'lucide-react-native/icons/eye';
import EyeOffIcon from 'lucide-react-native/icons/eye-off';
import QrCodeIcon from 'lucide-react-native/icons/qr-code';
import ScanLineIcon from 'lucide-react-native/icons/scan-line';
import PaperclipIcon from 'lucide-react-native/icons/paperclip';
import MicIcon from 'lucide-react-native/icons/mic';
import CameraIcon from 'lucide-react-native/icons/camera';
import VideoIcon from 'lucide-react-native/icons/video';
import ImageIcon from 'lucide-react-native/icons/image';
import ImagesIcon from 'lucide-react-native/icons/images';
import ImageOffIcon from 'lucide-react-native/icons/image-off';
import ChevronLeftIcon from 'lucide-react-native/icons/chevron-left';
import ChevronRightIcon from 'lucide-react-native/icons/chevron-right';
import ChevronDownIcon from 'lucide-react-native/icons/chevron-down';
import ChevronUpIcon from 'lucide-react-native/icons/chevron-up';
import ArrowUpIcon from 'lucide-react-native/icons/arrow-up';
import ArrowRightIcon from 'lucide-react-native/icons/arrow-right';
import ArrowLeftIcon from 'lucide-react-native/icons/arrow-left';
import UserIcon from 'lucide-react-native/icons/user';
import UsersIcon from 'lucide-react-native/icons/users';
import UserPlusIcon from 'lucide-react-native/icons/user-plus';
import BadgeCheckIcon from 'lucide-react-native/icons/badge-check';
import ShieldCheckIcon from 'lucide-react-native/icons/shield-check';
import LockIcon from 'lucide-react-native/icons/lock';
import HeartIcon from 'lucide-react-native/icons/heart';
import StarIcon from 'lucide-react-native/icons/star';
import BellIcon from 'lucide-react-native/icons/bell';
import BellOffIcon from 'lucide-react-native/icons/bell-off';
import CalendarIcon from 'lucide-react-native/icons/calendar';
import CalendarDaysIcon from 'lucide-react-native/icons/calendar-days';
import ClockIcon from 'lucide-react-native/icons/clock';
import TicketIcon from 'lucide-react-native/icons/ticket';
import TrophyIcon from 'lucide-react-native/icons/trophy';
import FlagIcon from 'lucide-react-native/icons/flag';
import WalletIcon from 'lucide-react-native/icons/wallet';
import CreditCardIcon from 'lucide-react-native/icons/credit-card';
import MailIcon from 'lucide-react-native/icons/mail';
import PhoneIcon from 'lucide-react-native/icons/phone';
import SmartphoneIcon from 'lucide-react-native/icons/smartphone';
import InfoIcon from 'lucide-react-native/icons/info';
import CircleAlertIcon from 'lucide-react-native/icons/circle-alert';
import TriangleAlertIcon from 'lucide-react-native/icons/triangle-alert';
import WifiOffIcon from 'lucide-react-native/icons/wifi-off';
import SparklesIcon from 'lucide-react-native/icons/sparkles';
import LayoutGridIcon from 'lucide-react-native/icons/layout-grid';
import DumbbellIcon from 'lucide-react-native/icons/dumbbell';
import Gamepad2Icon from 'lucide-react-native/icons/gamepad-2';
import UtensilsIcon from 'lucide-react-native/icons/utensils';
import BedDoubleIcon from 'lucide-react-native/icons/bed-double';
import Building2Icon from 'lucide-react-native/icons/building-2';
import MountainIcon from 'lucide-react-native/icons/mountain';
import LandmarkIcon from 'lucide-react-native/icons/landmark';
import type { IconName } from './names';

/** The type every Lucide icon shares (taken from one icon, never from the package index). */
type LucideIcon = typeof CompassIcon;

/**
 * The drawing behind each icon name: one Lucide deep import per icon, so only
 * these icons ship in the app (never the package index of lucide-react-native,
 * which pulls in all of them). Lucide icons take size, color, strokeWidth and fill.
 */
export const REGISTRY = {
  compass: CompassIcon,
  'map-pin': MapPinIcon,
  'message-circle': MessageCircleIcon,
  'messages-square': MessagesSquareIcon,
  plane: PlaneIcon,
  'hand-heart': HandHeartIcon,
  target: TargetIcon,
  house: HouseIcon,
  map: MapIcon,
  navigation: NavigationIcon,
  globe: GlobeIcon,
  search: SearchIcon,
  'sliders-horizontal': SlidersHorizontalIcon,
  'list-filter': ListFilterIcon,
  plus: PlusIcon,
  'circle-plus': CirclePlusIcon,
  minus: MinusIcon,
  x: XIcon,
  'circle-x': CircleXIcon,
  check: CheckIcon,
  'circle-check': CircleCheckIcon,
  'trash-2': Trash2Icon,
  'share-2': Share2Icon,
  copy: CopyIcon,
  pencil: PencilIcon,
  'square-pen': SquarePenIcon,
  send: SendIcon,
  'external-link': ExternalLinkIcon,
  'refresh-cw': RefreshCwIcon,
  'log-out': LogOutIcon,
  settings: SettingsIcon,
  ellipsis: EllipsisIcon,
  'ellipsis-vertical': EllipsisVerticalIcon,
  play: PlayIcon,
  eye: EyeIcon,
  'eye-off': EyeOffIcon,
  'qr-code': QrCodeIcon,
  'scan-line': ScanLineIcon,
  paperclip: PaperclipIcon,
  mic: MicIcon,
  camera: CameraIcon,
  video: VideoIcon,
  image: ImageIcon,
  images: ImagesIcon,
  'image-off': ImageOffIcon,
  'chevron-left': ChevronLeftIcon,
  'chevron-right': ChevronRightIcon,
  'chevron-down': ChevronDownIcon,
  'chevron-up': ChevronUpIcon,
  'arrow-up': ArrowUpIcon,
  'arrow-right': ArrowRightIcon,
  'arrow-left': ArrowLeftIcon,
  user: UserIcon,
  users: UsersIcon,
  'user-plus': UserPlusIcon,
  'badge-check': BadgeCheckIcon,
  'shield-check': ShieldCheckIcon,
  lock: LockIcon,
  heart: HeartIcon,
  star: StarIcon,
  bell: BellIcon,
  'bell-off': BellOffIcon,
  calendar: CalendarIcon,
  'calendar-days': CalendarDaysIcon,
  clock: ClockIcon,
  ticket: TicketIcon,
  trophy: TrophyIcon,
  flag: FlagIcon,
  wallet: WalletIcon,
  'credit-card': CreditCardIcon,
  mail: MailIcon,
  phone: PhoneIcon,
  smartphone: SmartphoneIcon,
  info: InfoIcon,
  'circle-alert': CircleAlertIcon,
  'triangle-alert': TriangleAlertIcon,
  'wifi-off': WifiOffIcon,
  sparkles: SparklesIcon,
  'layout-grid': LayoutGridIcon,
  dumbbell: DumbbellIcon,
  'gamepad-2': Gamepad2Icon,
  utensils: UtensilsIcon,
  'bed-double': BedDoubleIcon,
  'building-2': Building2Icon,
  mountain: MountainIcon,
  landmark: LandmarkIcon,
} satisfies Record<IconName, LucideIcon>;
