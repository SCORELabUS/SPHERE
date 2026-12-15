import { describe, it, expect, vi, beforeEach } from 'vitest';

const cleanup = vi.hoisted(() => ({ terms: vi.fn(), badges: vi.fn() }));
vi.mock('../../main/services/artifacts/model', () => ({ artifacts: () => ({ deleteMany: cleanup.terms }) }));
vi.mock('../../main/services/artifacts/badges', () => ({ catalogs: () => ({ deleteOne: cleanup.badges }) }));

vi.mock('../../main/config/container', () => ({
  default: {
    resolve: vi.fn(),
  },
}));

import container from '../../main/config/container';
import OrganizationService from '../../main/services/OrganizationService';

function createMockOrgRepo() {
  return {
    findById: vi.fn(),
    findDescendants: vi.fn().mockResolvedValue([]),
    destroy: vi.fn().mockResolvedValue(true),
  };
}

function createMockMembershipRepo() {
  return {
    destroyByOrganizationId: vi.fn(),
  };
}

function createMockInvitationRepo() {
  return {
    destroyByOrganizationId: vi.fn(),
  };
}

function createMockPricingRepo() {
  return {
    destroyByOrganizationId: vi.fn(),
  };
}

function createMockPricingCollectionRepo() {
  return {
    destroyByOrganizationId: vi.fn(),
  };
}

function createMockEntityPermissionRepo() {
  return {
    destroyByOrganizationId: vi.fn(),
  };
}

function createMockServiceTreeRepo() {
  return {
    deleteByOrganizationId: vi.fn(),
  };
}

