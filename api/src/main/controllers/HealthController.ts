import { Request, Response } from 'express';
import container from '../config/container';
import type HealthService from '../services/HealthService';

class HealthController {
  private readonly healthService: HealthService;

  constructor() {
    this.healthService = container.resolve('healthService');
    this.live = this.live.bind(this);
    this.ready = this.ready.bind(this);
  }

  live(_req: Request, res: Response) {
    res.status(200).json({ message: 'Service is up and running!' });
  }

  async ready(_req: Request, res: Response) {
    const ready = await this.healthService.isReady();
    res.setHeader('Cache-Control', 'no-store');
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' });
  }
}

export default HealthController;
