import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pricing } from 'pricing4ts';
import { orderFeaturesByGroup } from '../../services/pricing2yaml/mutations';
import type { PricingDraft } from '../../services/pricing2yaml/types';
import { PricingRenderer } from '.';

// Motion only animates: its elements are drawn as the plain elements they stand for.
vi.mock('framer-motion', () => {
  const motion = new Proxy(
    {},
    {
      get: (_, tag: string) =>
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        ({ children, layout, initial, animate, exit, transition, ...props }: Record<string, unknown>) =>
          createElement(tag, props, children as ReactNode),
    }
  );
  return { motion, AnimatePresence: ({ children }: { children: ReactNode }) => children };
});
vi.mock('../visual-editor/components/AddOnCard', () => ({ AddOnCard: () => null }));
vi.mock('./components/VariablesEditor', () => ({ default: () => null }));

const pricing = {
  saasName: 'Test',
  currency: 'EUR',
  variables: {},
  features: {
    sso: { name: 'sso', valueType: 'BOOLEAN', defaultValue: false, type: 'DOMAIN' },
  },
  usageLimits: {},
  plans: {
    basic: { name: 'basic', price: 0, features: {}, usageLimits: {} },
    pro: { name: 'pro', price: 10, features: { sso: { value: true } }, usageLimits: {} },
  },
  addOns: {
    extra: { name: 'extra', price: 5, availableFor: ['pro'], features: {}, usageLimits: {}, usageLimitsExtensions: {} },
  },
} as unknown as Pricing;

const classOf = (root: ReactTestInstance, test: (className: string) => boolean) =>
  root.find(item => typeof item.props.className === 'string' && test(item.props.className)).props
    .className as string;

describe('PricingRenderer', () => {
  let view: ReactTestRenderer | undefined;
  afterEach(() => act(() => view?.unmount()));

  const render = (fit?: 'viewport' | 'container', drawn = pricing) => {
    act(() => {
      view = create(<PricingRenderer pricing={drawn} errors={[]} fit={fit} />);
    });
    return view!.root;
  };

  it('follows the window by default: the table from md up, plan cards below', () => {
    const root = render();

    expect(root.findByType('section').props.className).not.toContain('@container');
    expect(classOf(root, name => name.includes('overflow-x-auto'))).toContain('md:block');
    expect(classOf(root, name => name.startsWith('block '))).toBe('block md:hidden');
    expect(classOf(root, name => name.includes('lg:grid-cols-3'))).toContain('sm:grid-cols-2');
  });

  it('follows the box it is drawn in, so a narrow panel gets plan cards and no table to scroll sideways', () => {
    const root = render('container');

    expect(root.findByType('section').props.className).toContain('@container');
    const table = classOf(root, name => name.includes('overflow-x-auto'));
    expect(table).toContain('@3xl:block');
    expect(table).not.toContain('md:block');
    expect(classOf(root, name => name.startsWith('block '))).toBe('block @3xl:hidden');
    expect(classOf(root, name => name.includes('@5xl:grid-cols-3'))).toContain('@2xl:grid-cols-2');
    // Nothing else follows the window, except inside the table, which a narrow box never shows.
    const inTable = (item: ReactTestInstance | null): boolean =>
      !!item && (item.type === 'table' || inTable(item.parent));
    const byWindow = root.findAll(
      item => typeof item.props.className === 'string' && /(^|\s)(sm|md|lg):/.test(item.props.className)
    );
    expect(byWindow.filter(item => !inTable(item)).map(item => item.props.className)).toEqual([]);
  });

  // ORBIT orders the features counting on this (orbitFeatureOrder.ts in the API), so the page shows what it wrote.
  it('draws the features without a tag first, then each tag in the order of the list, all in the order of the map', () => {
    const feature = (name: string, tag?: string) => ({ name, valueType: 'BOOLEAN', defaultValue: false, type: 'DOMAIN', ...(tag ? { tag } : {}) });
    const names = ['simulation', 'support', 'reports', 'exports', 'sso', 'audit'];
    const features = Object.fromEntries(
      [feature('simulation'), feature('support'), feature('reports', 'Data'), feature('exports', 'Data'), feature('sso', 'Access'), feature('audit', 'Access')].map(
        item => [item.name, item]
      )
    );
    const tagged = { ...pricing, tags: ['Data', 'Access'], features } as unknown as Pricing;
    const root = render('viewport', tagged);
    const table = () => root.find(item => typeof item.props.className === 'string' && item.props.className.includes('overflow-x-auto md:block'));
    const toggles = () => table().findAllByType('button');
    expect(toggles().map(button => button.findAllByType('span')[0].children[0])).toEqual(['Data', 'Access']);
    // The first tag is open from the start.
    act(() => toggles()[1].props.onClick());
    const rows = table().findAll(item => item.type === 'th' && item.props.scope === 'row');
    expect(rows.map(row => String(row.children[0]).toLowerCase())).toEqual(names);
    // The visual editor lists them the same way.
    expect(orderFeaturesByGroup(tagged as unknown as PricingDraft)).toEqual(names);
  });
});
