import SphereSelect from '../../../core/components/SphereSelect';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import OrganizationDetailPage from './index';
import OverviewTab from './components/OverviewTab';
import MembersTab from './components/MembersTab';
import InvitationsTab from './components/InvitationsTab';
import PricingsTab from './components/PricingsTab';
import CollectionsTab from './components/CollectionsTab';
import HierarchyTab from './components/HierarchyTab';
import ServicesTab from './components/ServicesTab';
import SettingsTab from './components/SettingsTab';
import ChildRolesManager from './components/ChildRolesManager';
import PermissionsTab from '../../components/PermissionsTab';
import ConfirmModal from '../../../core/components/confirm-modal';

const mocks = vi.hoisted(() => ({
  search: '',
  setSearchParams: vi.fn(),
  push: vi.fn(),
  auth: {
    isLoading: false,
    isAuthenticated: true,
    user: { id: 'owner', role: 'USER' } as { id: string; role: string } | null,
  },
  api: {
    getOrganization: vi.fn(),
    getOrgMembers: vi.fn(),
    listInvitations: vi.fn(),
    getOrgPricings: vi.fn(),
    getOrgCollections: vi.fn(),
    getUserAccessiblePricings: vi.fn(),
    getUserAccessibleCollections: vi.fn(),
    getOrgHierarchy: vi.fn(),
    getMemberViewPricings: vi.fn(),
    getMemberViewCollections: vi.fn(),
    getMemberViewHierarchy: vi.fn(),
  },
  getPublicOrganization: vi.fn(),
  getPublicOrgMembers: vi.fn(),
  getPublicOrgHierarchy: vi.fn(),
  getPublicOrgPricings: vi.fn(),
  getPublicOrgCollections: vi.fn(),
}));

vi.mock('react-router-dom', async () => {
  const React = await import('react');
  return {
    useParams: () => ({ organizationId: 'org' }),
    useSearchParams: () => {
      const [params, setParams] = React.useState(() => new URLSearchParams(mocks.search));
      const set = (
        next: URLSearchParams | ((prev: URLSearchParams) => URLSearchParams),
        options?: { replace?: boolean }
      ) => {
        const value = typeof next === 'function' ? next(params) : next;
        mocks.setSearchParams(value.toString(), options);
        setParams(value);
      };
      return [params, set];
    },
  };
});
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const tags = new Map<string, unknown>();
  const motion = new Proxy(
    {},
    {
      get: (_target, tag: string) => {
        if (!tags.has(tag)) {
          tags.set(
            tag,
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            ({ initial, animate, exit, variants, transition, whileHover, whileTap, ...rest }: any) =>
              React.createElement(tag, rest)
          );
        }
        return tags.get(tag);
      },
    }
  );
  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});
