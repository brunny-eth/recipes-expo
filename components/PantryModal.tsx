/**
 * Pantry: catalog items the user always has. They're always left off the grocery list.
 * Replaces the old substring-based HouseholdStaplesModal. Changes save immediately.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Pressable,
  ScrollView,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ViewStyle,
  TextStyle,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, OVERLAYS } from '@/constants/theme';
import { bodyStrongText, bodyText, FONT } from '@/constants/typography';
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

  const renderSearch = () => {
    if (!searching) return null;
    return (
      <View style={styles.block}>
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
              {inPantry ? (
                <Text style={styles.rowMeta}>In pantry</Text>
              ) : (
                <MaterialCommunityIcons name="plus" size={20} color={COLORS.textDark} />
              )}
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
            {addToPantry.isPending ? (
              <ActivityIndicator size="small" color={COLORS.textMuted} />
            ) : (
              <MaterialCommunityIcons name="plus" size={20} color={COLORS.textDark} />
            )}
          </TouchableOpacity>
        )}
        {!searchSettled && results.length === 0 && (
          <ActivityIndicator style={styles.inlineSpinner} size="small" color={COLORS.textMuted} />
        )}
      </View>
    );
  };

  const renderPantry = () => {
    if (pantry.isPending) {
      return <ActivityIndicator style={styles.inlineSpinner} size="small" color={COLORS.textMuted} />;
    }
    if (pantry.isError) {
      return (
        <View style={styles.block}>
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
        <Text style={styles.sectionHeader}>In your pantry</Text>
        {items.length === 0 ? (
          <Text style={[styles.mutedText, styles.blockPad]}>Nothing yet. Search above or pick from the suggestions.</Text>
        ) : (
          items.map((item) => (
            <View key={item.key} style={styles.row}>
              <Text style={styles.rowText}>{displayName(item.name)}</Text>
              <TouchableOpacity
                onPress={() => {
                  setNotice(null);
                  removeFromPantry.mutate(item.key);
                }}
                style={styles.iconButton}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${displayName(item.name)} from pantry`}
              >
                <MaterialCommunityIcons name="close" size={18} color={COLORS.textMuted} />
              </TouchableOpacity>
            </View>
          ))
        )}

        {suggestions.length > 0 && (
          <>
            <Text style={[styles.sectionHeader, styles.sectionHeaderSpaced]}>Suggestions</Text>
            {suggestions.map((item) => (
              <TouchableOpacity
                key={item.key}
                style={styles.row}
                onPress={() => handleAddKey(item)}
                accessibilityRole="button"
                accessibilityLabel={`Add ${displayName(item.name)} to pantry`}
              >
                <Text style={styles.rowText}>{displayName(item.name)}</Text>
                <MaterialCommunityIcons name="plus" size={20} color={COLORS.textDark} />
              </TouchableOpacity>
            ))}
          </>
        )}
      </>
    );
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close pantry" />
        <View style={styles.modalContainer}>
          <View style={styles.header}>
            <Text style={styles.title}>Pantry</Text>
            <Text style={styles.subtitle}>Things you always have. They&apos;re left off your grocery list.</Text>
          </View>

          <View style={styles.searchBox}>
            <MaterialCommunityIcons name="magnify" size={20} color={COLORS.textMuted} />
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder="Search or add an item"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (searchSettled && results.length === 0) handleAddText();
              }}
              accessibilityLabel="Search pantry items"
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={() => setQuery('')} style={styles.clearButton} accessibilityRole="button" accessibilityLabel="Clear search">
                <MaterialCommunityIcons name="close-circle" size={18} color={COLORS.textMuted} />
              </TouchableOpacity>
            )}
          </View>

          {notice && <Text style={styles.notice}>{notice}</Text>}

          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator>
            {searching ? renderSearch() : renderPantry()}
          </ScrollView>

          <TouchableOpacity onPress={onClose} style={styles.doneButton} accessibilityRole="button">
            <Text style={styles.doneButtonText}>Done</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: OVERLAYS.medium,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.pageHorizontal,
  } as ViewStyle,
  modalContainer: {
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    width: '100%',
    maxWidth: 420,
    maxHeight: '85%',
  } as ViewStyle,
  header: {
    alignItems: 'center',
    marginBottom: SPACING.md,
  } as ViewStyle,
  title: {
    ...bodyStrongText,
    fontSize: FONT.size.lg,
    color: COLORS.textDark,
    textAlign: 'center',
    marginBottom: SPACING.xs,
  } as TextStyle,
  subtitle: {
    ...bodyText,
    fontSize: FONT.size.body,
    lineHeight: 22,
    color: COLORS.textMuted,
    textAlign: 'center',
  } as TextStyle,
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    borderWidth: 1,
    borderColor: COLORS.black,
    borderRadius: RADIUS.sm,
    paddingLeft: SPACING.sm,
    marginBottom: SPACING.sm,
  } as ViewStyle,
  searchInput: {
    ...bodyText,
    flex: 1,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.sm,
  } as TextStyle,
  clearButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  notice: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.error,
    marginBottom: SPACING.sm,
  } as TextStyle,
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
    marginBottom: SPACING.md,
  } as ViewStyle,
  block: {
    paddingBottom: SPACING.sm,
  } as ViewStyle,
  blockPad: {
    paddingVertical: SPACING.sm,
  } as TextStyle,
  sectionHeader: {
    fontFamily: FONT.family.graphikMedium,
    fontSize: FONT.size.body,
    fontWeight: '600',
    lineHeight: FONT.lineHeight.normal,
    color: COLORS.textDark,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingBottom: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.black,
    marginTop: SPACING.sm,
  } as TextStyle,
  sectionHeaderSpaced: {
    marginTop: SPACING.lg,
  } as TextStyle,
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  } as ViewStyle,
  rowText: {
    ...bodyText,
    flex: 1,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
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
  iconButton: {
    width: 44,
    height: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  } as ViewStyle,
  mutedText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textMuted,
  } as TextStyle,
  linkButton: {
    minHeight: 44,
    justifyContent: 'center',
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
  doneButton: {
    height: 46,
    borderWidth: 1,
    borderColor: COLORS.black,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  doneButtonText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.black,
    textAlign: 'center',
  } as TextStyle,
});
