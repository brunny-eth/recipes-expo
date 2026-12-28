/**
 * Shared TanStack Query client. One instance for the whole app so non-React code
 * (sign-out, invalidation helpers) can reach the same cache.
 */
import { AppState, AppStateStatus, Platform } from 'react-native';
import { QueryClient, focusManager } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});

let focusWired = false;

/**
 * Tell TanStack Query when the app comes back to the foreground, so active queries
 * that are stale refetch. Call once at startup; returns an unsubscribe.
 */
export function wireAppStateFocus(): () => void {
  if (focusWired || Platform.OS === 'web') return () => {};
  focusWired = true;
  const sub = AppState.addEventListener('change', (status: AppStateStatus) => {
    focusManager.setFocused(status === 'active');
  });
  return () => {
    focusWired = false;
    sub.remove();
  };
}
