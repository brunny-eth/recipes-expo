import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl } from 'react-native';
import { PanGestureHandler } from 'react-native-gesture-handler';
import { State } from 'react-native-gesture-handler';
import FastImage from '@d11/react-native-fast-image';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { bodyStrongText, bodyText, screenTitleText, FONT, metaText } from '@/constants/typography';
import { CombinedParsedRecipe as ParsedRecipe } from '@/common/types';
import { useAnalytics } from '@/utils/analytics';
import { api, isApiError } from '@/lib/api';
import { normalizeAppError } from '@/utils/normalizeAppError';
import * as Haptics from 'expo-haptics';
import ActionMenu from '@/components/ActionMenu';
import FolderPickerModal from '@/components/FolderPickerModal';
import { useAuth } from '@/context/AuthContext';
import { useSuccessModal } from '@/context/SuccessModalContext';
import { useHandleError } from '@/hooks/useHandleError';
import { invalidateMise, invalidateSaved } from '@/hooks/useSaved';
import { saveRecipe } from '@/lib/savedRecipes';

// Server returns an array of recipe_data objects with `id` merged in.
const exploreRecipesSchema = {
  parse(input: unknown): ParsedRecipe[] {
    if (input == null) return [];
    if (!Array.isArray(input)) throw new Error('Expected an array of recipes');
    return input as ParsedRecipe[];
  },
};

