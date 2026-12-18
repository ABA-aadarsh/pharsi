const React = require('react');
const { View } = require('react-native');

function MockIcon() {
  return React.createElement(View, {
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
    style: { width: 1, height: 1 },
  });
}

module.exports = {
  ArrowLeft: MockIcon,
  Baby: MockIcon,
  BookOpen: MockIcon,
  Briefcase: MockIcon,
  Bus: MockIcon,
  Calendar: MockIcon,
  Car: MockIcon,
  ChevronLeft: MockIcon,
  ChevronRight: MockIcon,
  Clapperboard: MockIcon,
  Clock: MockIcon,
  Coffee: MockIcon,
  Delete: MockIcon,
  Dumbbell: MockIcon,
  Ellipsis: MockIcon,
  Fuel: MockIcon,
  Gift: MockIcon,
  GraduationCap: MockIcon,
  HandCoins: MockIcon,
  HeartPulse: MockIcon,
  House: MockIcon,
  Laptop: MockIcon,
  Music: MockIcon,
  NotebookPen: MockIcon,
  PawPrint: MockIcon,
  PiggyBank: MockIcon,
  Plane: MockIcon,
  Plus: MockIcon,
  ReceiptText: MockIcon,
  Settings: MockIcon,
  Shirt: MockIcon,
  ShoppingBag: MockIcon,
  ShoppingBasket: MockIcon,
  Smartphone: MockIcon,
  Store: MockIcon,
  TrendingUp: MockIcon,
  TriangleAlert: MockIcon,
  Utensils: MockIcon,
  Wallet: MockIcon,
  Wrench: MockIcon,
  X: MockIcon,
};
