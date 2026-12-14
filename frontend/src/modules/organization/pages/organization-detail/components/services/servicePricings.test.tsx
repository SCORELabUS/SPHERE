import type { ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceNode } from '../../../../api/serviceTreeApi';
import ServiceTreeNode, { type LinkedPricing, type TreeContext } from './ServiceTreeNode';
import ServicePricings from './ServicePricings';
import ServicePricingView from './ServicePricingView';
import ServiceDetail from './ServiceDetail';
import type { ServicePricingSource } from './pricings';
import { PricingRenderer } from '../../../../../pricing-editor/components/pricing-renderer';
import PricingCardOverview from '../../../../../pricing/components/pricing-card-overview';
import { parsePricingForRender } from '../../../../../core/utils/pricing-render';

vi.mock('../../../../../core/components/iconify', () => ({ default: () => null }));
vi.mock('../../../../../core/components/router-link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a data-href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('../../../../../core/utils/pricing-render', () => ({
  parsePricingForRender: vi.fn(),
  withVariables: (yaml: string, variables: Record<string, unknown>) =>
    `${yaml}\nvariables: ${JSON.stringify(variables)}`,
}));
vi.mock('../../../../../pricing-editor/components/pricing-renderer', () => ({
  PricingRenderer: vi.fn(() => null),
}));
vi.mock('../../../../../pricing/components/pricing-card-overview', () => ({ default: vi.fn(() => null) }));
vi.mock('react-dom', async importOriginal => ({
  ...(await importOriginal<typeof import('react-dom')>()),
  // react-test-renderer draws no portals: the layer is drawn in place.
  createPortal: (node: ReactNode) => node,
}));

const parse = vi.mocked(parsePricingForRender);

const linked: Record<string, LinkedPricing> = {
  a: { name: 'Alpha', version: '2024', private: false, href: '/pricings/org/alpha', plans: 3, addOns: 1 },
  b: { name: 'Beta', version: 'v2', private: true, href: '/pricings/org/beta', plans: 2, addOns: null },
};
const linkedPricing = (id: string) => linked[id] ?? null;

const node: ServiceNode = {
  id: 'svc',
  parentId: null,
  name: 'Service',
  description: '',
  kind: 'AUTONOMOUS',
  dependency: null,
  // "secret" is linked, but the viewer may not list it.
  pricingIds: ['a', 'secret', 'b'],
  attributes: {},
  interfaces: [],
  consumptionTerms: [],
  links: [],
};

const textOf = (instance: ReactTestInstance): string =>
  instance.children.map(child => (typeof child === 'string' ? child : textOf(child))).join('');

const source = (overrides: Partial<ServicePricingSource> = {}): ServicePricingSource => ({
  pricingId: 'a',
  version: '2024',
  private: false,
  createdAt: '2024-01-01',
  analytics: { numberOfPlans: 3 },
  yaml: 'saasName: Alpha',
  ...overrides,
});

const flush = () => act(async () => {});

