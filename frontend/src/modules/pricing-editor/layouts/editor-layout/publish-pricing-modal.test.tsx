import SphereSelect from '../../../core/components/SphereSelect';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

// Stable across renders, as the real hooks are: the modal's effects depend on them.
const apis = vi.hoisted(() => ({
  pricings: {
    createPricing: () => Promise.resolve(),
    createPricingVersion: () => Promise.resolve(),
    getPermissionBasedUserPricings: () => Promise.resolve({ pricings: [], total: 0 }),
    getPricingBySlug: () => Promise.resolve(null),
    getPricingPermissions: () => Promise.resolve({ GET: true, PUT: true, DELETE: true, CREATE: true }),
  },
  organizations: { getMyOrganizations: () => Promise.resolve([]) },
  router: { push: () => {} },
  editor: { sourcePricing: null },
}));
vi.mock('../../../pricing/api/pricingsApi', () => ({ usePricingsApi: () => apis.pricings }));
vi.mock('../../../organization/api/organizationsApi', () => ({ useOrganizationsApi: () => apis.organizations }));
vi.mock('../../../core/hooks/useRouter', () => ({ useRouter: () => apis.router }));
vi.mock('../../../core/components/org-avatar', () => ({ default: () => null }));
vi.mock('../../../core/utils/custom-confirm', () => ({ default: () => Promise.resolve() }));
vi.mock('../../hooks/useEditorValue', () => ({ useEditorValue: () => apis.editor }));
// The real checklist, without the pause that lets people follow it.
vi.mock('../../../core/hooks/useUploadChecklist', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../core/hooks/useUploadChecklist')>();
  return { useUploadChecklist: () => actual.useUploadChecklist(0) };
});

const { default: PublishPricingModal } = await import('./publish-pricing-modal');

type Node = ReactTestRenderer['root'];
const textOf = (node: Node): string => node.children.map(child => (typeof child === 'string' ? child : textOf(child))).join('');

const DRAFT = `saasName: Petclinic
syntaxVersion: "3.1"
version: "2024"
createdAt: "2024-01-15"
currency: USD
features:
  visits:
    valueType: BOOLEAN
    defaultValue: false
    type: DOMAIN
    expression: pricingContext.features.visits
plans:
  BASIC:
    price: 0
    unit: user/month
    features: null
`;
const ACME = { id: 'org-1', name: 'acme', displayName: 'Acme', role: 'OWNER', avatar: null, subOrganizations: [] };

async function publishNewPricing(onClose = vi.fn()) {
  Object.assign(apis.organizations, { getMyOrganizations: () => Promise.resolve([ACME]) });
  let view: ReactTestRenderer;
  await act(async () => {
    view = create(<PublishPricingModal yaml={DRAFT} onClose={onClose} onPropose={vi.fn()} />);
  });
  const root = view!.root;
  await act(async () => {
    root.findByType(SphereSelect).props.onValueChange(ACME.id);
  });
  const publish = root.findAll(node => node.type === 'button' && textOf(node) === 'Publish')[0];
  await act(async () => {
    await publish.props.onClick();
  });
  return root;
}
const checkStatuses = (root: Node) =>
  Object.fromEntries(root.findAll(node => node.type === 'li' && node.props['data-check']).map(li => [li.props['data-check'], li.props['data-status']]));

describe('PublishPricingModal', () => {
  it('offers the three visibilities for a new pricing and starts on Public (CA-2.1, CA-2.3)', async () => {
    let view: ReactTestRenderer;
    await act(async () => {
      view = create(<PublishPricingModal yaml={'saasName: Petclinic\nversion: "1.0"\n'} onClose={vi.fn()} onPropose={vi.fn()} />);
    });
    const picker = view!.root.findAll(node => node.type === 'fieldset').find(node => textOf(node.findByType('legend')) === 'Visibility')!;
    const choices = picker.findAllByType('button');
    const label = (choice: Node) => textOf(choice.findAllByType('span')[1]);
    expect(choices.map(label)).toEqual(['Public', 'Unlisted', 'Private']);
    expect(choices.filter(choice => choice.props['aria-pressed']).map(label)).toEqual(['Public']);
    for (const choice of choices) expect(choice.props.className).toContain('cursor-pointer');
  });

  it('publishes through the upload checklist, sending the same form, and opens the pricing when it is left', async () => {
    const createPricing = vi.fn(async () => ({ slug: 'petclinic' }));
    const push = vi.fn();
    Object.assign(apis.pricings, { createPricing });
    Object.assign(apis.router, { push });
    const onClose = vi.fn();
    const root = await publishNewPricing(onClose);

    expect(createPricing).toHaveBeenCalledTimes(1);
    const [form, organizationId] = createPricing.mock.calls[0] as unknown as [FormData, string];
    expect(organizationId).toBe(ACME.id);
    expect([...form.keys()]).toEqual(['yaml', 'name', 'saasName', 'version', 'private', 'unlisted']);
    expect([form.get('name'), form.get('saasName'), form.get('version'), form.get('private'), form.get('unlisted')]).toEqual([
      'Petclinic', 'Petclinic', '2024', 'false', 'false',
    ]);
    expect(await (form.get('yaml') as File).text()).toBe(DRAFT);

    expect(textOf(root.findByProps({ id: 'upload-checklist-title' }))).toBe('Publishing to SPHERE');
    expect(Object.values(checkStatuses(root)).every(status => status === 'passed')).toBe(true);
    // Nothing moves until the checklist is left.
    expect(onClose).not.toHaveBeenCalled();
    const open = root.findAll(node => node.type === 'button' && textOf(node) === 'Open pricing')[0];
    expect(open.props.className).toContain('cursor-pointer');
    act(() => open.props.onClick());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('/pricings/org-1/petclinic');
  });

  it("keeps SPHERE's refusal in the form's errors and explains it in the checklist", async () => {
    const refusal = Object.assign(new Error('CONFLICT: Petclinic version 2024 already exists.'), { status: 409 });
    // As the real createPricing does: it reports the error, then throws it.
    const createPricing = vi.fn(async (_form: FormData, _organizationId: string, setErrors: (errors: string[]) => void) => {
      setErrors([refusal.message]);
      throw refusal;
    });
    Object.assign(apis.pricings, { createPricing });
    const onClose = vi.fn();
    const root = await publishNewPricing(onClose);

    expect(checkStatuses(root)).toMatchObject({ addOns: 'passed', upload: 'passed', permission: 'passed', version: 'failed', saved: 'skipped' });
    const errors = root.findAll(node => node.type === 'p' && textOf(node) === 'Petclinic version 2024 already exists.');
    // Once in the checklist's explanation and once in the form's error list, as before.
    expect(errors).toHaveLength(2);
    const close = root.findAll(node => node.type === 'button' && textOf(node) === 'Close')[0];
    act(() => close.props.onClick());
    expect(root.findAll(node => node.props.id === 'upload-checklist-title')).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });
});
