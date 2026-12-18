import { router } from 'expo-router';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { en } from '@/copy/en';
import { BottomTabBar, type TabId } from '@/features/shell';

function tabFromRouteName(name: string): TabId {
  if (name === 'history' || name === 'budgets' || name === 'settings') return name;
  return 'today';
}

function TabBarAdapter({ state, navigateToTab, insets }: BottomTabBarProps) {
  const activeRoute = state.routes[state.index];
  const activeTab = tabFromRouteName(activeRoute?.name ?? 'today');
  const handleSelectTab = (tab: TabId): void => {
    const route = state.routes.find((candidate) => candidate.name === tab);
    if (route === undefined) return;
    navigateToTab(route.key);
  };
  const handleAdd = (): void => {
    router.push('/add');
  };
  return (
    <BottomTabBar
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      onAdd={handleAdd}
      bottomInset={insets.bottom}
    />
  );
}

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <TabBarAdapter {...props} />}>
      <Tabs.Screen name="today" options={{ title: en.today.title }} />
      <Tabs.Screen name="history" options={{ title: en.history.title }} />
      <Tabs.Screen name="budgets" options={{ title: en.budgets.title }} />
      <Tabs.Screen name="settings" options={{ title: en.settings.title }} />
    </Tabs>
  );
}
