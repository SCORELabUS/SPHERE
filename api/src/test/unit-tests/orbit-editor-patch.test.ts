import { describe, expect, it } from 'vitest';
import {
  applyJsonPatch,
  applyOrder,
  applyTextEdits,
  MAX_PATCH_OPERATIONS,
  parseJsonPatch,
  parseYaml,
  PatchError,
  placeNewEntries,
  writePatchedYaml,
  yamlSyntaxError,
} from '../../main/services/orbit/orbitEditorPatch';

const PRICING = `saasName: Petclinic
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2025-09-19"
currency: EUR
# Features first, as the editor writes them
features:
  pets:
    description: Pets description that is long enough to be folded by a YAML writer set to the usual width of eighty columns
    valueType: BOOLEAN
    defaultValue: true
    type: DOMAIN
  calendar:
    description: Calendar
    valueType: BOOLEAN
    defaultValue: false
    type: INFORMATION
plans:
  BASIC:
    price: 0.0 # free forever
    features:
  GOLD:
    price: 10.0
    features:
      calendar:
        value: true
`;

/** Lines of `after` that are not in `before`, and the other way round. */
function changedLines(before: string, after: string) {
  const a = before.split('\n');
  const b = after.split('\n');
  return { added: b.filter(line => !a.includes(line)), removed: a.filter(line => !b.includes(line)) };
}

