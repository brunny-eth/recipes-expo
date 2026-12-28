/**
 * Grocery list v2 data layer (TanStack Query). Server: server/routes/grocery.ts.
 *
 * Query keys: ['grocery', userId] for the list, ['pantry', userId] for the pantry.
 * Anything that changes what's on the list invalidates ['grocery', userId].
 */
import { useEffect } from 'react';
import { ensureUnitSystemLoaded, getUnitSystem } from '@/lib/units';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, isApiError } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { useAuth } from '@/context/AuthContext';
import {
  GroceryList,
  GroceryRow,
  PantryItem,
  PantryPayload,
  manualIdFromRowId,
  moveKeyToPantry,
  removeRows,
  addPendingManualRow,
  setRowChecked,
} from '@/lib/grocery';
import { legacyPantryNames, LEGACY_STAPLES_ENABLED_KEY, LEGACY_STAPLES_LIST_KEY, migrationFlagKey } from '@/lib/groceryMigration';
import { loadManualItems, deleteManualItem } from '@/utils/manualGroceryStorage';
import { logger } from '@/utils/logger';

export const groceryKey = (userId: string | null) => ['grocery', userId] as const;
export const pantryKey = (userId: string | null) => ['pantry', userId] as const;

type ErrorCallback = (message: string) => void;
export type GroceryMutationOptions = { onError?: ErrorCallback };

function useUserId(): string | null {
  const { session } = useAuth();
  return session?.user?.id ?? null;
}

function q(userId: string) {
  return `userId=${encodeURIComponent(userId)}`;
}

/** A short message suitable for an inline notice. Uses the server's text for 4xx. */
export function groceryErrorMessage(err: unknown, fallback: string): string {
  if (isApiError(err, 'http') && err.status && err.status >= 400 && err.status < 500 && err.message) return err.message;
  if (isApiError(err, 'offline')) return "You're offline. Try again when you're connected.";
  return fallback;
}

/** Mark the grocery list stale (refetches if it's on screen). Safe to call from anywhere. */
export function invalidateGrocery(userId?: string | null): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: userId ? groceryKey(userId) : ['grocery'] });
}

// ---------- list ----------

export function useGroceryList() {
  const userId = useUserId();
  return useQuery({
    queryKey: groceryKey(userId),
    queryFn: async ({ signal }) => {
      await ensureUnitSystemLoaded();
      return api<GroceryList>(`/api/grocery/list?${q(userId!)}&units=${getUnitSystem()}`, { signal });
    },
    enabled: !!userId,
    // App returning to the foreground (see lib/queryClient wireAppStateFocus).
    refetchOnWindowFocus: true,
  });
}

/** Check/uncheck a row (recipe or manual). Optimistic; flips back on failure. */
export function useToggleGroceryRow(opts: GroceryMutationOptions = {}) {
  const userId = useUserId();
  const qc = useQueryClient();
  const key = groceryKey(userId);
  return useMutation({
    mutationFn: async ({ row, checked }: { row: GroceryRow; checked: boolean }) => {
      if (!userId) throw new Error('Not signed in');
      if (row.kind === 'manual') {
        await api(`/api/grocery/manual/${encodeURIComponent(manualIdFromRowId(row.id))}`, {
          method: 'PATCH',
          body: { userId, checked },
        });
      } else {
        await api('/api/grocery/check', { method: 'POST', body: { userId, key: row.key, checked, qty: row.qty } });
      }
    },
    onMutate: async ({ row, checked }) => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<GroceryList>(key, (old) => (old ? setRowChecked(old, row.id, checked) : old));
    },
    onError: (err, { row, checked }) => {
      // Flip just this row back rather than restoring a snapshot, so other quick taps survive.
      qc.setQueryData<GroceryList>(key, (old) => (old ? setRowChecked(old, row.id, !checked) : old));
      opts.onError?.(groceryErrorMessage(err, "Couldn't update that item. Try again."));
    },
  });
}