describe('The Pricings group of the services tree', () => {
  const context = (overrides: Partial<TreeContext> = {}): TreeContext => ({
    nodes: [node],
    selected: null,
    selectedPricing: null,
    selectedInterface: null,
    selectedLink: null,
    selectedTerm: null,
    onSelect: vi.fn(),
    collapsed: new Set(),
    onToggleCollapsed: vi.fn(),
    openGroups: new Set(),
    onToggleGroup: vi.fn(),
    linkedPricing,
    matches: null,
    shown: null,
    changes: null,
    ...overrides,
  });

  it('counts the pricings the viewer may list and the hidden ones, folded until opened', () => {
    const ctx = context();
    const view = create(<ServiceTreeNode node={node} ctx={ctx} />);
    const text = textOf(view.root);

    expect(text).toContain('Pricings2 +1 hidden');
    expect(text).not.toContain('Alpha');
    expect(text).not.toContain('secret');

    const group = view.root.findAll(
      item => item.type === 'button' && textOf(item).startsWith('Pricings')
    )[0];
    act(() => group.props.onClick());
    expect(ctx.onToggleGroup).toHaveBeenCalledWith('pricings:svc');
    expect(ctx.onSelect).toHaveBeenCalledWith('svc', 'pricings');
    // Every button of the tree shows it is clickable.
    view.root.findAllByType('button').forEach(button => expect(button.props.className).toContain('cursor-pointer'));
  });

  it('lists each pricing with its badge and plans, and picks it by its place in the service', () => {
    const ctx = context({ openGroups: new Set(['pricings:svc']), selected: 'svc', selectedPricing: 2 });
    const view = create(<ServiceTreeNode node={node} ctx={ctx} />);
    const rows = view.root.findAll(item => item.type === 'button' && item.props.title !== undefined);

    expect(rows.map(textOf)).toEqual(['AlphaPricing3 plans · 1 add-on', 'BetaPricing2 plans']);
    expect(textOf(view.root)).toContain('1 restricted pricing');
    expect(textOf(view.root)).not.toContain('secret');
    expect(rows[1].props.className).toContain('bg-tp-primary/10');
    expect(rows[0].props.className).not.toContain('bg-tp-primary/10');
    // The service itself is not the one highlighted while one of its pricings is.
    expect(view.root.find(item => item.props['aria-current'] !== undefined).props['aria-current']).toBe(false);

    act(() => rows[1].props.onClick());
    expect(ctx.onSelect).toHaveBeenCalledWith('svc', 'pricings', 2);
  });
});

describe('The Pricings tab of a service', () => {
  let view: ReactTestRenderer;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('document', { body: { style: { overflow: 'auto' } } });
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callback());
    parse.mockImplementation(async yaml => ({ saasName: yaml }) as never);
  });
  afterEach(() => {
    act(() => view?.unmount());
    vi.unstubAllGlobals();
  });

  const tab = (selected: number | null, loadPricing: (id: string) => Promise<ServicePricingSource>, onSelect = vi.fn()) => (
    <ServicePricings
      pricingIds={node.pricingIds}
      linkedPricing={linkedPricing}
      selected={selected}
      onSelect={onSelect}
      loadPricing={loadPricing}
    />
  );

  it('shows a card per visible pricing and counts the hidden, rendering none until one is picked', async () => {
    const loadPricing = vi.fn(async () => source());
    const onSelect = vi.fn();
    await act(async () => {
      view = create(tab(null, loadPricing, onSelect));
    });

    const cards = view.root.findAll(item => item.type === 'button' && item.props['aria-pressed'] !== undefined);
    expect(cards.map(card => card.props['aria-pressed'])).toEqual([false, false]);
    cards.forEach(card => expect(card.props.className).toContain('cursor-pointer'));
    expect(textOf(view.root)).toContain('1 pricing you cannot see');
    // Nothing is read nor drawn: only an invitation to pick one.
    expect(textOf(view.root)).toContain('Pick a pricing above to see it here.');
    expect(loadPricing).not.toHaveBeenCalled();
    expect(view.root.findAllByType(ServicePricingView)).toHaveLength(0);
    expect(view.root.findAllByType(PricingRenderer)).toHaveLength(0);

    act(() => cards[1].props.onClick());
    expect(onSelect).toHaveBeenCalledWith(2);
  });

  it('renders the pricing picked, and nothing for a hidden one', async () => {
    const loadPricing = vi.fn(async (id: string) => source({ pricingId: id, yaml: `saasName: ${id}` }));
    await act(async () => {
      view = create(tab(null, loadPricing));
    });
    expect(loadPricing).not.toHaveBeenCalled();

    // Picking it (here or in the tree) reads and draws it.
    await act(async () => view.update(tab(2, loadPricing)));
    expect(loadPricing).toHaveBeenCalledTimes(1);
    expect(loadPricing).toHaveBeenLastCalledWith('b');
    expect(view.root.findByType(ServicePricingView).props.pricing).toBe(linked.b);
    expect(view.root.findByType(PricingRenderer).props.pricing).toEqual({ saasName: 'saasName: b' });
    const cards = view.root.findAll(item => item.type === 'button' && item.props['aria-pressed'] !== undefined);
    expect(cards.map(card => card.props['aria-pressed'])).toEqual([false, true]);
    expect(textOf(view.root)).not.toContain('Pick a pricing');

    // The hidden one (at 1) is never read, and no other stands in for it.
    await act(async () => view.update(tab(1, loadPricing)));
    expect(loadPricing).toHaveBeenCalledTimes(1);
    expect(loadPricing).not.toHaveBeenCalledWith('secret');
    expect(view.root.findAllByType(ServicePricingView)).toHaveLength(0);
    expect(textOf(view.root)).toContain('Pick a pricing above to see it here.');
  });

  it('asks to pick the only pricing a service shows', async () => {
    const loadPricing = vi.fn(async () => source());
    await act(async () => {
      view = create(
        <ServicePricings pricingIds={['a']} linkedPricing={linkedPricing} selected={null} onSelect={vi.fn()} loadPricing={loadPricing} />
      );
    });
    expect(textOf(view.root)).toContain('Pick the pricing above to see it here.');
    expect(loadPricing).not.toHaveBeenCalled();
  });

  it('only counts the pricings when the viewer may see none of them', () => {
    view = create(
      <ServicePricings pricingIds={['secret']} linkedPricing={linkedPricing} selected={null} onSelect={vi.fn()} loadPricing={vi.fn()} />
    );
    expect(textOf(view.root)).toBe('1 pricing you cannot see');
  });

  it('says no pricing is linked', () => {
    view = create(
      <ServicePricings pricingIds={[]} linkedPricing={linkedPricing} selected={null} onSelect={vi.fn()} loadPricing={vi.fn()} />
    );
    expect(textOf(view.root)).toBe('No pricings are linked to this service.');
  });
});

