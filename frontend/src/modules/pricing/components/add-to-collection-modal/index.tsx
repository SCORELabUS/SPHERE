import { useParams } from 'react-router-dom';
import { usePricingsApi } from '../../api/pricingsApi';
import CollectionPicker from '../../../artifacts/CollectionPicker';

interface Props {
  pricingName: string;
  pricingSlug: string;
  onAdded: () => void;
  onClose: () => void;
}

export default function AddToCollectionModal({
  pricingName,
  pricingSlug,
  onAdded,
  onClose,
}: Props) {
  const { organizationId } = useParams<{ organizationId: string }>();
  const { addPricingToCollection } = usePricingsApi();
  return (
    <CollectionPicker
      organizationId={organizationId!}
      name={pricingName}
      onChoose={collection => addPricingToCollection(organizationId!, pricingSlug, collection.slug)}
      onAdded={onAdded}
      onClose={onClose}
    />
  );
}
