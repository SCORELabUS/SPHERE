import ArtifactSettings, { type ArtifactSettingsProps } from '../../../artifacts/ArtifactSettings';
import { PRICING_VISIBILITY_DESCRIPTIONS } from '../../../core/utils/pricing-visibility';

type PricingSettingsTabProps = Omit<
  ArtifactSettingsProps,
  | 'noun'
  | 'linkKind'
  | 'visibilityDescriptions'
  | 'artifactId'
  | 'artifactName'
  | 'onDeleteArtifact'
> & {
  pricingId?: string;
  pricingName: string;
  onDeletePricing: () => void;
};

export default function PricingSettingsTab({
  pricingId,
  pricingName,
  onDeletePricing,
  ...props
}: PricingSettingsTabProps) {
  return (
    <ArtifactSettings
      {...props}
      noun="pricing"
      linkKind="p"
      visibilityDescriptions={PRICING_VISIBILITY_DESCRIPTIONS}
      artifactId={pricingId}
      artifactName={pricingName}
      onDeleteArtifact={onDeletePricing}
    />
  );
}
