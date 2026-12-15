import { createContext } from 'react';

export interface FavoritesContextValue {
  /** Whether the signed-in user's favorites are known, so stars can be drawn. */
  ready: boolean;
  isFavorite: (pricingId?: string | null) => boolean;
  /** Whether a change of this pricing's favorite is on its way to the API. */
  isPending: (pricingId?: string | null) => boolean;
  /**
   * Marks or unmarks a pricing at once on screen, then tells the API; if the API refuses,
   * the star goes back and the error is thrown (with its HTTP `status`).
   */
  setFavorite: (pricingId: string, favorite: boolean) => Promise<void>;
}

export const FavoritesContext = createContext<FavoritesContextValue | null>(null);
