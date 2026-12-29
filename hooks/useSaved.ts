/**
 * Library data layer (TanStack Query): folders, one folder, a folder's recipes, all
 * saved recipes (search), and the Prep list. Server: server/routes/saved.ts, mise.ts.
 *
 * Keys (all user-scoped, cleared on sign-out):
 *   ['folders', userId]                 folder list
 *   ['folder', userId, folderId]        one folder's details
 *   ['folderRecipes', userId, folderId] recipes in a folder
 *   ['savedRecipes', userId]            every saved recipe (Library search)
 *   ['mise', userId]                    Prep list
 *   ['recipe', userId, id]              one recipe row (hooks/useRecipe.ts)
 *
 * Screens show cached data immediately and refresh in the background. After a write
 * elsewhere, call invalidateSaved() / invalidateMise() so the lists catch up.
 */
import { useCallback, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import { QueryKey, UseQueryResult, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { useAuth } from '@/context/AuthContext';
import { SavedFolder, SavedFolderDetail, SavedRecipe } from '@/lib/saved';
import { invalidateGrocery } from '@/hooks/useGrocery';
import type { MiseRecipe } from '@/lib/mise';

export const foldersKey = (userId: string | null) => ['folders', userId] as const;
export const folderKey = (userId: string | null, folderId: number | null) => ['folder', userId, folderId] as const;
export const folderRecipesKey = (userId: string | null, folderId: number | null) =>
  ['folderRecipes', userId, folderId] as const;
export const savedRecipesKey = (userId: string | null) => ['savedRecipes', userId] as const;
export const miseKey = (userId: string | null) => ['mise', userId] as const;

function useUserId(): string | null {
  const { session } = useAuth();
  return session?.user?.id ?? null;
}

const uid = (userId: string) => `userId=${encodeURIComponent(userId)}`;

// ---------- fetchers (also used outside React, e.g. cook mode) ----------

export async function fetchMiseRecipes(userId: string, signal?: AbortSignal): Promise<MiseRecipe[]> {
  const res = await api<{ recipes?: MiseRecipe[] }>(`/api/mise/recipes?${uid(userId)}`, { signal });
  return res?.recipes ?? [];
}

/** Latest Prep list from the server; also refreshes the cache Prep reads from. */
export function fetchMiseRecipesFresh(userId: string): Promise<MiseRecipe[]> {
  return queryClient.fetchQuery({
    queryKey: miseKey(userId),
    queryFn: ({ signal }) => fetchMiseRecipes(userId, signal),
    staleTime: 0,
  });
}

export async function fetchFolderRecipes(userId: string, folderId: number, signal?: AbortSignal): Promise<SavedRecipe[]> {
  return (
    (await api<{ recipes?: SavedRecipe[] }>(`/api/saved/folders/${folderId}/recipes?${uid(userId)}`, { signal }))?.recipes ?? []
  );
}

/** Latest recipes in a folder; also refreshes the cache the folder screen reads from. */
export function fetchFolderRecipesFresh(userId: string, folderId: number): Promise<SavedRecipe[]> {
  return queryClient.fetchQuery({
    queryKey: folderRecipesKey(userId, folderId),
    queryFn: ({ signal }) => fetchFolderRecipes(userId, folderId, signal),
    staleTime: 0,
  });
}

// ---------- queries ----------

export function useFolders(opts: { enabled?: boolean } = {}) {
  const userId = useUserId();
  return useQuery({
    queryKey: foldersKey(userId),
    queryFn: async ({ signal }) =>
      (await api<{ folders?: SavedFolder[] }>(`/api/saved/folders?${uid(userId!)}`, { signal }))?.folders ?? [],
    enabled: !!userId && opts.enabled !== false,
  });
}

export function useFolder(folderId: number | null) {
  const userId = useUserId();
  return useQuery({
    queryKey: folderKey(userId, folderId),
    queryFn: async ({ signal }) =>
      (await api<{ folder: SavedFolderDetail }>(`/api/saved/folders/${folderId}?${uid(userId!)}`, { signal })).folder,
    enabled: !!userId && folderId != null,
  });
}

export function useFolderRecipes(folderId: number | null) {
  const userId = useUserId();
  return useQuery({
    queryKey: folderRecipesKey(userId, folderId),
    queryFn: ({ signal }) => fetchFolderRecipes(userId!, folderId!, signal),
    enabled: !!userId && folderId != null,
  });
}

export function useSavedRecipes() {
  const userId = useUserId();
  return useQuery({
    queryKey: savedRecipesKey(userId),
    queryFn: async ({ signal }) =>
      (await api<{ recipes?: SavedRecipe[] }>(`/api/saved/recipes?${uid(userId!)}`, { signal }))?.recipes ?? [],
    enabled: !!userId,
  });
}

export function useMiseRecipes() {
  const userId = useUserId();
  return useQuery({
    queryKey: miseKey(userId),
    queryFn: ({ signal }) => fetchMiseRecipes(userId!, signal),
    enabled: !!userId,
  });
}

/**
 * Refetch when the screen comes back into focus, but only if the data is stale
 * (older than the default 30 s, or invalidated by a write). The first focus is
 * skipped: mounting already fetched.
 */
export function useRefetchOnFocus(...queries: Pick<UseQueryResult, 'refetch' | 'isStale'>[]) {
  const first = useRef(true);
  const ref = useRef(queries);
  ref.current = queries;
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      ref.current.forEach((q) => {
        if (q.isStale) q.refetch();
      });
    }, []),
  );
}

// ---------- invalidation (safe to call from anywhere) ----------

const userScoped = (prefix: string, userId?: string | null): QueryKey => (userId ? [prefix, userId] : [prefix]);

/** Folders, folder contents, Library search and recipe rows changed (save, unsave, move, rename, fork...). */
export function invalidateSaved(userId?: string | null): Promise<void> {
  return Promise.all(
    ['folders', 'folder', 'folderRecipes', 'savedRecipes', 'recipe'].map((p) =>
      queryClient.invalidateQueries({ queryKey: userScoped(p, userId) }),
    ),
  ).then(() => undefined);
}

/** The Prep list changed; the grocery list is built from it, so refresh that too. */
export function invalidateMise(userId?: string | null): Promise<void> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: userScoped('mise', userId) }),
    invalidateGrocery(userId),
  ]).then(() => undefined);
}
