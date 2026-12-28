/**
 * Grocery list v2: response types for /api/grocery and pure helpers used by the
 * Prep tab (share text, optimistic cache updates). See server/routes/grocery.ts.
 */

export type GrocerySource = { recipeId: string; recipeTitle: string; text: string };

export type GroceryRow = {
  /** `item:<key>` for recipe rows, `manual:<uuid>` for manual rows. */
  id: string;
  kind: 'recipe' | 'manual';
  key: string | null;
  name: string;
  qtyText: string;
  qty: number | null;
  optional: boolean;
  checked: boolean;
  sources: GrocerySource[];
};

export type GrocerySection = { aisle: string; label: string; items: GroceryRow[] };

export type GroceryList = {
  sections: GrocerySection[];
  hiddenPantryCount: number;
  recipes: { id: string; title: string }[];
};

export type PantryItem = { key: string; name: string; aisle: string };
export type PantryPayload = { items: PantryItem[]; suggestions: PantryItem[] };

/** Manual row ids in the list are `manual:<uuid>`; the manual endpoints want the bare uuid. */
export function manualIdFromRowId(rowId: string): string {
  return rowId.startsWith('manual:') ? rowId.slice('manual:'.length) : rowId;
}

/** Catalog names are lowercase ("lemons"); show them sentence-cased ("Lemons"). */
export function displayName(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1) : trimmed;
}

/** Unchecked rows first, checked rows sink to the bottom; server order otherwise kept. */
export function orderRows(rows: GroceryRow[]): GroceryRow[] {
  return [...rows.filter((r) => !r.checked), ...rows.filter((r) => r.checked)];
}

export function countRows(list: GroceryList | undefined): number {
  return list ? list.sections.reduce((n, s) => n + s.items.length, 0) : 0;
}

/** Return a copy of the list with one row's checked flag set. */
export function setRowChecked(list: GroceryList, rowId: string, checked: boolean): GroceryList {
  return {
    ...list,
    sections: list.sections.map((s) =>
      s.items.some((r) => r.id === rowId)
        ? { ...s, items: s.items.map((r) => (r.id === rowId ? { ...r, checked } : r)) }
        : s,
    ),
  };
}

/** Return a copy of the list without rows matching `pred`; empty sections are dropped. */
export function removeRows(list: GroceryList, pred: (row: GroceryRow) => boolean): GroceryList {
  return {
    ...list,
    sections: list.sections
      .map((s) => ({ ...s, items: s.items.filter((r) => !pred(r)) }))
      .filter((s) => s.items.length > 0),
  };
}

/** Optimistic "Always have this": the recipe row leaves the list and joins the hidden count. */
export function moveKeyToPantry(list: GroceryList, key: string): GroceryList {
  const hadRow = list.sections.some((s) => s.items.some((r) => r.kind === 'recipe' && r.key === key));
  const next = removeRows(list, (r) => r.kind === 'recipe' && r.key === key);
  return hadRow ? { ...next, hiddenPantryCount: list.hiddenPantryCount + 1 } : next;
}

/** Plain-text grocery list for the share sheet. Checked items are left out. */
export function buildGroceryShareText(list: GroceryList): string {
  const lines: string[] = ['GROCERY LIST', ''];

  if (list.recipes.length > 0) {
    lines.push('For these recipes:');
    for (const r of list.recipes) lines.push(`- ${r.title}`);
    lines.push('');
  }

  for (const section of list.sections) {
    const rows = section.items.filter((r) => !r.checked);
    if (rows.length === 0) continue;
    lines.push(section.label.toUpperCase());
    for (const r of rows) {
      const name = displayName(r.name);
      lines.push(r.qtyText ? `${name} — ${r.qtyText}` : name);
    }
    lines.push('');
  }

  lines.push('Made with help from Olea');
  return lines.join('\n');
}

/** Optimistically add a just-typed manual item under "Other" until the server files it. */
export function addPendingManualRow(list: GroceryList, text: string): GroceryList {
  const row: GroceryRow = {
    id: `manual:pending-${Date.now()}`, kind: 'manual', key: null, name: text, qtyText: '', qty: null,
    optional: false, checked: false, sources: [],
  };
  const sections = list.sections.some((s) => s.aisle === 'other')
    ? list.sections.map((s) => (s.aisle === 'other' ? { ...s, items: [...s.items, row] } : s))
    : [...list.sections, { aisle: 'other', label: 'Other', items: [row] }];
  return { ...list, sections };
}