export default function ExploreScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { track } = useAnalytics();
  const [recipes, setRecipes] = useState<ParsedRecipe[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [imageErrors, setImageErrors] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);

  const handleImageError = useCallback((recipeId: number) => {
    setImageErrors(prev => ({ ...prev, [String(recipeId)]: true }));
  }, []);

  const loadCached = useCallback(async () => {
    try {
      const [lastFetchedStr, cachedRecipesStr] = await Promise.all([
        AsyncStorage.getItem('libraryExploreLastFetched'),
        AsyncStorage.getItem('libraryExploreRecipes'),
      ]);
      if (!lastFetchedStr || !cachedRecipesStr) return { recipes: null, shouldFetch: true } as const;
      const lastFetched = parseInt(lastFetchedStr, 10);
      const sixHours = 6 * 60 * 60 * 1000;
      if (Date.now() - lastFetched >= sixHours) return { recipes: null, shouldFetch: true } as const;
      const parsed = JSON.parse(cachedRecipesStr) as ParsedRecipe[];
      if (!parsed || parsed.length === 0) return { recipes: null, shouldFetch: true } as const;
      return { recipes: parsed, shouldFetch: false } as const;
    } catch {
      return { recipes: null, shouldFetch: true } as const;
    }
  }, []);

  const fetchFromAPI = useCallback(async (isRefresh: boolean = false) => {
    if (!isRefresh) setIsLoading(true);
    setError(null);
    try {
      const data = await api('/api/recipes/explore-random', { schema: exploreRecipesSchema });
      setRecipes(data);
      await Promise.all([
        AsyncStorage.setItem('libraryExploreLastFetched', Date.now().toString()),
        AsyncStorage.setItem('libraryExploreRecipes', JSON.stringify(data)),
      ]);
    } catch (err) {
      if (isApiError(err)) setError(normalizeAppError(err).message);
      else setError(err instanceof Error ? err.message : 'Failed to load explore recipes');
    } finally {
      if (!isRefresh) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const cached = await loadCached();
      if (cached.recipes && !cached.shouldFetch) {
        setRecipes(cached.recipes);
        setIsLoading(false);
      } else {
        fetchFromAPI(false);
      }
    })();
  }, [loadCached, fetchFromAPI]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchFromAPI(true);
    await new Promise(r => setTimeout(r, 300));
    setRefreshing(false);
  }, [fetchFromAPI]);

  const navigateToRecipe = useCallback(async (recipe: ParsedRecipe) => {
    try { await track('input_mode_selected', { input_type: 'explore' }); } catch {}
    router.push({ pathname: '/recipe/summary', params: { recipeId: recipe.id?.toString(), entryPoint: 'library' } });
  }, [router, track]);

  // Long-press a recipe: add it to Prep or save it to a folder without opening it
  const { session } = useAuth();
  const userId = session?.user?.id ?? null;
  const { showSuccess } = useSuccessModal();
  const handleError = useHandleError();
  const [menuRecipe, setMenuRecipe] = useState<ParsedRecipe | null>(null);
  const [folderPickRecipe, setFolderPickRecipe] = useState<ParsedRecipe | null>(null);
  const [isSavingToFolder, setIsSavingToFolder] = useState(false);

  const handleLongPress = useCallback((recipe: ParsedRecipe) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setMenuRecipe(recipe);
  }, []);

  const handleMenuAddToPrep = useCallback(async () => {
    const recipe = menuRecipe;
    if (!recipe?.id) return;
    if (!userId) return router.push('/login');
    try {
      await api('/api/mise/save-recipe', {
        method: 'POST',
        body: {
          userId,
          originalRecipeId: recipe.id,
          preparedRecipeData: recipe,
          appliedChanges: {},
          finalYield: recipe.recipeYield ?? null,
          titleOverride: null,
        },
      });
      showSuccess('Added to Prep', `${recipe.title} is ready to cook.`, 1800);
    } catch (err) {
      if (!(isApiError(err) && err.status === 409)) {
        handleError('Could not add to Prep', err);
        return;
      }
      showSuccess('Already in Prep', 'This recipe was already added here.', 2500, 'info');
    } finally {
      invalidateMise(userId);
    }
    router.push('/tabs/mise');
  }, [menuRecipe, userId, router, showSuccess, handleError]);

  const handleMenuSaveToFolder = useCallback(() => {
    if (!menuRecipe) return;
    if (!userId) return router.push('/login');
    const recipe = menuRecipe;
    // Let the menu fade out before the folder picker opens
    setTimeout(() => setFolderPickRecipe(recipe), 250);
  }, [menuRecipe, userId, router]);

  const handleFolderSelected = useCallback(async (folderId: number) => {
    const recipe = folderPickRecipe;
    if (!recipe?.id) return;
    setIsSavingToFolder(true);
    try {
      const result = await saveRecipe(recipe.id, folderId);
      if (!result.success && !result.alreadySaved) throw new Error("We couldn't save this recipe. Please try again.");
      invalidateSaved(userId);
      try { await track('recipe_saved', { recipe_id: String(recipe.id) }); } catch {}
      setFolderPickRecipe(null);
      // Go to the folder it was saved in
      router.push({ pathname: '/saved/folder-detail' as any, params: { folderId: String(folderId) } });
    } catch (err) {
      handleError('Save Failed', err);
    } finally {
      setIsSavingToFolder(false);
    }
  }, [folderPickRecipe, userId, router, track, handleError]);

  const handleSwipe = useCallback((event: any) => {
    const { translationX, state } = event.nativeEvent;
    if (state === State.END && translationX < -50) { // Swipe left threshold
      console.log('Swipe left detected, navigating back');
      router.back();
    }
  }, [router]);

  const renderItem = useCallback(({ item }: { item: ParsedRecipe }) => {
    const imageUrl = item.image || item.thumbnailUrl;
    const hasImageError = imageErrors[String(item.id)];
    return (
      <TouchableOpacity
        style={styles.exploreCard}
        onPress={() => navigateToRecipe(item)}
        onLongPress={() => handleLongPress(item)}
        delayLongPress={350}
      >
        <View style={styles.imageContainer}>
          {imageUrl && !hasImageError ? (
            <FastImage source={{ uri: imageUrl }} style={styles.exploreCardImage} onError={() => handleImageError(item.id || 0)} />
          ) : null}
        </View>
        <View style={styles.titleContainer}>
          <Text style={styles.exploreCardTitle} numberOfLines={3}>{item.title}</Text>
        </View>
      </TouchableOpacity>
    );
  }, [navigateToRecipe, handleLongPress, handleImageError, imageErrors]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <PanGestureHandler
        onGestureEvent={handleSwipe}
        activeOffsetX={[-10, 10]} // Only trigger for horizontal swipes
        failOffsetY={[-5, 5]} // Don't fail on slight vertical movement
      >
        <View style={{ flex: 1 }}>
          <View style={styles.customHeader}>
          <Text style={styles.customHeaderTitle}>DISCOVER</Text>
        </View>
        
        <View style={styles.sectionsContainer}>
          {/* Subheading matching import.tsx structure */}
          <View style={styles.pageHeaderContainer}>
            <Text style={styles.pageHeader}>Browse our curated collection of recipes and find your next favorite dish to customize.</Text>
          </View>
          
          {isLoading ? (
            <ActivityIndicator style={styles.centered} size="large" color="#000000" />
          ) : error ? (
            <View style={styles.errorContainer}>
              <Text style={styles.errorText}>{error}</Text>
              <TouchableOpacity style={styles.retryButton} onPress={() => fetchFromAPI(false)}>
                <Text style={styles.retryButtonText}>Try Again</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={recipes}
              renderItem={renderItem}
              keyExtractor={(item) => String(item.id)}
              contentContainerStyle={styles.listContent}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={["#000000"]} tintColor="#000000" />}
              initialNumToRender={10}
              windowSize={21}
              maxToRenderPerBatch={10}
              updateCellsBatchingPeriod={50}
              removeClippedSubviews
            />
          )}
        </View>
        </View>
      </PanGestureHandler>
      <ActionMenu
        visible={!!menuRecipe}
        title={menuRecipe?.title ?? undefined}
        onClose={() => setMenuRecipe(null)}
        actions={[
          { label: 'Add to Prep & Cook', onPress: handleMenuAddToPrep },
          { label: 'Save to folder', onPress: handleMenuSaveToFolder },
        ]}
      />
      <FolderPickerModal
        visible={!!folderPickRecipe}
        onClose={() => setFolderPickRecipe(null)}
        onSelectFolder={handleFolderSelected}
        isLoading={isSavingToFolder}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.pageHorizontal,
  },
  listContent: {
    paddingTop: 0, // Reduced since we now have subheading spacing
    paddingHorizontal: SPACING.pageHorizontal,
    paddingBottom: 225, // Add bottom padding to prevent tab bar overlap
  },
  errorContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: SPACING.pageHorizontal },
  errorText: { ...bodyText, color: COLORS.error, textAlign: 'center', marginBottom: SPACING.lg },
  retryButton: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#000000', paddingVertical: 12, paddingHorizontal: 24, borderRadius: RADIUS.sm },
  retryButtonText: { ...bodyStrongText, color: '#000000' },
  exploreCard: { flexDirection: 'row', backgroundColor: 'transparent', marginBottom: SPACING.md, height: 120, overflow: 'hidden' },
  imageContainer: { width: '50%', height: '100%', overflow: 'hidden' }, // Increased from 40% to 50%
  exploreCardImage: { width: '100%', height: '100%', borderRadius: 8 }, // Added border radius for rectangular look
  titleContainer: { width: '50%', height: '100%', paddingLeft: SPACING.md, paddingRight: SPACING.sm, justifyContent: 'flex-start', alignItems: 'flex-start', paddingTop: 0, backgroundColor: 'transparent' }, // Changed width to 50%, aligned to top-left
  exploreCardTitle: { color: COLORS.textDark, ...bodyText, fontSize: FONT.size.body, lineHeight: FONT.lineHeight.normal, textAlign: 'left' }, // Added left text alignment
  customHeader: {
    paddingHorizontal: 0,
    paddingBottom: 0,
    marginTop: 0,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    borderTopWidth: 1,
    borderTopColor: '#000000',
    borderBottomWidth: 1,
    borderBottomColor: '#000000',
    backgroundColor: '#DEF6FF', // Add light blue background to match other headers
  },
  customHeaderTitle: {
    ...screenTitleText,
    color: COLORS.textDark,
    textAlign: 'left',
    textTransform: 'uppercase' as const,
    fontSize: 28,
    paddingLeft: SPACING.pageHorizontal,
  },
  pageHeaderContainer: {
    alignItems: 'flex-start',
    paddingHorizontal: SPACING.pageHorizontal,
    marginTop: SPACING.sm, // Reduced from SPACING.xl to bring it closer to header
    marginBottom: SPACING.subheadingMargin - SPACING.md, // Use consistent subheading margin minus sectionsContainer paddingTop
  },
  pageHeader: {
    fontFamily: 'Inter',
    fontSize: 22,
    fontWeight: '400',
    lineHeight: 28,
    color: COLORS.textDark,
    textAlign: 'left',
  },
  sectionsContainer: {
    gap: 0,
    flexGrow: 1,
    paddingTop: SPACING.md, // Add the same padding as import.tsx scrollContent
  },
});

