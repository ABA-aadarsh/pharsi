import type { ComponentType } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import {
  Baby,
  BookOpen,
  Briefcase,
  Bus,
  Car,
  Clapperboard,
  Coffee,
  Dumbbell,
  Ellipsis,
  Fuel,
  Gift,
  GraduationCap,
  HandCoins,
  HeartPulse,
  House,
  Laptop,
  Music,
  PawPrint,
  PiggyBank,
  Plane,
  ReceiptText,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  Store,
  TrendingUp,
  Utensils,
  Wallet,
  Wrench,
} from 'lucide-react-native';
import { useTheme } from '@/design/theme';
import { CATEGORY_PALETTE, radii } from '@/design/tokens';
import type { ColorKey, IconKey } from '@/domain/categories';

interface LucideIconProps {
  readonly size?: number;
  readonly color?: string;
  readonly strokeWidth?: number;
}

const CATEGORY_ICONS: Readonly<Record<IconKey, ComponentType<LucideIconProps>>> = {
  utensils: Utensils,
  'shopping-basket': ShoppingBasket,
  bus: Bus,
  house: House,
  'receipt-text': ReceiptText,
  smartphone: Smartphone,
  'heart-pulse': HeartPulse,
  'graduation-cap': GraduationCap,
  'shopping-bag': ShoppingBag,
  clapperboard: Clapperboard,
  gift: Gift,
  plane: Plane,
  shirt: Shirt,
  coffee: Coffee,
  dumbbell: Dumbbell,
  'book-open': BookOpen,
  car: Car,
  fuel: Fuel,
  'paw-print': PawPrint,
  baby: Baby,
  wrench: Wrench,
  music: Music,
  briefcase: Briefcase,
  store: Store,
  laptop: Laptop,
  'hand-coins': HandCoins,
  'trending-up': TrendingUp,
  wallet: Wallet,
  'piggy-bank': PiggyBank,
  ellipsis: Ellipsis,
};

export interface CategoryBadgeProps {
  readonly iconKey: IconKey;
  readonly colorKey: ColorKey;
  /** Visible badge size in dp (40 rows, 56 editor preview). */
  readonly size?: number;
  /** Accessibility label when the badge is not paired with a visible name. */
  readonly accessibilityLabel?: string;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/** Category icon in a tinted badge using the 12-pair category palette. */
export function CategoryBadge({
  iconKey,
  colorKey,
  size = 40,
  accessibilityLabel,
  testID,
  style,
}: CategoryBadgeProps) {
  const theme = useTheme();
  const pair = CATEGORY_PALETTE[colorKey][theme.name];
  const Icon = CATEGORY_ICONS[iconKey];
  const iconSize = size <= 40 ? 20 : 24;
  const decorative = accessibilityLabel === undefined;
  return (
    <View
      testID={testID}
      accessible={!decorative}
      {...(decorative ? {} : { accessibilityRole: 'image' as const, accessibilityLabel })}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'yes'}
      style={[
        {
          width: size,
          height: size,
          borderRadius: size >= 56 ? 16 : radii.badge,
          backgroundColor: pair.container,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <Icon size={iconSize} strokeWidth={2} color={pair.foreground} />
    </View>
  );
}

export interface CategoryIconProps {
  readonly iconKey: IconKey;
  readonly size?: number;
  readonly color: string;
}

/** Plain decorative category glyph for chips and rows with adjacent text. */
export function CategoryIcon({ iconKey, size = 20, color }: CategoryIconProps) {
  const Icon = CATEGORY_ICONS[iconKey];
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Icon size={size} strokeWidth={2} color={color} />
    </View>
  );
}