export function useAddManualItem(opts: GroceryMutationOptions = {}) {
  const userId = useUserId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (text: string) => {
      if (!userId) throw new Error('Not signed in');
      return api<{ id: string }>('/api/grocery/manual', { method: 'POST', body: { userId, text } });
    },
    // Show it immediately (under Other); the server files it in the right aisle on the next fetch.
    onMutate: async (text) => {
      const key = groceryKey(userId);
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<GroceryList>(key, (old) => (old ? addPendingManualRow(old, text) : old));
    },
    onError: (err) => opts.onError?.(groceryErrorMessage(err, "Couldn't add that item. Try again.")),
    onSettled: () => qc.invalidateQueries({ queryKey: groceryKey(userId) }),
  });
}

export function useDeleteManualItem(opts: GroceryMutationOptions = {}) {
  const userId = useUserId();
  const qc = useQueryClient();
  const key = groceryKey(userId);
  return useMutation({
    mutationFn: async (row: GroceryRow) => {
      if (!userId) throw new Error('Not signed in');
      await api(`/api/grocery/manual/${encodeURIComponent(manualIdFromRowId(row.id))}?${q(userId)}`, { method: 'DELETE' });
    },
    onMutate: async (row) => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<GroceryList>(key, (old) => (old ? removeRows(old, (r) => r.id === row.id) : old));
    },
    onError: (err) => {
      opts.onError?.(groceryErrorMessage(err, "Couldn't remove that item. Try again."));
      qc.invalidateQueries({ queryKey: key });
    },
  });
}

/** Unchecks recipe rows and deletes checked manual rows (server semantics). */
export function useClearChecked(opts: GroceryMutationOptions = {}) {
  const userId = useUserId();
  const qc = useQueryClient();
  const key = groceryKey(userId);
  return useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error('Not signed in');
      await api(`/api/grocery/checked?${q(userId)}`, { method: 'DELETE' });
    },
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<GroceryList>(key, (old) => {
        if (!old) return old;
        return {
          ...old,
          sections: old.sections.map((s) => ({ ...s, items: s.items.map((r) => (r.checked ? { ...r, checked: false } : r)) })),
        };
      });
    },
    onError: (err) => opts.onError?.(groceryErrorMessage(err, "Couldn't uncheck items. Try again.")),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

// ---------- pantry ----------

export function usePantry(enabled = true) {
  const userId = useUserId();
  return useQuery({
    queryKey: pantryKey(userId),
    queryFn: ({ signal }) => api<PantryPayload>(`/api/grocery/pantry?${q(userId!)}`, { signal }),
    enabled: enabled && !!userId,
  });
}

/** Catalog search for the pantry screen. Pass an already-debounced term. */
export function useGrocerySearch(term: string) {
  const t = term.trim().toLowerCase();
  return useQuery({
    queryKey: ['grocery-search', t],
    queryFn: ({ signal }) => api<{ items: PantryItem[] }>(`/api/grocery/search?q=${encodeURIComponent(t)}`, { signal }),
    enabled: t.length >= 2,
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });
}

type PantryAddVars = { key: string; name?: string } | { text: string };

export function useAddToPantry(opts: GroceryMutationOptions = {}) {
  const userId = useUserId();
  const qc = useQueryClient();
  const pKey = pantryKey(userId);
  const gKey = groceryKey(userId);
  return useMutation({
    mutationFn: async (vars: PantryAddVars) => {
      if (!userId) throw new Error('Not signed in');
      const body = 'key' in vars ? { userId, key: vars.key } : { userId, text: vars.text };
      return api<PantryPayload>('/api/grocery/pantry', { method: 'POST', body });
    },
    onMutate: async (vars) => {
      if (!('key' in vars)) return { prevPantry: undefined, prevList: undefined };
      await Promise.all([qc.cancelQueries({ queryKey: pKey }), qc.cancelQueries({ queryKey: gKey })]);
      const prevPantry = qc.getQueryData<PantryPayload>(pKey);
      const prevList = qc.getQueryData<GroceryList>(gKey);
      if (prevPantry && !prevPantry.items.some((i) => i.key === vars.key)) {
        const fromSuggestion = prevPantry.suggestions.find((s) => s.key === vars.key);
        const item: PantryItem = fromSuggestion ?? { key: vars.key, name: vars.name ?? vars.key, aisle: 'other' };
        qc.setQueryData<PantryPayload>(pKey, {
          items: [...prevPantry.items, item].sort((a, b) => a.name.localeCompare(b.name)),
          suggestions: prevPantry.suggestions.filter((s) => s.key !== vars.key),
        });
      }
      if (prevList) qc.setQueryData<GroceryList>(gKey, moveKeyToPantry(prevList, vars.key));
      return { prevPantry, prevList };
    },
    onSuccess: (payload) => {
      qc.setQueryData(pKey, payload);
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prevPantry) qc.setQueryData(pKey, ctx.prevPantry);
      if (ctx?.prevList) qc.setQueryData(gKey, ctx.prevList);
      opts.onError?.(groceryErrorMessage(err, "Couldn't add that to your pantry. Try again."));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: gKey }),
  });
}

