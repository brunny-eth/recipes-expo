import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TouchableHighlight,
  ActivityIndicator,
  ScrollView,
  ViewStyle,
  TextStyle,
  ImageStyle,
  KeyboardAvoidingView,
  Platform,
  LayoutAnimation,
} from 'react-native';
import { COLORS, SPACING, RADIUS, BORDER_WIDTH } from '@/constants/theme';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  screenTitleText,
  bodyStrongText,
  bodyText,
  sectionHeaderText,
  FONT,
  captionText,
  metaText,
} from '@/constants/typography';
import { SHADOWS } from '@/constants/theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/context/AuthContext';
import { useErrorModal } from '@/context/ErrorModalContext';
import { useSuccessModal } from '@/context/SuccessModalContext';
import { useHandleError } from '@/hooks/useHandleError';
import { useAnalytics } from '@/utils/analytics';
import { useRenderCounter } from '@/hooks/useRenderCounter';
import { logger } from '@/utils/logger';
import ScreenHeader from '@/components/ScreenHeader';
import { CombinedParsedRecipe as ParsedRecipe } from '@/common/types';
import { parseServingsValue } from '@/utils/recipeUtils';
import { useCooking } from '@/context/CookingContext';
import PantryModal from '@/components/PantryModal';
import GroceryListSection from '@/components/GroceryListSection';
import { invalidateGrocery, useGroceryList, usePantryInit } from '@/hooks/useGrocery';
import { countRows } from '@/lib/grocery';
import FolderPickerModal from '@/components/FolderPickerModal';
import { useQueryClient } from '@tanstack/react-query';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import * as Haptics from 'expo-haptics';
import { api } from '@/lib/api';
import { commitRecipeEdit } from '@/lib/recipeCommit';
import { MiseRecipe, cookSessionOutOfDate } from '@/lib/mise';
import { invalidateMise, miseKey, useMiseRecipes, useRefetchOnFocus } from '@/hooks/useSaved';



