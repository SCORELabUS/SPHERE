import {
  ChatRequest,
  PricingContextItem,
  PricingContextPayload,
  PricingContextUrlWithId,
} from "./types/types";
import { HARVEY_SERVICES, sessionHeaders, supportsUserModel, type UserModelSupport } from "./user-model";

const HARVEY_API_BASE_URL =
  import.meta.env.VITE_HARVEY_URL ?? "http://localhost:8086";

export function extractPricingUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s)]+/gi) ?? [];
  const urls: string[] = [];

  matches.forEach((raw) => {
    const candidate = raw.replace(/[),.;]+$/, "");
    try {
      const url = new URL(candidate);
      if (!urls.includes(url.href)) {
        urls.push(url.href);
      }
    } catch (error) {
      console.warn("Detected invalid pricing URL candidate", candidate, error);
    }
  });

  return urls;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

export function extractHttpReferences(payload: unknown): string[] {
  const results = new Set<string>();
  const visited = new Set<unknown>();

  const visit = (value: unknown) => {
    if (value === null || value === undefined) {
      return;
    }
    if (typeof value === "string") {
      if (isHttpUrl(value)) {
        results.add(value);
      }
      return;
    }
    if (typeof value !== "object") {
      return;
    }
    if (visited.has(value)) {
      return;
    }
    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }

    Object.values(value).forEach(visit);
  };

  visit(payload);
  return Array.from(results);
}

export async function uploadYamlPricing(
  filename: string,
  content: string
): Promise<string> {
  const form = new FormData();
  form.append(
    "file",
    new File([content], filename, { type: "application/yaml" })
  );
  const response = await fetch(HARVEY_API_BASE_URL + "/upload", {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    throw new Error(`Upload failed for ${filename}`);
  }

  const json = await response.json();
  return json.filename;
}

export async function deleteYamlPricing(filename: string): Promise<void> {
  const response = await fetch(HARVEY_API_BASE_URL + "/pricing/" + filename, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(`Cannot delete item ${filename}`);
  }
}

export function diffPricingContextWithDetectedUrls(
  pricingContext: PricingContextItem[],
  detectedPricingUrls: string[]
): string[] {
  const contextUrls = pricingContext
    .filter((item) => item.kind === "url")
    .map((item) => item.url);
  return detectedPricingUrls.filter(
    (detectedUrl) => !contextUrls.includes(detectedUrl)
  );
}

export const createContextBodyPayload = (
  urls: PricingContextUrlWithId[],
  yamls: string[]
): PricingContextPayload => {
  const payload = {} as PricingContextPayload;
  if (urls.length === 1) {
    payload.pricing_url = urls[0];
  } else if (urls.length > 1) {
    payload.pricing_urls = urls;
  }

  if (yamls.length === 1) {
    payload.pricing_yaml = yamls[0];
  } else if (yamls.length > 1) {
    payload.pricing_yamls = yamls;
  }

  return payload;
};

// A service that can use the user's model is believed for a minute, so one replaced by an
// older version meanwhile is noticed before a question reaches it.
const HEALTH_TTL_MS = 60_000;
const supportChecks = new Map<string, { checked: number; support: Promise<UserModelSupport> }>();

/**
 * Whether HARVEY, or A-MINT behind it, can use a user's own model. An older one would
 * ignore the token and answer with SPHERE's model, so what is meant for the user's is only
 * sent after this says yes.
 */
export function userModelSupport(feature: string): Promise<UserModelSupport> {
  const service = HARVEY_SERVICES[feature];
  if (!service) return Promise.resolve('yes');
  const known = supportChecks.get(feature);
  if (known && Date.now() - known.checked <= HEALTH_TTL_MS) return known.support;
  const support = fetch(`${HARVEY_API_BASE_URL}${service.health}`)
    .then(async (response): Promise<UserModelSupport> => {
      // Only HARVEY itself answers 404: an older version, without A-MINT's address.
      if (!response.ok) return response.status === 404 ? 'no' : 'unreachable';
      return supportsUserModel(await response.json()) ? 'yes' : 'no';
    })
    .catch((): UserModelSupport => 'unreachable')
    .then(answer => {
      if (answer !== 'yes') supportChecks.delete(feature);
      return answer;
    });
  supportChecks.set(feature, { checked: Date.now(), support });
  return support;
}

/** Forgets the last health checks (tests). */
export function resetHarveyHealthForTests() {
  supportChecks.clear();
}

/** Whether answering takes reading a pricing page, which is A-MINT's work. */
export function readsPages(request: ChatRequest): boolean {
  return Boolean(request.pricing_url || request.pricing_urls?.length) || /https?:\/\//i.test(request.question);
}

/** An answer HARVEY did not give, and the feature whose model failed when it was not its own. */
export class HarveyError extends Error {
  constructor(message: string, public readonly feature: string | null = null) {
    super(message);
  }
}

/** Sends a question to HARVEY, with the session of each feature that uses the user's own model. */
export async function chatWithAgent(body: ChatRequest, sessions: Record<string, string> = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...sessionHeaders(sessions) };
  const response = await fetch(`${HARVEY_API_BASE_URL}/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    let message = `API returned ${response.status}`;
    let feature: string | null = null;
    try {
      const detail = await response.json();
      if (typeof detail?.detail === "string") {
        message = detail.detail;
      }
      if (typeof detail?.feature === "string") feature = detail.feature;
    } catch (parseError) {
      console.error("Failed to parse error response", parseError);
    }
    throw new HarveyError(message, feature);
  }

  return await response.json();
}
