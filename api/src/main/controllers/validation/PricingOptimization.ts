import type { OptimizationFilters, OptimizationObjective } from 'pricing4ts/server';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isUsageRequirement(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.entries(value).every(([name, minimum]) => name.length > 0 && isNonNegativeNumber(minimum));
}

export function parsePricingOptimization(body: unknown): { objective: OptimizationObjective; filters: OptimizationFilters } {
  if (!isRecord(body)) throw new Error('INVALID DATA: Expected a JSON object');

  const { objective = 'minimize', filters = {} } = body;
  if (objective !== 'minimize' && objective !== 'maximize') {
    throw new Error('INVALID DATA: objective must be minimize or maximize');
  }
  if (!isRecord(filters)) throw new Error('INVALID DATA: filters must be an object');

  const { features, usageLimits, minPrice, maxPrice, maxSubscriptionSize } = filters;
  if (features !== undefined && (!Array.isArray(features) || features.some(name => typeof name !== 'string' || !name))) {
    throw new Error('INVALID DATA: features must contain feature names');
  }
  if (usageLimits !== undefined && !(isUsageRequirement(usageLimits) ||
      (Array.isArray(usageLimits) && usageLimits.every(isUsageRequirement)))) {
    throw new Error('INVALID DATA: usageLimits must map quota names to non-negative numbers');
  }
  if ((minPrice !== undefined && !isNonNegativeNumber(minPrice)) ||
      (maxPrice !== undefined && !isNonNegativeNumber(maxPrice)) ||
      (typeof minPrice === 'number' && typeof maxPrice === 'number' && minPrice > maxPrice)) {
    throw new Error('INVALID DATA: Price bounds must be non-negative and maxPrice must be at least minPrice');
  }
  if (maxSubscriptionSize !== undefined &&
      (typeof maxSubscriptionSize !== 'number' || !Number.isSafeInteger(maxSubscriptionSize) || maxSubscriptionSize < 1)) {
    throw new Error('INVALID DATA: maxSubscriptionSize must be a positive integer');
  }

  return { objective, filters: { features, usageLimits, minPrice, maxPrice, maxSubscriptionSize } };
}