export default function MiseScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();
  useRenderCounter('MiseScreen', { hasSession: !!session });
  const { showError } = useErrorModal();
  const { showSuccess } = useSuccessModal();
  const handleError = useHandleError();
  const { track } = useAnalytics();
  const { hasResumableSession, state: cookingState, invalidateSession, initializeSessions, selectMiseRecipe } = useCooking();
  const [pantryVisible, setPantryVisible] = useState(false);

  // Folder picker modal state
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [selectedRecipeForFolder, setSelectedRecipeForFolder] = useState<MiseRecipe | null>(null);



  // Prep ScrollView ref + Groceries offset, for scrolling the add-item input into view
  const scrollRef = useRef<ScrollView>(null);
  const groceriesY = useRef(0);

  // One-time move of on-device pantry/manual items to the server
  usePantryInit();

  // Keep screen awake when grocery list has items to prevent battery drain
  const { data: groceryData } = useGroceryList();
  const hasGroceryRows = countRows(groceryData) > 0;
  useEffect(() => {
    if (hasGroceryRows) {
      const { activateKeepAwakeAsync, deactivateKeepAwake } = require('expo-keep-awake');
      activateKeepAwakeAsync();
      return () => deactivateKeepAwake();
    }
  }, [hasGroceryRows]);

  const userId = session?.user?.id ?? null;
  const qc = useQueryClient();
  const miseQuery = useMiseRecipes();
  const miseRecipes = miseQuery.data ?? [];
  const isLoading = miseQuery.isPending && !!userId;
  const error = miseQuery.isError && !miseQuery.data ? "We couldn't load your Prep list. Please try again." : null;
  // Recipes may have been added or edited on other screens.
  useRefetchOnFocus(miseQuery);

  // A cook session that no longer matches the Prep list (recipes added, removed or edited) starts over.
  const cookingStateRef = useRef(cookingState);
  cookingStateRef.current = cookingState;
  useEffect(() => {
    if (!miseQuery.data) return;
    const active = cookingStateRef.current.activeRecipes;
    if (cookSessionOutOfDate(active, miseQuery.data)) {
      logger.info('Mise cooking session invalidated', { scope: 'mise', user_id: userId });
      invalidateSession();
    }
  }, [miseQuery.data, invalidateSession, userId]);

  // The grocery query fetches on mount; refresh it on later visits.
  const focusedOnceRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnceRef.current) invalidateGrocery(userId);
      focusedOnceRef.current = true;
    }, [userId]),
  );

  // Remove a recipe from Prep: disappears right away, comes back if the server says no.
  const handleDeleteRecipe = useCallback(async (recipeId: string) => {
    if (!userId) return;
    const key = miseKey(userId);
    const previous = qc.getQueryData<MiseRecipe[]>(key);
    qc.setQueryData<MiseRecipe[]>(key, (old) => old?.filter((r) => r.id !== recipeId));
    try {
      await api(`/api/mise/recipes/${recipeId}?userId=${encodeURIComponent(userId)}`, { method: 'DELETE' });
      logger.info('Mise recipe deleted', { scope: 'mise', recipe_id: recipeId, user_id: userId });
    } catch (err) {
      if (previous) qc.setQueryData(key, previous);
      logger.error('Mise recipe deletion error', {
        scope: 'mise',
        recipe_id: recipeId,
        error: err instanceof Error ? err.message : String(err),
        user_id: userId,
      });
      handleError('Error', err);
    } finally {
      invalidateMise(userId);
    }
  }, [userId, qc, handleError]);

  // Pantry modal (same button location as the old household-staples modal)
  const handleOpenPantry = useCallback(() => setPantryVisible(true), []);
  const handleClosePantry = useCallback(() => setPantryVisible(false), []);

  // Bring the add-item input above the keyboard
  const handleStartGroceryAdd = useCallback(() => {
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(0, groceriesY.current - SPACING.sm), animated: true });
    }, 50);
  }, []);

  const renderContent = () => {
    if (isLoading) {
      return (
        <ActivityIndicator
          style={styles.centered}
          size="large"
          color="black"
        />
      );
    }

    if (!session) {
      return (
        <View style={styles.premiumFeatureContainer}>
          <Text style={styles.premiumFeatureTitle}>
            Log In Required
          </Text>
          <Text style={styles.premiumFeatureDescription}>
            Log in to access your prep station and shopping lists.
          </Text>
          <TouchableOpacity
            style={styles.premiumFeatureButton}
            onPress={() => router.push('/login')}
          >
            <Text style={styles.premiumFeatureButtonText}>
              Log In or Sign Up
            </Text>
          </TouchableOpacity>
        </View>
      );
    }


    if (error) {
      return (
        <View style={styles.emptyContainer}>
          <MaterialCommunityIcons
            name="alert-circle-outline"
            size={48}
            color={COLORS.lightGray}
          />
          <Text style={styles.emptyText}>Couldn&apos;t load mise recipes</Text>
          <Text style={styles.emptySubtext}>{error}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => miseQuery.refetch()}
          >
            <Text style={styles.retryButtonText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      );
    }

    // Show premium content if user is premium
    return (
      <ScrollView ref={scrollRef} style={styles.combinedContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* Action Buttons */}
        <TouchableOpacity
          style={styles.miseToolbarButton}
          onPress={handleCookMyRecipes}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.miseToolbarButtonText}>Cook Recipes</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.miseToolbarButtonSecond}
          onPress={handleOpenPantry}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.miseToolbarButtonText}>Edit Pantry</Text>
        </TouchableOpacity>

        {/* Menu Section */}
        <View style={styles.menuSectionContainer}>
          <View style={styles.sectionHeaderWithControls}>
            <Text style={styles.sectionTitle}>Menu</Text>
          </View>
          <View style={styles.sectionDivider} />
          {miseRecipes.length === 0 ? (
            <View style={styles.emptySection}>
              <Text style={styles.emptySectionText}>No recipes in your menu.</Text>
              <Text style={styles.emptySectionSubtext}>
                Add recipes to build a grocery list and start cooking.
              </Text>
              <TouchableOpacity
                onPress={() => router.push('/tabs/library')}
              >
                <Text style={styles.emptyActionText}>Go to my recipe library.</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => router.push('/tabs/import')}
              >
                <Text style={styles.emptyActionText}>Import a recipe.</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.recipeListContainer}>
              {miseRecipes.map((item, index) => (
                <View key={item.id}>
                  {renderRecipeItem({ item, index })}
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Groceries Section */}
        <View onLayout={(e) => { groceriesY.current = e.nativeEvent.layout.y; }}>
          <GroceryListSection onOpenPantry={handleOpenPantry} onStartAdd={handleStartGroceryAdd} />
        </View>
      </ScrollView>
    );
  };

  // Handle long press on recipe to show save to folder modal
  const handleRecipeLongPress = useCallback((recipe: MiseRecipe) => {
    setSelectedRecipeForFolder(recipe);
    setShowFolderPicker(true);
  }, []);

  // Handle folder selection for saving recipe
  const handleFolderPickerSelect = useCallback(async (folderId: number) => {
    if (!selectedRecipeForFolder || !session?.user) {
      setShowFolderPicker(false);
      return;
    }

    try {
      // The server saves this Prep version into the folder: as-is when nothing was changed,
      // otherwise as the user's copy (updated in place on later saves, never duplicated).
      const result = await commitRecipeEdit(
        { source: { kind: 'mise', id: selectedRecipeForFolder.id }, folderId },
        session.user.id,
      );
      if (result.needsFolder) throw new Error('Choose a folder to save this recipe.');
      track('recipe_saved', { recipe_id: String(result.recipeId), from_mise: true });

      // Close modal and reset state
      setShowFolderPicker(false);
      setSelectedRecipeForFolder(null);

      // Show success feedback
      const recipeTitle = selectedRecipeForFolder.title_override || selectedRecipeForFolder.prepared_recipe_data.title;
      showSuccess('Recipe Saved!', `${recipeTitle} has been saved to your folder.`);
      console.log('[MiseScreen] ✅ Recipe saved to folder successfully');
      
    } catch (error) {
      console.error('[MiseScreen] Error saving recipe to folder:', error);
      handleError('Save Error', error);
      setShowFolderPicker(false);
      setSelectedRecipeForFolder(null);
    }
  }, [selectedRecipeForFolder, session, track, handleError, showSuccess]);

  // Render recipe item
  const renderRecipeItem = useCallback(({ item, index }: { item: MiseRecipe; index: number }) => {
    const displayTitle = item.title_override || item.prepared_recipe_data.title;

    const handleRecipePress = () => {
      router.push({
        pathname: '/recipe/summary',
        params: {
          recipeId: item.prepared_recipe_data.id?.toString(),
          // The prepared version holds this item's title, steps and changes; summary pairs it
          // with the canonical recipe (fetched by recipeId) to show the modified recipe.
          recipeData: JSON.stringify(item.prepared_recipe_data),
          entryPoint: 'mise',
          miseRecipeId: item.id,
          appliedChanges: item.applied_changes ? JSON.stringify(item.applied_changes) : undefined,
          titleOverride: item.title_override,
          originalRecipeData: item.original_recipe_data ? JSON.stringify(item.original_recipe_data) : undefined,
        },
      });
    };

    return (
      // Swipe left to remove: past the threshold it removes on release (the × still works too)
      <ReanimatedSwipeable
        friction={1.5}
        rightThreshold={90}
        dragOffsetFromRightEdge={12}
        childrenContainerStyle={{ backgroundColor: COLORS.background }}
        renderRightActions={() => (
          <View style={styles.swipeRemoveAction} accessibilityElementsHidden>
            <Text style={styles.swipeRemoveText}>Remove</Text>
          </View>
        )}
        onSwipeableWillOpen={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          LayoutAnimation.configureNext(LayoutAnimation.create(200, 'easeInEaseOut', 'opacity'));
          handleDeleteRecipe(item.id);
        }}
      >
      <TouchableOpacity
        style={[
          styles.card,
          styles.cardWithMinHeight,
          index === 0 && { marginTop: 0 }, // Add top margin to first recipe
          index === 0 && { borderTopWidth: 1, borderTopColor: '#000000' } // Add top border to first recipe
        ]}
        onPress={handleRecipePress}
        onLongPress={() => handleRecipeLongPress(item)}
        activeOpacity={0.7}
        delayLongPress={500}
      >
        <View style={styles.cardContent}>
          <View style={styles.cardTextContainer}>
            <Text style={styles.cardTitle} numberOfLines={2} ellipsizeMode="tail">
              {displayTitle}
            </Text>
            {(() => {
              const servingsCount = parseServingsValue(item.prepared_recipe_data.recipeYield);
              return servingsCount ? (
                <Text style={styles.servingsText}>For {servingsCount}</Text>
              ) : null;
            })()}
          </View>
        </View>

        {/* Delete icon */}
        <TouchableOpacity
          style={styles.trashIcon}
          onPress={(e) => {
            e.stopPropagation();
            handleDeleteRecipe(item.id);
          }}
          activeOpacity={0.7}
        >
          <Text style={styles.deleteIcon}>×</Text>
        </TouchableOpacity>
      </TouchableOpacity>
      </ReanimatedSwipeable>
    );
  }, [handleDeleteRecipe, router, handleRecipeLongPress]);

  // Handle cooking session start
  const handleCookMyRecipes = useCallback(() => {
    if (miseRecipes.length === 0) {
      return; // No recipes to cook
    }

    console.log('[MiseScreen] Starting cooking session with recipes:', miseRecipes.map(r => ({ 
      id: r.id, 
      title: r.title_override || r.prepared_recipe_data?.title || 'Untitled Recipe' 
    })));

    // 1) Seed cooking context with the selected mise items
    // The initializeSessions method will convert mise recipes to proper recipe objects
    console.log('[CTX] initializeSessions with miseRecipes:', miseRecipes.map(r => ({ id: r.id, title: r.title_override || r.prepared_recipe_data?.title })));
    initializeSessions(miseRecipes);

    // 2) Navigate to cook screen (no params needed - context will bootstrap)
    router.push('/mise/cook');
  }, [miseRecipes, initializeSessions, router]);

  return (
    <KeyboardAvoidingView 
      style={[styles.container, { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
    >
        <ScreenHeader title="PREP & COOK" showBack={false} backgroundColor="#DEF6FF" />
      






      {renderContent()}


      


      {/* Pantry (items always left off the grocery list) */}
      <PantryModal visible={pantryVisible} onClose={handleClosePantry} />

      {/* Folder Picker Modal for saving recipes */}
      <FolderPickerModal
        visible={showFolderPicker}
        onClose={() => {
          setShowFolderPicker(false);
          setSelectedRecipeForFolder(null);
        }}
        onSelectFolder={handleFolderPickerSelect}
        isLoading={false}
      />

    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  } as ViewStyle,
  // Toolbar styles to match folder-detail.tsx
  toolbarContainer: {
    flexDirection: 'row',
    height: 64,
    borderTopWidth: 1,
    borderTopColor: '#D9D5CC',
    borderBottomWidth: 1,
    borderBottomColor: '#D9D5CC',
    backgroundColor: 'transparent',
  },
  toolbarButton: {
    flex: 1,
    height: '100%',
    borderBottomWidth: 1,
    borderBottomColor: '#D9D5CC',
    backgroundColor: 'transparent',
  },
  toolbarButtonActive: {
    backgroundColor: '#EEF6FF',
  },
  toolbarButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    paddingHorizontal: 18,
  },
  toolbarButtonText: {
    fontFamily: 'Inter',
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 22,
    textTransform: 'uppercase' as const,
    color: COLORS.textDark,
  },
  toolbarButtonTextActive: {
    color: COLORS.primary,
  },
  toolbarDivider: {
    width: 1,
    height: '100%',
    backgroundColor: '#D9D5CC',
  },
  // Combined content styles
  combinedContent: {
    flex: 1,
    paddingTop: SPACING.md, // Match library.tsx savedContent paddingTop (16px)
  },
  sectionContainer: {
    marginBottom: SPACING.lg,
  },
  menuSectionContainer: {
    marginBottom: SPACING.lg,
    paddingBottom: 18, // Add extra 10px padding under Menu section
  },
  sectionDivider: {
    width: '90%',
    alignSelf: 'flex-start',
    marginLeft: '5%',
    borderBottomWidth: 1,
    borderBottomColor: 'transparent', // Make border invisible but keep spacing
    marginBottom: 18,
  },
  sectionTitle: {
    fontFamily: FONT.family.graphikMedium,
    fontSize: 28,
    fontWeight: '600',
    lineHeight: 32,
    color: COLORS.textDark,
  },
  sectionHeaderWithControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.pageHorizontal,
    paddingTop: 20,
    paddingBottom: 0,
    backgroundColor: COLORS.background,
  },
  inlineControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
  },
  inlineControlText: {
    fontFamily: 'Inter',
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.primary,
    textTransform: 'uppercase' as const,
  },
  emptySection: {
    alignItems: 'flex-start',
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xl,
    paddingHorizontal: SPACING.pageHorizontal,
  },
  emptySectionText: {
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 22,
    color: COLORS.textDark,
    marginTop: SPACING.md,
    textAlign: 'left',
  },
  emptySectionSubtext: {
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 22,
    color: COLORS.textDark,
    textAlign: 'left',
    marginTop: SPACING.xs,
  },
  emptyActionText: {
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 22,
    color: COLORS.textDark,
    marginTop: SPACING.sm,
    textDecorationLine: 'underline',
  },
  // Toolbar styles matching library.tsx exactly
  miseToolbarButton: {
    height: 32, // Match library.tsx searchToolbar height
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    backgroundColor: 'transparent',
  },
  miseToolbarButtonSecond: {
    height: 40, // Match library.tsx addFolderRow height
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    marginTop: SPACING.md, // Match library.tsx addFolderRow marginTop (16px)
    marginBottom: SPACING.xxxl, // Match library.tsx addFolderRow marginBottom
    backgroundColor: 'transparent',
  },
  miseToolbarButtonText: {
    fontFamily: 'Inter',
    fontSize: 20,
    fontWeight: '400', // Non-bold variant to match library.tsx
    lineHeight: 26, // Match library.tsx headerText lineHeight
    color: COLORS.textDark,
    flex: 1,
    textAlign: 'left', // Ensure left alignment
    textAlignVertical: 'center',
    paddingVertical: 2, // Match library.tsx headerText paddingVertical
  },
  recipeListContainer: {
    // No horizontal padding to keep cards full width
  },

  listContent: {
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.pageHorizontal,
  } as ViewStyle,
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  } as ViewStyle,
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
    paddingBottom: SPACING.xxl,
  } as ViewStyle,
  heroSection: {
    alignItems: 'center',
    marginBottom: SPACING.xxl,
  } as ViewStyle,
  heroTitle: {
    ...bodyStrongText,
    fontSize: FONT.size.screenTitle,
    color: COLORS.textDark,
    marginTop: SPACING.xl,
    marginBottom: SPACING.md,
    textAlign: 'center',
  } as TextStyle,
  heroSubtitle: {
    ...bodyText,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 24,
    fontSize: FONT.size.body,
    maxWidth: 320,
  } as TextStyle,

  ctaSection: {
    width: '100%',
    alignItems: 'center',
    gap: SPACING.sm,
  } as ViewStyle,
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.primary,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.pageHorizontal,
    borderRadius: RADIUS.sm,
    width: '100%',
    maxWidth: 280,
  } as ViewStyle,
  primaryButtonText: {
    ...bodyStrongText,
    color: COLORS.white,
  } as TextStyle,
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.sm,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: COLORS.primary,
    width: '100%',
    maxWidth: 280,
  } as ViewStyle,
  secondaryButtonText: {
    ...bodyStrongText,
    color: COLORS.primary,
  } as TextStyle,

  emptyText: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
    textAlign: 'center',
  } as TextStyle,
  emptySubtext: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    textAlign: 'center',
    marginTop: SPACING.xs,
  } as TextStyle,
  retryButton: {
    marginTop: 72,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: '#000000',
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: RADIUS.sm,
  } as ViewStyle,
  retryButtonText: {
    ...bodyStrongText,
    color: '#000000',
  } as TextStyle,


  // New card styles to match saved.tsx
  card: {
    backgroundColor: 'transparent',
    borderBottomWidth: 1,
    borderBottomColor: '#000000',
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    position: 'relative',
  } as ViewStyle,
  cardContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end', // Right-align content like chevrons
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 0, // Remove padding to push content to right edge
  } as ViewStyle,
  trashIcon: {
    position: 'absolute',
    top: 4, // Align with top of card content
    right: 0, // Push to right edge
    padding: 0, // No padding around the X
  } as ViewStyle,
  deleteIcon: {
    ...bodyStrongText,
    color: COLORS.textMuted,
    fontSize: FONT.size.lg,
    textAlign: 'center',
  } as TextStyle,
  swipeRemoveAction: {
    backgroundColor: COLORS.error,
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingHorizontal: SPACING.lg,
    width: '100%',
  } as ViewStyle,
  swipeRemoveText: {
    color: '#FFFFFF',
    fontFamily: 'Inter',
    fontSize: 15,
    fontWeight: '700',
  } as TextStyle,
  cardWithMinHeight: {
    minHeight: 64, // Allow dynamic height for multi-line titles but maintain minimum
  } as ViewStyle,
  cardImage: {
    width: SPACING.xxl + 8,
    height: SPACING.xxl + 8,
    borderRadius: 6,
    marginRight: SPACING.md,
  },
  cardTextContainer: {
    flex: 1,
    paddingVertical: SPACING.sm, // Add vertical padding to match the fixed height spacing
    paddingRight: SPACING.lg, // Add right padding to prevent overlap with X button
    justifyContent: 'center', // Center content vertically
  } as ViewStyle,
  cardTitle: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    lineHeight: 19,
  } as TextStyle,
  servingsText: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.textMuted,
    fontWeight: '400',
    marginTop: SPACING.xs,
    textAlign: 'left',
  } as TextStyle,




  cookingSessionButton: {
    height: 64,
    borderBottomWidth: 1,
    borderBottomColor: '#D9D5CC',
    backgroundColor: COLORS.primary,
  },
  cookingSessionButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    paddingHorizontal: 18,
  },
  cookingSessionButtonText: {
    fontFamily: 'Inter',
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 22,
    textTransform: 'uppercase' as const,
    color: COLORS.white,
    flex: 1,
  },

  
  
  



  // Paywall styles
  paywallSection: {
    alignItems: 'center',
    paddingVertical: SPACING.xl,
    paddingHorizontal: SPACING.lg,
  } as ViewStyle,
  paywallIconContainer: {
    marginBottom: SPACING.md,
  } as ViewStyle,
  paywallTitle: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    marginBottom: SPACING.sm,
    textAlign: 'center',
  } as TextStyle,
  paywallDescription: {
    ...bodyText,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: SPACING.lg,
  } as TextStyle,
  paywallButton: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: COLORS.textDark,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.sm,
  } as ViewStyle,
  paywallButtonText: {
    ...bodyStrongText,
    color: COLORS.textDark,
    textAlign: 'center',
  } as TextStyle,

  premiumFeatureContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
  } as ViewStyle,
  premiumFeatureTitle: {
    ...bodyStrongText,
    fontSize: FONT.size.lg,
    color: COLORS.textDark,
    textAlign: 'center',
    marginBottom: SPACING.md,
  } as TextStyle,
  premiumFeatureDescription: {
    ...bodyText,
    color: COLORS.textSubtle,
    textAlign: 'center',
    marginBottom: SPACING.xl,
    lineHeight: 22,
  } as TextStyle,
  premiumFeatureButton: {
    backgroundColor: COLORS.primary,
    borderWidth: 1,
    borderColor: COLORS.textDark,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.sm,
  } as ViewStyle,
  premiumFeatureButtonText: {
    ...bodyStrongText,
    color: COLORS.textDark,
    textAlign: 'center',
  } as TextStyle,

}); 