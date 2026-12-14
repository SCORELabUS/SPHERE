import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ServicesTab from './ServicesTab';
import ServiceOutline from './services/ServiceOutline';
import ServiceJsonEditor from './services/ServiceJsonEditor';
import ServiceDetail from './services/ServiceDetail';
import ServiceTreeNode from './services/ServiceTreeNode';
import type { Organization } from '../../../api/organizationsApi';
import type { ServiceTreeView } from '../../../api/serviceTreeApi';

const mocks = vi.hoisted(() => ({
  getServiceTree: vi.fn(), getMemberServiceTree: vi.fn(), saveServiceTree: vi.fn(), getOrgPricings: vi.fn(),
  getPricingBySlug: vi.fn(), getPublicPricingBySlug: vi.fn(),
}));
vi.mock('../../../api/serviceTreeApi', () => ({
  useServiceTreeApi: () => mocks,
  ServiceTreeConflictError: class extends Error {},
}));
vi.mock('../../../api/organizationsApi', () => ({ useOrganizationsApi: () => mocks }));
vi.mock('../../../../pricing/api/pricingsApi', () => ({
  usePricingsApi: () => ({ getPricingBySlug: mocks.getPricingBySlug }),
  getPublicPricingBySlug: mocks.getPublicPricingBySlug,
}));
vi.mock('../../../../auth/hooks/useAuth', () => ({ useAuth: () => ({ authUser: { token: 'owner-token' } }) }));
vi.mock('../../../../core/components/iconify', () => ({ default: () => null }));
vi.mock('../../../../core/components/confirm-modal', () => ({ default: () => null }));
vi.mock('./services/ServiceOutline', () => ({ default: () => null }));
vi.mock('./services/ServiceDetail', () => ({ default: () => null }));
vi.mock('./services/ServiceTreeNode', () => ({ default: () => null, ROOT_TARGET: 'root' }));
vi.mock('./services/ServiceJsonEditor', () => ({ default: () => null }));

const tree: ServiceTreeView = {
  nodes: [{ id: 'service', parentId: null, name: 'Original', description: '', kind: null,
    dependency: null, pricingIds: [], attributes: {}, interfaces: [], consumptionTerms: [], links: [] }],
  revision: 1, updatedAt: null, pricings: {}, canEdit: true,
};
const org = { id: 'org', displayName: 'Organization' } as Organization;