vi.mock('../../../auth/hooks/useAuth', () => ({ useAuth: () => ({ authUser: mocks.auth }) }));
vi.mock('../../../core/hooks/useRouter', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('../../../core/hooks/useRecentItems', () => ({
  useRecentItems: () => ({ addRecentOrganization: vi.fn() }),
}));
vi.mock('../../hooks/useOrganization', () => ({ useOrganization: () => ({ refresh: vi.fn() }) }));
vi.mock('../../api/organizationsApi', () => ({
  useOrganizationsApi: () => mocks.api,
  getPublicOrganization: mocks.getPublicOrganization,
  getPublicOrgMembers: mocks.getPublicOrgMembers,
  getPublicOrgHierarchy: mocks.getPublicOrgHierarchy,
}));
vi.mock('../../../pricing/api/pricingsApi', () => ({
  getPublicOrgPricings: mocks.getPublicOrgPricings,
  getPublicOrgCollections: mocks.getPublicOrgCollections,
}));
vi.mock('../../../beta/hooks/useBetaFeatures', () => ({ useBetaFeature: () => true }));
vi.mock('../../../beta/components/beta-badge', () => ({ default: () => null }));
vi.mock('../../../core/components/iconify', () => ({ default: () => null }));
vi.mock('../../../core/components/org-avatar', () => ({ default: () => null }));
vi.mock('../../../core/components/skeletons/org-detail-skeleton', () => ({ default: () => null }));
vi.mock('../../../core/components/confirm-modal', () => ({ default: () => null }));
vi.mock('../../components/PermissionsTab', () => ({ default: () => null }));
vi.mock('./components/ViewAsMenu', () => ({ default: () => null }));
vi.mock('./components/OverviewTab', () => ({ default: () => null }));
vi.mock('./components/MembersTab', () => ({ default: () => null }));
vi.mock('./components/InvitationsTab', () => ({ default: () => null }));
vi.mock('./components/PricingsTab', () => ({ default: () => null }));
vi.mock('./components/CollectionsTab', () => ({ default: () => null }));
vi.mock('./components/HierarchyTab', () => ({ default: () => null }));
vi.mock('./components/ServicesTab', () => ({ default: () => null }));
vi.mock('./components/SettingsTab', () => ({ default: () => null }));
vi.mock('./components/ChildRolesManager', () => ({ default: () => null }));
vi.mock('./components/ShareOrgMenu', () => ({ default: () => null }));
vi.mock('./components/OrganizationExitButton', () => ({ default: () => null }));
vi.mock('./components/EditOrgModal', () => ({ default: () => null }));
vi.mock('./components/OrgAvatarModal', () => ({ default: () => null }));
vi.mock('./components/CreateSubOrgModal', () => ({ default: () => null }));
vi.mock('./components/AddMemberModal', () => ({ default: () => null }));
vi.mock('./components/InviteModal', () => ({ default: () => null }));

const org = {
  id: 'org',
  name: 'acme',
  displayName: 'Acme',
  description: null,
  avatar: null,
  isPersonal: false,
  _parentId: null,
  ancestors: [],
  subOrganizations: [{ id: 'child', name: 'child', displayName: 'Child' }],
};
const member = (id: string, role: 'OWNER' | 'ADMIN' | 'MEMBER') => ({
  id: `membership-${id}`,
  role,
  joinedAt: '',
  user: { id, username: id, email: `${id}@example.com`, avatar: null },
});
const node = { id: 'org', name: 'acme', displayName: 'Acme', avatar: null, isPersonal: false, _parentId: null, hasAccess: true };
const pricing = (id: string) => ({ id, name: id, slug: id, private: false });

const text = (item: ReactTestInstance): string =>
  item.children.map(child => (typeof child === 'string' ? child : text(child))).join('');
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

describe('Organization page tabs', () => {
  let view: ReactTestRenderer;

  const tabList = (label: string) =>
    view.root.findAll(item => item.props.role === 'tablist' && item.props['aria-label'] === label)[0]
      ?.findAll(item => item.type === 'button' && item.props.role === 'tab') ?? [];
  const tabs = () => tabList('Organization').map(text);
  const selectedTab = () => tabList('Organization').filter(item => item.props['aria-selected']).map(text);
  const sections = (tab: string) => tabList(`${tab} sections`).map(text);
  const selectedSection = (tab: string) =>
    tabList(`${tab} sections`).filter(item => item.props['aria-selected']).map(item => item.props['data-section']);
  const openTab = (label: string) =>
    act(() => tabList('Organization').find(item => text(item) === label)!.props.onClick());
  const openSection = (tab: string, id: string) =>
    act(() => tabList(`${tab} sections`).find(item => item.props['data-section'] === id)!.props.onClick());
  const shown = (component: ComponentType<any>) => view.root.findAllByType(component).length === 1;

  async function render(search = '') {
    mocks.search = search;
    await act(async () => { view = create(<OrganizationDetailPage />); });
    await settle();
    await settle();
  }

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.isAuthenticated = true;
    mocks.auth.user = { id: 'owner', role: 'USER' };
    const members = [member('owner', 'OWNER'), member('zed', 'MEMBER'), member('colleague', 'MEMBER')];
    mocks.api.getOrganization.mockResolvedValue(org);
    mocks.api.getOrgMembers.mockResolvedValue(members);
    mocks.api.listInvitations.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    mocks.api.getOrgPricings.mockResolvedValue({ pricings: [pricing('one'), pricing('two'), pricing('three')], total: 3 });
    mocks.api.getOrgCollections.mockResolvedValue({ collections: [{ id: 'c', name: 'c' }], total: 1 });
    mocks.api.getUserAccessiblePricings.mockResolvedValue({ pricings: [], total: 0 });
    mocks.api.getUserAccessibleCollections.mockResolvedValue({ collections: [], total: 0 });
    mocks.api.getOrgHierarchy.mockResolvedValue([node]);
    mocks.api.getMemberViewPricings.mockResolvedValue({ pricings: [], total: 0 });
    mocks.api.getMemberViewCollections.mockResolvedValue({ collections: [], total: 0 });
    mocks.api.getMemberViewHierarchy.mockResolvedValue([node]);
    mocks.getPublicOrganization.mockResolvedValue(org);
    mocks.getPublicOrgMembers.mockResolvedValue(members);
    mocks.getPublicOrgPricings.mockResolvedValue({ pricings: [], total: 0 });
    mocks.getPublicOrgCollections.mockResolvedValue({ collections: [], total: 0 });
    mocks.getPublicOrgHierarchy.mockResolvedValue([node]);
  });

  afterEach(() => {
    act(() => view.unmount());
  });

  describe('who gets which', () => {
    it('gives an owner six tabs, with People and Pricings split into sections that count', async () => {
      await render();

      expect(tabs()).toEqual(['Overview', 'People', 'Artifacts', 'Services', 'Hierarchy', 'Settings']);
      expect(selectedTab()).toEqual(['Overview']);
      // Only grouping tabs have section tabs.
      expect(sections('Overview')).toEqual([]);

      await openTab('People');
      expect(sections('People')).toEqual(['Members3', 'Invitations2', 'Permissions']);
      expect(selectedSection('People')).toEqual(['members']);

      await openTab('Artifacts');
      expect(sections('Artifacts')).toEqual(['Pricings3', 'Consumption Terms', 'Collections1']);
      expect(selectedSection('Artifacts')).toEqual(['pricings']);
    });

    it('associates the section panel and moves focus with arrows without activating it', async () => {
      await render('tab=members');
      const panel = view.root.findByProps({ role: 'tabpanel' });
      const members = view.root.findByProps({ 'data-section': 'members' });
      const invitations = view.root.findByProps({ 'data-section': 'invitations' });
      expect(panel.props['aria-labelledby']).toBe(members.props.id);
      expect(members.props['aria-controls']).toBe(panel.props.id);
      expect(members.props.tabIndex).toBe(0);
      expect(invitations.props.tabIndex).toBe(-1);
      const focus = vi.fn();
      const preventDefault = vi.fn();
      members.props.onKeyDown({
        key: 'ArrowRight',
        currentTarget: { parentElement: { querySelectorAll: () => [{}, { focus }, {}] } },
        preventDefault,
      });
      expect(focus).toHaveBeenCalledOnce();
      expect(preventDefault).toHaveBeenCalledOnce();
      expect(selectedSection('People')).toEqual(['members']);
    });

    it('gives a member People with Members and Invitations, and no Permissions or Settings', async () => {
      mocks.auth.user = { id: 'colleague', role: 'USER' };
      await render();

      expect(tabs()).toEqual(['Overview', 'People', 'Artifacts', 'Services', 'Hierarchy']);
      await openTab('People');
      expect(sections('People')).toEqual(['Members3', 'Invitations0']);
      expect(mocks.api.listInvitations).not.toHaveBeenCalled();
    });

    it('gives a signed-out visitor People with Members alone, without section tabs', async () => {
      mocks.auth.isAuthenticated = false;
      mocks.auth.user = null;
      await render();

      expect(tabs()).toEqual(['Overview', 'People', 'Artifacts', 'Hierarchy']);
      await openTab('People');
      expect(sections('People')).toEqual([]);
      expect(shown(MembersTab)).toBe(true);
    });
  });

  describe('the URL', () => {
    it.each([
      ['', 'Overview', OverviewTab],
      ['tab=overview', 'Overview', OverviewTab],
      ['tab=members', 'People', MembersTab],
      ['tab=invitations', 'People', InvitationsTab],
      ['tab=permissions', 'People', PermissionsTab],
      ['tab=pricings', 'Artifacts', PricingsTab],
      ['tab=collections', 'Artifacts', CollectionsTab],
      ['tab=services', 'Services', ServicesTab],
      ['tab=hierarchy', 'Hierarchy', HierarchyTab],
      ['tab=children', 'Hierarchy', HierarchyTab],
      ['tab=settings', 'Settings', SettingsTab],
      ['tab=people', 'People', MembersTab],
      ['tab=Collections', 'Artifacts', CollectionsTab],
      ['tab=nothing', 'Overview', OverviewTab],
    ] as const)('?%s opens %s on its section', async (search, tab, component) => {
      await render(search);

      expect(selectedTab()).toEqual([tab]);
      expect(shown(component as ComponentType<any>)).toBe(true);
    });

    it('loads the section the URL opens on', async () => {
      await render('tab=collections');

      expect(mocks.api.getOrgCollections).toHaveBeenLastCalledWith('org', expect.objectContaining({ limit: '10', offset: '0' }));
      expect(view.root.findByType(CollectionsTab).props).toMatchObject({ collectionsTotal: 1, readOnly: false });
    });

    it.each([
      ['a member', { id: 'colleague', role: 'USER' }, 'tab=permissions', 'People', MembersTab],
      ['a member', { id: 'colleague', role: 'USER' }, 'tab=settings', 'Overview', OverviewTab],
      ['a visitor', null, 'tab=invitations', 'People', MembersTab],
      ['a visitor', null, 'tab=services', 'Overview', OverviewTab],
    ] as const)('takes %s asking for a section they do not get (?%s) to %s', async (_who, user, search, tab, component) => {
      mocks.auth.isAuthenticated = Boolean(user);
      mocks.auth.user = user ? { ...user } : null;
      await render(search);

      expect(selectedTab()).toEqual([tab]);
      expect(shown(component as ComponentType<any>)).toBe(true);
      expect(shown(PermissionsTab)).toBe(false);
      expect(shown(SettingsTab)).toBe(false);
    });

    it('names the section shown, replacing the history entry, and keeps the other parameters', async () => {
      await render('view=member');

      await openTab('Artifacts');
      expect(mocks.setSearchParams).toHaveBeenLastCalledWith('view=member&tab=pricings', { replace: true });

      await openSection('Artifacts', 'collections');
      expect(mocks.setSearchParams).toHaveBeenLastCalledWith('view=member&tab=collections', { replace: true });
      expect(shown(CollectionsTab)).toBe(true);

      await openTab('Overview');
      expect(mocks.setSearchParams).toHaveBeenLastCalledWith('view=member', { replace: true });
      expect(shown(OverviewTab)).toBe(true);
    });

    it('changes nothing when the tab or section shown is picked again', async () => {
      await render('tab=invitations');

      await openTab('People');
      await openSection('People', 'invitations');
      expect(mocks.setSearchParams).not.toHaveBeenCalled();
    });
  });

  it('reads the invitations again when the members change, since they follow their creator', async () => {
    await render('tab=members');
    expect(mocks.api.listInvitations).toHaveBeenCalledTimes(1);
    const disabled = [{ id: 'a', suspended: true }, { id: 'b', suspended: true }];
    mocks.api.listInvitations.mockResolvedValue(disabled);

    await act(async () => { await view.root.findByType(MembersTab as ComponentType<any>).props.onRefresh(); });
    await openSection('People', 'invitations');

    expect(mocks.api.getOrgMembers).toHaveBeenCalledTimes(2);
    expect(view.root.findByType(InvitationsTab as ComponentType<any>).props.invitations).toEqual(disabled);
  });

  it('opens a tab on the section it showed last', async () => {
    await render();

    await openTab('Artifacts');
    await openSection('Artifacts', 'collections');
    await openTab('People');
    await openSection('People', 'permissions');
    await openTab('Overview');

    await openTab('Artifacts');
    expect(selectedSection('Artifacts')).toEqual(['collections']);
    expect(shown(CollectionsTab)).toBe(true);

    await openTab('People');
    expect(selectedSection('People')).toEqual(['permissions']);
  });

  it('picks tabs from the dropdown on narrow screens', async () => {
    await render();

    const select = view.root.findByType(SphereSelect);
    expect(select.props.children.map((option: React.ReactElement) => option.props.children)).toEqual(['Overview', 'People', 'Artifacts', 'Services (Beta)', 'Hierarchy', 'Settings']);

    await act(() => select.props.onValueChange('people'));
    expect(mocks.setSearchParams).toHaveBeenLastCalledWith('tab=members', { replace: true });
    expect(view.root.findByType(SphereSelect).props.value).toBe('people');
  });

  it('asks before leaving unsaved services for another tab', async () => {
    await render('tab=services');
    act(() => view.root.findByType(ServicesTab).props.onDirtyChange(true));

    await openTab('People');
    expect(mocks.setSearchParams).not.toHaveBeenCalled();
    act(() => view.root.findByType(ConfirmModal).props.onCancel());
    expect(view.root.findAllByType(ConfirmModal)).toHaveLength(0);
    expect(shown(ServicesTab)).toBe(true);

    await openTab('People');
    act(() => view.root.findByType(ConfirmModal).props.onConfirm());
    expect(mocks.setSearchParams).toHaveBeenLastCalledWith('tab=members', { replace: true });
    expect(shown(MembersTab)).toBe(true);
  });

  it.each([
    ['tab=hierarchy', HierarchyTab, '/orgs/child?tab=hierarchy'],
    ['tab=permissions', ChildRolesManager, '/orgs/child?tab=permissions'],
  ] as const)('opens another organization from ?%s on the same section', async (search, component, path) => {
    await render(search);

    act(() => view.root.findByType(component as ComponentType<any>).props.onNavigate('child'));
    expect(mocks.push).toHaveBeenCalledWith(path);
  });
});
