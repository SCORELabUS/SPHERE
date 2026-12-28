/**
 * Reads, validates and analyses one pricing file of an uploaded collection
 * (`PricingAnalysisPool`), off the API's event loop. It only reads the file it
 * is given (pricing4ts may bring an older syntax up to date in place, as an
 * upload always did) and answers what the pricing needs to be stored; it
 * never touches the database.
 */
import { parentPort } from 'node:worker_threads';
import { PricingService as PricingAnalytics } from 'pricing4ts/server';
import { PricingDataError, readPricingForPublish } from '../utils/pricing-publish-validation';

export interface PricingAnalysisRequest {
  id: number;
  file: string;
}

export type PricingAnalysisResponse =
  | {
      id: number;
      ok: true;
      pricing: { saasName: string; version: string; currency: string; createdAt: string };
      analytics: Record<string, unknown>;
    }
  | { id: number; ok: false; error: string };

async function analyse(file: string): Promise<Omit<Extract<PricingAnalysisResponse, { ok: true }>, 'id' | 'ok'>> {
  const { pricing, issues } = readPricingForPublish(file);
  if (issues.length > 0) throw new PricingDataError(issues);
  const analytics = await new PricingAnalytics(pricing).getAnalytics();
  const createdAt = pricing.createdAt instanceof Date ? pricing.createdAt.toISOString() : String(pricing.createdAt);
  return {
    pricing: { saasName: pricing.saasName, version: String(pricing.version), currency: pricing.currency, createdAt },
    // Structured clone keeps plain data only: what MongoDB would store anyway.
    analytics: JSON.parse(JSON.stringify(analytics ?? {})),
  };
}

parentPort?.on('message', async (request: PricingAnalysisRequest) => {
  let response: PricingAnalysisResponse;
  try {
    response = { id: request.id, ok: true, ...(await analyse(request.file)) };
  } catch (error) {
    response = { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  parentPort?.postMessage(response);
});
