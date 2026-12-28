/** Pure helpers for the one-time move from on-device grocery prefs to the server (grocery v2). */

export const LEGACY_STAPLES_ENABLED_KEY = 'household_staples_enabled';
export const LEGACY_STAPLES_LIST_KEY = 'household_staples_filter';

export const migrationFlagKey = (userId: string) => `grocery_v2_migrated:${userId}`;

/**
 * Names to seed the pantry with from the legacy "leave items out of your groceries"
 * settings. Empty means "let the server apply its defaults": the filter was off,
 * never set, empty, or unreadable.
 */
export function legacyPantryNames(enabledRaw: string | null, listRaw: string | null): string[] {
  if (enabledRaw !== 'true' || !listRaw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(listRaw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const v of parsed) {
    if (typeof v !== 'string') continue;
    const name = v.trim();
    const k = name.toLowerCase();
    if (!name || seen.has(k)) continue;
    seen.add(k);
    names.push(name);
  }
  return names;
}