describe('OrganizationService.destroy cascade cleanup', () => {
  let orgRepo: ReturnType<typeof createMockOrgRepo>;
  let membershipRepo: ReturnType<typeof createMockMembershipRepo>;
  let invitationRepo: ReturnType<typeof createMockInvitationRepo>;
  let pricingRepo: ReturnType<typeof createMockPricingRepo>;
  let pricingCollectionRepo: ReturnType<typeof createMockPricingCollectionRepo>;
  let entityPermissionRepo: ReturnType<typeof createMockEntityPermissionRepo>;
  let serviceTreeRepo: ReturnType<typeof createMockServiceTreeRepo>;
  let service: OrganizationService;

  beforeEach(() => {
    vi.clearAllMocks();
    orgRepo = createMockOrgRepo();
    membershipRepo = createMockMembershipRepo();
    invitationRepo = createMockInvitationRepo();
    pricingRepo = createMockPricingRepo();
    pricingCollectionRepo = createMockPricingCollectionRepo();
    entityPermissionRepo = createMockEntityPermissionRepo();
    serviceTreeRepo = createMockServiceTreeRepo();

    (container.resolve as any).mockImplementation((name: string) => {
      if (name === 'organizationRepository') return orgRepo;
      if (name === 'organizationMembershipRepository') return membershipRepo;
      if (name === 'organizationInvitationRepository') return invitationRepo;
      if (name === 'pricingRepository') return pricingRepo;
      if (name === 'pricingCollectionRepository') return pricingCollectionRepo;
      if (name === 'entityPermissionRepository') return entityPermissionRepo;
      if (name === 'serviceTreeRepository') return serviceTreeRepo;
      return null;
    });

    service = new OrganizationService();
  });

  it('removes pricings, collections and entity permissions before deleting the organization', async () => {
    orgRepo.findById.mockResolvedValue({ id: 'org-1', isPersonal: false });

    await service.destroy('org-1');

    expect(pricingRepo.destroyByOrganizationId).toHaveBeenCalledWith('org-1');
    expect(pricingCollectionRepo.destroyByOrganizationId).toHaveBeenCalledWith('org-1');
    expect(entityPermissionRepo.destroyByOrganizationId).toHaveBeenCalledWith('org-1');
    expect(membershipRepo.destroyByOrganizationId).toHaveBeenCalledWith('org-1');
    expect(invitationRepo.destroyByOrganizationId).toHaveBeenCalledWith('org-1');
    expect(serviceTreeRepo.deleteByOrganizationId).toHaveBeenCalledWith('org-1');
    expect(orgRepo.destroy).toHaveBeenCalledWith('org-1');
    expect(cleanup.terms).toHaveBeenCalledWith({ organizationId: 'org-1' });
    expect(cleanup.badges).toHaveBeenCalledWith({ _id: 'org-1' });
  });

  it('refuses to delete a personal organization unless explicitly bypassed', async () => {
    orgRepo.findById.mockResolvedValue({ id: 'org-1', isPersonal: true });

    await expect(service.destroy('org-1')).rejects.toThrow('Personal organizations cannot be deleted');
    expect(pricingRepo.destroyByOrganizationId).not.toHaveBeenCalled();
    expect(orgRepo.destroy).not.toHaveBeenCalled();
  });

  it('allows deleting a personal organization when the skip flag is set (account deletion)', async () => {
    orgRepo.findById.mockResolvedValue({ id: 'org-1', isPersonal: true });

    await service.destroy('org-1', true);

    expect(pricingRepo.destroyByOrganizationId).toHaveBeenCalledWith('org-1');
    expect(orgRepo.destroy).toHaveBeenCalledWith('org-1');
  });

  it('deletes every descendant and its resources deepest first, then the root', async () => {
    orgRepo.findById.mockImplementation(async (id: string) => ({ id, isPersonal: false }));
    orgRepo.findDescendants.mockResolvedValue([
      { id: 'child', ancestors: ['root'] },
      { id: 'grandchild', ancestors: ['root', 'child'] },
      { id: 'sibling', ancestors: ['root'] },
    ]);

    await expect(service.destroyTree('root')).resolves.toBe(true);

    const expectedOrder = ['grandchild', 'child', 'sibling', 'root'];
    expect(orgRepo.destroy.mock.calls.map(([id]) => id)).toEqual(expectedOrder);
    for (const repository of [pricingRepo, pricingCollectionRepo, entityPermissionRepo, membershipRepo, invitationRepo]) {
      expect(repository.destroyByOrganizationId.mock.calls.map(([id]) => id)).toEqual(expectedOrder);
    }
    expect(cleanup.terms.mock.calls.map(([filter]) => filter.organizationId)).toEqual(expectedOrder);
    expect(cleanup.badges.mock.calls.map(([filter]) => filter._id)).toEqual(expectedOrder);
    expect(serviceTreeRepo.deleteByOrganizationId.mock.calls.map(([id]) => id)).toEqual(expectedOrder);
  });

  it('rejects a personal root before touching any descendants or resources', async () => {
    orgRepo.findById.mockResolvedValue({ id: 'personal', isPersonal: true });
    await expect(service.destroyTree('personal')).rejects.toThrow('Personal organizations cannot be deleted');
    expect(cleanup.terms).not.toHaveBeenCalled();
    expect(cleanup.badges).not.toHaveBeenCalled();
    expect(orgRepo.findDescendants).not.toHaveBeenCalled();
    expect(orgRepo.destroy).not.toHaveBeenCalled();
    expect(pricingRepo.destroyByOrganizationId).not.toHaveBeenCalled();
  });

  it('rejects a missing root without deleting anything', async () => {
    orgRepo.findById.mockResolvedValue(null);
    await expect(service.destroyTree('missing')).rejects.toThrow('Organization not found');
    expect(orgRepo.destroy).not.toHaveBeenCalled();
  });

  it('keeps the parent when a descendant cleanup fails', async () => {
    orgRepo.findById.mockImplementation(async (id: string) => ({ id, isPersonal: false }));
    orgRepo.findDescendants.mockResolvedValue([{ id: 'child', ancestors: ['root'] }]);
    pricingRepo.destroyByOrganizationId.mockRejectedValue(new Error('cleanup failed'));
    await expect(service.destroyTree('root')).rejects.toThrow('cleanup failed');
    expect(orgRepo.destroy).not.toHaveBeenCalled();
  });

});
