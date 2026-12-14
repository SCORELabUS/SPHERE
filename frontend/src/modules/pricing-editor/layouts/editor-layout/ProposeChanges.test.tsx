import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PublishPricingModal from './publish-pricing-modal';
import ProposeChangesModal, { type ProposalBase, type ProposalTarget } from './propose-changes-modal';
import { PullRequestApiError } from '../../../pricing/api/pricingPullRequestsApi';
import { pullRequestMessage } from '../../../core/utils/pull-request-state';
import type { EditorSourcePricing } from '../../contexts/editorValueContext';
import type { PullRequestList, PullRequestPreview } from '../../../pricing/types/pull-requests';

const mocks = vi.hoisted(() => ({
  listPullRequests: vi.fn(),
  createPullRequest: vi.fn(),
  previewProposal: vi.fn(),
  getPricingBySlug: vi.fn(),
  getPricingPermissions: vi.fn(),
  getPermissionBasedUserPricings: vi.fn(),
  createPricing: vi.fn(),
  createPricingVersion: vi.fn(),
  getMyOrganizations: vi.fn(),
  getPublicOrganization: vi.fn(),
  push: vi.fn(),
  alert: vi.fn(),
  sourcePricing: null as EditorSourcePricing | null,
}));
vi.mock('../../../pricing/api/pricingPullRequestsApi', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../pricing/api/pricingPullRequestsApi')>()),
  usePricingPullRequestsApi: () => mocks,
}));
vi.mock('../../../pricing/api/pricingsApi', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../pricing/api/pricingsApi')>()),
  usePricingsApi: () => mocks,
}));
vi.mock('../../../organization/api/organizationsApi', () => ({
  useOrganizationsApi: () => ({ getMyOrganizations: mocks.getMyOrganizations }),
  getPublicOrganization: mocks.getPublicOrganization,
}));
vi.mock('../../hooks/useEditorValue', () => ({ useEditorValue: () => ({ sourcePricing: mocks.sourcePricing }) }));
vi.mock('../../../auth/hooks/useAuth', () => ({
  useAuth: () => ({ authUser: { isAuthenticated: true, token: 'token', user: { id: 'u1', username: 'alice' } } }),
}));
vi.mock('../../../core/hooks/useRouter', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('../../../core/utils/custom-alert', () => ({ default: mocks.alert }));
vi.mock('../../../core/utils/custom-confirm', () => ({ default: () => Promise.resolve() }));
// Monaco needs a browser; the resolver's YAML view is not what these tests look at.
vi.mock('@monaco-editor/react', () => ({ default: () => null }));
// Plain elements instead of animations.
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const cache = new Map<string, unknown>();
  const motion = new Proxy({}, {
    get: (_, tag: string) => {
      if (!cache.has(tag)) {
        cache.set(tag, ({ initial, animate, exit, transition, whileTap, layoutId, ...rest }: Record<string, unknown>) => {
          void initial; void animate; void exit; void transition; void whileTap; void layoutId;
          return React.createElement(tag, rest);
        });
      }
      return cache.get(tag);
    },
  });
  return { motion, AnimatePresence: ({ children }: { children: React.ReactNode }) => children };
});

const PRICING = '6650f0c0c0c0c0c0c0c0c001';
const V2 = '6650f0c0c0c0c0c0c0c0c0a2';
const V3 = '6650f0c0c0c0c0c0c0c0c0a3';
const PR_ID = '6650f0c0c0c0c0c0c0c0c0aa';
/** A pricing the parser takes, so the publish dialog has a draft to publish. */
const pricingYaml = (version: string, basic: number, pro: number) =>
  [
    'saasName: Demo',
    'syntaxVersion: "3.1"',
    `version: "${version}"`,
    'createdAt: "2026-01-01"',
    'currency: USD',
    'features:',
    '  sso:',
    '    valueType: BOOLEAN',
    '    defaultValue: false',
    '    type: DOMAIN',
    'plans:',
    '  BASIC:',
    `    price: ${basic}`,
    '    features: null',
    '  PRO:',
    `    price: ${pro}`,
    '    features:',
    '      sso:',
    '        value: true',
    '',
  ].join('\n');
const BASE_YAML = pricingYaml('2.0', 0, 10);
const EDITED_YAML = pricingYaml('2.1', 0, 12);
const RESULT_YAML = pricingYaml('2.1', 5, 12);
const READ_ONLY = { GET: true, PUT: false, DELETE: false, CREATE: false };