describe('ServicesTab saving', () => {
  let view: ReactTestRenderer;
  const button = (text: string) => view.root.findAllByType('button').find(
    item => item.children.some(child => child === text)
  )!;
  beforeEach(async () => {
    vi.resetAllMocks();
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    mocks.getServiceTree.mockResolvedValue(tree);
    mocks.getOrgPricings.mockResolvedValue({ pricings: [] });
    await act(async () => { view = create(<ServicesTab org={org} />); });
    await act(async () => { button('Edit').props.onClick(); });
    act(() => {
      view.root.findByType(ServiceOutline).props.actions.update('service', { name: 'Submitted' }, 'name');
    });
  });
  afterEach(() => {
    act(() => view.unmount());
    vi.unstubAllGlobals();
  });

  it.each([false, true])('locks controls and draft actions until save settles (fails=%s)', async fails => {
    let resolve!: (value: ServiceTreeView) => void;
    let reject!: (reason: Error) => void;
    mocks.saveServiceTree.mockImplementation(() => new Promise((yes, no) => { resolve = yes; reject = no; }));
    const save = button('Save').props.onClick;
    let pending!: Promise<void>;
    act(() => { pending = save(); });
    expect(view.root.findByType('fieldset').props.disabled).toBe(true);
    expect(view.root.findByType('fieldset').props['aria-busy']).toBe(true);
    const before = view.root.findByType(ServiceOutline).props.nodes;
    await act(async () => {
      // Drag/drop actions, keyboard undo and a repeated save must also be blocked.
      view.root.findByType(ServiceOutline).props.actions.update('service', { name: 'Lost edit' }, 'name');
      view.root.findAllByType('button').find(item => item.props['aria-label'] === 'Undo')!.props.onClick();
      await save();
    });
    expect(view.root.findByType(ServiceOutline).props.nodes).toEqual(before);
    expect(mocks.saveServiceTree).toHaveBeenCalledOnce();
    await act(async () => {
      if (fails) reject(new Error('Save failed'));
      else resolve({ ...tree, nodes: before, revision: 2 });
      await pending;
    });
    expect(view.root.findByType('fieldset').props.disabled).toBe(false);
    expect(view.root.findByType(ServiceOutline).props.nodes[0].name).toBe('Submitted');
    act(() => view.root.findByType(ServiceOutline).props.actions.update('service', { name: 'Next edit' }, 'name'));
    expect(view.root.findByType(ServiceOutline).props.nodes[0].name).toBe('Next edit');
  });

  it('makes JSON read-only while saving and unlocks it on success', async () => {
    act(() => button('JSON').props.onClick());
    let resolve!: (value: ServiceTreeView) => void;
    mocks.saveServiceTree.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    let pending!: Promise<void>;
    act(() => { pending = button('Save').props.onClick(); });
    const editor = view.root.findByType(ServiceJsonEditor);
    expect(editor.props.readOnly).toBe(true);
    act(() => editor.props.onChange('[{"id":"service","name":"Lost edit"}]'));
    await act(async () => { resolve({ ...tree, nodes: mocks.saveServiceTree.mock.calls[0][1], revision: 2 }); await pending; });
    expect(view.root.findByType(ServiceJsonEditor).props.readOnly).toBe(false);
    expect(view.root.findByType(ServiceJsonEditor).props.text).toContain('Submitted');
  });
});

