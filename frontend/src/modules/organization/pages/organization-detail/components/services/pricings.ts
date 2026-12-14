// The pricings linked to a service, as the view mode shows them: grouped in the
// tree, picked in the details and rendered like the Overview of their page.
// Pure (no runtime imports), so node:test can load it.
import type { ServiceTreePricing } from '../../../../api/serviceTreeApi';

/** "3 plans · 9 add-ons", when the pricing's analytics are known. */
export function planSummary(plans?: number | null, addOns?: number | null): string | null {
  if (plans == null && addOns == null) return null;
  return [
    plans != null && `${plans} ${plans === 1 ? 'plan' : 'plans'}`,
    addOns != null && `${addOns} ${addOns === 1 ? 'add-on' : 'add-ons'}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** A pricing of a service the viewer may see, with its place in the service's list. */
export interface VisiblePricing<T> {
  index: number;
  pricingId: string;
  pricing: T;
}

/**
 * The pricings of a service the viewer may see, in the service's order, and how
 * many others are linked: those are only counted, never named.
 */
export function servicePricings<T>(
  pricingIds: string[],
  linked: (pricingId: string) => T | null
): { visible: VisiblePricing<T>[]; hidden: number } {
  const visible: VisiblePricing<T>[] = [];
  pricingIds.forEach((pricingId, index) => {
    const pricing = linked(pricingId);
    if (pricing) visible.push({ index, pricingId, pricing });
  });
  return { visible, hidden: pricingIds.length - visible.length };
}

/** "+2 hidden": the pricings the viewer may not list, for the tree's group. */
export function hiddenCount(hidden: number): string | null {
  return hidden > 0 ? `+${hidden} hidden` : null;
}

/**
 * The pricing the details render: the one picked, when the viewer may see it.
 * None is rendered (nor read) until the viewer picks one.
 */
export function shownPricingIndex(
  visible: Array<{ index: number }>,
  selected: number | null
): number | null {
  return selected !== null && visible.some(entry => entry.index === selected) ? selected : null;
}

/** A version of a pricing as `GET /pricings/{org}/{slug}` returns it, newest first. */
export interface ShownPricingVersion {
  version: string;
  yaml?: string | null;
  private?: boolean;
  createdAt?: string | null;
  analytics?: Record<string, unknown> | null;
}

export interface ShownPricing {
  pricingId?: string | null;
  versions?: ShownPricingVersion[];
}

/**
 * The version to render: the one the tree lists for the viewer (the newest they
 * may read). When the pricing is read with other rights than the viewer's (an
 * owner previewing a member), `strict` keeps to that version, since any other
 * could be one the member may not read; otherwise the newest version returned
 * stands in for it, as the reader's own rights already chose the versions.
 */
export function versionToRender<T extends { version: string }>(
  versions: T[],
  label: string | undefined,
  strict: boolean
): T | null {
  const named = label !== undefined ? versions.find(version => version.version === label) : undefined;
  if (named) return named;
  return strict ? null : (versions[0] ?? null);
}

/** What a picked pricing is rendered from. */
export interface ServicePricingSource {
  pricingId: string;
  version: string;
  private: boolean;
  createdAt: string | null;
  /** The version's analytics, numbers only, when it has any. */
  analytics: Record<string, number> | null;
  yaml: string;
}

export interface ServicePricingReaders {
  /** The pricing with the versions the reader may read (newest first). */
  fetchPricing: (slug: string, collectionSlug: string | null) => Promise<ShownPricing>;
  /** The text of a version's YAML file, from the `yaml` path the pricing gives. */
  fetchText: (yamlPath: string) => Promise<string>;
  /** Only the version the tree lists will do (see `versionToRender`). */
  strict: boolean;
}

/** The analytics as the Overview's details read them (as the pricing page does): none without a number, and 0 for what is not one. */
function numbersOnly(analytics: Record<string, unknown> | null | undefined): Record<string, number> | null {
  if (!analytics) return null;
  const entries = Object.entries(analytics);
  if (!entries.some(([, value]) => typeof value === 'number' && Number.isFinite(value))) return null;
  return Object.fromEntries(entries.map(([key, value]) => [key, typeof value === 'number' ? value : 0]));
}

/**
 * Reads the YAML of the version a linked pricing is rendered from. A slug may
 * name another pricing in another collection, so the answer must be the pricing
 * the tree links, by `pricingId`.
 */
export async function readServicePricing(
  listed: ServiceTreePricing,
  readers: ServicePricingReaders
): Promise<ServicePricingSource> {
  const shown = await readers.fetchPricing(listed.slug, listed.collection?.slug ?? null);
  if (shown.pricingId && String(shown.pricingId) !== listed.pricingId) {
    throw new Error('This pricing could not be found');
  }
  const version = versionToRender(shown.versions ?? [], listed.version, readers.strict);
  if (!version) {
    throw new Error(
      readers.strict
        ? `Version ${listed.version} of this pricing is no longer available`
        : 'This pricing has no version you can see'
    );
  }
  if (!version.yaml) throw new Error(`Version ${version.version} has no file to show`);
  return {
    pricingId: listed.pricingId,
    version: version.version,
    private: version.private === true,
    createdAt: version.createdAt ?? null,
    analytics: numbersOnly(version.analytics),
    yaml: await readers.fetchText(version.yaml),
  };
}
