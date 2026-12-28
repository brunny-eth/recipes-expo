// The user's unit preference (US or metric) for the grocery list. Stored on the device;
// defaults to the phone's region setting.
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';

export type UnitSystem = 'us' | 'metric';

const STORAGE_KEY = 'unit_system';

function regionDefault(): UnitSystem {
  try {
    return getLocales()[0]?.measurementSystem === 'us' ? 'us' : 'metric';
  } catch {
    return 'us';
  }
}

let current: UnitSystem = regionDefault();
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Read the saved preference once; later calls reuse the same promise. */
export function ensureUnitSystemLoaded(): Promise<void> {
  if (!loaded) {
    loaded = AsyncStorage.getItem(STORAGE_KEY)
      .then((v) => {
        if (v === 'us' || v === 'metric') {
          current = v;
          listeners.forEach((l) => l());
        }
      })
      .catch(() => {});
  }
  return loaded;
}

export function getUnitSystem(): UnitSystem {
  return current;
}

export async function setUnitSystem(next: UnitSystem): Promise<void> {
  current = next;
  listeners.forEach((l) => l());
  try {
    await AsyncStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Preference still applies for this session.
  }
}

export function useUnitSystem(): UnitSystem {
  ensureUnitSystemLoaded();
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getUnitSystem,
  );
}