export function useRemoveFromPantry(opts: GroceryMutationOptions = {}) {
  const userId = useUserId();
  const qc = useQueryClient();
  const pKey = pantryKey(userId);
  const gKey = groceryKey(userId);
  return useMutation({
    mutationFn: async (key: string) => {
      if (!userId) throw new Error('Not signed in');
      return api<PantryPayload>(`/api/grocery/pantry/${encodeURIComponent(key)}?${q(userId)}`, { method: 'DELETE' });
    },
    onMutate: async (key) => {
      await qc.cancelQueries({ queryKey: pKey });
      const prevPantry = qc.getQueryData<PantryPayload>(pKey);
      if (prevPantry) qc.setQueryData<PantryPayload>(pKey, { ...prevPantry, items: prevPantry.items.filter((i) => i.key !== key) });
      return { prevPantry };
    },
    onSuccess: (payload) => {
      qc.setQueryData(pKey, payload);
    },
    onError: (err, _key, ctx) => {
      if (ctx?.prevPantry) qc.setQueryData(pKey, ctx.prevPantry);
      opts.onError?.(groceryErrorMessage(err, "Couldn't remove that from your pantry. Try again."));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: gKey }),
  });
}

// ---------- one-time migration from on-device storage ----------

const migrationsInFlight = new Set<string>();

/**
 * First run per user: seed the server pantry (legacy on-device staples if they were
 * enabled, else server defaults) and move legacy on-device manual items to the server.
 * The flag is set only after everything succeeded; otherwise it retries next mount.
 */
export function usePantryInit() {
  const userId = useUserId();
  const qc = useQueryClient();

  useEffect(() => {
    if (!userId || migrationsInFlight.has(userId)) return;
    migrationsInFlight.add(userId);

    (async () => {
      try {
        const flag = migrationFlagKey(userId);
        if (await AsyncStorage.getItem(flag)) return;

        const [[, enabledRaw], [, listRaw]] = await AsyncStorage.multiGet([LEGACY_STAPLES_ENABLED_KEY, LEGACY_STAPLES_LIST_KEY]);
        const names = legacyPantryNames(enabledRaw, listRaw);
        const pantry = await api<PantryPayload>('/api/grocery/pantry/init', {
          method: 'POST',
          body: names.length ? { userId, names } : { userId },
          timeoutMs: 60_000,
        });
        qc.setQueryData(pantryKey(userId), pantry);

        // Remove each local item as soon as the server has it, so a retry never duplicates.
        const manual = await loadManualItems();
        for (const item of manual) {
          const text = item.itemText?.trim();
          if (text) await api('/api/grocery/manual', { method: 'POST', body: { userId, text } });
          await deleteManualItem(item.id);
        }

        await AsyncStorage.setItem(flag, new Date().toISOString());
        await AsyncStorage.multiRemove([LEGACY_STAPLES_ENABLED_KEY, LEGACY_STAPLES_LIST_KEY]).catch(() => {});
        await invalidateGrocery(userId);
      } catch (err) {
        logger.warn('Grocery v2 migration failed; will retry', {
          scope: 'grocery',
          user_id: userId,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        migrationsInFlight.delete(userId);
      }
    })();
  }, [userId, qc]);
}
