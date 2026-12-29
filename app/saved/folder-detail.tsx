import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TouchableHighlight,
  ActivityIndicator,
  Image,
  TextInput,
  Pressable,
  ViewStyle,
  Share,
} from 'react-native';
import { PanGestureHandler, State } from 'react-native-gesture-handler';
import FastImage from '@d11/react-native-fast-image';

import { COLORS, SPACING, RADIUS, BORDER_WIDTH, SHADOWS } from '@/constants/theme';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  bodyStrongText,
  bodyText,
  bodyTextLoose,
  FONT,
  screenTitleText,
} from '@/constants/typography';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/context/AuthContext';
import { useSuccessModal } from '@/context/SuccessModalContext';

import { CombinedParsedRecipe as ParsedRecipe } from '@/common/types';
import { parseServingsValue } from '@/utils/recipeUtils';
import { moveRecipesToFolder, unsaveRecipes } from '@/lib/savedRecipes';
import { useQueryClient } from '@tanstack/react-query';
import ActionMenu from '@/components/ActionMenu';
import * as Haptics from 'expo-haptics';
import { api, isApiError } from '@/lib/api';
import { SavedFolderDetail, SavedRecipe, filterSavedRecipes } from '@/lib/saved';
import {
  folderKey,
  folderRecipesKey,
  invalidateMise,
  invalidateSaved,
  useFolder,
  useFolderRecipes,
  useRefetchOnFocus,
} from '@/hooks/useSaved';
import ScreenHeader from '@/components/ScreenHeader';
import FolderPickerModal from '@/components/FolderPickerModal';
import ConfirmationModal from '@/components/ConfirmationModal';

