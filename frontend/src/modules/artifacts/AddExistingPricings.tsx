import { useEffect, useState } from 'react';
import { useOrganizationsApi } from '../organization/api/organizationsApi';
import { usePricingsApi } from '../pricing/api/pricingsApi';
import AddExistingArtifacts from './AddExistingArtifacts';

interface PricingChoice {
  id: string;
  name: string;
  slug: string;
  description: string;
}
interface Props {
  org: string;
  collectionSlug: string;
  onAdded: () => void;
  onClose: () => void;
}
export default function AddExistingPricings({ org, collectionSlug, onAdded, onClose }: Props) {
  const { getOrgPricings } = useOrganizationsApi();
  const { addPricingToCollection } = usePricingsApi();
  const [revision, refresh] = useState(0);
  const [data, setData] = useState<PricingChoice[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const choices: PricingChoice[] = [];
      let offset = 0;
      while (!controller.signal.aborted) {
        const page = await getOrgPricings(
          org,
          {
            excludePricingsInCollection: 'true',
            sortBy: 'name',
            sort: 'asc',
            limit: '200',
            offset: String(offset),
          },
          controller.signal
        );
        for (const p of page.pricings) {
          if (p.canMove && p.pricingId && !p.collection?.id) {
            choices.push({ id: p.pricingId, slug: p.slug, name: p.name, description: p.version });
          }
        }
        offset += page.pricings.length;
        if (!page.pricings.length || offset >= page.total) break;
      }
      if (!controller.signal.aborted) setData(choices);
    }
    setError(undefined);
    setData(undefined);
    load().catch(() => {
      if (!controller.signal.aborted)
        setError('Could not load organization pricings. Please reopen the picker to try again.');
    });
    return () => controller.abort();
  }, [org, getOrgPricings, revision]);

  return (
    <AddExistingArtifacts
      noun="pricing"
      placeholder="Search by name, slug or version"
      data={data}
      error={error}
      matchesQuery={(p, q) =>
        [p.name, p.slug, p.description].join(' ').toLowerCase().includes(q.trim().toLowerCase())
      }
      onAdd={p => addPricingToCollection(org, p.slug, collectionSlug, p.id)}
      onAdded={onAdded}
      onClose={onClose}
      reload={() => refresh(x => x + 1)}
    />
  );
}