const source: EditorSourcePricing = {
  organizationId: 'acme',
  slug: 'demo',
  collectionSlug: null,
  name: 'Demo',
  version: '2.0',
  pricingId: PRICING,
  versionId: V2,
  baseYaml: BASE_YAML,
};
const accessible = {
  id: PRICING,
  name: 'Demo',
  slug: 'demo',
  version: '2.0',
  createdAt: '2026-01-01T00:00:00.000Z',
  private: false,
  organization: { id: 'acme', name: 'acme', displayName: 'Acme', avatar: null },
  collection: null,
};
const target: ProposalTarget = { organizationId: 'acme', slug: 'demo', collectionSlug: null, name: 'Demo', pricingId: PRICING };
const base: ProposalBase = { id: V2, version: '2.0', yaml: BASE_YAML };

const proposals = (overrides: Partial<PullRequestList['proposals']> = {}): Pick<PullRequestList, 'proposals'> => ({
  proposals: { canOpen: true, reason: null, latest: { id: V2, version: '2.0' }, ...overrides },
});

const combined: PullRequestPreview = {
  base: { id: V2, version: '2.0' },
  target: { id: V3, version: '3.0' },
  outcome: 'merged',
  conflicts: [],
  resultYaml: RESULT_YAML,
  regenerated: true,
  validation: { ok: true },
  warnings: [],
  previewToken: 'text-token',
  suggestedVersion: '2.1',
};

function textOf(node: ReactTestInstance | string): string {
  if (typeof node === 'string') return node;
  return node.children.map(textOf).join('');
}

describe('Publish to SPHERE without permission to publish versions', () => {
  let view: ReactTestRenderer;
  const onPropose = vi.fn();
  const text = () => textOf(view.root);
  const button = (label: string) => view.root.findAllByType('button').find(item => textOf(item).trim() === label);
  const flush = () => act(() => new Promise(resolve => setTimeout(resolve, 5)));

  async function render() {
    await act(async () => {
      view = create(<PublishPricingModal yaml={EDITED_YAML} onClose={() => {}} onPropose={onPropose} />);
    });
    await flush();
  }

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.sourcePricing = source;
    mocks.getMyOrganizations.mockResolvedValue([]);
    mocks.getPermissionBasedUserPricings.mockResolvedValue({ pricings: [accessible], total: 1 });
    mocks.getPricingBySlug.mockResolvedValue({
      pricingId: PRICING,
      name: 'Demo',
      collection: null,
      versions: [{ id: V2, version: '2.0', createdAt: '2026-01-01T00:00:00.000Z', private: false }],
    });
    mocks.getPublicOrganization.mockResolvedValue({ name: 'acme', displayName: 'Acme' });
  });
  afterEach(() => act(() => view?.unmount()));

  it('offers a pull request instead of a new version without CREATE on the pricing', async () => {
    mocks.getPricingPermissions.mockResolvedValue(READ_ONLY);
    await render();

    expect(mocks.getPricingPermissions).toHaveBeenCalledWith('acme', 'demo', null);
    expect(text()).toContain("You don't have permission to publish versions of Demo");
    expect(text()).not.toContain('Version details');
    expect(text()).not.toContain('Visibility');
    expect(button('Publish version')).toBeUndefined();
    const propose = button('Propose changes')!;
    expect(propose.props.disabled).toBe(false);
    expect(propose.props.className).toContain('cursor-pointer');

    act(() => propose.props.onClick());
    expect(onPropose).toHaveBeenCalledWith({ target, base });
  });

  it('publishes the new version as before with CREATE on the pricing', async () => {
    mocks.getPricingPermissions.mockResolvedValue({ ...READ_ONLY, CREATE: true });
    await render();

    expect(text()).not.toContain("You don't have permission");
    expect(text()).toContain('Version details');
    expect(button('Propose changes')).toBeUndefined();
    expect(button('Publish version')!.props.disabled).toBe(false);
  });

  it('reads the pricing the editor was opened on when it is not one of the user\'s organizations', async () => {
    mocks.getPermissionBasedUserPricings.mockResolvedValue({ pricings: [], total: 0 });
    // The API refuses the permissions of a pricing to who is not in its organization.
    mocks.getPricingPermissions.mockRejectedValue({ status: 403, message: 'PERMISSION ERROR' });
    await render();

    expect(mocks.getPricingBySlug).toHaveBeenCalledWith('demo', 'acme', null);
    expect(text()).toContain('Acme · latest v2.0');
    expect(text()).toContain("You don't have permission to publish versions of Demo");
    act(() => button('Propose changes')!.props.onClick());
    expect(onPropose).toHaveBeenCalledWith({ target, base });
  });

  it('leaves publishing to the server when the permissions cannot be read', async () => {
    mocks.getPricingPermissions.mockRejectedValue({ status: 502 });
    await render();
    expect(text()).not.toContain("You don't have permission");
    expect(button('Publish version')).toBeDefined();
  });
});

