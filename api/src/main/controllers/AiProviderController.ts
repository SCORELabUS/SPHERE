import container from '../config/container';
import AiProviderService, { AiProviderRequestError, type GatewayAnswer } from '../services/ai-providers/AiProviderService';
import { handleError } from '../utils/users/helpers';

function sendError(res: any, err: any) {
  if (err instanceof AiProviderRequestError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  const { status, message } = handleError(err);
  return res.status(status).json({ error: message });
}

const idOf = (req: any) => String(req.user.id ?? req.user._id);

class AiProviderController {
  private aiProviderService: AiProviderService;

  constructor() {
    this.aiProviderService = container.resolve('aiProviderService');
    this.requireWebSession = this.requireWebSession.bind(this);
  }

  /** Providers and their keys are only managed from SPHERE itself, never with an API key. */
  requireWebSession(req: any, res: any, next: () => void) {
    if (req.authType !== 'token') {
      return res.status(401).json({ error: 'A SPHERE web session is required', code: 'WEB_SESSION_REQUIRED' });
    }
    return next();
  }

  private answer(status: number, action: (req: any) => Promise<unknown>) {
    return async (req: any, res: any) => {
      try {
        res.set('Cache-Control', 'no-store');
        res.status(status).json(await action(req));
      } catch (err) {
        sendError(res, err);
      }
    };
  }

  settings = this.answer(200, req => this.aiProviderService.settings(idOf(req)));
  addProvider = this.answer(201, req => this.aiProviderService.addProvider(idOf(req), req.body ?? {}));
  updateProvider = this.answer(200, req => this.aiProviderService.updateProvider(idOf(req), req.params.providerId, req.body ?? {}));
  removeProvider = this.answer(200, req => this.aiProviderService.removeProvider(idOf(req), req.params.providerId));
  checkConnection = this.answer(200, req => this.aiProviderService.checkConnection(idOf(req), req.body ?? {}));
  assign = this.answer(200, req => this.aiProviderService.assign(idOf(req), req.body ?? {}));
  tryAssignment = this.answer(200, req => this.aiProviderService.tryAssignment(idOf(req), req.body ?? {}));
  openSessions = this.answer(200, async req => ({
    sessions: await this.aiProviderService.openSessions(idOf(req), req.body?.features),
  }));

  /** Calls of other services on behalf of a user, authenticated by the session token. */
  private gateway(action: (token: string, feature: string, req: any) => Promise<GatewayAnswer>) {
    return async (req: any, res: any) => {
      try {
        const header: string = req.headers.authorization || '';
        const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
        const { status, payload, retryInSeconds } = await action(token, `${req.params.product}/${req.params.feature}`, req);
        res.set('Cache-Control', 'no-store');
        if (retryInSeconds) res.set('Retry-After', String(Math.ceil(retryInSeconds)));
        res.status(status).json(payload);
      } catch {
        res.status(500).json({
          error: { message: 'SPHERE could not reach your AI model.', type: 'sphere_provider_error', code: 'gateway_error' },
        });
      }
    };
  }

  describeSession = this.gateway((token, feature) => this.aiProviderService.describeSession(token, feature));
  complete = this.gateway((token, feature, req) => this.aiProviderService.complete(token, feature, req.body));
}

export default AiProviderController;
