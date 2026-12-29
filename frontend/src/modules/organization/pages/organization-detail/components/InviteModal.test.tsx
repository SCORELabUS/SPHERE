import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InviteModal from './InviteModal';
import InvitationsTab from './InvitationsTab';
import type { OrganizationInvitation } from '../../../api/organizationsApi';

const mocks = vi.hoisted(() => ({
  createInvitation: vi.fn(),
  revokeInvitation: vi.fn(),
  inviteUsers: vi.fn(),
  alert: vi.fn(),
}));

vi.mock('../../../api/organizationsApi', () => ({ useOrganizationsApi: () => mocks }));
vi.mock('../../../../core/utils/custom-alert', () => ({ default: mocks.alert }));
vi.mock('../../../../core/utils/custom-confirm', () => ({ default: vi.fn(() => Promise.resolve()) }));
vi.mock('../../../../core/components/iconify', () => ({ default: () => null }));
vi.mock('../../../components/user-search-input', () => ({
  default: function UserSearchInput(props: { onUsersChange: (users: unknown[]) => void }) {
    return (
      <button
        type="button"
        data-testid="pick-user"
        onClick={() => props.onUsersChange([{ id: 'user-1', username: 'ana' }])}
      />
    );
  },
}));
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
            ({ initial, animate, exit, variants, transition, whileHover, whileTap, layout, layoutId, ...rest }: any) =>
              React.createElement(tag, rest)
          );
        }
        return tags.get(tag);
      },
    }
  );
  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  };
});

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

const radios = (view: ReactTestRenderer) => view.root.findAll(node => node.type === 'button' && node.props.role === 'radio');

const radio = (view: ReactTestRenderer, label: string) => {
  const found = radios(view).find(node => textOf(node).startsWith(label));
  if (!found) throw new Error(`No ${label} option`);
  return found;
};

const buttonWithText = (view: ReactTestRenderer, text: string) => {
  const found = view.root.findAll(node => node.type === 'button' && textOf(node).includes(text));
  if (found.length === 0) throw new Error(`No button with "${text}"`);
  return found[0];
};

const link = (overrides: Partial<OrganizationInvitation> = {}): OrganizationInvitation => ({
  id: overrides.code ?? 'inv',
  code: 'abc123',
  createdBy: 'owner',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  maxUses: null,
  useCount: 0,
  ...overrides,
});

const renderModal = (viewerRole: string | null, invitations: OrganizationInvitation[] = []) => {
  let view!: ReactTestRenderer;
  act(() => {
    view = create(
      <InviteModal orgId="org-1" invitations={invitations} viewerRole={viewerRole} onClose={vi.fn()} onRefresh={vi.fn()} />
    );
  });
  return view;
};

describe('InviteModal roles', () => {
  beforeEach(() => {
    mocks.createInvitation.mockResolvedValue(link());
    mocks.inviteUsers.mockResolvedValue(link());
  });
  afterEach(() => vi.clearAllMocks());

  it('creates MEMBER links unless Admin is picked', async () => {
    const view = renderModal('OWNER');

    expect(radios(view).map(node => node.props['aria-checked'])).toEqual([true, false]);
    expect(view.root.findAll(node => node.props.role === 'note')).toHaveLength(0);
    await act(async () => buttonWithText(view, 'Generate new invite link').props.onClick());

    expect(mocks.createInvitation).toHaveBeenCalledWith('org-1', { expiresInDays: 7, role: 'MEMBER' });
    view.unmount();
  });

  it('creates ADMIN links once Admin is picked, warning that the link makes admins', async () => {
    const view = renderModal('ADMIN');

    act(() => radio(view, 'Admin').props.onClick());

    expect(radio(view, 'Admin').props['aria-checked']).toBe(true);
    expect(textOf(view.root.find(node => node.props.role === 'note'))).toMatch(/becomes an admin/);
    expect(textOf(view.root)).toContain('can join this organization as an admin');
    await act(async () => buttonWithText(view, 'Generate new invite link').props.onClick());

    expect(mocks.createInvitation).toHaveBeenCalledWith('org-1', { expiresInDays: 7, role: 'ADMIN' });
    view.unmount();
  });

  it('invites users with the role picked', async () => {
    const view = renderModal('OWNER');

    act(() => buttonWithText(view, 'Invite Users').props.onClick());
    act(() => radio(view, 'Admin').props.onClick());
    act(() => view.root.find(node => node.props['data-testid'] === 'pick-user').props.onClick());
    await act(async () => buttonWithText(view, 'Send Invitation').props.onClick());

    expect(mocks.inviteUsers).toHaveBeenCalledWith('org-1', ['user-1'], 'ADMIN');
    view.unmount();
  });

  it('offers no role to pick to someone who cannot give ADMIN', async () => {
    const view = renderModal('MEMBER');

    expect(radios(view)).toHaveLength(0);
    await act(async () => buttonWithText(view, 'Generate new invite link').props.onClick());

    expect(mocks.createInvitation).toHaveBeenCalledWith('org-1', { expiresInDays: 7, role: 'MEMBER' });
    view.unmount();
  });

  it('shows the role of each link and says why a disabled one, of either role, does not work', () => {
    const view = renderModal('OWNER', [
      link({ id: 'a', code: 'adminlink', role: 'ADMIN', suspended: true }),
      link({ id: 'b', code: 'memberlink', role: 'MEMBER', suspended: true }),
      link({ id: 'c', code: 'oldlink' }),
      // Used up as well: getting the role back would not make it work again.
      link({ id: 'd', code: 'usedlink', maxUses: 1, useCount: 1, suspended: true }),
    ]);

    const rows = view.root.findAll(node => node.type === 'div' && typeof node.props.className === 'string' && node.props.className.includes('group flex'));
    expect(rows.map(textOf)).toEqual([
      expect.stringMatching(/^adminlinkAdminDisabled.*Its creator is no longer an admin here/),
      expect.stringMatching(/^memberlinkMemberDisabled.*Its creator is no longer an admin here/),
      expect.stringMatching(/^oldlinkMember(?!.*no longer an admin)/),
      expect.stringMatching(/^usedlinkMember(?!.*(Disabled|no longer an admin))/),
    ]);
    view.unmount();
  });
});

