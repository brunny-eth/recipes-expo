import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TouchableHighlight,
  TouchableWithoutFeedback,
  ActivityIndicator,
  RefreshControl,
  ViewStyle,
  TextStyle,
  TextInput,
  Keyboard,
} from 'react-native';
import FastImage from '@d11/react-native-fast-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, BORDER_WIDTH, SHADOWS } from '@/constants/theme';

import { bodyText, screenTitleText, FONT, bodyStrongText, captionText, metaText } from '@/constants/typography';
import { useAuth } from '@/context/AuthContext';
import { useErrorModal } from '@/context/ErrorModalContext';
import { useSuccessModal } from '@/context/SuccessModalContext';
import ScreenHeader from '@/components/ScreenHeader';
import AddNewFolderModal from '@/components/AddNewFolderModal';
import { CombinedParsedRecipe as ParsedRecipe } from '@/common/types';
import { useHandleError } from '@/hooks/useHandleError';
import { SavedFolder, SavedRecipe, filterSavedRecipes } from '@/lib/saved';
import { invalidateSaved, useFolders, useRefetchOnFocus, useSavedRecipes } from '@/hooks/useSaved';


export default function LibraryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string; slug?: string }>();
  const { session } = useAuth();
  // Library screen rendered
  const { showError } = useErrorModal();
  const { showSuccess } = useSuccessModal();
  const handleError = useHandleError();
  
  // Deep link support
  const slug = params?.slug;

  const [imageErrors, setImageErrors] = useState<{ [key: string]: boolean }>({});
  const [refreshing, setRefreshing] = useState(false);

  // Folders and saved recipes (search): cached, refreshed in the background
  const userId = session?.user?.id ?? null;
  const foldersQuery = useFolders();
  const savedRecipesQuery = useSavedRecipes();
  const savedFolders = foldersQuery.data ?? [];
  const savedRecipes = savedRecipesQuery.data ?? [];
  const isSavedLoading = foldersQuery.isPending && !!userId;
  const savedError = foldersQuery.isError && !foldersQuery.data ? 'Failed to load saved folders. Please try again.' : null;
  
  // Search state for saved recipes
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false); // Prevent flicker during navigation
  
  // Add new folder modal state
  const [showAddFolderModal, setShowAddFolderModal] = useState(false);
  
  // Deep link shared folder state
  const [sharedFolderData, setSharedFolderData] = useState<any>(null);
  const [isLoadingSharedFolder, setIsLoadingSharedFolder] = useState(false);
  const [sharedFolderError, setSharedFolderError] = useState<string | null>(null);
  const [isDuplicatingFolder, setIsDuplicatingFolder] = useState(false);
  const [duplicationSuccess, setDuplicationSuccess] = useState(false);
  const [fetchedSlugs, setFetchedSlugs] = useState<Set<string>>(new Set());

  // Debounce search input (200ms)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchQuery(searchQuery), 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // SEARCH button active state (matches folder-detail.tsx pattern)
  const isSearchButtonActive = isSearchActive;

  // Toggle search
  const toggleSearch = useCallback(() => {
    setIsSearchActive(prev => {
      if (prev) {
        // When hiding search, clear the search query
        setSearchQuery('');
      }
      return !prev;
    });
  }, []);

  // Dismiss search (used by X button in search results)
  const dismissSearch = useCallback(() => {
    setIsSearchActive(false);
    setSearchQuery('');
  }, []);

  const filteredRecipes = useMemo(
    () => filterSavedRecipes(savedRecipes, debouncedSearchQuery),
    [debouncedSearchQuery, savedRecipes],
  );

  // Fetch shared folder data by slug
  const fetchSharedFolder = useCallback(async (slug: string) => {
    // Guard against re-fetching the same slug
    if (fetchedSlugs.has(slug)) {
      console.log('[Library] Already fetched slug, skipping:', slug);
      return;
    }

    try {
      console.log('[Library] Fetching shared folder:', slug);
      console.log('[Library] Fetch state transition: loading started');
      setIsLoadingSharedFolder(true);
      setSharedFolderError(null);
      
      const backendUrl = process.env.EXPO_PUBLIC_API_URL;
      const response = await fetch(`${backendUrl}/api/public-shares/${slug}`);
      
      if (!response.ok) {
        throw new Error(`Failed to fetch shared folder: ${response.statusText}`);
      }
      
      const data = await response.json();
      console.log('[Library] API response raw:', JSON.stringify(data, null, 2));
      console.log('[Library] Shared folder data received:', { 
        hasData: !!data, 
        type: data?.type,
        kind: data?.kind,
        hasFolderData: !!data?.folder_data,
        hasRecipes: !!data?.recipes,
        recipeCount: data?.recipes?.length || 0,
        hasDirectFolderData: !!(data?.title || data?.name)
      });
      
      // Mark this slug as fetched to prevent re-fetching
      setFetchedSlugs(prev => new Set(prev).add(slug));
      
      // Set the shared folder data (API returns folder data directly)
      setSharedFolderData(data);
      
      console.log('[Library] Fetch state transition: completed successfully');
      
    } catch (error) {
      console.error('[Library] Error fetching shared folder:', error);
      console.log('[Library] Fetch state transition: error occurred');
      const errorMessage = error instanceof Error ? error.message : 'Failed to load shared folder';
      setSharedFolderError(errorMessage);
      handleError('Error Loading Shared Folder', 'This shared folder could not be loaded. It may have been deleted or the link may be invalid.');
    } finally {
      setIsLoadingSharedFolder(false);
      console.log('[Library] Fetch state transition: loading finished');
    }
  }, [handleError, fetchedSlugs]);

  // Duplicate shared folder for the current user
  const duplicateSharedFolder = useCallback(async (slug: string) => {
    if (!session?.user) {
      handleError('Authentication Required', 'Please log in to save this folder to your library.');
      return;
    }

    setIsDuplicatingFolder(true);
    setDuplicationSuccess(false);

    try {
      console.log('[Library] Duplicating shared folder:', slug);
      
      const backendUrl = process.env.EXPO_PUBLIC_API_URL;
      const response = await fetch(`${backendUrl}/api/duplicate-folder/${slug}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: session.user.id
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        
        // Handle "already exists" error specially
        if (response.status === 409 && errorData.code === 'FOLDER_ALREADY_EXISTS') {
          // Navigate back to library view
          setSharedFolderData(null);
          setDuplicationSuccess(false);
          
          // Show error message
          showError('You already have this folder!', 'This folder is already in your library.');
          return;
        }
        
        throw new Error(errorData.error || `Failed to duplicate folder: ${response.statusText}`);
      }

      const result = await response.json();
      console.log('[Library] Folder duplication successful:', result);

      setDuplicationSuccess(true);
      
      // Show the new folder
      await invalidateSaved(session.user.id);
      
      // Clear shared folder data to return to normal library view
      setSharedFolderData(null);
      setDuplicationSuccess(false);
      
      // Show success message
      showSuccess(
        'Folder Saved!',
        `"${result.newFolder.name}" has been added to your library with ${result.newFolder.recipeCount} recipe${result.newFolder.recipeCount !== 1 ? 's' : ''}.`
      );

    } catch (error) {
      console.error('[Library] Error duplicating shared folder:', error);
      const errorMessage = error instanceof Error ? error.message : 'Failed to save folder';
      handleError('Error Saving Folder', errorMessage);
    } finally {
      setIsDuplicatingFolder(false);
    }
  }, [session, handleError]);

  // Handle deep link slug loading and clearing
  useEffect(() => {
    if (slug && !fetchedSlugs.has(slug) && !isLoadingSharedFolder) {
      console.log('[Library] Deep link slug detected:', slug);
      console.log('[Library] Fetch conditions:', {
        hasSlug: !!slug,
        alreadyFetched: fetchedSlugs.has(slug),
        isLoading: isLoadingSharedFolder
      });
      fetchSharedFolder(slug);
    } else if (!slug && sharedFolderData) {
      // Clear shared folder data when navigating back to main Library (no slug)
      console.log('[Library] No slug detected, clearing shared folder data');
      setSharedFolderData(null);
      setDuplicationSuccess(false);
      setFetchedSlugs(new Set()); // Reset fetched slugs
    }
  }, [slug, sharedFolderData, isLoadingSharedFolder]); // Added sharedFolderData to detect when it needs clearing

  // Changes made elsewhere (saves, moves, renames) show up when returning here
  useRefetchOnFocus(foldersQuery, savedRecipesQuery);
  useFocusEffect(
    useCallback(() => {
      setIsNavigating(false); // Reset navigation state when returning to screen
    }, [])
  );

  // Pull to refresh
  const refetchFolders = foldersQuery.refetch;
  const refetchSavedRecipes = savedRecipesQuery.refetch;
  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refetchFolders(), refetchSavedRecipes()]);
    setRefreshing(false);
  }, [refetchFolders, refetchSavedRecipes]);

  // Navigate to recipe
  const navigateToRecipe = useCallback(async (recipe: ParsedRecipe) => {
    // Set navigating state to prevent flicker
    setIsNavigating(true);

    router.push({
      pathname: '/recipe/summary',
      params: {
        recipeId: recipe.id?.toString(),
        entryPoint: 'library',
      },
    });
  }, [router]);

  // Navigate to folder
  const navigateToFolder = useCallback((folder: SavedFolder) => {
    router.push({
      pathname: '/saved/folder-detail' as any,
      params: {
        folderId: folder.id.toString(),
        folderName: folder.name,
      },
    });
  }, [router]);

  // Handle image error
  const handleImageError = useCallback((recipeId: number) => {
    setImageErrors(prev => ({ ...prev, [recipeId]: true }));
  }, []);

  // Render folder item
  const renderFolderItem = useCallback(({ item, index }: { item: SavedFolder; index: number }) => (
    <TouchableHighlight
      style={[
        styles.folderRow,
        { backgroundColor: 'transparent' }, // Make transparent instead of using folder colors
        index === 0 && { marginTop: SPACING.sm }, // Add top margin to first folder
        index === 0 && { borderTopWidth: 1, borderTopColor: '#000000' } // Add top border to first folder
      ]}
      onPress={() => navigateToFolder(item)}
      underlayColor="transparent" // Match folder-detail button behavior
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      <View style={styles.folderRowContent}>
        <Text 
          style={styles.folderRowName} 
          numberOfLines={1} 
          ellipsizeMode="tail"
          maxFontSizeMultiplier={1.2}
        >
          {item.name}
        </Text>
        <Text style={styles.chevronText}>›</Text>
      </View>
    </TouchableHighlight>
  ), [navigateToFolder]);

  // Render search result item
  const renderSearchResultItem = useCallback(({ item }: { item: SavedRecipe }) => {
    const data = item.processed_recipes_cache?.recipe_data;
    if (!data) return null;

    const imageUrl = data.image || data.thumbnailUrl;
    const itemId = item.processed_recipes_cache?.id.toString() || item.base_recipe_id.toString();
    const hasImageError = imageErrors[itemId];

    return (
      <TouchableOpacity
        style={styles.searchResultCard}
        onPress={() => navigateToRecipe(data)}
      >
        {/* Left half - Image */}
        <View style={styles.imageContainer}>
          {imageUrl && !hasImageError ? (
            <FastImage
              source={{ uri: imageUrl }}
              style={styles.exploreCardImage}
              onLoad={() => {}}
              onError={() => handleImageError(item.processed_recipes_cache?.id || item.base_recipe_id)}
            />
          ) : null}
        </View>
        
        {/* Right half - Recipe title */}
        <View style={styles.titleContainer}>
          <Text style={styles.exploreCardTitle} numberOfLines={3}>
            {item.title_override || data.title || 'Untitled Recipe'}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }, [navigateToRecipe, handleImageError, imageErrors]);

  // Render saved content
  const renderSavedContent = () => {
    // Show loading for shared folder
    if (isLoadingSharedFolder) {
      return (
        <View style={styles.centered}>
          <ActivityIndicator
            size="large"
            color="black"
          />
          <Text style={styles.emptyText}>Loading shared folder...</Text>
        </View>
      );
    }

    // Show shared folder error
    if (sharedFolderError) {
      return (
        <View style={styles.emptyContainer}>
          <MaterialCommunityIcons
            name="alert-circle-outline"
            size={48}
            color={COLORS.lightGray}
          />
          <Text style={styles.emptyText}>Couldn&apos;t load shared folder</Text>
          <Text style={styles.emptySubtext}>{sharedFolderError}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => slug && fetchSharedFolder(slug)}
          >
            <Text style={styles.retryButtonText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      );
    }

    // Show shared folder data if available
    if (sharedFolderData) {
      console.log('[Library] Rendering shared folder data:', {
        hasData: !!sharedFolderData,
        kind: sharedFolderData.kind,
        title: sharedFolderData.title,
        recipeCount: sharedFolderData.recipes?.length || 0
      });
      
      return (
        <View style={styles.savedContent}>
          <View style={styles.sharedFolderHeader}>
            <Text style={styles.sharedFolderTitle}>
              {sharedFolderData.title || sharedFolderData.folder_data?.name || 'Shared Folder'}
            </Text>
            <Text style={styles.sharedFolderSubtitle}>
              {sharedFolderData.recipes?.length || sharedFolderData.folder_data?.recipe_count || 0} recipe{(sharedFolderData.recipes?.length || sharedFolderData.folder_data?.recipe_count || 0) !== 1 ? 's' : ''}
            </Text>
            
            {/* Duplication button */}
            {!duplicationSuccess && (
              <TouchableOpacity
                style={[
                  styles.duplicateButton,
                  isDuplicatingFolder && styles.duplicateButtonDisabled
                ]}
                onPress={() => slug && duplicateSharedFolder(slug)}
                disabled={isDuplicatingFolder || !session?.user}
              >
                {isDuplicatingFolder ? (
                  <ActivityIndicator size="small" color={COLORS.textDark} />
                ) : (
                  <>
                    <MaterialCommunityIcons 
                      name="content-copy" 
                      size={16} 
                      color={COLORS.textDark} 
                      style={styles.duplicateButtonIcon}
                    />
                    <Text style={styles.duplicateButtonText}>
                      {session?.user ? 'Save this folder to your Library' : 'Log in to save this folder'}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            )}
            
            {duplicationSuccess && (
              <View style={styles.duplicationSuccessContainer}>
                <MaterialCommunityIcons 
                  name="check-circle" 
                  size={20} 
                  color={COLORS.success} 
                />
                <Text style={styles.duplicationSuccessText}>
                  Folder saved to your Library!
                </Text>
              </View>
            )}
          </View>
          
          {/* Show shared recipes if available */}
          {sharedFolderData.recipes && sharedFolderData.recipes.length > 0 ? (
            <FlatList
              data={sharedFolderData.recipes}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.exploreCard}
                  onPress={() => navigateToRecipe(item)}
                >
                  <View style={styles.imageContainer}>
                    {item.image && (
                      <FastImage
                        source={{ uri: item.image }}
                        style={styles.exploreCardImage}
                      />
                    )}
                  </View>
                  <View style={styles.titleContainer}>
                    <Text style={styles.exploreCardTitle} numberOfLines={3}>
                      {item.title}
                    </Text>
                  </View>
                </TouchableOpacity>
              )}
              keyExtractor={(item, index) => `shared-${item.id || index}`}
              contentContainerStyle={styles.listContent}
            />
          ) : (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyText}>No recipes in this shared folder</Text>
            </View>
          )}
        </View>
      );
    }

    if (isSavedLoading) {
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
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>Log in to see your recipe library.</Text>
          <Text style={styles.emptySubtext}>
            Your saved recipe folders will appear here once you&apos;re logged in.
          </Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => router.push('/login')}
          >
            <Text style={styles.retryButtonText}>Log In</Text>
          </TouchableOpacity>
        </View>
      );
    }

    if (savedError) {
      return (
        <View style={styles.emptyContainer}>
          <MaterialCommunityIcons
            name="alert-circle-outline"
            size={48}
            color={COLORS.lightGray}
          />
          <Text style={styles.emptyText}>Couldn&apos;t load saved folders</Text>
          <Text style={styles.emptySubtext}>{savedError}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => refetchFolders()}
          >
            <Text style={styles.retryButtonText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      );
    }

    if (savedFolders.length === 0) {
      return (
        <View style={styles.savedContent}>
          <View style={styles.emptyContainer}>
            <MaterialCommunityIcons name="folder-outline" size={48} color={COLORS.lightGray} />
            <Text style={styles.emptyText}>No recipe folders yet</Text>
            <Text style={styles.emptySubtext}>
              Create your first folder to organize your saved recipes.
            </Text>
          </View>
        </View>
      );
    }

    return (
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <View style={styles.savedContent}>
          {/* Search toolbar */}
          <TouchableHighlight
            style={styles.searchToolbar}
            onPress={isSearchActive ? undefined : toggleSearch}
            underlayColor="transparent"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <View style={styles.searchToolbarContent}>
              {isSearchActive ? (
                <TextInput
                  style={styles.headerText}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder=""
                  returnKeyType="search"
                  autoCorrect={false}
                  autoFocus={true}
                onBlur={() => {
                  // Keep search active on blur to show results without keyboard
                  // Don't clear search query to allow recipe selection
                }}
                />
              ) : (
                <Text style={[
                  styles.headerText,
                  isSearchButtonActive && styles.headerTextActive
                ]}>Search</Text>
              )}
            </View>
          </TouchableHighlight>

          {/* Add New Folder - right below search */}
          <TouchableHighlight
            style={styles.addFolderRow}
            onPress={() => setShowAddFolderModal(true)}
            underlayColor="transparent"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <View style={styles.searchToolbarContent}>
              <Text style={styles.headerText}>Add New Folder</Text>
            </View>
          </TouchableHighlight>

          {/* Spacing now handled by addFolderRow marginBottom */}

        {/* Show search results if searching or navigating */}
        {((isSearchActive && searchQuery.length > 0) || isNavigating) && (
          <View style={styles.searchResultsWrapper}>
            <View style={styles.searchResultsContainer}>
              <View style={styles.searchResultsHeader}>
                <Text style={styles.searchResultsHeaderText}>
                  {isNavigating ? 'Loading recipe...' : `Search results (${filteredRecipes.length})`}
                </Text>
                <TouchableOpacity
                  style={styles.searchResultsDismissButton}
                  onPress={dismissSearch}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <MaterialCommunityIcons name="close" size={20} color="#000000" />
                </TouchableOpacity>
              </View>
              {filteredRecipes.length > 0 ? (
                <FlatList
                  data={filteredRecipes}
                  renderItem={renderSearchResultItem}
                  keyExtractor={(item, index) => `search-${item.processed_recipes_cache?.id.toString() || item.base_recipe_id.toString()}-${index}`}
                  contentContainerStyle={styles.searchResultsList}
                  showsVerticalScrollIndicator={false}
                  nestedScrollEnabled={true}
                  style={styles.searchResultsFlatList}
                />
              ) : (
                <View style={styles.noSearchResults}>
                  <Text style={styles.emptyText}>No matches.</Text>
                  <Text style={styles.emptySubtext}>Try a different search term.</Text>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Show folders when not searching or when search query is empty */}
        {(!isSearchActive || (isSearchActive && searchQuery.length === 0)) && (
          <>
            <FlatList
              data={savedFolders}
              renderItem={({ item, index }) => renderFolderItem({ item, index })}
              keyExtractor={(item) => `folder-${(item.id as number).toString()}`}
              contentContainerStyle={styles.listContent}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={handleRefresh}
                  colors={[COLORS.primary]}
                  tintColor={COLORS.primary}
                />
              }
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Text style={styles.emptyText}>No folders yet</Text>
                  <Text style={styles.emptySubtext}>
                    Create your first folder to organize your saved recipes
                  </Text>
                </View>
              }
            />
          </>
        )}
        </View>
      </TouchableWithoutFeedback>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScreenHeader title="LIBRARY" showBack={false} backgroundColor="#DEF6FF" />
      
      {/* Content: Show login prompt for non-authenticated users */}
      {session ? renderSavedContent() : (
        <View style={styles.premiumFeatureContainer}>
          <Text style={styles.premiumFeatureTitle}>
            Log In Required
          </Text>
          <Text style={styles.premiumFeatureDescription}>
            Log in to access your recipe library and save your favorite recipes.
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
      )}

      {/* Add New Folder Modal */}
      <AddNewFolderModal
        visible={showAddFolderModal}
        onClose={() => setShowAddFolderModal(false)}
        onFolderCreated={() => {}}
      />

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  tabContainer: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.surface,
    marginBottom: SPACING.md,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 16,
    paddingHorizontal: 8,
    alignItems: 'center',
    position: 'relative',
    backgroundColor: COLORS.background,
  },
  tabButtonText: {
    ...bodyStrongText,
    color: COLORS.textMuted,
    fontSize: FONT.size.body,
    letterSpacing: 0.5,
    textTransform: 'uppercase' as const,
  },
  tabButtonTextActive: {
    color: COLORS.textDark,
  },
  tabUnderline: {
    position: 'absolute',
    bottom: 2,
    height: 2,
    width: '60%',
    backgroundColor: COLORS.primary,
    borderRadius: 1,
  },

  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    // Removed paddingTop to eliminate gap above first folder
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
  },
  errorText: {
    ...bodyText,
    color: COLORS.error,
    textAlign: 'center',
    marginBottom: SPACING.lg,
  },
  retryButton: {
    marginTop: 72,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: '#000000',
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: RADIUS.sm,
  },
  retryButtonText: {
    ...bodyStrongText,
    color: '#000000',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
    paddingBottom: SPACING.xxl,
  },
  emptyText: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
    textAlign: 'center',
  },
  emptySubtext: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    textAlign: 'center',
    marginTop: SPACING.xs,
  },
  loginButton: {
    marginTop: SPACING.lg,
    backgroundColor: COLORS.primary,
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: RADIUS.sm,
  },
  loginButtonText: {
    ...bodyStrongText,
    color: COLORS.white,
  },
  // Folder row styles
  folderRow: {
    height: 64,
    borderBottomWidth: 1,
    borderBottomColor: '#000000',
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
  },
  folderRowAlternate: {
    // Removed - now using individual folder colors
  },
  folderRowContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end', // Right-align chevron
    height: '100%',
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 0, // Remove padding to push chevron to right edge
  },
  folderRowName: {
    fontFamily: FONT.family.graphikMedium,
    fontSize: 28,
    fontWeight: '600',
    lineHeight: 32,
    color: COLORS.textDark,
    position: 'absolute',
    left: 0,
    top: 18, // Position to balance spacing above and below text
    textAlign: 'left', // Ensure left alignment
  },
  chevronText: {
    fontSize: 20,
    color: COLORS.textMuted,
    fontWeight: '400',
  },
  // Explore card styles
  exploreCard: {
    flexDirection: 'row',
    backgroundColor: 'transparent',
    borderRadius: RADIUS.sm,
    marginBottom: SPACING.md,
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
    height: 120,
    overflow: 'hidden',
    width: '90%',
    alignSelf: 'center',
  },
  // Search result card styles - left aligned
  searchResultCard: {
    flexDirection: 'row',
    backgroundColor: 'transparent',
    borderRadius: RADIUS.sm,
    marginBottom: SPACING.md,
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
    height: 120,
    overflow: 'hidden',
    width: '95%', // Slightly wider to account for left edge positioning
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: 0, // Start from absolute left edge
    paddingLeft: 0, // Ensure no internal left padding
  },
  imageContainer: {
    width: '40%',
    height: '100%',
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  // Specific title container for search results to ensure alignment
  searchResultTitleContainer: {
    width: '60%',
    height: '100%',
    paddingLeft: 0, // Remove left padding for perfect alignment
    paddingRight: SPACING.sm,
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  exploreCardImage: {
    width: '100%',
    height: '100%',
  },
  titleContainer: {
    width: '60%',
    height: '100%',
    paddingLeft: SPACING.md,
    paddingRight: SPACING.sm,
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  exploreCardTitle: {
    color: COLORS.textDark,
    ...bodyStrongText,
    fontSize: FONT.size.body,
    lineHeight: FONT.size.body * 1.3,
  },
  
  // Add new folder styles - now looks like search text
  addFolderRow: {
    height: 40, // Increased height to prevent text cutoff
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    marginTop: SPACING.md, // Increased to 16px for consistent spacing across toolbars
    marginBottom: SPACING.xxxl + SPACING.contentTopMargin, // Big bottom margin for spacing from folders plus content top margin
  },
  addFolderRowContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: '100%',
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 18, // Keep some right padding
  },
  // Note: addFolderRowText now uses headerText style for consistency

  // New styles for saved content
  savedContent: {
    flex: 1,
    paddingTop: SPACING.md,
  } as ViewStyle,

  // Modal styles
     modalOverlay: {
     flex: 1,
     justifyContent: 'center',
     alignItems: 'center',
     backgroundColor: 'rgba(0,0,0,0.6)',
   },
   colorPickerContainer: {
     backgroundColor: COLORS.white,
     borderRadius: RADIUS.lg,
     padding: SPACING.xl,
     width: '85%',
     maxWidth: 320,
     shadowColor: COLORS.black,
     shadowOffset: { width: 0, height: 10 },
     shadowOpacity: 0.25,
     shadowRadius: 20,
     elevation: 10,
   },
   colorPickerTitle: {
     ...bodyStrongText,
     fontSize: FONT.size.sectionHeader,
     color: COLORS.textDark,
     marginBottom: SPACING.lg,
     textAlign: 'center',
   },
   colorGrid: {
     width: '100%',
     marginBottom: SPACING.lg,
   },
   colorRow: {
     flexDirection: 'row',
     justifyContent: 'space-between',
     marginBottom: SPACING.md,
   },
   colorSquare: {
     width: 50,
     height: 50,
     borderRadius: RADIUS.md,
     borderWidth: 2,
     borderColor: COLORS.surface,
     shadowColor: COLORS.black,
     shadowOffset: { width: 0, height: 2 },
     shadowOpacity: 0.1,
     shadowRadius: 4,
     elevation: 2,
   },
   selectedColorSquare: {
     borderColor: COLORS.primary,
     borderWidth: 3,
     shadowColor: COLORS.primary,
     shadowOffset: { width: 0, height: 4 },
     shadowOpacity: 0.3,
     shadowRadius: 8,
     elevation: 4,
   },
  doneButton: {
    backgroundColor: COLORS.primary,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: RADIUS.sm,
  },
     doneButtonText: {
     ...bodyStrongText,
     color: COLORS.white,
   },
  // New styles for search - matches subheading spacing
  searchToolbar: {
    height: 32, // Increased for better fit with 20px font
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
  },

  searchToolbarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%',
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 18, // Keep some right padding
  },
  searchToolbarText: {
    fontFamily: 'Inter',
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 22,
    textTransform: 'uppercase' as const,
    color: COLORS.textDark,
    flex: 1,
    textAlignVertical: 'center',
    paddingVertical: 0,
  },
  // Shared text style for search and add folder - matches subheading style
  headerText: {
    fontFamily: 'Inter',
    fontSize: 20,
    fontWeight: '400', // Non-bold variant
    lineHeight: 26, // Increased line height to prevent descender cutoff
    color: COLORS.textDark,
    flex: 1,
    textAlign: 'left', // Ensure left alignment
    textAlignVertical: 'center',
    paddingVertical: 2, // Add vertical padding for better text positioning
  },
  // Active state for search (matches folder-detail.tsx)
  headerTextActive: {
    color: COLORS.primary, // Blue color when active
  },





  searchResultsWrapper: {
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 0, // Remove right padding to match folder rows
    paddingTop: 0,
    paddingBottom: SPACING.md,
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
  } as ViewStyle,
  searchResultsContainer: {
    backgroundColor: 'transparent',
    borderRadius: RADIUS.md,
    padding: 0, // Remove padding for true left alignment
    ...SHADOWS.small,
    maxHeight: '90%', // Allow more height while still preventing cutoff by tab bar
    width: '100%',
  } as ViewStyle,
  searchResultsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
    paddingLeft: 0, // Remove left padding for perfect alignment
    paddingRight: 0, // Remove right padding to allow X button at edge
    borderBottomWidth: 1,
    borderBottomColor: '#000000',
  },
  searchResultsHeaderText: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
  },
  searchResultsDismissButton: {
    padding: 4,
    marginRight: 0,
  },
  searchResultsList: {
    paddingLeft: 0, // Match other elements' left padding
    paddingRight: 18, // Match other elements' right padding
    paddingBottom: SPACING.md,
  },
  searchResultsFlatList: {
    maxHeight: '100%', // Allow FlatList to take full height of container and scroll
  } as ViewStyle,
  noSearchResults: {
    alignItems: 'flex-start',
    paddingVertical: SPACING.xl,
    paddingLeft: 0, // Remove left padding for perfect alignment
    paddingRight: 18, // Match other elements' right padding
  },

  // Paywall styles
  paywallContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
  } as ViewStyle,
  paywallContent: {
    alignItems: 'center',
    maxWidth: 300,
  } as ViewStyle,
  paywallIconContainer: {
    marginBottom: SPACING.lg,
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
    lineHeight: 22,
    marginBottom: SPACING.xl,
  } as TextStyle,
  paywallButton: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: COLORS.textDark,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.sm,
  } as ViewStyle,
  paywallButtonText: {
    ...bodyStrongText,
    color: COLORS.textDark,
    textAlign: 'center',
  } as TextStyle,

  // Premium feature styles
  premiumFeatureContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xxl,
    paddingBottom: SPACING.xxl,
    marginTop: SPACING.lg,
  } as ViewStyle,
  premiumFeatureTitle: {
    ...bodyStrongText,
    fontSize: FONT.size.screenTitle,
    lineHeight: FONT.size.screenTitle + 8,
    color: COLORS.textDark,
    marginBottom: SPACING.md,
    textAlign: 'center',
  } as TextStyle,
  premiumFeatureDescription: {
    ...bodyText,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 24,
    fontSize: FONT.size.body,
    maxWidth: 320,
    marginBottom: SPACING.xl,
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

  // Shared folder styles
  sharedFolderHeader: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.surface,
    marginBottom: SPACING.md,
  } as ViewStyle,
  sharedFolderTitle: {
    ...bodyStrongText,
    fontSize: FONT.size.sectionHeader,
    color: COLORS.textDark,
    marginBottom: SPACING.xs,
  } as TextStyle,
  sharedFolderSubtitle: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textMuted,
    marginBottom: SPACING.md,
  } as TextStyle,
  duplicateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    borderWidth: BORDER_WIDTH.default,
    borderColor: COLORS.textDark,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    marginTop: SPACING.sm,
  } as ViewStyle,
  duplicateButtonDisabled: {
    backgroundColor: COLORS.lightGray,
  } as ViewStyle,
  duplicateButtonIcon: {
    marginRight: SPACING.xs,
  },
  duplicateButtonText: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
  } as TextStyle,
  duplicationSuccessContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.successLight,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    marginTop: SPACING.sm,
  } as ViewStyle,
  duplicationSuccessText: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.success,
    marginLeft: SPACING.xs,
  } as TextStyle,
}); 