describe('A linked pricing rendered like its Overview', () => {
  let view: ReactTestRenderer;
  const button = (label: string) =>
    view.root.find(item => item.type === 'button' && item.props['aria-label'] === label);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('document', { body: { style: { overflow: 'auto' } } });
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callback());
    parse.mockImplementation(async yaml => ({ saasName: yaml }) as never);
  });
  afterEach(() => {
    act(() => view?.unmount());
    vi.unstubAllGlobals();
  });

  const mount = async (loadPricing: (id: string) => Promise<ServicePricingSource>) => {
    await act(async () => {
      view = create(<ServicePricingView pricingId="a" pricing={linked.a} loadPricing={loadPricing} />);
    });
  };

  it('shows the version read, a link to the pricing page and applies the variables simulator', async () => {
    await mount(async () => source({ version: '2024-b', private: true }));

    const text = textOf(view.root);
    expect(text).toContain('Alpha');
    expect(text).toContain('2024-b');
    expect(text).toContain('3 plans · 1 add-on');
    expect(view.root.find(item => item.props['data-href'] !== undefined).props['data-href']).toBe('/pricings/org/alpha');

    const renderer = view.root.findByType(PricingRenderer);
    // Laid out by the panel's width, so a narrow panel gets plan cards, never a table to scroll sideways.
    expect(renderer.props.fit).toBe('container');
    await act(async () => renderer.props.onApplyVariables({ seats: 5 }));
    expect(parse).toHaveBeenLastCalledWith('saasName: Alpha\nvariables: {"seats":5}');
    expect(view.root.findByType(PricingRenderer).props.pricing).toEqual({
      saasName: 'saasName: Alpha\nvariables: {"seats":5}',
    });
  });

  it('says why it could not be read and tries again', async () => {
    const loadPricing = vi
      .fn()
      .mockRejectedValueOnce(new Error('Failed to load the pricing file'))
      .mockResolvedValueOnce(source());
    await mount(loadPricing);

    expect(textOf(view.root)).toContain('Failed to load the pricing file');
    expect(view.root.findAllByType(PricingRenderer)).toHaveLength(0);
    expect(button('Expand Alpha').props.disabled).toBe(true);

    const retry = view.root.find(item => item.type === 'button' && textOf(item) === 'Try again');
    expect(retry.props.className).toContain('cursor-pointer');
    await act(async () => retry.props.onClick());
    expect(loadPricing).toHaveBeenCalledTimes(2);
    expect(view.root.findAllByType(PricingRenderer)).toHaveLength(1);
  });

  it('says when the YAML cannot be drawn', async () => {
    parse.mockRejectedValueOnce(new Error('Failed to parse pricing'));
    await mount(async () => source());

    expect(textOf(view.root)).toContain('Could not load pricing preview');
    expect(textOf(view.root)).toContain('Failed to parse pricing');
  });

  it('expands to the whole Overview over the window, and Escape brings it back', async () => {
    await mount(async () => source());

    await act(async () => button('Expand Alpha').props.onClick());
    const overview = view.root.findByType(PricingCardOverview);
    expect(overview.props).toMatchObject({
      pricing: { saasName: 'saasName: Alpha' },
      yamlText: 'saasName: Alpha',
      aSafe: { numberOfPlans: 3 },
      hasVersion: true,
    });
    expect(document.body.style.overflow).toBe('hidden');

    const dialog = view.root.find(item => item.props.role === 'dialog');
    expect(dialog.props['aria-modal']).toBe('true');
    act(() => dialog.props.onKeyDown({ key: 'Escape', defaultPrevented: false, stopPropagation: vi.fn() }));
    expect(view.root.findAllByType(PricingCardOverview)).toHaveLength(0);
    expect(document.body.style.overflow).toBe('auto');

    // Close and a click outside also bring it back.
    await act(async () => button('Expand Alpha').props.onClick());
    act(() => button('Close').props.onClick());
    expect(view.root.findAllByType(PricingCardOverview)).toHaveLength(0);
    await act(async () => button('Expand Alpha').props.onClick());
    const layer = view.root.find(item => item.props.role === 'dialog');
    act(() => layer.props.onMouseDown({ target: 'backdrop', currentTarget: 'backdrop' }));
    expect(view.root.findAllByType(PricingCardOverview)).toHaveLength(0);
  });

  it('keeps the variables applied in the expanded Overview', async () => {
    await mount(async () => source());
    await act(async () => button('Expand Alpha').props.onClick());

    await act(async () => view.root.findByType(PricingCardOverview).props.handleApplyVariables({ seats: 2 }));
    expect(view.root.findByType(PricingCardOverview).props.yamlText).toBe('saasName: Alpha\nvariables: {"seats":2}');
    await flush();
  });
});