describe('ORBIT editor patches', () => {
  describe('parseJsonPatch', () => {
    it('accepts the RFC 6902 operations', () => {
      const ops = parseJsonPatch([
        { op: 'add', path: '/plans/PRO', value: { price: 5 } },
        { op: 'remove', path: '/plans/BASIC' },
        { op: 'replace', path: '/currency', value: 'USD' },
        { op: 'copy', from: '/plans/GOLD', path: '/plans/PLATINUM' },
        { op: 'move', from: '/plans/GOLD', path: '/plans/SILVER' },
        { op: 'test', path: '/currency', value: 'USD' },
      ]);
      expect(ops.map(op => op.op)).toEqual(['add', 'remove', 'replace', 'copy', 'move', 'test']);
    });

    it('explains what is wrong, for the model to correct it', () => {
      expect(() => parseJsonPatch({})).toThrow(PatchError);
      expect(() => parseJsonPatch([{ op: 'rename', path: '/a' }])).toThrow(/unknown "op"/);
      expect(() => parseJsonPatch([{ op: 'add', path: 'plans/PRO', value: 1 }])).toThrow(/starts with "\/"/);
      expect(() => parseJsonPatch([{ op: 'add', path: '/plans/PRO' }])).toThrow(/needs a "value"/);
      expect(() => parseJsonPatch([{ op: 'copy', path: '/plans/PRO' }])).toThrow(/needs a "from"/);
      expect(() => parseJsonPatch([{ op: 'add', path: '/__proto__/x', value: 1 }])).toThrow(/not allowed/);
      expect(() => parseJsonPatch(Array.from({ length: MAX_PATCH_OPERATIONS + 1 }, () => ({ op: 'remove', path: '/a' })))).toThrow(
        /at most/
      );
    });
  });

  describe('applyJsonPatch', () => {
    const data = parseYaml(PRICING) as any;

    it('copies a plan and adjusts it, leaving the original untouched', () => {
      const next: any = applyJsonPatch(data, [
        { op: 'copy', from: '/plans/GOLD', path: '/plans/PLATINUM' },
        { op: 'replace', path: '/plans/PLATINUM/price', value: 20 },
      ]);
      expect(Object.keys(next.plans)).toEqual(['BASIC', 'GOLD', 'PLATINUM']);
      expect(next.plans.PLATINUM).toEqual({ price: 20, features: { calendar: { value: true } } });
      expect(data.plans.GOLD.price).toBe(10);
      expect(data.plans.PLATINUM).toBeUndefined();
    });

    it('renames a key in place, keeping the order of the map', () => {
      const next: any = applyJsonPatch(data, [{ op: 'move', from: '/plans/BASIC', path: '/plans/FREE' }]);
      expect(Object.keys(next.plans)).toEqual(['FREE', 'GOLD']);
    });

    it('creates missing maps for add and replace, but refuses to remove what is not there', () => {
      const next: any = applyJsonPatch(data, [{ op: 'replace', path: '/plans/BASIC/features/pets/value', value: false }]);
      expect(next.plans.BASIC.features).toEqual({ pets: { value: false } });
      expect(() => applyJsonPatch(data, [{ op: 'remove', path: '/plans/NOPE' }])).toThrow(/nothing at "\/plans\/NOPE"/);
      expect(() => applyJsonPatch(data, [{ op: 'copy', from: '/plans/NOPE', path: '/plans/X' }])).toThrow(PatchError);
    });

    it('handles lists by index and "-"', () => {
      const list = { linked: ['a', 'b'] };
      expect(applyJsonPatch(list, [{ op: 'add', path: '/linked/-', value: 'c' }])).toEqual({ linked: ['a', 'b', 'c'] });
      expect(applyJsonPatch(list, [{ op: 'add', path: '/linked/0', value: 'z' }])).toEqual({ linked: ['z', 'a', 'b'] });
      expect(applyJsonPatch(list, [{ op: 'remove', path: '/linked/1' }])).toEqual({ linked: ['a'] });
      expect(() => applyJsonPatch(list, [{ op: 'remove', path: '/linked/5' }])).toThrow(/past the end/);
    });

    it('reads ".inf" as an unlimited value, which JSON cannot write, and tells it from none', () => {
      const plan = parseJsonPatch([{ op: 'add', path: '/plans/MAX', value: { price: 20, usageLimits: { seats: { value: '.inf' } } } }]);
      const out = writePatchedYaml(PRICING, applyJsonPatch(parseYaml(PRICING), plan));
      expect(out).toContain('  MAX:\n    price: 20\n    usageLimits:\n      seats:\n        value: .inf\n');
      const [raise] = parseJsonPatch([{ op: 'replace', path: '/seats', value: '.Inf' }]);
      expect(writePatchedYaml('seats: null\n', applyJsonPatch({ seats: null }, [raise]))).toBe('seats: .inf\n');
      expect(parseJsonPatch([{ op: 'add', path: '/description', value: 'Ends in .inf' }])[0]).toMatchObject({ value: 'Ends in .inf' });
    });

    it('fails a test operation whose value differs', () => {
      expect(() => applyJsonPatch(data, [{ op: 'test', path: '/currency', value: 'USD' }])).toThrow(/failed/);
    });
  });

  describe('writePatchedYaml', () => {
    const data = parseYaml(PRICING) as any;

    it('rewrites only the line of a changed price', () => {
      const out = writePatchedYaml(PRICING, applyJsonPatch(data, [{ op: 'replace', path: '/plans/GOLD/price', value: 12 }]));
      expect(changedLines(PRICING, out)).toEqual({ added: ['    price: 12'], removed: ['    price: 10.0'] });
    });

    it('keeps comments, quotes and long lines it did not touch', () => {
      const out = writePatchedYaml(
        PRICING,
        applyJsonPatch(data, [
          { op: 'copy', from: '/plans/GOLD', path: '/plans/PLATINUM' },
          { op: 'replace', path: '/plans/PLATINUM/price', value: 20 },
        ])
      );
      expect(out.startsWith(PRICING)).toBe(true);
      expect(out.slice(PRICING.length)).toBe('  PLATINUM:\n    price: 20\n    features:\n      calendar:\n        value: true\n');
      expect(parseYaml(out)).toEqual(
        applyJsonPatch(data, [
          { op: 'copy', from: '/plans/GOLD', path: '/plans/PLATINUM' },
          { op: 'replace', path: '/plans/PLATINUM/price', value: 20 },
        ])
      );
    });

    it('inserts a new key after the key it follows and removes a whole entry', () => {
      const next = applyJsonPatch(data, [
        { op: 'add', path: '/features/support', value: { description: 'Support', valueType: 'BOOLEAN', defaultValue: false, type: 'SUPPORT' } },
        { op: 'remove', path: '/features/calendar' },
        { op: 'remove', path: '/plans/GOLD/features/calendar' },
      ]);
      const out = writePatchedYaml(PRICING, next);
      expect(parseYaml(out)).toEqual(next);
      expect(out).toContain('# Features first, as the editor writes them');
      expect(out).toContain('price: 0.0 # free forever');
      expect(out).not.toContain('calendar');
      expect(out.indexOf('  support:')).toBeLessThan(out.indexOf('plans:'));
    });

    it('keeps what is added to the last entry of a map before what is added after that map', () => {
      // GOLD is the last plan, so the end of its features is also the end of plans:
      // both additions go in at the same place, and pets must stay inside GOLD.
      const next = applyJsonPatch(data, [
        { op: 'add', path: '/plans/PLATINUM', value: { price: 20 } },
        { op: 'add', path: '/plans/GOLD/features/pets', value: { value: false } },
      ]);
      const out = writePatchedYaml(PRICING, next);
      expect(out).toBe(`${PRICING}      pets:\n        value: false\n  PLATINUM:\n    price: 20\n`);
      expect(parseYaml(out)).toEqual(next);
    });

    it('keeps Windows line endings and a last line without its newline', () => {
      const crlf = PRICING.trimEnd().replace(/\n/g, '\r\n');
      const next = applyJsonPatch(parseYaml(crlf), [{ op: 'add', path: '/plans/GOLD/features/pets', value: { value: false } }]);
      const out = writePatchedYaml(crlf, next);
      expect(out).not.toMatch(/[^\r]\n/);
      expect(parseYaml(out)).toEqual(next);
    });

    it('moves reordered entries with their own text and the comment above them, leaving blank lines in place', () => {
      const spaced = PRICING.replace('  GOLD:\n', '\n  # Paid plans\n  GOLD:\n');
      const next = applyOrder(parseYaml(spaced), { plans: ['GOLD', 'BASIC'] });
      const out = writePatchedYaml(spaced, next);
      expect(parseYaml(out)).toEqual(next);
      expect(out.split('\n').sort()).toEqual(spaced.split('\n').sort());
      expect(out.slice(out.indexOf('plans:\n'))).toBe(
        'plans:\n  # Paid plans\n  GOLD:\n    price: 10.0\n    features:\n      calendar:\n        value: true\n\n  BASIC:\n    price: 0.0 # free forever\n    features:\n'
      );
    });

    it('removes an entry followed by a comment without touching the next one', () => {
      const spaced = PRICING.replace('  GOLD:\n', '\n  # Paid plans\n  GOLD:\n');
      const next = applyJsonPatch(parseYaml(spaced), [{ op: 'remove', path: '/plans/BASIC' }]);
      const out = writePatchedYaml(spaced, next);
      expect(out).toBe(spaced.replace('  BASIC:\n    price: 0.0 # free forever\n    features:\n', ''));
    });

    it('writes the changes inside a moved entry on its own text, and drops removed entries', () => {
      const three = `${PRICING}  PLATINUM:\n    price: 20 # yearly too\n`;
      const moved = applyOrder(parseYaml(three), { plans: ['PLATINUM', 'GOLD', 'BASIC'] }) as any;
      const next = applyJsonPatch(moved, [
        { op: 'replace', path: '/plans/GOLD/price', value: 12 },
        { op: 'remove', path: '/plans/BASIC' },
      ]);
      const out = writePatchedYaml(three, next);
      expect(parseYaml(out)).toEqual(next);
      expect(Object.keys((parseYaml(out) as any).plans)).toEqual(['PLATINUM', 'GOLD']);
      expect(out).toContain('    price: 20 # yearly too\n  GOLD:\n    price: 12\n');
      expect(out).not.toContain('BASIC');
    });

    it('reorders entries that do not start their own line by writing the map again', () => {
      const listed = 'items:\n  - b: 2\n    a: 1\n';
      const next = { items: [{ a: 1, b: 2 }] };
      const out = writePatchedYaml(listed, next);
      expect(parseYaml(out)).toEqual(next);
      expect(Object.keys((parseYaml(out) as any).items[0])).toEqual(['a', 'b']);
    });

    it('writes the whole document when the root changes shape', () => {
      expect(parseYaml(writePatchedYaml(PRICING, { saasName: 'X' }))).toEqual({ saasName: 'X' });
      expect(writePatchedYaml('a: 1\n', ['a'])).toBe('- a\n');
    });
  });

  describe('order of plans and add-ons', () => {
    const doc = {
      plans: { FREE: { price: 0 }, PRO: { price: 10 }, ENTERPRISE: { price: 'Contact sales' } },
      addOns: { extraPets: { price: 2 }, support: { price: 8 } },
    };
    const keysOf = (value: unknown, map: string) => Object.keys((value as any)[map]);
    const added = (ops: Parameters<typeof applyJsonPatch>[1]) => placeNewEntries(doc, applyJsonPatch(doc, ops));

    it('places new plans and add-ons after the last one that costs no more', () => {
      const out = added([
        { op: 'add', path: '/plans/BUSINESS', value: { price: 30 } },
        { op: 'add', path: '/plans/STARTER', value: { price: '5' } },
        { op: 'add', path: '/plans/TRIAL', value: { price: -1 } },
        { op: 'add', path: '/addOns/backups', value: { price: 4 } },
      ]);
      expect(keysOf(out, 'plans')).toEqual(['TRIAL', 'FREE', 'STARTER', 'PRO', 'BUSINESS', 'ENTERPRISE']);
      expect(keysOf(out, 'addOns')).toEqual(['extraPets', 'backups', 'support']);
      expect((out as any).plans.STARTER).toEqual({ price: '5' });
    });

    it('leaves last a new entry without a numeric price', () => {
      const out = added([{ op: 'add', path: '/plans/CUSTOM', value: { price: '#base * 2' } }]);
      expect(keysOf(out, 'plans')).toEqual(['FREE', 'PRO', 'ENTERPRISE', 'CUSTOM']);
    });

    it('moves nothing when the prices do not rise or the patch placed the entry itself', () => {
      const falling = { plans: { PRO: { price: 10 }, FREE: { price: 0 } } };
      const out = placeNewEntries(falling, applyJsonPatch(falling, [{ op: 'add', path: '/plans/MID', value: { price: 5 } }]));
      expect(keysOf(out, 'plans')).toEqual(['PRO', 'FREE', 'MID']);
      // A rename keeps its place, and a map the patch wrote in a new order stays as written.
      expect(keysOf(added([{ op: 'move', from: '/plans/PRO', path: '/plans/TEAM' }]), 'plans')).toEqual(['FREE', 'TEAM', 'ENTERPRISE']);
      const rewritten = added([{ op: 'replace', path: '/plans', value: { PRO: { price: 10 }, FREE: { price: 0 }, MINI: { price: 1 } } }]);
      expect(keysOf(rewritten, 'plans')).toEqual(['PRO', 'FREE', 'MINI']);
    });

    it('applies "order" to the entries it lists, in the places they held', () => {
      const out = applyOrder(doc, { plans: ['ENTERPRISE', 'FREE'], addOns: ['support', 'extraPets'] });
      expect(keysOf(out, 'plans')).toEqual(['ENTERPRISE', 'PRO', 'FREE']);
      expect(keysOf(out, 'addOns')).toEqual(['support', 'extraPets']);
      expect(applyOrder(doc, undefined)).toBe(doc);
      expect(applyOrder(doc, {})).toEqual(doc);
    });

    it('refuses an "order" it cannot follow, in words the model can act on', () => {
      expect(() => applyOrder(doc, ['FREE'])).toThrow(/must be an object/);
      expect(() => applyOrder(doc, { saasName: ['x'] })).toThrow(/reorders only plans, addOns, features, usageLimits/);
      expect(() => applyOrder(doc, { features: ['x'] })).toThrow(/not "features"/);
      expect(() => applyOrder(doc, { plans: 'FREE' })).toThrow(/must be a list of names/);
      expect(() => applyOrder(doc, { plans: ['GOLD'] })).toThrow(/names "GOLD", which is not in plans/);
      expect(() => applyOrder(doc, { plans: ['toString'] })).toThrow(/names "toString"/);
      expect(() => applyOrder(doc, { plans: ['FREE', 'FREE'] })).toThrow(/twice/);
      expect(() => applyOrder(doc, { plans: ['GOLD'] })).toThrow(PatchError);
    });
  });

  describe('text edits', () => {
    it('replaces text that appears once, and refuses ambiguous or missing text', () => {
      expect(applyTextEdits('a: 1\nb 2\n', [{ find: 'b 2', replace: 'b: 2' }])).toBe('a: 1\nb: 2\n');
      expect(() => applyTextEdits('x: 1\nx: 1\n', [{ find: 'x: 1', replace: 'y: 1' }])).toThrow(/more than once/);
      expect(() => applyTextEdits('x: 1\n', [{ find: 'z', replace: 'y' }])).toThrow(/not in the document/);
      expect(() => applyTextEdits('x: 1\n', [{ find: '', replace: 'y' }])).toThrow(/empty/);
    });

    it('tells a syntax error from a valid document', () => {
      expect(yamlSyntaxError('a: 1\n')).toBeNull();
      expect(yamlSyntaxError('a: [1, 2\n')).toEqual(expect.any(String));
    });
  });
});
