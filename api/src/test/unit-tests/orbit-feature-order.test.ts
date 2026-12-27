import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { retrievePricingFromText } from 'pricing4ts/server';
import { describe, expect, it } from 'vitest';
import { applyJsonPatch, applyOrder, applyTags, parseYaml, PatchError, placeNewEntries, writePatchedYaml } from '../../main/services/orbit/orbitEditorPatch';
import {
  declareTags,
  describeFeature,
  featureOrderProblem,
  orderFeatures,
  orphanFeatures,
  recommendedFeatureGroups,
  settleSuggestedTags,
} from '../../main/services/orbit/orbitFeatureOrder';

/** Out of order on purpose, with comments, quotes and an unlimited value to keep. */
const COMMENTED = `saasName: "Notes" # the name customers see
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2026-01-01"
currency: EUR
features:
  # Only for large customers
  sso:
    description: 'Single sign-on'
    valueType: BOOLEAN
    defaultValue: false
    type: DOMAIN
  search:
    description: Search
    valueType: BOOLEAN
    defaultValue: true # in every plan
    type: DOMAIN
  # Counted per month
  exports:
    description: Exports
    valueType: BOOLEAN
    defaultValue: false
    type: DOMAIN
    # reviewed with legal

  notes:
    description: Notes
    valueType: BOOLEAN
    defaultValue: true
    type: DOMAIN
usageLimits:
  maxNotes:
    description: Notes
    valueType: NUMERIC
    defaultValue: 10
    unit: note
    type: NON_RENEWABLE
    trackable: true
    linkedFeatures: [notes]
  maxExports:
    description: Exports
    valueType: NUMERIC
    defaultValue: 0
    unit: export
    type: RENEWABLE
    period: { value: 1, unit: MONTH }
    linkedFeatures:
      - exports
plans:
  FREE:
    price: 0
    unit: user/month
    features: null
    usageLimits: null
  PRO:
    price: 10
    unit: user/month
    features:
      exports:
        value: true
    usageLimits:
      maxNotes:
        value: .inf
      maxExports:
        value: 20
  MAX:
    price: 20
    unit: user/month
    features:
      exports:
        value: true
      sso:
        value: true
    usageLimits:
      maxNotes:
        value: .inf
      maxExports:
        value: .inf
`;

const boolean = (extra: Record<string, unknown> = {}) => ({ valueType: 'BOOLEAN', defaultValue: false, ...extra });
const gives = (...names: string[]) => Object.fromEntries(names.map(name => [name, { value: true }]));
const namesOf = (document: unknown) => Object.keys((document as any).features);
const tagOf = (document: unknown, name: string) => (document as any).features[name].tag;