describe('Propose changes from the editor', () => {
  let view: ReactTestRenderer;
  const onClose = vi.fn();
  const text = () => textOf(view.root);
  const button = (label: string) => view.root.findAllByType('button').find(item => textOf(item).trim() === label);
  const flush = () => act(() => new Promise(resolve => setTimeout(resolve, 5)));

  async function render(from: ProposalBase | null = base, yaml = EDITED_YAML) {
    await act(async () => {
      view = create(<ProposeChangesModal target={target} base={from} yaml={yaml} onClose={onClose} />);
    });
    await flush();
  }
  const typeTitle = (title = 'Raise PRO') =>
    act(() => view.root.findByType('input').props.onChange({ target: { value: title } }));

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.listPullRequests.mockResolvedValue(proposals());
    mocks.createPullRequest.mockResolvedValue({ id: PR_ID, number: 9, warnings: [] });
    mocks.previewProposal.mockResolvedValue(combined);
  });
  afterEach(() => act(() => view?.unmount()));

  it('proposes the text as written on the latest public version it was opened on', async () => {
    await render();
    expect(mocks.listPullRequests).toHaveBeenCalledWith(PRICING, { status: 'open' });
    expect(text()).toContain('Based on version 2.0, the latest public version.');
    expect(mocks.previewProposal).not.toHaveBeenCalled();
    expect(button('Open pull request')!.props.disabled).toBe(true);

    typeTitle();
    await act(async () => button('Open pull request')!.props.onClick());

    expect(mocks.createPullRequest).toHaveBeenCalledWith({
      title: 'Raise PRO',
      source: { kind: 'text', pricingId: PRICING, baseVersionId: V2, proposedYaml: EDITED_YAML },
    });
    expect(mocks.alert).toHaveBeenCalledWith('Pull request #9 opened on Demo.', 'success');
    expect(onClose).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(`/pricings/acme/demo?tab=pull-requests&pr=${PR_ID}`);
  });

  it('says there is nothing to propose when the text is the version it is based on', async () => {
    await render(base, BASE_YAML.replace('version: "2.0"', 'version: "2.1"'));
    typeTitle();
    expect(text()).toContain('Nothing to propose: your text is the same as version 2.0.');
    expect(button('Open pull request')!.props.disabled).toBe(true);
  });

  it('combines a text written on an older version with the latest public one', async () => {
    mocks.listPullRequests.mockResolvedValue(proposals({ latest: { id: V3, version: '3.0' } }));
    await render();

    expect(text()).toContain('You edited version 2.0. Pull requests start from the latest public version, 3.0');
    expect(mocks.previewProposal).toHaveBeenCalledWith(
      { kind: 'text', pricingId: PRICING, baseVersionId: V2, proposedYaml: EDITED_YAML },
      {}
    );
    typeTitle();
    await act(async () => button('Open pull request')!.props.onClick());
    expect(mocks.createPullRequest).toHaveBeenCalledWith({
      title: 'Raise PRO',
      source: { kind: 'text', pricingId: PRICING, baseVersionId: V3, proposedYaml: RESULT_YAML },
    });
  });

  it('combines the text with a public version published while it was being proposed', async () => {
    mocks.createPullRequest.mockRejectedValueOnce(
      new PullRequestApiError(409, { error: 'x', code: 'BASE_NOT_LATEST', latest: { id: V3, version: '3.0' } })
    );
    await render();
    typeTitle();
    await act(async () => button('Open pull request')!.props.onClick());
    await flush();

    expect(mocks.previewProposal).toHaveBeenCalledWith(
      { kind: 'text', pricingId: PRICING, baseVersionId: V2, proposedYaml: EDITED_YAML },
      {}
    );
    expect(text()).toContain('Pull requests start from the latest public version, 3.0');
    // The title typed stays.
    expect(view.root.findByType('input').props.value).toBe('Raise PRO');
  });

  it('says why no pull request can be opened now, with nothing to submit', async () => {
    mocks.listPullRequests.mockResolvedValue(proposals({ canOpen: false, reason: 'AUTHOR_LIMIT' }));
    await render();
    expect(text()).toContain(pullRequestMessage('AUTHOR_LIMIT'));
    expect(button('Open pull request')).toBeUndefined();
  });
});
