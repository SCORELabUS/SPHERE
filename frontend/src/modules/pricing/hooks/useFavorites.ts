import { useContext } from 'react';
import { FavoritesContext, FavoritesContextValue } from '../contexts/favoritesContext';

const SIGNED_OUT: FavoritesContextValue = {
  ready: false,
  isFavorite: () => false,
  isPending: () => false,
  setFavorite: () => Promise.reject(new Error('Sign in to keep favorites')),
};

/**
 * The signed-in user's favorite pricings. Outside a FavoritesProvider (a page rendered
 * on its own, a test) it answers as for a signed-out visitor: stars are not drawn.
 */
export function useFavorites(): FavoritesContextValue {
  return useContext(FavoritesContext) ?? SIGNED_OUT;
}
