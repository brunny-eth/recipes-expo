import { describe, it, expect } from 'vitest';
import {
  addPendingManualRow,
  buildGroceryShareText,
  countRows,
  displayName,
  GroceryList,
  GroceryRow,
  manualIdFromRowId,
  moveKeyToPantry,
  orderRows,
  removeRows,
  setRowChecked,
} from '../../lib/grocery';
import { legacyPantryNames, migrationFlagKey } from '../../lib/groceryMigration';

const row = (over: Partial<GroceryRow>): GroceryRow => ({
  id: `item:${over.key ?? over.name}`,
  kind: 'recipe',
  key: over.name ?? null,
  name: 'x',
  qtyText: '',
  qty: null,
  optional: false,
  checked: false,
  sources: [],
  ...over,
});

const sample = (): GroceryList => ({
  sections: [
    {
      aisle: 'produce',
      label: 'Produce',
      items: [
        row({ name: 'lemons', key: 'lemon', qtyText: '2', qty: 2 }),
        row({ name: 'mint', key: 'mint', qtyText: '1 bunch', qty: 1, checked: true }),
      ],
    },
    {
      aisle: 'pantry',
      label: 'Pantry',
      items: [
        row({ name: 'olive oil', key: 'olive oil', qtyText: '½ cup', qty: 0.5 }),
        row({ name: 'water crackers', key: 'water crackers', optional: true }),
      ],
    },
    {
      aisle: 'other',
      label: 'Other',
      items: [row({ id: 'manual:abc-123', kind: 'manual', key: null, name: 'Paper towels' })],
    },
  ],
  hiddenPantryCount: 3,
  recipes: [
    { id: 'r1', title: 'Lemon Salmon' },
    { id: 'r2', title: 'Tabbouleh' },
  ],
});

describe('buildGroceryShareText', () => {
  it('lists recipes, then sections with name — qty lines, skipping checked items', () => {
    expect(buildGroceryShareText(sample())).toBe(
      [
        'GROCERY LIST',
        '',
        'For these recipes:',
        '- Lemon Salmon',
        '- Tabbouleh',
        '',
        'PRODUCE',
        'Lemons — 2',
        '',
        'PANTRY',
        'Olive oil — ½ cup',
        'Water crackers',
        '',
        'OTHER',
        'Paper towels',
        '',
        'Made with help from Olea',
      ].join('\n'),
    );
  });

  it('drops sections whose items are all checked and omits the recipe block when empty', () => {
    const list: GroceryList = {
      sections: [{ aisle: 'produce', label: 'Produce', items: [row({ name: 'mint', checked: true })] }],
      hiddenPantryCount: 0,
      recipes: [],
    };
    expect(buildGroceryShareText(list)).toBe('GROCERY LIST\n\nMade with help from Olea');
  });
});

describe('row helpers', () => {
  it('manualIdFromRowId strips the manual: prefix only', () => {
    expect(manualIdFromRowId('manual:abc-123')).toBe('abc-123');
    expect(manualIdFromRowId('abc-123')).toBe('abc-123');
  });

  it('displayName sentence-cases and trims', () => {
    expect(displayName('lemons')).toBe('Lemons');
    expect(displayName('  green onions ')).toBe('Green onions');
    expect(displayName('')).toBe('');
  });

  it('orderRows sinks checked rows and keeps server order otherwise', () => {
    const rows = [row({ name: 'a', checked: true }), row({ name: 'b' }), row({ name: 'c' })];
    expect(orderRows(rows).map((r) => r.name)).toEqual(['b', 'c', 'a']);
  });

  it('setRowChecked returns a new list with only that row changed', () => {
    const list = sample();
    const next = setRowChecked(list, 'item:lemon', true);
    expect(next.sections[0].items[0].checked).toBe(true);
    expect(list.sections[0].items[0].checked).toBe(false);
    expect(next.sections[1]).toBe(list.sections[1]);
  });

  it('removeRows drops empty sections', () => {
    const next = removeRows(sample(), (r) => r.kind === 'manual');
    expect(next.sections.map((s) => s.aisle)).toEqual(['produce', 'pantry']);
    expect(countRows(next)).toBe(4);
  });

  it('moveKeyToPantry removes the recipe row and bumps the hidden count', () => {
    const next = moveKeyToPantry(sample(), 'olive oil');
    expect(next.sections[1].items.map((r) => r.key)).toEqual(['water crackers']);
    expect(next.hiddenPantryCount).toBe(4);
    expect(moveKeyToPantry(sample(), 'nope').hiddenPantryCount).toBe(3);
  });

  it('countRows handles undefined', () => {
    expect(countRows(undefined)).toBe(0);
    expect(countRows(sample())).toBe(5);
  });
});

describe('legacyPantryNames', () => {
  it('returns the legacy list only when the filter was enabled', () => {
    const list = JSON.stringify(['salt', 'black pepper', ' Salt ', '', 42, 'olive oil']);
    expect(legacyPantryNames('true', list)).toEqual(['salt', 'black pepper', 'olive oil']);
    expect(legacyPantryNames('false', list)).toEqual([]);
    expect(legacyPantryNames(null, list)).toEqual([]);
  });

  it('falls back to server defaults for missing or malformed data', () => {
    expect(legacyPantryNames('true', null)).toEqual([]);
    expect(legacyPantryNames('true', '[]')).toEqual([]);
    expect(legacyPantryNames('true', '{not json')).toEqual([]);
    expect(legacyPantryNames('true', '{"a":1}')).toEqual([]);
  });

  it('uses a per-user flag key', () => {
    expect(migrationFlagKey('u1')).toBe('grocery_v2_migrated:u1');
  });
});

describe('addPendingManualRow', () => {
  it('adds a pending row under Other, creating the section if needed', () => {
    const empty = { sections: [], hiddenPantryCount: 0, recipes: [] };
    const a = addPendingManualRow(empty as any, 'paper towels');
    expect(a.sections).toHaveLength(1);
    expect(a.sections[0]).toMatchObject({ aisle: 'other', label: 'Other' });
    expect(a.sections[0].items[0]).toMatchObject({ name: 'paper towels', kind: 'manual', checked: false });
    expect(a.sections[0].items[0].id.startsWith('manual:pending-')).toBe(true);
    const b = addPendingManualRow(a, 'foil');
    expect(b.sections).toHaveLength(1);
    expect(b.sections[0].items.map((r: { name: string }) => r.name)).toEqual(['paper towels', 'foil']);
  });
});
