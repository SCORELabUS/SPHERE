import { Helmet } from 'react-helmet-async';
import { useFavoritesApi } from '../../api/favoritesApi';
import PricingListView from '../../../core/components/pricing-list-view';
import FavoritesEmptyState from '../../components/favorites-empty-state';

const ROWS = 4;
const COLS = 3;
const PER_PAGE = ROWS * COLS;

/** The pricings the signed-in user marked with the star, the most recently marked first. */
export default function FavoritePricingsPage() {
  const { getFavorites } = useFavoritesApi();

  return (
    <>
      <Helmet><title>SPHERE - Favorite Pricings</title></Helmet>
      <PricingListView
        fetchPricings={getFavorites}
        title="Favorite Pricings"
        subtitle="The pricings you starred, wherever they live. Only you see this list."
        perPage={PER_PAGE}
        filterable={false}
        emptyState={<FavoritesEmptyState />}
      />
    </>
  );
}
