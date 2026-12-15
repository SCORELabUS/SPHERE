import container from '../config/container';
import ServiceTreeService from '../services/ServiceTreeService';
import { handleError } from '../utils/users/helpers';
import { memberAudience } from '../services/OrganizationMemberViewService';

class ServiceTreeController {
  private serviceTreeService: ServiceTreeService;

  constructor() {
    this.serviceTreeService = container.resolve('serviceTreeService');
    this.show = this.show.bind(this);
    this.showAsMember = this.showAsMember.bind(this);
    this.replace = this.replace.bind(this);
    this.uploadDocument = this.uploadDocument.bind(this);
    this.showDocument = this.showDocument.bind(this);
  }

  /**
   * Who reads the tree, with the role they read it as: members (a global ADMIN
   * reads as OWNER) and, when the organization shows its services, anyone else
   * as a reader without a role.
   */
  private async reader(req: any) {
    const organizationId = req.params.organizationId;
    const org = await container.resolve<any>('organizationRepository').findById(organizationId);
    if (!org) throw new Error('NOT FOUND: Organization not found');
    const access = await container.resolve<any>('permissionService').actingAccess(req.user, organizationId, req.authType);
    if (req.authType === 'api-key' && !access.reachable) throw new Error('PERMISSION ERROR: API key is outside its scope');
    const member = access.reachable && (access.role || access.isGlobalAdmin);
    if (!member && org.visibility === 'private') throw new Error('NOT FOUND: Organization not found');
    if (!member && !org.servicesPublic) throw new Error('PERMISSION ERROR: Services are not public');
    if (!req.user) return undefined;
    return {
      ...req.user,
      orgRole: member ? (access.isGlobalAdmin ? 'OWNER' : access.role) : null,
    };
  }

  /** The tree as any plain member, or one member, reads it; for its owners and admins, never editable. */
  async showAsMember(req: any, res: any) {
    try {
      const audience = await memberAudience(req);
      const tree =
        audience.kind === 'any'
          ? await this.serviceTreeService.showAsPlainMember(req.params.organizationId)
          : await this.serviceTreeService.show(req.params.organizationId, audience.reader);
      res.set('Cache-Control', 'no-store');
      res.json({ ...tree, canEdit: false });
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async show(req: any, res: any) {
    try {
      const tree = await this.serviceTreeService.show(req.params.organizationId, await this.reader(req));
      res.set('Cache-Control', 'private, no-store');
      res.json(tree);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async replace(req: any, res: any) {
    try {
      const tree = await this.serviceTreeService.replace(req.params.organizationId, req.body, req.user);
      res.json(tree);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async uploadDocument(req: any, res: any) {
    try {
      const document = await this.serviceTreeService.uploadDocument(req.params.organizationId, req.body, req.user);
      res.status(201).json(document);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async showDocument(req: any, res: any) {
    try {
      const document = await this.serviceTreeService.showDocument(
        req.params.organizationId,
        req.params.documentId,
        await this.reader(req)
      );
      res.set('Cache-Control', 'private, no-cache');
      res.json(document);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }
}

export default ServiceTreeController;
