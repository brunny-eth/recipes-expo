/**
 * The tab bar, for screens that open on top of the tabs (recipe, folder, Discover,
 * settings). Looks like the real tab bar in app/tabs/_layout.tsx, underlines the tab the
 * user came from, and tapping a tab goes back to the tabs with that tab selected.
 */
import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useRootNavigationState, useRouter, type Href } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { COLORS } from '@/constants/theme';
import { captionText } from '@/constants/typography';

const TABS: { name: string; label: string; href: Href }[] = [
  { name: 'index', label: 'Home', href: '/tabs' },
  { name: 'import', label: 'Import', href: '/tabs/import' },
  { name: 'library', label: 'Library', href: '/tabs/library' },
  { name: 'mise', label: 'Cook', href: '/tabs/mise' },
];

type NavState = { index?: number; routes?: NavRoute[] } | undefined;

type NavRoute = { name: string; state?: NavState };

/** Find the 'tabs' route anywhere in the navigation tree (the root may wrap it). */
function findTabsRoute(state: NavState): NavRoute | undefined {
  for (const r of state?.routes ?? []) {
    if (r.name === 'tabs') return r;
    const nested = findTabsRoute(r.state);
    if (nested) return nested;
  }
  return undefined;
}

/** The tab selected underneath the current screen, if the tabs are in the stack. */
function useActiveTab(): string | null {
  const tabsRoute = findTabsRoute(useRootNavigationState() as NavState);
  const tabsState = tabsRoute?.state;
  if (!tabsState?.routes?.length) return tabsRoute ? 'index' : null;
  return tabsState.routes[tabsState.index ?? 0]?.name ?? null;
}

export default function BottomTabBar() {
  const router = useRouter();
  const active = useActiveTab();

  return (
    <View style={styles.tabBar}>
      {TABS.map((tab) => {
        const isActive = tab.name === active;
        return (
          <TouchableOpacity
            key={tab.name}
            style={styles.tabBarItem}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            onPress={() => {
              Haptics.selectionAsync();
              // Back to the tabs (closing this screen and any above it), on this tab.
              router.dismissTo(tab.href);
            }}
          >
            <View style={styles.tabBarLabelBox}>
            <Text
              style={[
                styles.tabBarText,
                {
                  color: isActive ? COLORS.textDark : COLORS.textMuted,
                  fontWeight: isActive ? '700' : '400',
                  fontFamily: isActive ? 'Inter-SemiBold' : 'Inter-Regular',
                },
              ]}
              numberOfLines={1}
            >
              {tab.label}
            </Text>
            {isActive && <View style={styles.activeTabUnderline} />}
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// Matches app/tabs/_layout.tsx
const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: COLORS.background,
    borderTopWidth: 1,
    borderTopColor: '#000000',
    height: 70,
    paddingBottom: 26,
    paddingTop: 5,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabBarItem: {
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  tabBarLabelBox: {
    width: 80,
    alignItems: 'center',
  },
  tabBarText: {
    ...captionText,
    fontSize: 14,
    textAlign: 'center',
    width: 80,
  },
  activeTabUnderline: {
    position: 'absolute',
    bottom: -6,
    left: 12,
    right: 12,
    height: 3,
    backgroundColor: COLORS.primary,
    borderRadius: 1,
  },
});