describe('ORBIT feature order', () => {
  describe('the recommended order', () => {
    it('puts features with a usage limit first, then booleans, then numbers and texts last, each from the most plans to the fewest', () => {
      const document = {
        features: {
          rare: boolean(),
          everywhere: boolean({ defaultValue: true }),
          support: { valueType: 'TEXT', defaultValue: 'Email' },
          regionsInOne: { valueType: 'NUMERIC', defaultValue: 0 },
          regions: { valueType: 'NUMERIC', defaultValue: 3 },
          limitedText: { valueType: 'TEXT', defaultValue: 'Daily' },
          onlyAddOn: boolean(),
          nowhere: boolean(),
          limitedInOne: boolean(),
          limitedInAll: boolean({ defaultValue: true }),
        },
        usageLimits: { a: { linkedFeatures: ['limitedInOne'] }, b: { linkedFeatures: ['limitedInAll', 'limitedText'] } },
        plans: { A: { features: null }, B: { features: { ...gives('rare', 'limitedInOne'), regionsInOne: { value: 2 } } } },
        addOns: { extra: { features: gives('onlyAddOn') } },
      };
      expect(namesOf(orderFeatures(document))).toEqual([
        'limitedText', 'limitedInAll', 'limitedInOne', 'everywhere', 'rare', 'onlyAddOn', 'nowhere', 'regions', 'regionsInOne', 'support',
      ]);
      expect(featureOrderProblem(document)).toMatchObject({ early: 'rare', late: 'limitedText', reason: 'order' });
      expect(['limitedText', 'rare', 'regions', 'support'].map(name => describeFeature(document, name))).toEqual([
        'limitedText (usage limit, 2 plans)', 'rare (boolean, 1 plan)', 'regions (number, 2 plans)', 'support (text, 2 plans)',
      ]);
    });

    it('orders a pricing without usage limits by plans alone, and keeps the order of the ones that tie', () => {
      const document = {
        features: { c: boolean(), b: boolean({ defaultValue: true }), z: boolean(), a: boolean({ defaultValue: true }) },
        plans: { ONE: { features: {} }, TWO: { features: gives('c', 'z') } },
      };
      expect(namesOf(orderFeatures(document))).toEqual(['b', 'a', 'c', 'z']);
      const ordered = orderFeatures(document);
      expect(orderFeatures(ordered)).toBe(ordered);
      expect(featureOrderProblem(ordered)).toBeNull();
    });

    it('goes tag by tag as users see them: no tag first, then the declared order, with the same order inside', () => {
      const document = {
        tags: ['Security', 'Reports'],
        features: {
          audit: boolean({ tag: 'Security' }),
          dashboards: boolean({ tag: 'Reports', defaultValue: true }),
          sso: boolean({ tag: 'Security', defaultValue: true }),
          exports: boolean({ tag: 'Reports' }),
          core: boolean({ defaultValue: true }),
        },
        usageLimits: { maxExports: { linkedFeatures: ['exports'] } },
        plans: { A: {}, B: { features: gives('audit', 'exports') } },
      };
      expect(recommendedFeatureGroups(document)).toEqual([
        { tag: null, features: ['core'] },
        { tag: 'Security', features: ['sso', 'audit'] },
        { tag: 'Reports', features: ['exports', 'dashboards'] },
      ]);
      expect(featureOrderProblem(document)?.reason).toBe('groups');
    });

    it('never throws on odd input', () => {
      for (const odd of [null, [], 'x', {}, { features: null }, { features: ['a'] }, { features: { a: null, b: 'x' }, plans: ['x'], usageLimits: { l: null }, addOns: { x: null } }]) {
        expect(() => orderFeatures(odd)).not.toThrow();
        expect(() => settleSuggestedTags(odd, odd)).not.toThrow();
        expect(() => declareTags(odd, odd)).not.toThrow();
        expect(() => placeNewEntries(odd, odd)).not.toThrow();
      }
    });
  });

  describe('written back into the user\'s text', () => {
    it('moves each feature with its own text and the comments that describe it, and keeps every line', () => {
      const out = writePatchedYaml(COMMENTED, orderFeatures(parseYaml(COMMENTED)));
      expect(namesOf(parseYaml(out))).toEqual(['notes', 'exports', 'search', 'sso']);
      expect(out.split('\n').sort()).toEqual(COMMENTED.split('\n').sort());
      expect(out).toContain('  # Counted per month\n  exports:\n');
      expect(out).toContain('    type: DOMAIN\n    # reviewed with legal\n');
      expect(out).toContain('  # Only for large customers\n  sso:\n');
      expect(out).toContain('    defaultValue: true # in every plan\n');
      expect(out).toContain('        value: .inf\n');
      // Nothing outside the features changes.
      expect(out.slice(out.indexOf('usageLimits:\n'))).toBe(COMMENTED.slice(COMMENTED.indexOf('usageLimits:\n')));
      expect(() => retrievePricingFromText(out)).not.toThrow();
    });

    it('keeps unlimited values when it has to write the document again', () => {
      const flow = 'features: {b: {valueType: BOOLEAN, defaultValue: false}, a: {valueType: BOOLEAN, defaultValue: true}}\nplans: {A: {usageLimits: {seats: {value: .inf}}}}\n';
      const patched = applyJsonPatch(parseYaml(flow), [{ op: 'copy', from: '/plans/A', path: '/plans/B' }]);
      const out = writePatchedYaml(flow, orderFeatures(patched));
      expect(namesOf(parseYaml(out))).toEqual(['a', 'b']);
      expect((parseYaml(out) as any).plans.B.usageLimits.seats.value).toBe(Number.POSITIVE_INFINITY);
    });

    it('orders bundled pricings without losing a line or a value', () => {
      const walk = (folder: string): string[] =>
        readdirSync(folder, { withFileTypes: true }).flatMap(entry =>
          entry.isDirectory() ? walk(path.join(folder, entry.name)) : /\.ya?ml$/.test(entry.name) ? [path.join(folder, entry.name)] : []
        );
      // One in five, to keep the test quick.
      const files = walk(path.join(__dirname, '../../../public/static/pricings/originalDataset')).filter((_, index) => index % 5 === 0);
      expect(files.length).toBeGreaterThan(20);
      let moved = 0;
      for (const file of files) {
        const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
        const data = parseYaml(text);
        const ordered = orderFeatures(data);
        if (ordered === data) continue;
        moved++;
        const out = writePatchedYaml(text, ordered);
        expect(featureOrderProblem(parseYaml(out)), file).toBeNull();
        expect(parseYaml(out), file).toEqual(data);
        expect(out.trimEnd().split('\n').sort(), file).toEqual(text.trimEnd().split('\n').sort());
      }
      expect(moved).toBeGreaterThan(10);
    }, 30_000);
  });

  describe('a small change', () => {
    const add = (document: unknown, name: string, feature: Record<string, unknown>, plans: string[] = []) =>
      placeNewEntries(
        document,
        applyJsonPatch(document, [
          { op: 'add', path: `/features/${name}`, value: feature },
          ...plans.map(plan => ({ op: 'add' as const, path: `/plans/${plan}/features/${name}`, value: { value: true } })),
        ])
      );

    it('places a new feature where it belongs and moves no other, even in a pricing out of order', () => {
      const document = parseYaml(COMMENTED);
      // Boolean and in two plans: after everything that goes before it, wherever that is.
      const out = add(document, 'offline', boolean(), ['PRO', 'MAX']);
      expect(namesOf(out)).toEqual(['sso', 'search', 'exports', 'notes', 'offline']);
      const text = writePatchedYaml(COMMENTED, out);
      expect(text.split('\n').filter(line => !COMMENTED.split('\n').includes(line))).toEqual(['  offline:', '      offline:', '      offline:']);

      const ordered = orderFeatures(document);
      expect(namesOf(add(ordered, 'offline', boolean({ defaultValue: true })))).toEqual(['notes', 'exports', 'search', 'offline', 'sso']);
      const limited = applyJsonPatch(ordered, [
        { op: 'add', path: '/features/uploads', value: boolean() },
        { op: 'add', path: '/usageLimits/maxUploads', value: { linkedFeatures: ['uploads'] } },
      ]);
      expect(namesOf(placeNewEntries(ordered, limited))).toEqual(['notes', 'exports', 'uploads', 'search', 'sso']);
    });

    it('places it among the ones of its tag, and a new tag after the others', () => {
      const document = {
        tags: ['Security', 'Reports'],
        features: { core: boolean(), sso: boolean({ tag: 'Security', defaultValue: true }), audit: boolean({ tag: 'Security' }), charts: boolean({ tag: 'Reports' }) },
        plans: { A: { features: {} } },
      };
      expect(namesOf(add(document, 'scim', boolean({ tag: 'Security', defaultValue: true })))).toEqual(['core', 'sso', 'scim', 'audit', 'charts']);
      expect(namesOf(add(document, 'help', boolean()))).toEqual(['core', 'help', 'sso', 'audit', 'charts']);
      const fresh = add(document, 'phone', boolean({ tag: 'Support' })) as any;
      expect(namesOf(fresh)).toEqual(['core', 'sso', 'audit', 'charts', 'phone']);
      // pricing4ts refuses a tag the root list does not declare.
      expect(fresh.tags).toEqual(['Security', 'Reports', 'Support']);
    });

    it('leaves a renamed feature, and the ones the patch wrote in an order of its own, where they are', () => {
      const document = parseYaml(COMMENTED);
      const renamed = applyJsonPatch(document, [{ op: 'move', from: '/features/notes', path: '/features/richNotes' }]);
      expect(namesOf(placeNewEntries(document, renamed))).toEqual(['sso', 'search', 'exports', 'richNotes']);
      const features = (document as any).features;
      const rewritten = { ...(document as any), features: { notes: features.notes, sso: features.sso, extra: boolean() } };
      expect(namesOf(placeNewEntries(document, rewritten))).toEqual(['notes', 'sso', 'extra']);
    });
  });

  describe('features in no plan or add-on', () => {
    const off = { valueType: 'BOOLEAN', defaultValue: false };
    const on = { valueType: 'BOOLEAN', defaultValue: true };

    it('counts what is on by default, unless every plan turns it off', () => {
      const features = { search: on, sso: off };
      expect(orphanFeatures({ features, plans: { FREE: { features: null }, PRO: {} } })).toEqual(['sso']);
      const never = { features: { search: { value: false } } };
      expect(orphanFeatures({ features, plans: { FREE: never, PRO: { features: { ...never.features, sso: { value: true } } } } })).toEqual(['search']);
    });

    it('counts private plans and add-ons, and what only an add-on gives', () => {
      const plans = { FREE: { features: null }, CUSTOM: { private: true, features: { sso: { value: true } } } };
      const addOns = { audit: { private: true, features: { auditLog: { value: true } } }, seats: { features: null, usageLimitsExtensions: { maxSeats: { value: 5 } } } };
      expect(orphanFeatures({ features: { sso: off, auditLog: off, seatsReport: off }, plans, addOns })).toEqual(['seatsReport']);
      // Naming it without giving it is not enough.
      expect(orphanFeatures({ features: { sso: off }, plans: { FREE: { features: { sso: { value: false } } } } })).toEqual(['sso']);
    });

    it('reads add-on-only pricings, and says nothing before there is a plan or an add-on', () => {
      const features = { core: on, reports: off, sso: off };
      expect(orphanFeatures({ features, addOns: { reporting: { features: { reports: { value: true } } } } })).toEqual(['sso']);
      expect(orphanFeatures({ features, plans: {}, addOns: null })).toEqual([]);
      expect(orphanFeatures({ features })).toEqual([]);
      for (const odd of [null, 'text', { features: null }, { features: { x: null }, plans: [] }, { features: [1], plans: { A: null } }]) {
        expect(() => orphanFeatures(odd)).not.toThrow();
      }
    });

    it('reads values of any type', () => {
      const text = { valueType: 'TEXT', defaultValue: 'None' };
      const number = { valueType: 'NUMERIC', defaultValue: 0 };
      const payment = { valueType: 'TEXT', type: 'PAYMENT', defaultValue: ['CARD'] };
      const features = { support: text, regions: number, payment };
      expect(orphanFeatures({ features, plans: { FREE: {} } })).toEqual(['support', 'regions']);
      expect(orphanFeatures({ features, plans: { FREE: { features: { support: { value: 'Email' }, regions: { value: Infinity } } } } })).toEqual([]);
    });

    it('only names features of the bundled pricings that none of their plans or add-ons turns on', () => {
      const root = path.resolve(process.cwd(), 'public/static/pricings');
      const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(file => /\.ya?ml$/.test(file));
      expect(files.length).toBeGreaterThan(100);
      for (const file of files) {
        const pricing: any = retrievePricingFromText(readFileSync(path.join(root, file), 'utf8'));
        const offers = [...Object.values(pricing.plans ?? {}), ...Object.values(pricing.addOns ?? {})] as any[];
        for (const name of orphanFeatures(pricing)) {
          expect(pricing.features[name], `${file}: ${name}`).toMatchObject({ valueType: 'BOOLEAN', defaultValue: false });
          expect(offers.filter(offer => offer.features?.[name]?.value === true), `${file}: ${name}`).toEqual([]);
        }
      }
    });
  });

  describe('tags', () => {
    it('gives the features listed a tag, declares it before the features and reorders on request', () => {
      const document = parseYaml(COMMENTED);
      const tagged = applyOrder(placeNewEntries(document, applyTags(document, { Writing: ['notes', 'search'] })), { features: 'recommended' });
      expect(Object.keys(tagged as any).indexOf('tags')).toBe(Object.keys(tagged as any).indexOf('features') - 1);
      expect(namesOf(tagged)).toEqual(['exports', 'sso', 'notes', 'search']);
      const out = writePatchedYaml(COMMENTED, tagged);
      expect(out).toContain('currency: EUR\ntags:\n  - Writing\nfeatures:\n');
      expect(out).toContain('    description: Notes\n    tag: Writing\n    valueType: BOOLEAN\n');
      expect(out).toContain('  # Only for large customers\n  sso:\n');
      const pricing: any = retrievePricingFromText(out);
      expect(pricing.features.search.tag).toBe('Writing');
    });

    it('uses the words of a tag the pricing already has, and keeps its list where it is', () => {
      const document = { features: { a: boolean({ tag: 'Security' }), b: boolean() }, plans: {}, tags: ['Security'] };
      const out = placeNewEntries(document, applyTags(document, { ' security ': ['b'] })) as any;
      expect(tagOf(out, 'b')).toBe('Security');
      expect(out.tags).toEqual(['Security']);
      expect(Object.keys(out)).toEqual(['features', 'plans', 'tags']);
    });

    it('refuses "tags" it cannot follow, in words the model can act on', () => {
      const document = { features: { sso: boolean() } };
      expect(applyTags(document, undefined)).toBe(document);
      expect(applyTags(document, {})).toBe(document);
      expect(() => applyTags(document, ['Security'])).toThrow(/must be an object/);
      expect(() => applyTags(document, { Security: 'sso' })).toThrow(/must be a list of feature names/);
      expect(() => applyTags(document, { Security: ['scim'] })).toThrow(/names "scim", which is not in features/);
      expect(() => applyTags(document, { Security: ['toString'] })).toThrow(/names "toString"/);
      expect(() => applyTags(document, { Security: ['sso'], Access: ['sso'] })).toThrow(/names "sso" twice/);
      expect(() => applyTags(document, { ' ': ['sso'] })).toThrow(PatchError);
      expect(() => applyTags({}, { Security: ['sso'] })).toThrow(/has none/);
      expect(() => applyOrder(document, { features: 'best' })).toThrow(/must be a list of names/);
    });

    it('in a suggestion, keeps the user\'s own tags and only the new ones that group something', () => {
      const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
      const before = {
        tags: ['Mine', 'Unused'],
        features: Object.fromEntries(names.map(name => [name, boolean(name === 'a' || name === 'b' ? { tag: 'Mine' } : {})])),
        plans: {},
      };
      const after = structuredClone(before) as any;
      after.tags = ['New'];
      after.features.a.tag = 'New';
      after.features.c.tag = 'New';
      after.features.d.tag = 'new';
      after.features.e.tag = 'Alone';
      const out = settleSuggestedTags(before, after) as any;
      expect(out.tags).toEqual(['Mine', 'Unused', 'New']);
      expect(names.map(name => tagOf(out, name))).toEqual(['Mine', 'Mine', 'New', 'New', undefined, undefined, undefined, undefined]);
    });

    it('in a suggestion, adds no tags to a pricing with few features, nor one for all of them', () => {
      const few = { features: { a: boolean({ tag: 'X' }), b: boolean({ tag: 'X' }), c: boolean() }, tags: ['X'], plans: {} };
      const settled = settleSuggestedTags(null, few) as any;
      expect(settled.tags).toBeUndefined();
      expect(tagOf(settled, 'a')).toBeUndefined();
      const all = { features: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`f${index}`, boolean({ tag: 'All' })])), plans: {} };
      expect((settleSuggestedTags(null, all) as any).tags).toBeUndefined();
    });
  });
});
