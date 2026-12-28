/**
 * "Groceries" section of the Prep tab (grocery list v2). Renders inside the Prep
 * ScrollView, so it maps rows instead of using a FlatList.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Share,
  ViewStyle,
  TextStyle,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, SHADOWS } from '@/constants/theme';
import { bodyText, FONT } from '@/constants/typography';
import { buildGroceryShareText, countRows, displayName, GroceryRow, orderRows } from '@/lib/grocery';
import {
  useAddManualItem,
  useAddToPantry,
  useClearChecked,
  useDeleteManualItem,
  useGroceryList,
  useToggleGroceryRow,
} from '@/hooks/useGrocery';
import { logger } from '@/utils/logger';

interface GroceryListSectionProps {
  onOpenPantry: () => void;
  /** Called when the add-item input opens, so the parent can scroll it into view. */
  onStartAdd?: () => void;
}

const NOTICE_MS = 4000;

export default function GroceryListSection({ onOpenPantry, onStartAdd }: GroceryListSectionProps) {
  const list = useGroceryList();
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [addText, setAddText] = useState('');

  const showNotice = useCallback((message: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  }, []);
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const toggleRow = useToggleGroceryRow({ onError: showNotice });
  const addManual = useAddManualItem({ onError: showNotice });
  const deleteManual = useDeleteManualItem({ onError: showNotice });
  const clearChecked = useClearChecked({ onError: showNotice });
  const addToPantry = useAddToPantry({ onError: showNotice });

  const data = list.data;
  const rowCount = countRows(data);
  const hasChecked = !!data?.sections.some((s) => s.items.some((r) => r.checked));

  const toggleExpanded = useCallback((rowId: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const handleShare = useCallback(async () => {
    if (!data) return;
    try {
      await Share.share({ message: buildGroceryShareText(data), title: 'Grocery List' });
    } catch (err) {
      logger.error('Grocery share error', { scope: 'grocery', error: err instanceof Error ? err.message : String(err) });
      showNotice("Couldn't open the share sheet.");
    }
  }, [data, showNotice]);

  const openAdd = useCallback(() => {
    setAdding(true);
    setAddText('');
    onStartAdd?.();
  }, [onStartAdd]);

  const closeAdd = useCallback(() => {
    setAdding(false);
    setAddText('');
  }, []);

  const submitAdd = useCallback(() => {
    const text = addText.trim();
    if (!text) {
      closeAdd();
      return;
    }
    addManual.mutate(text);
    closeAdd();
  }, [addText, addManual, closeAdd]);

  const renderRow = (row: GroceryRow) => {
    const isOpen = expanded.has(row.id);
    const name = displayName(row.name);
    const canExpand = row.kind === 'recipe';
    const pending = row.id.startsWith('manual:pending-'); // optimistic row, not saved yet
    return (
      <View key={row.id} style={styles.rowWrap}>
        <View style={styles.row}>
          {/* Left part (checkbox + name) checks the item off. */}
          <TouchableOpacity
            style={styles.rowMain}
            onPress={() => toggleRow.mutate({ row, checked: !row.checked })}
            disabled={pending}
            activeOpacity={0.8}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: row.checked }}
            accessibilityLabel={row.qtyText ? `${name}, ${row.qtyText}` : name}
          >
            <View style={styles.checkbox}>
              <MaterialCommunityIcons
                name={row.checked ? 'circle' : 'circle-outline'}
                size={20}
                color={row.checked ? COLORS.textDark : COLORS.textMuted}
              />
            </View>
            <View style={styles.nameWrap}>
              <Text style={[styles.rowText, row.checked && styles.rowTextChecked]}>
                {name}
                {row.optional && <Text style={styles.optionalTag}>{'  '}optional</Text>}
              </Text>
            </View>
            {!canExpand && !!row.qtyText && (
              <Text style={[styles.qtyText, row.checked && styles.rowTextChecked]}>{row.qtyText}</Text>
            )}
          </TouchableOpacity>

          {canExpand ? (
            // Right part (quantity + chevron) shows where it's used.
            <TouchableOpacity
              style={styles.expandArea}
              onPress={() => toggleExpanded(row.id)}
              activeOpacity={0.6}
              accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }}
              accessibilityLabel={isOpen ? `Hide details for ${name}` : `Show details for ${name}`}
            >
              {!!row.qtyText && (
                <Text style={[styles.qtyText, row.checked && styles.rowTextChecked]} numberOfLines={1}>{row.qtyText}</Text>
              )}
              <View style={styles.chevron}>
                <MaterialCommunityIcons name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} color={COLORS.textMuted} />
              </View>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.trailingButton}
              onPress={() => deleteManual.mutate(row)}
              disabled={pending}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${name}`}
            >
              <MaterialCommunityIcons name="close" size={16} color={COLORS.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        {canExpand && isOpen && (
          <View style={styles.details}>
            <Text style={styles.sourceText}>
              From {[...new Set(row.sources.map((s) => `\u201C${s.recipeTitle}\u201D`))].join(', ')}
            </Text>
            {!!row.key && (
              <TouchableOpacity
                style={styles.detailAction}
                onPress={() => addToPantry.mutate({ key: row.key!, name: row.name })}
                accessibilityRole="button"
                accessibilityLabel={`Always have ${name}? Add to pantry. Moves it off the list.`}
              >
                <Text style={styles.detailActionText}>
                  Always have this ingredient? <Text style={styles.detailActionLink}>Add to pantry</Text>
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  };

  const renderBody = () => {
    if (list.isPending) {
      // `isPending` with no user means the query is disabled; nothing to show.
      return list.fetchStatus === 'fetching' ? (
        <ActivityIndicator style={styles.spinner} size="small" color={COLORS.textMuted} />
      ) : null;
    }
    if (list.isError && !data) {
      return (
        <View style={styles.message}>
          <Text style={styles.messageText}>Couldn&apos;t load your grocery list.</Text>
          <TouchableOpacity onPress={() => list.refetch()} style={styles.linkButton} accessibilityRole="button">
            <Text style={styles.linkText}>Try again</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (!data) return null;

    return (
      <>
        {rowCount === 0 && (
          <View style={styles.message}>
            <Text style={styles.messageText}>Your grocery list is empty.</Text>
            <Text style={styles.messageSubtext}>Add recipes to your menu, or add an item yourself.</Text>
          </View>
        )}

        {data.sections.map((section) => (
          <View key={section.aisle} style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{section.label}</Text>
            </View>
            {orderRows(section.items).map(renderRow)}
          </View>
        ))}

        {(data.hiddenPantryCount > 0 || hasChecked) && (
          <View style={styles.footer}>
            {data.hiddenPantryCount > 0 && (
              <TouchableOpacity
                onPress={onOpenPantry}
                style={styles.footerButton}
                accessibilityRole="button"
                accessibilityLabel={`${data.hiddenPantryCount} pantry items hidden. Open pantry.`}
              >
                <Text style={styles.footerText}>
                  {data.hiddenPantryCount} pantry {data.hiddenPantryCount === 1 ? 'item' : 'items'} hidden
                </Text>
              </TouchableOpacity>
            )}
            {hasChecked && (
              <TouchableOpacity
                onPress={() => clearChecked.mutate()}
                style={[styles.footerButton, styles.footerButtonRight]}
                accessibilityRole="button"
                accessibilityLabel="Uncheck all items"
              >
                <Text style={styles.footerText}>Uncheck all</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Groceries</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={openAdd}
            style={styles.headerIconButton}
            accessibilityRole="button"
            accessibilityLabel="Add grocery item"
          >
            <MaterialCommunityIcons name="plus" size={20} color={COLORS.textDark} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleShare}
            style={styles.headerIconButton}
            disabled={!data}
            accessibilityRole="button"
            accessibilityLabel="Share grocery list"
          >
            <MaterialCommunityIcons name="share" size={16} color={COLORS.textDark} />
          </TouchableOpacity>
        </View>
      </View>

      {notice && (
        <Text style={styles.notice} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      )}

      {adding && (
        <View style={styles.addRow}>
          <View style={styles.checkbox}>
            <MaterialCommunityIcons name="circle-outline" size={20} color={COLORS.textMuted} />
          </View>
          <TextInput
            style={styles.addInput}
            value={addText}
            onChangeText={setAddText}
            placeholder="Add an item"
            placeholderTextColor={COLORS.textMuted}
            returnKeyType="done"
            onSubmitEditing={submitAdd}
            autoFocus
            accessibilityLabel="New grocery item"
          />
          <TouchableOpacity onPress={submitAdd} style={styles.trailingButton} accessibilityRole="button" accessibilityLabel="Add item">
            <MaterialCommunityIcons name="check" size={22} color={COLORS.textMuted} />
          </TouchableOpacity>
          <TouchableOpacity onPress={closeAdd} style={styles.trailingButton} accessibilityRole="button" accessibilityLabel="Cancel adding item">
            <MaterialCommunityIcons name="close" size={22} color={COLORS.textMuted} />
          </TouchableOpacity>
        </View>
      )}

      {renderBody()}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: SPACING.lg,
  } as ViewStyle,
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.pageHorizontal,
    paddingTop: 20,
    marginBottom: SPACING.sm,
    backgroundColor: COLORS.background,
  } as ViewStyle,
  title: {
    fontFamily: FONT.family.graphikMedium,
    fontSize: 28,
    fontWeight: '600',
    lineHeight: 32,
    color: COLORS.textDark,
  } as TextStyle,
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: -12, // let the 44pt targets overhang so icons align with the page edge
  } as ViewStyle,
  headerIconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  notice: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.error,
    width: '90%',
    marginLeft: '5%',
    marginBottom: SPACING.sm,
  } as TextStyle,
  section: {
    backgroundColor: 'transparent',
    borderRadius: RADIUS.sm,
    paddingVertical: SPACING.sm,
    marginBottom: SPACING.lg,
    ...SHADOWS.small,
  } as ViewStyle,
  sectionHeader: {
    width: '90%',
    marginLeft: '5%',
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
  rowWrap: {
    width: '90%',
    marginLeft: '5%',
  } as ViewStyle,
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
  } as ViewStyle,
  rowMain: {
    flex: 55,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.sm,
    minHeight: 44,
  } as ViewStyle,
  checkbox: {
    marginRight: SPACING.sm,
  } as ViewStyle,
  nameWrap: {
    flex: 1,
    marginRight: SPACING.sm,
  } as ViewStyle,
  rowText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    lineHeight: 19,
  } as TextStyle,
  rowTextChecked: {
    textDecorationLine: 'line-through',
    color: COLORS.darkGray,
  } as TextStyle,
  optionalTag: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.textMuted,
    textDecorationLine: 'none',
  } as TextStyle,
  qtyText: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.darkGray,
    lineHeight: 19,
    textAlign: 'right',
    flexShrink: 0,
  } as TextStyle,
  expandArea: {
    flex: 45, // with rowMain's flex: 55 → roughly left/right halves
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    alignSelf: 'stretch',
    minHeight: 44,
  } as ViewStyle,
  chevron: {
    width: 28,
    alignItems: 'flex-end',
    justifyContent: 'center',
  } as ViewStyle,
  trailingButton: {
    width: 44,
    height: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  } as ViewStyle,
  details: {
    paddingLeft: 28, // align with the name, past the checkbox
    paddingBottom: SPACING.sm,
  } as ViewStyle,
  sourceText: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.textMuted,
    lineHeight: 18,
    marginBottom: SPACING.xxs,
  } as TextStyle,
  detailAction: {
    alignSelf: 'flex-start',
    minHeight: 36,
    justifyContent: 'center',
  } as ViewStyle,
  detailActionText: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.textMuted,
  } as TextStyle,
  detailActionLink: {
    color: COLORS.textDark,
    textDecorationLine: 'underline',
  } as TextStyle,
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '90%',
    marginLeft: '5%',
    minHeight: 44,
    marginBottom: SPACING.sm,
  } as ViewStyle,
  addInput: {
    flex: 1,
    fontFamily: FONT.family.body,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    paddingVertical: SPACING.sm,
    paddingHorizontal: 0,
  } as TextStyle,
  spinner: {
    marginVertical: SPACING.lg,
  } as ViewStyle,
  message: {
    width: '90%',
    marginLeft: '5%',
    paddingBottom: SPACING.lg,
  } as ViewStyle,
  messageText: {
    ...bodyText,
    fontSize: FONT.size.body,
    lineHeight: 22,
    color: COLORS.textDark,
  } as TextStyle,
  messageSubtext: {
    ...bodyText,
    fontSize: FONT.size.body,
    lineHeight: 22,
    color: COLORS.textMuted,
    marginTop: SPACING.xs,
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
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '90%',
    marginLeft: '5%',
  } as ViewStyle,
  footerButton: {
    minHeight: 44,
    justifyContent: 'center',
  } as ViewStyle,
  footerButtonRight: {
    marginLeft: 'auto',
  } as ViewStyle,
  footerText: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.textMuted,
  } as TextStyle,
});