describe('InvitationsTab roles', () => {
  afterEach(() => vi.clearAllMocks());

  const rowOf = (view: ReactTestRenderer, code: string) =>
    view.root.find(
      node => node.type === 'div' && node.findAll(child => child.type === 'code' && textOf(child) === code).length > 0 &&
        String(node.props.className).includes('px-5 py-3')
    );

  it('says why a disabled invitation, of either role, does not work, and lets it be revoked', async () => {
    mocks.revokeInvitation.mockResolvedValue(undefined);
    const onRefresh = vi.fn();
    let view!: ReactTestRenderer;
    act(() => {
      view = create(
        <InvitationsTab
          orgId="org-1"
          canManage
          onRefresh={onRefresh}
          onOpenInvite={vi.fn()}
          invitations={[
            link({ id: 'a', code: 'admins', role: 'ADMIN', suspended: true }),
            link({ id: 'b', code: 'members', role: 'MEMBER', suspended: true }),
            link({ id: 'c', code: 'working', role: 'MEMBER', suspended: false }),
            link({ id: 'd', code: 'expired', suspended: true, expiresAt: new Date(Date.now() - 1000).toISOString() }),
          ]}
        />
      );
    });

    for (const code of ['admins', 'members']) {
      expect(textOf(rowOf(view, code))).toMatch(/Disabled.*Its creator is no longer an admin here/);
    }
    for (const code of ['working', 'expired']) {
      expect(textOf(rowOf(view, code))).not.toMatch(/no longer an admin/);
    }

    const revoke = rowOf(view, 'members').find(node => node.type === 'button' && node.props.title === 'Revoke invitation');
    await act(async () => revoke.props.onClick());
    expect(mocks.revokeInvitation).toHaveBeenCalledWith('org-1', 'b');
    expect(onRefresh).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('lists the role and the state of every invitation', () => {
    let view!: ReactTestRenderer;
    act(() => {
      view = create(
        <InvitationsTab
          orgId="org-1"
          canManage
          onRefresh={vi.fn()}
          onOpenInvite={vi.fn()}
          invitations={[
            link({ id: 'a', code: 'active', role: 'ADMIN' }),
            link({ id: 'b', code: 'legacy' }),
            link({ id: 'c', code: 'expired', expiresAt: new Date(Date.now() - 1000).toISOString() }),
            link({ id: 'd', code: 'usedup', maxUses: 2, useCount: 2 }),
            link({ id: 'e', code: 'paused', role: 'ADMIN', suspended: true }),
          ]}
        />
      );
    });

    const badges = (code: string) =>
      rowOf(view, code)
        .findAll(node => node.type === 'span' && String(node.props.className).includes('rounded-full'))
        .map(textOf);

    expect(badges('active')).toEqual(['Admin', 'Active']);
    expect(badges('legacy')).toEqual(['Member', 'Active']);
    expect(badges('expired')).toEqual(['Member', 'Expired']);
    expect(badges('usedup')).toEqual(['Member', 'Used up']);
    expect(badges('paused')).toEqual(['Admin', 'Disabled']);
    view.unmount();
  });
});
