/**
 * Custom five-slot bottom bar (UX §2.1): Today, History, centre Add, Budgets,
 * Settings. No badges; labels always visible; 48 dp targets; safe-area inset.
 */
import type { ComponentType } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Clock, House, Plus, Settings, Wallet } from 'lucide-react-native';
import { en } from '@/copy/en';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii } from '@/design/tokens';

export type TabId = 'today' | 'history' | 'budgets' | 'settings';

export const TAB_IDS: readonly TabId[] = ['today', 'history', 'budgets', 'settings'];

interface TabDefinition {
  readonly id: TabId;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly icon: ComponentType<{
    readonly size?: number;
    readonly color?: string;
    readonly strokeWidth?: number;
  }>;
  readonly testID: string;
}

const LEFT_TABS: readonly TabDefinition[] = [
  {
    id: 'today',
    label: en.today.title,
    accessibilityLabel: en.a11y.tab.today,
    icon: House,
    testID: 'tab-today',
  },
  {
    id: 'history',
    label: en.history.title,
    accessibilityLabel: en.a11y.tab.history,
    icon: Clock,
    testID: 'tab-history',
  },
];

const RIGHT_TABS: readonly TabDefinition[] = [
  {
    id: 'budgets',
    label: en.budgets.title,
    accessibilityLabel: en.a11y.tab.budgets,
    icon: Wallet,
    testID: 'tab-budgets',
  },
  {
    id: 'settings',
    label: en.settings.title,
    accessibilityLabel: en.a11y.tab.settings,
    icon: Settings,
    testID: 'tab-settings',
  },
];

export interface BottomTabBarProps {
  readonly activeTab: TabId;
  readonly onSelectTab: (tab: TabId) => void;
  readonly onAdd: () => void;
  readonly bottomInset: number;
}

interface TabButtonProps {
  readonly tab: TabDefinition;
  readonly active: boolean;
  readonly onPress: () => void;
}

function TabButton({ tab, active, onPress }: TabButtonProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const tint = active ? colors.primaryText : colors.textTertiary;
  const Icon = tab.icon;
  return (
    <Pressable
      testID={tab.testID}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityLabel={tab.accessibilityLabel}
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [
        styles.tab,
        pressed ? { backgroundColor: colors.surfaceMuted } : null,
      ]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon size={24} strokeWidth={2} color={tint} />
      </View>
      <Text style={[type.caption, styles.tabLabel, { color: tint }]}>{tab.label}</Text>
    </Pressable>
  );
}

export function BottomTabBar({ activeTab, onSelectTab, onAdd, bottomInset }: BottomTabBarProps) {
  const theme = useTheme();
  const colors = theme.colors;
  return (
    <View
      testID="bottom-tab-bar"
      style={[
        styles.bar,
        {
          backgroundColor: colors.surface,
          borderTopColor: colors.outline,
          paddingBottom: bottomInset,
        },
      ]}
    >
      <View style={styles.row}>
        {LEFT_TABS.map((tab) => (
          <TabButton
            key={tab.id}
            tab={tab}
            active={activeTab === tab.id}
            onPress={() => {
              onSelectTab(tab.id);
            }}
          />
        ))}
        <View style={styles.addSlot}>
          <Pressable
            testID="centered-add-button"
            onPress={onAdd}
            accessibilityRole="button"
            accessibilityLabel={en.a11y.tab.add}
            style={({ pressed }) => [
              styles.addButton,
              { backgroundColor: pressed ? colors.primaryPressed : colors.primary },
            ]}
          >
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Plus size={28} strokeWidth={2} color={colors.onPrimary} />
            </View>
          </Pressable>
        </View>
        {RIGHT_TABS.map((tab) => (
          <TabButton
            key={tab.id}
            tab={tab}
            active={activeTab === tab.id}
            onPress={() => {
              onSelectTab(tab.id);
            }}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: 1,
    overflow: 'visible',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 64,
    overflow: 'visible',
  },
  tab: {
    flex: 1,
    minHeight: layout.minTouchTarget,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 2,
  },
  tabLabel: {
    textAlign: 'center',
  },
  addSlot: {
    flex: 1,
    height: 64,
    alignItems: 'center',
    overflow: 'visible',
  },
  addButton: {
    position: 'absolute',
    top: -10,
    width: 56,
    height: 56,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
