import { useRouter } from '../../../core/hooks/useRouter';

interface Props {
  compact?: boolean;
}

/** What the favorites show before the user stars any pricing: how to add one. */
export default function FavoritesEmptyState({ compact = false }: Props) {
  const router = useRouter();

  return (
    <div className={`flex flex-col items-center justify-center rounded-xl border border-tp-hairline bg-tp-canvas text-center ${compact ? 'p-6' : 'py-16'}`}>
      {!compact && (
        <svg className="mb-3 h-10 w-10 text-tp-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z" />
        </svg>
      )}
      <p className={compact ? 'text-sm text-tp-steel' : 'text-sm font-medium text-tp-ink'}>
        {compact ? 'Star a pricing to keep it here.' : 'Keep the pricings you come back to'}
      </p>
      {!compact && (
        <p className="mt-1 max-w-[24rem] text-xs text-tp-steel">
          Use the star next to a pricing's name, or on its card, and you'll find it here without
          remembering its organization.
        </p>
      )}
      <button
        type="button"
        onClick={() => router.push('/pricings')}
        className={`cursor-pointer text-sm font-medium text-tp-primary hover:underline ${compact ? 'mt-2' : 'mt-3'}`}
      >
        Browse pricings
      </button>
    </div>
  );
}