describe("The tabs of a service's details", () => {
  it('wrap onto more rows when the panel is narrow, instead of scrolling sideways', () => {
    let view: ReactTestRenderer | undefined;
    act(() => {
      view = create(
        <ServiceDetail
          orgName="Org"
          nodes={[node]}
          node={node}
          tab="pricings"
          onTab={() => {}}
          highlightedInterface={null}
          highlightedLink={null}
          highlightedTerm={null}
          highlightedPricing={null}
          onSelectTerm={() => {}}
          onSelectPricing={() => {}}
          onSelect={() => {}}
          linkedPricing={linkedPricing}
          loadDocument={vi.fn()}
          loadPricing={vi.fn()}
        />
      );
    });

    const tablist = view!.root.find(item => item.props.role === 'tablist');
    expect(tablist.props.className).toContain('flex-wrap');
    expect(tablist.props.className).not.toMatch(/overflow-x-(auto|scroll)/);
    const tabs = tablist.findAll(item => item.props.role === 'tab');
    expect(tabs.map(tab => textOf(tab))).toEqual(['Classification', 'Interfaces0', 'Pricings3', 'Consumption terms0', 'Links0']);
    for (const tab of tabs) {
      expect(tab.props.className).toContain('cursor-pointer');
      expect(tab.props.className).toContain('grow');
    }
    act(() => view?.unmount());
  });
});
