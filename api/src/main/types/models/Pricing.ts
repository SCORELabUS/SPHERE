import { Types } from 'mongoose';

export interface LeanPricing {
  pricingId?: Types.ObjectId | string;
  name: string;
  slug?: string;
  _organizationId?: Types.ObjectId | string;
  _collectionId?: Types.ObjectId | string;

  version: string;
  createdAt: Date;
  /** When the version was added to SPHERE: set by the server, it breaks `createdAt` ties. */
  addedAt?: Date;

  url?: string;
  currency: string;
  yaml: string;

  private: boolean;
  /** The pricing is left out of listings for who may not read its private versions (same value on every version). */
  unlisted?: boolean;

  analytics?: PricingAnalytics;

  forkedFrom?: ForkedFrom;

  mergedFrom?: MergedFrom;

  // Virtual (when populate is used)
  collection?: PricingCollection | string | null;
  organization?: PricingOrganization | null;
}

export interface ForkedFrom {
  pricingId: Types.ObjectId | string;
  organizationId: Types.ObjectId | string;
  organizationName: string;
  organizationDisplayName: string;
  collectionId?: Types.ObjectId | string;
  collectionName?: string;
  collectionSlug?: string;
  slug: string;
  name: string;
  version: string;
}

/** The pull request whose merge published a version, set only by the server. */
export interface MergedFrom {
  number: number;
  prId: Types.ObjectId | string;
}

export interface PricingAnalytics {
  numberOfFeatures?: number;
  numberOfInformationFeatures?: number;
  numberOfIntegrationFeatures?: number;
  numberOfIntegrationApiFeatures?: number;
  numberOfIntegrationExtensionFeatures?: number;
  numberOfIntegrationIdentityProviderFeatures?: number;
  numberOfIntegrationWebSaaSFeatures?: number;
  numberOfIntegrationMarketplaceFeatures?: number;
  numberOfIntegrationExternalDeviceFeatures?: number;
  numberOfDomainFeatures?: number;
  numberOfAutomationFeatures?: number;
  numberOfBotAutomationFeatures?: number;
  numberOfFilteringAutomationFeatures?: number;
  numberOfTrackingAutomationFeatures?: number;
  numberOfTaskAutomationFeatures?: number;
  numberOfManagementFeatures?: number;
  numberOfGuaranteeFeatures?: number;
  numberOfSupportFeatures?: number;
  numberOfPaymentFeatures?: number;
  numberOfUsageLimits?: number;
  numberOfRenewableUsageLimits?: number;
  numberOfNonRenewableUsageLimits?: number;
  numberOfResponseDrivenUsageLimits?: number;
  numberOfTimeDrivenUsageLimits?: number;
  numberOfPlans?: number;
  numberOfFreePlans?: number;
  numberOfPaidPlans?: number;
  numberOfAddOns?: number;
  numberOfReplacementAddons?: number;
  numberOfExtensionAddons?: number;
  configurationSpaceSize?: number;
  minSubscriptionPrice?: number;
  maxSubscriptionPrice?: number;
}

export interface PricingCollection {
  _id: Types.ObjectId | string;
  name?: string;
  slug?: string;
}

export interface PricingOrganization {
  _id: Types.ObjectId | string;
  name: string;
  displayName: string;
  avatar: string;
}
/** A version in a pricing's version graph. */
export interface PricingGraphVersion {
  id: string;
  version: string;
  /** Null for a version of a source the caller may not read: only its label is known. */
  createdAt: string | null;
  /** URL of its YAML, to compare it with the version before; null when the caller may not read it. */
  yaml: string | null;
  /** When it was added to SPHERE, which orders versions independently of `createdAt`. */
  addedAt: string | null;
  private: boolean;
  /** The version it was forked from, by pricing and label: an edge of the graph. */
  forkedFrom: { pricingId: string; version: string } | null;
  /**
   * Only on a version a pull request merge published: its number and id, and the
   * fork it was proposed from when the caller may read that fork and the author
   * did not edit the proposal by hand (null otherwise). Never a lane.
   */
  mergedFrom?: { number: number; prId: string; from: PricingGraphMergeSource | null };
}

/** The fork a merged pull request was proposed from. */
export interface PricingGraphMergeSource {
  pricingId: string;
  name: string;
  slug: string;
  organization: { id: string; name: string; displayName: string };
}

/** One pricing of a version graph, drawn as a lane. */
export interface PricingGraphLane {
  pricingId: string;
  name: string;
  slug: string;
  organization: { id: string; name: string; displayName: string };
  collectionSlug: string | null;
  /** The pricing asked for, or the one it was forked from. */
  role: 'current' | 'source';
  /** False for a source the caller may not read. */
  available: boolean;
  versions: PricingGraphVersion[];
}
