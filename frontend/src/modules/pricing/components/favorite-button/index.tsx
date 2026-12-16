import type React from 'react';
import { useAuth } from '../../../auth/hooks/useAuth';
import { useFavorites } from '../../hooks/useFavorites';
import customAlert from '../../../core/utils/custom-alert';

interface Props {
  pricingId?: string | null;
  /** The pricing's name, for the button's accessible label. */
  pricingName: string;
  size?: 'sm' | 'md';
  /**
   * In a card: an empty star only shows while the card is hovered (`group`) or the star
   * has focus, and always on touch screens; a filled one always shows.
   */
  revealOnHover?: boolean;
  className?: string;
}

/**
 * The star that keeps a pricing among the signed-in user's favorites. It only marks the
 * pricing to find it again; following it (the bell) is what notifies new versions.
 * Nothing is drawn for a visitor, or before the user's favorites are known.
 */
export default function FavoriteButton({ pricingId, pricingName, size = 'sm', revealOnHover = false, className = '' }: Props) {
  const { authUser } = useAuth();
  const { ready, isFavorite, isPending, setFavorite } = useFavorites();
  if (!authUser.isAuthenticated || !ready || !pricingId) return null;

  const favorite = isFavorite(pricingId);
  const pending = isPending(pricingId);
  const label = favorite ? `Remove ${pricingName} from favorites` : `Add ${pricingName} to favorites`;

  const handleClick = async (event: React.MouseEvent) => {
    // Cards open the pricing on click: the star must not.
    event.preventDefault();
    event.stopPropagation();
    if (pending) return;
    try {
      await setFavorite(pricingId, !favorite);
    } catch (error) {
      const status = (error as { status?: number }).status;
      const message =
        status === 404
          ? 'This pricing is no longer available.'
          : // The API prefixes its errors with their kind ("CONFLICT: ..."), which says nothing to a user.
            (error as Error).message?.replace(/^[A-Z ]+:\s*/, '') || 'Try again.';
      customAlert(`Couldn't update your favorites. ${message}`, 'error');
    }
  };

  const box = size === 'md' ? 'h-8 w-8' : 'h-6 w-6';
  const icon = size === 'md' ? 'h-5 w-5' : 'h-4 w-4';
  const hidden = revealOnHover && !favorite
    ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'
    : '';

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-pressed={favorite}
      aria-label={label}
      title={favorite ? 'Remove from favorites' : 'Add to favorites'}
      data-testid="favorite-button"
      className={`flex ${box} shrink-0 cursor-pointer items-center justify-center rounded-md transition-all hover:bg-tp-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-tp-primary/40 ${
        favorite ? 'text-tp-primary' : 'text-tp-muted hover:text-tp-primary'
      } ${pending ? 'cursor-wait' : ''} ${hidden} ${className}`}
    >
      <svg
        className={icon}
        viewBox="0 0 24 24"
        fill={favorite ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth={1.5}
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z"
        />
      </svg>
    </button>
  );
}