export default function SavedFolderDetailScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { session } = useAuth();
  const { showSuccess } = useSuccessModal();
  const params = useLocalSearchParams<{ folderId?: string; folderName?: string }>();
  
  // Errors from actions on this screen (move, remove, rename...); load errors come from the query
  const [error, setError] = useState<string | null>(null);
  const [isRenaming, setIsRenaming] = useState<boolean>(false);
  const [editedFolderName, setEditedFolderName] = useState<string>('');
  const [isSavingFolderName, setIsSavingFolderName] = useState<boolean>(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const nameInputRef = useRef<TextInput | null>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
  const [isSearchActive, setIsSearchActive] = useState(false);

  // Bulk actions state
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedRecipes, setSelectedRecipes] = useState<Set<number>>(new Set());
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  
  // Delete folder state
  const [showDeleteFolderModal, setShowDeleteFolderModal] = useState(false);
  const [isMovingRecipes, setIsMovingRecipes] = useState(false);
  const [isRemovingRecipes, setIsRemovingRecipes] = useState(false);
  const [showBulkRemoveModal, setShowBulkRemoveModal] = useState(false);
  const [bulkActionsHeight, setBulkActionsHeight] = useState(0);
  
  // Share folder state
  const [isSharing, setIsSharing] = useState(false);
  

  const folderId = params.folderId ? parseInt(params.folderId) : null;
  const userId = session?.user?.id ?? null;
  const qc = useQueryClient();

  // Cached folder + recipes: instant on return visits, refreshed in the background
  const folderQuery = useFolder(folderId);
  const recipesQuery = useFolderRecipes(folderId);
  const savedRecipes = recipesQuery.data ?? [];
  const isLoading = recipesQuery.isPending && !!userId && folderId != null;
  const loadError = recipesQuery.isError && !recipesQuery.data ? "We couldn't load your recipes. Please try again." : null;
  const folderName = folderQuery.data?.name ?? params.folderName ?? 'Folder';
  const isSystemFolder = folderQuery.data?.is_system === true;
  useRefetchOnFocus(folderQuery, recipesQuery);
  useFocusEffect(useCallback(() => setError(null), []));

  /** Drop recipes from this folder's cached list right away; the server refetch confirms. */
  const removeFromList = useCallback((keep: (r: SavedRecipe) => boolean) => {
    qc.setQueryData<SavedRecipe[]>(folderRecipesKey(userId, folderId), (old) => old?.filter(keep));
  }, [qc, userId, folderId]);

  // Focus the input when starting rename
  useEffect(() => {
    if (isRenaming) {
      setTimeout(() => nameInputRef.current?.focus(), 50);
    }
  }, [isRenaming]);

  const handleStartRenaming = useCallback(() => {
    if (!session?.user) return;
    setEditedFolderName(folderName);
    setRenameError(null);
    setIsRenaming(true);
  }, [session?.user, folderName]);

  const cancelRenaming = useCallback(() => {
    setIsRenaming(false);
    setEditedFolderName('');
    setRenameError(null);
  }, []);

  const saveFolderName = useCallback(async () => {
    if (!session?.user || !folderId) {
      setIsRenaming(false);
      return;
    }

    const newName = editedFolderName.trim();
    if (newName.length === 0) {
      setRenameError("Name can't be empty");
      return;
    }
    if (newName === folderName) {
      setIsRenaming(false);
      setRenameError(null);
      return;
    }

    setIsSavingFolderName(true);
    try {
      const backendUrl = process.env.EXPO_PUBLIC_API_URL;
      const response = await fetch(`${backendUrl}/api/saved/folders/${folderId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ userId: session.user.id, name: newName }),
      });

      if (!response.ok) {
        throw new Error('Failed to update folder name');
      }

      qc.setQueryData<SavedFolderDetail>(folderKey(userId, folderId), (old) => (old ? { ...old, name: newName } : old));
      invalidateSaved(userId);
      setIsRenaming(false);
      setRenameError(null);
    } catch (e) {
      setRenameError('Could not rename. Try again.');
    } finally {
      setIsSavingFolderName(false);
    }
  }, [editedFolderName, session?.user, folderId, folderName]);

  // Debounce search input (200ms)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchQuery(searchQuery), 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // SEARCH button logic simplified (no active state highlighting)

  // Toggle search
  const toggleSearch = useCallback(() => {
    setIsSearchActive(prev => {
      if (prev) {
        // When hiding search, clear the search query
        setSearchQuery('');
      } else {
        // When showing search, exit selection mode
        setIsSelectionMode(false);
        setSelectedRecipes(new Set());
      }
      return !prev;
    });
  }, []);

  // Dismiss search (used by X button in search results)
  const dismissSearch = useCallback(() => {
    setIsSearchActive(false);
    setSearchQuery('');
  }, []);

  // Toggle selection mode
  const toggleSelection = useCallback(() => {
    setIsSelectionMode(prev => {
      if (prev) {
        // When exiting selection mode, clear selected recipes
        setSelectedRecipes(new Set());
      } else {
        // When entering selection mode, hide search
        setIsSearchActive(false);
        setSearchQuery('');
      }
      return !prev;
    });
  }, [isSearchActive, isSelectionMode]);

  // Handle share folder button
  const handleShareFolder = useCallback(async () => {
    if (!folderId) {
      console.error('[SavedFolderDetailScreen] Cannot share: folderId is missing');
      return;
    }

    setIsSharing(true);
    
    try {
      const backendUrl = process.env.EXPO_PUBLIC_API_URL;
      
      // Call the share API to get or create a share link
      const response = await fetch(`${backendUrl}/api/share`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'folder',
          objectId: folderId,
          userId: session?.user?.id || null,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to create share link');
      }

      const { url } = await response.json();
      
      // Prepare share message
      const shareMessage = folderName 
        ? `Check out this recipe collection: ${folderName}\n\n${url}`
        : url;
      
      console.log('[SavedFolderDetailScreen] Sharing folder:', {
        folderId,
        folderName,
        url,
        shareMessage
      });
      
      // Use React Native's Share API (iOS-only)
      // Note: Only using 'message' to avoid duplicate links on iOS
      await Share.share({
        message: shareMessage,
      });
      
    } catch (error) {
      console.error('[SavedFolderDetailScreen] Error sharing folder:', error);
      // Silently fail - user may have cancelled the share
    } finally {
      setIsSharing(false);
    }
  }, [folderId, folderName, session?.user?.id]);

  // Handle delete folder button (kept for future use, not exposed in UI)
  const handleDeleteFolder = useCallback(() => {
    // Exit search and selection modes when deleting
    setIsSearchActive(false);
    setSearchQuery('');
    setIsSelectionMode(false);
    setSelectedRecipes(new Set());
    setShowDeleteFolderModal(true);
  }, []);



  // Handle swipe gesture to go back
  const handleSwipeGesture = useCallback((event: any) => {
    if (event.nativeEvent.state === State.END) {
      const { translationX, velocityX } = event.nativeEvent;
      // If swiped right with sufficient distance or velocity, go back
      if (translationX > 100 || velocityX > 500) {
        router.back();
      }
    }
  }, [router]);

  // Handle delete folder
  const confirmDeleteFolder = useCallback(async () => {
    if (!folderId || !session?.user) return;

    try {
      const backendUrl = process.env.EXPO_PUBLIC_API_URL;
      const response = await fetch(`${backendUrl}/api/saved/folders/${folderId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          userId: session.user.id,
        }),
      });

      if (response.ok) {
        invalidateSaved(userId);
        // Navigate back to library after successful deletion
        router.back();
      } else {
        setError('Failed to delete folder. Please try again.');
      }
    } catch (err) {
      console.error('[SavedFolderDetailScreen] Error deleting folder:', err);
      setError('Failed to delete folder. Please try again.');
    } finally {
      setShowDeleteFolderModal(false);
    }
  }, [folderId, session?.user, router]);

  const filteredRecipes = useMemo(
    () => filterSavedRecipes(savedRecipes, debouncedSearchQuery),
    [debouncedSearchQuery, savedRecipes],
  );

  // Handle recipe press
  const handleRecipePress = useCallback((item: SavedRecipe) => {
    if (isSelectionMode) {
      // In selection mode, toggle selection
      setSelectedRecipes(prev => {
        const newSet = new Set(prev);
        if (newSet.has(item.base_recipe_id)) {
          newSet.delete(item.base_recipe_id);
        } else {
          newSet.add(item.base_recipe_id);
        }
        return newSet;
      });
      return;
    }

    // Normal navigation
    if (!item.processed_recipes_cache?.recipe_data) {
      console.warn('[SavedFolderDetailScreen] Missing recipe data for navigation:', item);
      return;
    }

    const { recipe_data, source_type } = item.processed_recipes_cache;
    const isModified = source_type === 'user_modified';
    const displayTitle = item.title_override || recipe_data.title;
    
    const recipeWithId = {
      ...recipe_data,
      id: item.processed_recipes_cache.id,
      // Add database metadata for proper fork vs patch logic
      parent_recipe_id: item.processed_recipes_cache.parent_recipe_id,
      source_type: item.processed_recipes_cache.source_type,
      ...(isModified && item.title_override && { title: item.title_override }),
    };

    console.log(`[SavedFolderDetailScreen] Opening recipe: ${displayTitle}`);

    router.push({
      pathname: '/recipe/summary',
      params: {
        recipeId: item.processed_recipes_cache?.id?.toString(), 
        entryPoint: 'saved',
        from: '/saved',
        folderId: folderId?.toString(), // Add folderId so it can be used for saving changes
        isModified: isModified.toString(),
        ...(item.title_override && {
          titleOverride: item.title_override
        }),
        ...(isModified && item.applied_changes && {
          appliedChanges: JSON.stringify(item.applied_changes)
        }),
      },
    });
  }, [router, isSelectionMode, folderId]);

  // Bulk move functionality - now handled by toggleSelection

  const handleCancelSelection = useCallback(() => {
    setIsSelectionMode(false);
    setSelectedRecipes(new Set());
  }, []);

  const handleMoveSelectedRecipes = useCallback(() => {
    if (selectedRecipes.size === 0) return;
    setShowFolderPicker(true);
  }, [selectedRecipes.size]);

  const handleStartBulkRemove = useCallback(() => {
    if (selectedRecipes.size === 0) return;
    setShowBulkRemoveModal(true);
  }, [selectedRecipes.size]);



  const handleFolderPickerSelect = useCallback(async (targetFolderId: number) => {
    setShowFolderPicker(false);
    
    if (selectedRecipes.size === 0 || targetFolderId === folderId) {
      return;
    }

    setIsMovingRecipes(true);
    
    try {
      const success = await moveRecipesToFolder(Array.from(selectedRecipes), targetFolderId);
      
      if (success) {
        // Remove moved recipes from current view
        removeFromList((r) => !selectedRecipes.has(r.base_recipe_id));
        invalidateSaved(userId);
        setIsSelectionMode(false);
        setSelectedRecipes(new Set());
      } else {
        setError('Failed to move recipes. Please try again.');
      }
    } catch (err) {
      console.error('[SavedFolderDetailScreen] Error moving recipes:', err);
      setError('Failed to move recipes. Please try again.');
    } finally {
      setIsMovingRecipes(false);
    }
  }, [selectedRecipes, folderId, removeFromList, userId]);

  const confirmBulkRemoveSelectedRecipes = useCallback(async () => {
    if (selectedRecipes.size === 0) {
      setShowBulkRemoveModal(false);
      return;
    }
    setIsRemovingRecipes(true);
    try {
      const success = await unsaveRecipes(Array.from(selectedRecipes));
      if (success) {
        removeFromList((r) => !selectedRecipes.has(r.base_recipe_id));
        invalidateSaved(userId);
        setIsSelectionMode(false);
        setSelectedRecipes(new Set());
      } else {
        setError('Failed to remove recipes. Please try again.');
      }
    } catch (err) {
      console.error('[SavedFolderDetailScreen] Error bulk removing recipes:', err);
      setError('Failed to remove recipes. Please try again.');
    } finally {
      setIsRemovingRecipes(false);
      setShowBulkRemoveModal(false);
    }
  }, [selectedRecipes, removeFromList, userId]);

  /** Add saved recipes to Prep. Recipes already there are skipped (one entry per recipe). */
  const addToPrep = useCallback(async (recipes: SavedRecipe[]) => {
    if (!session?.user) return { added: 0, duplicates: 0, failed: recipes.length };
    const results = await Promise.all(
      recipes.map(async (recipe) => {
        const recipeData = recipe.processed_recipes_cache?.recipe_data;
        if (!recipeData) return 'failed' as const;
        try {
          await api('/api/mise/save-recipe', {
            method: 'POST',
            body: {
              userId: session.user.id,
              originalRecipeId: recipe.base_recipe_id,
              preparedRecipeData: recipeData,
              titleOverride: recipe.title_override,
              // The saved recipe already includes its changes; Prep adds nothing on top.
              appliedChanges: {},
            },
          });
          return 'added' as const;
        } catch (err) {
          if (isApiError(err) && err.status === 409) return 'duplicate' as const;
          console.error(`Failed to add recipe ${recipe.base_recipe_id} to Prep:`, err);
          return 'failed' as const;
        }
      }),
    );
    invalidateMise(session.user.id);
    return {
      added: results.filter((r) => r === 'added').length,
      duplicates: results.filter((r) => r === 'duplicate').length,
      failed: results.filter((r) => r === 'failed').length,
    };
  }, [session?.user]);

  // Start cooking with selected recipes
  const handleStartCookingSelectedRecipes = useCallback(async () => {
    if (!session?.user || selectedRecipes.size === 0) return;
    setIsMovingRecipes(true);
    try {
      const chosen = savedRecipes.filter((r) => selectedRecipes.has(r.base_recipe_id));
      const { added, duplicates } = await addToPrep(chosen);
      if (duplicates > 0) {
        showSuccess(
          'Already in Prep',
          duplicates === 1 && chosen.length === 1
            ? 'This recipe was already added here.'
            : `${duplicates} of these recipes were already added here.`,
          2500,
          'info',
        );
      }
      if (added > 0) {
        router.push('/tabs/mise');
      } else if (duplicates === 0) {
        setError('Failed to add recipes to mise. Please try again.');
      }
    } catch (err) {
      console.error('[SavedFolderDetailScreen] Error adding recipes to mise:', err);
      setError('Failed to start cooking. Please try again.');
    } finally {
      setIsMovingRecipes(false);
      setShowFolderPicker(false);
    }
  }, [session, selectedRecipes, savedRecipes, router, addToPrep, showSuccess]);

  // Long-press a recipe: quick actions without opening it
  const [menuRecipe, setMenuRecipe] = useState<SavedRecipe | null>(null);
  const handleRecipeLongPress = useCallback((item: SavedRecipe) => {
    if (isSelectionMode) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setMenuRecipe(item);
  }, [isSelectionMode]);
  const menuTitle = menuRecipe
    ? menuRecipe.title_override || menuRecipe.processed_recipes_cache?.recipe_data?.title || 'Recipe'
    : '';
  const handleMenuAddToPrep = useCallback(async () => {
    if (!menuRecipe) return;
    const title = menuTitle;
    const { added, duplicates } = await addToPrep([menuRecipe]);
    if (added) showSuccess('Added to Prep', `${title} is ready to cook.`, 1800);
    else if (duplicates) showSuccess('Already in Prep', 'This recipe was already added here.', 2500, 'info');
    else setError('Could not add it to Prep. Please try again.');
  }, [menuRecipe, menuTitle, addToPrep, showSuccess]);
  const handleMenuMove = useCallback(() => {
    if (!menuRecipe) return;
    setSelectedRecipes(new Set([menuRecipe.base_recipe_id]));
    // Let the menu fade out before the folder picker opens
    setTimeout(() => setShowFolderPicker(true), 250);
  }, [menuRecipe]);

  // Render recipe item
  const renderRecipeItem = useCallback(({ item, index }: { item: SavedRecipe; index: number }) => {
    if (!item.processed_recipes_cache?.recipe_data) {
      return null;
    }

    const { recipe_data, source_type } = item.processed_recipes_cache;
    const isModified = source_type === 'user_modified';
    const displayTitle = item.title_override || recipe_data.title;
    const isSelected = selectedRecipes.has(item.base_recipe_id);
    const servingsCount = parseServingsValue(recipe_data.recipeYield);

    return (
      <TouchableOpacity
        style={[
          styles.card,
          styles.cardWithMinHeight,
          isSelected && styles.cardSelected,
          index === 0 && { marginTop: SPACING.sm }, // Add top margin to first recipe
          index === 0 && { borderTopWidth: 1, borderTopColor: '#000000' } // Add top border to first recipe
        ]}
        onPress={() => handleRecipePress(item)}
        onLongPress={() => handleRecipeLongPress(item)}
        delayLongPress={400}
        activeOpacity={0.7}
      >
        <View style={styles.cardContent}>
          {isSelectionMode && (
            <View style={styles.selectionIndicator}>
              <MaterialCommunityIcons
                name={isSelected ? 'circle' : 'circle-outline'}
                size={24}
                color={isSelected ? COLORS.textDark : COLORS.textMuted}
              />
            </View>
          )}
          
          <View style={styles.cardTextContainer}>
            <Text style={styles.cardTitle} numberOfLines={1} ellipsizeMode="tail">
              {displayTitle}
            </Text>
            {servingsCount && (
              <Text style={styles.servingsText}>For {servingsCount}</Text>
            )}
          </View>
        </View>


      </TouchableOpacity>
    );
  }, [handleRecipePress, handleRecipeLongPress, isSelectionMode, selectedRecipes]);

  // Render content
  const renderContent = () => {
    if (isLoading && !isMovingRecipes) {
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
          <MaterialCommunityIcons name="login" size={48} color={COLORS.lightGray} />
          <Text style={styles.emptyText}>Log in to see your saved recipes</Text>
        </View>
      );
    }

    if (error || loadError) {
      return <Text style={styles.errorText}>{error || loadError}</Text>;
    }

    if (savedRecipes.length === 0) {
      return (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>No recipes in this folder yet</Text>
          <Text style={styles.emptySubtext}>
            Save recipes to this folder or move recipes from another folder.
          </Text>
        </View>
      );
    }

    // Show search results when searching
    if (isSearchActive && searchQuery.length > 0) {
      return (
        <>
          {filteredRecipes.length > 0 ? (
            <>
              <View style={styles.searchResultsHeader}>
                <Text style={styles.searchResultsHeaderText}>
                  Search results ({filteredRecipes.length})
                </Text>
                <TouchableOpacity
                  style={styles.searchResultsDismissButton}
                  onPress={dismissSearch}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <MaterialCommunityIcons name="close" size={20} color="#000000" />
                </TouchableOpacity>
              </View>
              <FlatList
                data={filteredRecipes}
                renderItem={({ item, index }) => renderRecipeItem({ item, index })}
                keyExtractor={(item, index) => `search-recipe-${item.processed_recipes_cache?.id.toString() || item.base_recipe_id.toString()}-${index}`}
                contentContainerStyle={[
                  styles.listContent,
                  { paddingBottom: 100 + (isSelectionMode ? bulkActionsHeight + insets.bottom : 0) },
                ]}
                showsVerticalScrollIndicator={false}
              />
            </>
          ) : (
            <>
              <View style={styles.searchResultsHeader}>
                <Text style={styles.searchResultsHeaderText}>
                  Search results ({filteredRecipes.length})
                </Text>
                <TouchableOpacity
                  style={styles.searchResultsDismissButton}
                  onPress={dismissSearch}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <MaterialCommunityIcons name="close" size={20} color="#000000" />
                </TouchableOpacity>
              </View>
                          <View style={styles.noSearchResults}>
              <Text style={styles.emptyText}>No matches.</Text>
              <Text style={styles.emptySubtext}>Try a different search term.</Text>
            </View>
            </>
          )}
        </>
      );
    }

    return (
      <>
        <FlatList
          data={filteredRecipes}
          renderItem={({ item, index }) => renderRecipeItem({ item, index })}
          keyExtractor={(item, index) => `recipe-${item.processed_recipes_cache?.id.toString() || item.base_recipe_id.toString()}-${index}`}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: 100 + (isSelectionMode ? bulkActionsHeight + insets.bottom : 0) },
          ]}
          showsVerticalScrollIndicator={false}
        />
        {savedRecipes.length > 0 && filteredRecipes.length === 0 && !isSearchActive && (
          <View style={styles.emptyContainer}>
            <MaterialCommunityIcons name="magnify" size={48} color={COLORS.lightGray} />
            <Text style={styles.emptyText}>No matches</Text>
            <Text style={styles.emptySubtext}>Try a different search term.</Text>
          </View>
        )}
        
        {/* Bulk actions bar */}
        {isSelectionMode && (
          <View
            style={styles.bulkActionsBar}
            onLayout={(e) => setBulkActionsHeight(e.nativeEvent.layout.height)}
          >
            <View style={styles.bulkActionsHeader}>
              <Text style={styles.selectedCountText}>
                Recipes selected ({selectedRecipes.size})
              </Text>
              <TouchableOpacity
                style={styles.closeSelectionButton}
                onPress={toggleSelection}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.closeSelectionText}>×</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.bulkActionsButtonsStack}>
              <TouchableOpacity
                style={[
                  styles.primaryActionButton,
                  selectedRecipes.size === 0 && styles.primaryActionButtonDisabled,
                ]}
                onPress={handleStartCookingSelectedRecipes}
                disabled={selectedRecipes.size === 0}
              >
                <Text style={styles.primaryActionButtonText}>
                  Cook now
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.primaryActionButton,
                  selectedRecipes.size === 0 && styles.primaryActionButtonDisabled,
                ]}
                onPress={handleMoveSelectedRecipes}
                disabled={selectedRecipes.size === 0}
              >
                <Text style={styles.primaryActionButtonText}>Move to</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.dangerOutlineButton,
                  (selectedRecipes.size === 0 || isRemovingRecipes) && styles.dangerOutlineButtonDisabled,
                ]}
                onPress={handleStartBulkRemove}
                disabled={selectedRecipes.size === 0 || isRemovingRecipes}
              >
                {isRemovingRecipes && (
                  <ActivityIndicator size="small" color={COLORS.error} style={{ marginRight: 8 }} />
                )}
                <Text style={styles.dangerOutlineButtonText}>Remove from saved</Text>
              </TouchableOpacity>


            </View>
          </View>
        )}
      </>
    );
  };

  // Header action - only for renaming
  const renderHeaderAction = () => {
    // Don't show any header action for system folders
    if (isSystemFolder) {
      return null;
    }

    // When renaming, show a checkmark to confirm save
    if (isRenaming) {
      const isSaveDisabled =
        isSavingFolderName || editedFolderName.trim().length === 0;
      return (
        <TouchableOpacity
          style={styles.selectButton}
          onPress={saveFolderName}
          disabled={isSaveDisabled}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          {isSavingFolderName ? (
            <ActivityIndicator size="small" color="black" />
          ) : (
            <MaterialCommunityIcons
              name="check"
              size={24}
              color={isSaveDisabled ? COLORS.textMuted : COLORS.textDark}
            />
          )}
        </TouchableOpacity>
      );
    }

    // When not renaming, show a pencil icon to start editing
    return (
      <TouchableOpacity
        style={styles.selectButton}
        onPress={handleStartRenaming}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      >
        <MaterialCommunityIcons
          name="pencil"
          size={20}
          color={COLORS.textDark}
        />
      </TouchableOpacity>
    );
  };

  return (
    <PanGestureHandler
      onHandlerStateChange={handleSwipeGesture}
      activeOffsetX={[-10, 10]}
      failOffsetY={[-5, 5]}
    >
      <Pressable style={[styles.container, { paddingTop: insets.top }]} onPress={isRenaming ? cancelRenaming : undefined}>
      {/* Custom Header */}
      <View style={styles.header}>
        {isRenaming ? (
          <TextInput
            ref={nameInputRef}
            style={[styles.headerTitle, styles.headerTitleInput]}
            value={editedFolderName}
            onChangeText={setEditedFolderName}
            // Do not auto-save on blur or submit; rely on the checkmark
            editable={!isSavingFolderName}
            maxLength={18}
            returnKeyType="done"
            blurOnSubmit={false}
          />
        ) : (
          <TouchableOpacity
            style={styles.headerTitleTouchable}
            onPress={isSystemFolder ? undefined : handleStartRenaming}
            activeOpacity={isSystemFolder ? 1 : 0.7}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            disabled={isSystemFolder}
          >
            <Text style={styles.headerTitle} numberOfLines={1}>{folderName.toUpperCase()}</Text>
          </TouchableOpacity>
        )}
        <View style={styles.headerRight}>
          {renderHeaderAction()}
        </View>
      </View>

      {/* Toolbar content wrapper - matches library.tsx savedContent */}
      <View style={styles.savedContent}>
        {/* Search button */}
        <TouchableHighlight
          style={styles.searchButtonRow}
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
              <Text style={styles.headerText}>Search</Text>
            )}
          </View>
        </TouchableHighlight>

        {/* Select button */}
        <TouchableHighlight
          style={[
            styles.toolbarRow, 
            styles.selectButtonRow,
            isSystemFolder && styles.selectButtonRowLast
          ]}
          onPress={toggleSelection}
          underlayColor="transparent"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <View style={styles.searchToolbarContent}>
            <Text style={styles.headerText}>Select</Text>
          </View>
        </TouchableHighlight>

        {/* Share Folder button */}
        <TouchableHighlight
          style={[styles.toolbarRow, styles.shareButtonRow]}
          onPress={handleShareFolder}
          underlayColor="transparent"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          disabled={isSharing}
        >
          <View style={styles.searchToolbarContent}>
            {isSharing ? (
              <ActivityIndicator size="small" color={COLORS.textDark} />
            ) : (
              <Text style={styles.headerText}>Share Folder</Text>
            )}
          </View>
        </TouchableHighlight>

        {/* Delete Folder button - only show for non-system folders */}
        {!isSystemFolder && (
          <TouchableHighlight
            style={[styles.toolbarRow, styles.deleteButtonRow]}
            onPress={handleDeleteFolder}
            underlayColor="transparent"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <View style={styles.searchToolbarContent}>
              <Text style={styles.headerText}>Delete Folder</Text>
            </View>
          </TouchableHighlight>
        )}
        
        {renameError ? <Text style={styles.renameErrorText}>{renameError}</Text> : null}
        
        {renderContent()}
      </View>
      
      <ActionMenu
        visible={!!menuRecipe}
        title={menuTitle}
        onClose={() => setMenuRecipe(null)}
        actions={[
          { label: 'Add to Prep', icon: 'silverware-fork-knife', onPress: handleMenuAddToPrep },
          { label: 'Move to another folder', icon: 'folder-move-outline', onPress: handleMenuMove },
        ]}
      />

      {/* Folder Picker Modal for moving recipes */}
      <FolderPickerModal
        visible={showFolderPicker}
        onClose={() => {
          setShowFolderPicker(false);
          if (!isSelectionMode) setSelectedRecipes(new Set()); // long-press move cancelled
        }}
        onSelectFolder={handleFolderPickerSelect}
        isLoading={isMovingRecipes}
        showStartCookingOption={false}
        onStartCooking={handleStartCookingSelectedRecipes}
        selectedRecipeCount={selectedRecipes.size}
      />

      {/* Bulk Remove Confirmation Modal */}
      <ConfirmationModal
        visible={showBulkRemoveModal}
        title="Remove from saved"
        message={`Remove ${selectedRecipes.size} recipe${selectedRecipes.size !== 1 ? 's' : ''} from your saved list?`}
        confirmLabel="Remove"
        cancelLabel="Cancel"
        onConfirm={confirmBulkRemoveSelectedRecipes}
        onCancel={() => setShowBulkRemoveModal(false)}
        destructive={false}
      />

      {/* Delete Folder Confirmation Modal */}
      <ConfirmationModal
        visible={showDeleteFolderModal}
        title="Delete Folder"
        message={`Are you sure? You'll be removing ${savedRecipes.length} recipe${savedRecipes.length !== 1 ? 's' : ''} from your saved folders.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        onConfirm={confirmDeleteFolder}
        onCancel={() => setShowDeleteFolderModal(false)}
        destructive={true}
      />
      </Pressable>
    </PanGestureHandler>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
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
  headerTitle: {
    ...screenTitleText,
    color: COLORS.textDark,
    textAlign: 'left',
  },
  headerTitleInput: {
    ...screenTitleText,
    color: COLORS.textDark,
    textAlign: 'left',
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingVertical: 0,
    paddingLeft: 18, // Match ScreenHeader titleContainer
    paddingHorizontal: 0,
    minWidth: 100, // Prevent layout shifts by maintaining minimum width
    flex: 1,
  },
  headerTitleTouchable: {
    alignItems: 'flex-start',
    paddingLeft: 18, // Match ScreenHeader titleContainer
    justifyContent: 'center',
  },
  headerRight: {
    flex: 1,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: SPACING.pageHorizontal, // Match the page horizontal padding
  },
  side: {
    width: 44,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'flex-start',
    alignItems: 'flex-start',
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.xl,
    paddingTop: '30%',
  },
  emptyText: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
    textAlign: 'left',
  },
  emptySubtext: {
    ...bodyStrongText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    textAlign: 'left',
    marginTop: SPACING.xs,
  },
  listContent: {
    // Removed paddingTop to match library.tsx positioning
    paddingBottom: 100, // Extra space for bulk actions bar
  },
  searchWrapper: {
    paddingHorizontal: SPACING.pageHorizontal,
    marginTop: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.lightGray,
    paddingHorizontal: SPACING.sm,
    // Fix height so it doesn't change between placeholder and typed text
    height: 40,
  },
  searchIcon: {
    marginRight: SPACING.xs,
  },
  searchInput: {
    // Avoid inheriting bodyText lineHeight which can misalign TextInput vertically
    fontFamily: FONT.family.body,
    fontSize: FONT.size.body,
    flex: 1,
    color: COLORS.textDark,
    paddingVertical: 0,
    height: '100%',
    textAlignVertical: 'center',
  },
  clearButton: {
    padding: 4,
  },
  // Content wrapper - matches library.tsx exactly
  savedContent: {
    flex: 1,
    paddingTop: SPACING.md, // 16px to match library.tsx exactly
  },
  // Toolbar styles - simplified to match library.tsx structure
  toolbarRow: {
    height: 40, // Match addFolderRow height from library.tsx
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    marginTop: 0, // No marginTop - inherits spacing from savedContent paddingTop
    marginBottom: 0, // No bottom margin for individual rows
  },
  searchButtonRow: {
    height: 32, // Match searchToolbar height from library.tsx
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    marginTop: 0, // No marginTop - inherits spacing from savedContent paddingTop
    marginBottom: 0, // No bottom margin for individual rows
  },
  selectButtonRow: {
    marginTop: SPACING.md, // Match addFolderRow marginTop for 16px spacing
  },
  selectButtonRowLast: {
    marginBottom: SPACING.xxxl + SPACING.contentTopMargin, // Same bottom margin as deleteButtonRow when it's the last toolbar element
  },
  shareButtonRow: {
    marginTop: SPACING.md, // Match addFolderRow marginTop for 16px spacing
  },
  deleteButtonRow: {
    width: '45%', // Smaller width for DELETE FOLDER button
    marginTop: SPACING.md, // Match addFolderRow marginTop for 16px spacing
    marginBottom: SPACING.xxxl + SPACING.contentTopMargin, // Big bottom margin for spacing from content
  },
  searchToolbarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%',
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 18, // Keep some right padding
  },
  headerText: {
    fontFamily: 'Inter',
    fontSize: 20,
    fontWeight: '400', // Non-bold variant to match library.tsx
    lineHeight: 26, // Match headerText lineHeight from library.tsx
    color: COLORS.textDark,
    flex: 1,
    textAlign: 'left', // Ensure left alignment
    textAlignVertical: 'center',
    paddingVertical: 0, // Match element inspector showing padding: 0 for library.tsx
  },

  toolbarDivider: {
    width: 1,
    height: '100%',
    backgroundColor: '#D9D5CC',
  },
  // Card styles to match mise.tsx
  card: {
    backgroundColor: 'transparent',
    borderBottomWidth: 1,
    borderBottomColor: '#000000',
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    position: 'relative',
  },
  cardContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: '100%',
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 18, // Keep some right padding
  },
  trashIcon: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    padding: 4,
  },
  cardWithMinHeight: {
    height: 64,
  },
  cardSelected: {
    // No border styling - only checkbox indicates selection
  },
  cardTextContainer: {
    flex: 1,
  },
  cardTitle: {
    ...bodyText,
    fontSize: FONT.size.body,
    color: COLORS.textDark,
    lineHeight: 19,
    marginBottom: SPACING.xs,
  },
  servingsText: {
    ...bodyText,
    fontSize: FONT.size.caption,
    color: COLORS.textMuted,
    fontWeight: '400',
  },
  selectionIndicator: {
    marginRight: SPACING.md,
  },
  selectButton: {
    padding: SPACING.xs,
    justifyContent: 'center',
    alignItems: 'center',
  },
  bulkActionsBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxl,
    backgroundColor: '#DEF6FF', // Lighter blue background
    borderTopWidth: 1,
    borderTopColor: '#000000',
  },
  bulkActionsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
  },
  selectedCountText: {
    ...bodyStrongText,
    color: COLORS.textDark,
    fontSize: FONT.size.lg,
    textAlign: 'left', // Left align like toolbar buttons
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 18, // Keep some right padding like toolbar buttons
  },
  closeSelectionButton: {
    padding: SPACING.xs,
  },
  closeSelectionText: {
    ...bodyStrongText,
    color: COLORS.textDark,
    fontSize: FONT.size.lg,
    textAlign: 'center',
  },
  bulkActionsButtonsStack: {
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    paddingLeft: 0, // Remove left padding for true left alignment
    paddingRight: 18, // Keep some right padding like toolbar buttons
    height: 80, // Adjusted for 24px buttons (24*3 + spacing = ~80px)
    justifyContent: 'space-between', // Distribute space evenly like toolbar
  },
  primaryActionButton: {
    height: 24, // Match toolbar button height for consistency
    backgroundColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    width: 'auto', // Width based on content, not full width
  },
  primaryActionButtonDisabled: {
    opacity: 0.6, // Match the lighter grey inactive state of "Remove from saved"
  },
  primaryActionButtonText: {
    fontFamily: 'Inter',
    fontSize: 18,
    fontWeight: '400', // Match SEARCH/SELECT non-bold weight
    lineHeight: 22,
    color: COLORS.textDark,
    flex: 1,
    textAlign: 'left', // Match SEARCH/SELECT left alignment
  },
  secondaryOutlineButton: {
    height: 24, // Match SEARCH/SELECT button height
    backgroundColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    width: 'auto', // Width based on content, not full width
  },
  secondaryOutlineButtonText: {
    fontFamily: 'Inter',
    fontSize: 18,
    fontWeight: '400', // Match SEARCH/SELECT non-bold weight
    lineHeight: 22,
    color: COLORS.textDark,
    flex: 1,
    textAlign: 'left', // Match SEARCH/SELECT left alignment
  },
  dangerOutlineButton: {
    height: 24, // Match toolbar button height for consistency
    backgroundColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    width: 'auto', // Width based on content, not full width
  },
  dangerOutlineButtonDisabled: {
    borderColor: COLORS.error,
    opacity: 0.6,
  },
  dangerOutlineButtonText: {
    fontFamily: 'Inter',
    fontSize: 18,
    fontWeight: '400', // Match SEARCH/SELECT non-bold weight
    lineHeight: 22,
    color: COLORS.textDark,
    flex: 1,
    textAlign: 'left', // Match SEARCH/SELECT left alignment
  },
  errorText: {
    ...bodyText,
    color: COLORS.error,
    textAlign: 'center',
    marginTop: SPACING.lg,
  },
  renameErrorText: {
    ...bodyText,
    color: COLORS.error,
    textAlign: 'center',
    marginTop: SPACING.xs,
    marginBottom: SPACING.xs,
  },
  // New styles for search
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
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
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
  headerPlaceholder: {
    // Invisible placeholder to maintain consistent spacing when search is not active
    height: 24 + SPACING.sm, // lineHeight (24) + marginBottom (8) to match searchResultsHeader exactly
  },
  searchResultsList: {
    // Match listContent style for consistent sizing and positioning
    paddingBottom: 100, // Extra space for bulk actions bar
  },
  searchResultsFlatList: {
    maxHeight: '100%', // Allow FlatList to take full height of container and scroll
  } as ViewStyle,
  noSearchResults: {
    alignItems: 'flex-start',
    paddingVertical: SPACING.xl,
    width: '90%',
    alignSelf: 'flex-start', // Left align to screen edge
    marginLeft: '5%', // Offset to account for 90% width
    paddingLeft: 0, // Remove left padding for perfect alignment
    paddingRight: 18, // Match other elements' right padding
  },
}); 