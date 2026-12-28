/**
 * Pantry: catalog items the user always has. They're always left off the grocery list.
 * Replaces the old substring-based HouseholdStaplesModal. Changes save immediately.
 * Styled as a page sheet that matches the grocery list (same title, aisle headers and rows).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Modal, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, ViewStyle, TextStyle } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SPACING } from '@/constants/theme';
import { bodyText, FONT } from '@/constants/typography';
import { displayName, PantryItem } from '@/lib/grocery';
import { useAddToPantry, useGrocerySearch, usePantry, useRemoveFromPantry } from '@/hooks/useGrocery';

interface PantryModalProps {
  visible: boolean;
  onClose: () => void;
}

const SEARCH_DEBOUNCE_MS = 250;

export default function PantryModal({ visible, onClose }: PantryModalProps) {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const pantry = usePantry(visible);
  const search = useGrocerySearch(debounced);
  const addToPantry = useAddToPantry({ onError: setNotice });
  const removeFromPantry = useRemoveFromPantry({ onError: setNotice });

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!visible) {
      setQuery('');
      setDebounced('');
      setNotice(null);
    }
  }, [visible]);

  const pantryKeys = useMemo(() => new Set((pantry.data?.items ?? []).map((i) => i.key)), [pantry.data]);

  const trimmed = query.trim();
  const searching = trimmed.length >= 2;
  const searchSettled = searching && debounced.trim() === trimmed && !search.isFetching;
  const results = searching ? search.data?.items ?? [] : [];

  const handleAddKey = (item: PantryItem) => {
    setNotice(null);
    addToPantry.mutate({ key: item.key, name: item.name });
  };

  const handleAddText = () => {
    if (!trimmed) return;
    setNotice(null);
    addToPantry.mutate({ text: trimmed }, { onSuccess: () => setQuery('') });
  };

  const handlePickResult = (item: PantryItem) => {
    if (!pantryKeys.has(item.key)) handleAddKey(item);
    setQuery('');
  };

  const addIcon = <MaterialCommunityIcons name="plus" size={20} color={COLORS.textDark} />;

  const renderSearch = () => {
    if (!searching) return null;
    return (
      <View style={styles.section}>
        {results.map((item) => {
          const inPantry = pantryKeys.has(item.key);
          return (
            <TouchableOpacity
              key={item.key}
              style={styles.row}
              onPress={() => handlePickResult(item)}
              disabled={inPantry}
              accessibilityRole="button"
              accessibilityLabel={inPantry ? `${displayName(item.name)}, already in pantry` : `Add ${displayName(item.name)} to pantry`}
            >
              <Text style={[styles.rowText, inPantry && styles.rowTextMuted]}>{displayName(item.name)}</Text>
              <View style={styles.trailing}>{inPantry ? <Text style={styles.rowMeta}>In pantry</Text> : addIcon}</View>
            </TouchableOpacity>
          );
        })}
        {searchSettled && results.length === 0 && (
          <TouchableOpacity
            style={styles.row}
            onPress={handleAddText}
            disabled={addToPantry.isPending}
            accessibilityRole="button"
            accessibilityLabel={`Add ${trimmed} to pantry`}
          >
            <Text style={styles.rowText} numberOfLines={1}>
              Add &lsquo;{trimmed}&rsquo;
            </Text>
            <View style={styles.trailing}>
              {addToPantry.isPending ? <ActivityIndicator size="small" color={COLORS.textMuted} /> : addIcon}
            </View>
          </TouchableOpacity>
        )}
        {!searchSettled && results.length === 0 && (
          <ActivityIndicator style={styles.inlineSpinner} size="small" color={COLORS.textMuted} />
        )}
      </View>
    );
  };

  const sectionHeader = (title: string) => (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
  );

  const renderPantry = () => {
    if (pantry.isPending) {
      return <ActivityIndicator style={styles.inlineSpinner} size="small" color={COLORS.textMuted} />;
    }
    if (pantry.isError) {
      return (
        <View style={styles.section}>
          <Text style={styles.mutedText}>Couldn&apos;t load your pantry.</Text>
          <TouchableOpacity onPress={() => pantry.refetch()} style={styles.linkButton} accessibilityRole="button">
            <Text style={styles.linkText}>Try again</Text>
          </TouchableOpacity>
        </View>
      );
    }
    const items = pantry.data?.items ?? [];
    const suggestions = pantry.data?.suggestions ?? [];
    return (
      <>
        <View style={styles.section}>
          {sectionHeader('In your pantry')}
          {items.length === 0 ? (
            <Text style={[styles.mutedText, styles.emptyText]}>Nothing yet. Search above or pick from the suggestions.</Text>
          ) : (
            items.map((item) => (
              <View key={item.key} style={styles.row}>
                <Text style={styles.rowText}>{displayName(item.name)}</Text>
                <TouchableOpacity
                  onPress={() => {
                    setNotice(null);
                    removeFromPantry.mutate(item.key);
                  }}
                  style={styles.trailing}
                  hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${displayName(item.name)} from pantry`}
                >
                  <MaterialCommunityIcons name="close" size={16} color={COLORS.textMuted} />
                </TouchableOpacity>
              </View>
            ))
          )}
        </View>

        {suggestions.length > 0 && (
          <View style={styles.section}>
            {sectionHeader('Suggestions')}
            {suggestions.map((item) => (
              <TouchableOpacity
                key={item.key}
                style={styles.row}
                onPress={() => handleAddKey(item)}
                accessibilityRole="button"
                accessibilityLabel={`Add ${displayName(item.name)} to pantry`}
              >
                <Text style={styles.rowText}>{displayName(item.name)}</Text>
                <View style={styles.trailing}>{addIcon}</View>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.header}>
          <Text style={styles.title}>Pantry</Text>
          <TouchableOpacity onPress={onClose} style={styles.doneButton} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={styles.doneText}>Done</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.subtitle}>{'Things you always have.\nThese are left off of your grocery list.'}</Text>

        <View style={styles.searchRow}>
          <MaterialCommunityIcons name="magnify" size={20} color={COLORS.textMuted} />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => {
              if (searchSettled && results.length === 0) handleAddText();
            }}
            accessibilityLabel="Search pantry items"
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery('')} style={styles.trailing} accessibilityRole="button" accessibilityLabel="Clear search">
              <MaterialCommunityIcons name="close" size={16} color={COLORS.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        {notice && <Text style={styles.notice}>{notice}</Text>}

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
        >
          {searching ? renderSearch() : renderPantry()}
        </ScrollView>
      </View>
    </Modal>
  );
}

// Mirrors components/GroceryListSection.tsx so the pantry reads as part of the grocery list.
const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    backgroundColor: COLORS.background,
    paddingTop: SPACING.lg,
  } as ViewStyle,
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '90%',
    marginLeft: '5%',
  } as ViewStyle,
  title: {
    fontFamily: FONT.family.graphikMedium,
    fontSize: 28,
    fontWeight: '600',
    lineHeight: 32,
    color: COLORS.textDark,
  } as TextStyle,
  doneButton: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  } as ViewStyle,
  doneText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    fontWeight: '600',
  } as TextStyle,
  subtitle: {
    ...bodyText,
    fontSize: FONT.size.body,
    lineHeight: 22,
    color: COLORS.textMuted,
    width: '90%',
    marginLeft: '5%',
    marginTop: SPACING.xs,
    marginBottom: SPACING.md,
  } as TextStyle,
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '90%',
    marginLeft: '5%',
    minHeight: 44,
    gap: SPACING.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.textMuted,
    marginBottom: SPACING.md,
  } as ViewStyle,
  searchInput: {
    flex: 1,
    fontFamily: FONT.family.body,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    paddingVertical: SPACING.sm,
  } as TextStyle,
  notice: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.error,
    width: '90%',
    marginLeft: '5%',
    marginBottom: SPACING.sm,
  } as TextStyle,
  scroll: {
    flex: 1,
  } as ViewStyle,
  scrollContent: {
    paddingBottom: SPACING.xl * 2,
  } as ViewStyle,
  section: {
    width: '90%',
    marginLeft: '5%',
    paddingVertical: SPACING.sm,
    marginBottom: SPACING.md,
  } as ViewStyle,
  sectionHeader: {
    marginBottom: 2,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.black,
  } as ViewStyle,
  sectionTitle: {
    fontFamily: FONT.family.graphikMedium,
    fontSize: 20,
    fontWeight: '600',
    lineHeight: FONT.lineHeight.normal,
    color: COLORS.textDark,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  } as TextStyle,
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingVertical: SPACING.xxs,
  } as ViewStyle,
  rowText: {
    ...bodyText,
    flex: 1,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    lineHeight: 19,
    marginRight: SPACING.sm,
  } as TextStyle,
  rowTextMuted: {
    color: COLORS.textMuted,
  } as TextStyle,
  rowMeta: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.textMuted,
  } as TextStyle,
  trailing: {
    width: 44,
    height: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  } as ViewStyle,
  emptyText: {
    paddingVertical: SPACING.sm,
  } as TextStyle,
  mutedText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textMuted,
  } as TextStyle,
  linkButton: {
    minHeight: 44,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  } as ViewStyle,
  linkText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    textDecorationLine: 'underline',
  } as TextStyle,
  inlineSpinner: {
    marginVertical: SPACING.md,
  } as ViewStyle,
});