describe('ServicesTab linked pricings', () => {
  const listed = {
    pricingId: 'p1', name: 'Buffer', slug: 'buffer', version: '2024', private: false,
    collection: { id: 'c1', name: 'Social', slug: 'social' }, plans: 3, addOns: 1,
  };
  const linkedTree: ServiceTreeView = {
    ...tree,
    nodes: [{ ...tree.nodes[0], pricingIds: ['p1', 'hidden'] }],
    pricings: { p1: listed },
    canEdit: false,
  };
  // What the reader gets from GET /pricings/{org}/{slug}: an owner reads the private version too.
  const shown = {
    pricingId: 'p1',
    versions: [
      { version: '2025-private', yaml: '/static/private.yml', private: true },
      { version: '2024', yaml: '/static/2024.yml', private: false, analytics: { numberOfPlans: 3 } },
    ],
  };
  let view: ReactTestRenderer;
  let fetchMock: ReturnType<typeof vi.fn>;

  const mount = async (props: Partial<Parameters<typeof ServicesTab>[0]> = {}) => {
    await act(async () => { view = create(<ServicesTab org={org} {...props} />); });
  };
  const loadPricing = (id: string) => view.root.findByType(ServiceDetail).props.loadPricing(id);

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', {
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      location: { origin: 'http://localhost:5173', hostname: 'localhost' },
      matchMedia: () => ({ matches: false }),
    });
    fetchMock = vi.fn(async () => ({ ok: true, text: async () => 'saasName: Buffer' }));
    vi.stubGlobal('fetch', fetchMock);
    mocks.getServiceTree.mockResolvedValue(linkedTree);
    mocks.getPricingBySlug.mockResolvedValue(shown);
    mocks.getPublicPricingBySlug.mockResolvedValue({ ...shown, versions: shown.versions.slice(1) });
  });
  afterEach(() => {
    act(() => view.unmount());
    vi.unstubAllGlobals();
  });

  it('opens a service\'s pricings without reading any until one is picked', async () => {
    mocks.getServiceTree.mockResolvedValue({
      ...linkedTree,
      nodes: [...linkedTree.nodes, { ...linkedTree.nodes[0], id: 'other', name: 'Other', pricingIds: ['p1'] }],
    });
    await mount();
    const treeRow = (id: string) => view.root.findAllByType(ServiceTreeNode).find(item => item.props.node.id === id)!;
    const detail = () => view.root.findByType(ServiceDetail).props;
    const nothingRead = () => {
      expect(mocks.getPricingBySlug).not.toHaveBeenCalled();
      expect(mocks.getPublicPricingBySlug).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    };
    nothingRead();

    // Opening the "Pricings N" group shows the service's pricings, none picked.
    act(() => treeRow('service').props.ctx.onSelect('service', 'pricings'));
    expect(detail()).toMatchObject({ tab: 'pricings', highlightedPricing: null });
    expect(detail().node.id).toBe('service');
    expect(treeRow('service').props.ctx.selectedPricing).toBeNull();
    nothingRead();

    // Picking one among the cards (or in the tree) is what renders it.
    act(() => detail().onSelectPricing(0));
    expect(detail().highlightedPricing).toBe(0);
    expect(treeRow('service').props.ctx.selectedPricing).toBe(0);

    // Another service starts with none picked again, still on its Pricings tab.
    act(() => treeRow('other').props.ctx.onSelect('other'));
    expect(detail()).toMatchObject({ tab: 'pricings', highlightedPricing: null });
    expect(detail().node.id).toBe('other');
    nothingRead();
  });

  it('reads the version the tree lists with the viewer\'s session, once', async () => {
    await mount();

    const source = await loadPricing('p1');
    expect(source).toMatchObject({ pricingId: 'p1', version: '2024', yaml: 'saasName: Buffer', analytics: { numberOfPlans: 3 } });
    expect(mocks.getPricingBySlug).toHaveBeenCalledWith('buffer', 'org', 'social');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/static/2024.yml'),
      { headers: { Authorization: 'Bearer owner-token' } }
    );

    await loadPricing('p1');
    expect(mocks.getPricingBySlug).toHaveBeenCalledOnce();
    expect(mocks.getPublicPricingBySlug).not.toHaveBeenCalled();
  });

  it('never asks for a pricing the viewer may not list', async () => {
    await mount();

    await expect(loadPricing('hidden')).rejects.toThrow('You cannot see this pricing');
    expect(mocks.getPricingBySlug).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads as a signed-out visitor in the visitor view, with no credentials', async () => {
    await mount({ publicView: true });

    expect((await loadPricing('p1')).version).toBe('2024');
    expect(mocks.getServiceTree).toHaveBeenCalledWith('org', true);
    expect(mocks.getPublicPricingBySlug).toHaveBeenCalledWith('org', 'buffer', 'social');
    expect(mocks.getPricingBySlug).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/static/2024.yml'), { credentials: 'omit' });
  });

  it('shows a member preview the member\'s version only, never the owner\'s private one', async () => {
    mocks.getMemberServiceTree.mockResolvedValue({ ...linkedTree, pricings: { p1: { ...listed, version: '2024' } } });
    await mount({ viewAsUserId: 'any' });

    expect((await loadPricing('p1')).version).toBe('2024');
    expect(mocks.getMemberServiceTree).toHaveBeenCalledWith('org', 'any');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('private.yml'), expect.anything());

    // The member's version is gone: no other version stands in for it.
    act(() => view.unmount());
    mocks.getMemberServiceTree.mockResolvedValue({ ...linkedTree, pricings: { p1: { ...listed, version: '2023' } } });
    fetchMock.mockClear();
    await mount({ viewAsUserId: 'any' });
    await expect(loadPricing('p1')).rejects.toThrow('Version 2023 of this pricing is no longer available');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tries a failed read again', async () => {
    mocks.getPricingBySlug.mockRejectedValueOnce({ message: 'Pricing not found' });
    await mount();

    await expect(loadPricing('p1')).rejects.toThrow('Pricing not found');
    expect((await loadPricing('p1')).version).toBe('2024');
    expect(mocks.getPricingBySlug).toHaveBeenCalledTimes(2);
  });
});
