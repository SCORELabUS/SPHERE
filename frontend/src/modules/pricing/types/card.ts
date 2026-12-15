export interface VersionData {
  id: string;
  version: string;
  createdAt: string;
  /** When SPHERE received it (set by the server): orders versions with the same `createdAt`. */
  addedAt?: string | null;
  yaml: string;
  private: boolean;
  collection: { id: string; name: string; slug: string } | null;
  analytics: Record<string, number> | null;
  currency?: string;
  forkedFrom: {
    /** The pricing it was forked from. */
    pricingId?: string;
    organizationId: string;
    organizationName: string;
    organizationDisplayName: string;
    collectionId?: string;
    collectionName?: string;
    collectionSlug?: string;
    slug: string;
    name: string;
    version: string;
  } | null;
}

export type Tab = 'overview' | 'datasheet' | 'analytics' | 'config-space' | 'versions' | 'pull-requests' | 'settings';

export interface TreeAnalytics {
  numberOfPlans: number; numberOfFeatures: number; numberOfAddOns: number; numberOfUsageLimits: number;
  numberOfFreePlans: number; numberOfPaidPlans: number;
  numberOfDomainFeatures: number; numberOfAutomationFeatures: number; numberOfIntegrationFeatures: number;
  numberOfInformationFeatures: number; numberOfManagementFeatures: number; numberOfGuaranteeFeatures: number;
  numberOfSupportFeatures: number; numberOfPaymentFeatures: number;
  numberOfIntegrationApiFeatures: number; numberOfIntegrationExtensionFeatures: number;
  numberOfIntegrationIdentityProviderFeatures: number; numberOfIntegrationWebSaaSFeatures: number;
  numberOfIntegrationMarketplaceFeatures: number; numberOfIntegrationExternalDeviceFeatures: number;
  numberOfRenewableUsageLimits: number; numberOfNonRenewableUsageLimits: number;
  numberOfResponseDrivenUsageLimits: number; numberOfTimeDrivenUsageLimits: number;
  numberOfReplacementAddons: number; numberOfExtensionAddons: number;
  numberOfBotAutomationFeatures: number; numberOfFilteringAutomationFeatures: number;
  numberOfTrackingAutomationFeatures: number; numberOfTaskAutomationFeatures: number;
}
