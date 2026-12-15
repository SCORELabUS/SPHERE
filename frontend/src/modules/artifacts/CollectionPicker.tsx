import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { usePricingCollectionsApi } from '../profile/api/pricingCollectionsApi';

import customAlert from '../core/utils/custom-alert';

interface Collection {
  id: string;
  name: string;
  slug: string;
  organization: { id: string; name: string; displayName: string };
}

interface Props {
  organizationId: string;
  name: string;
  currentId?: string | null;
  onChoose: (collection: Collection) => Promise<unknown>;
  onAdded: () => void;
  onClose: () => void;
}
export default function CollectionPicker({
  organizationId,
  name,
  currentId,
  onChoose,
  onAdded,
  onClose,
}: Props) {
  const { getPermissionBasedUserCollections } = usePricingCollectionsApi();

  const [collections, setCollections] = useState<Collection[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  const fetchRef = useRef(getPermissionBasedUserCollections);
  fetchRef.current = getPermissionBasedUserCollections;

  useEffect(() => {
    let cancelled = false;
    fetchRef
      .current({ organizationIds: organizationId, writableOnly: 'true' })
      .then(data => {
        if (!cancelled) setCollections(data.collections ?? []);
      })
      .catch(() => {
        if (!cancelled) setCollections([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const filtered = collections.filter(
    c => c.id !== currentId && c.name.toLowerCase().includes(search.toLowerCase())
  );

  const handleAdd = async (collection: Collection) => {
    if (isAdding) return;
    setIsAdding(true);
    try {
      await onChoose(collection);
      customAlert(`"${name}" added to "${collection.name}"`, 'success');
      onAdded();
    } catch (error) {
      const reason = (error as { message?: string })?.message;
      customAlert(
        reason ? `Failed to update collection: ${reason}` : 'Failed to update collection',
        'error'
      );
    } finally {
      setIsAdding(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-50 flex cursor-pointer items-center justify-center bg-tp-ink/60 p-4"
      onKeyDown={e => {
        if (!isAdding && e.key === 'Escape') onClose();
      }}
      role="dialog"
      aria-label={currentId ? 'Move to collection' : 'Add to collection'}
      aria-modal="true"
      onClick={isAdding ? undefined : onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 8 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className="w-full max-w-112 rounded-xl border border-tp-hairline bg-tp-canvas p-6 shadow-elevation-4"
        onClick={e => e.stopPropagation()}
      >
        <h2 className="mb-1 font-display text-lg font-semibold text-tp-ink">
          {currentId ? 'Move to collection' : 'Add to collection'}
        </h2>
        <p className="mb-4 text-sm text-tp-steel">
          Select a collection for <span className="font-medium text-tp-ink">{name}</span>
        </p>

        <input
          autoFocus
          aria-label="Search collections"
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search collections..."
          className="mb-3 h-9 w-full rounded-lg border border-tp-input-border bg-tp-input-bg px-3 text-sm text-tp-ink placeholder-tp-muted transition-colors focus:border-tp-primary focus:outline-none"
        />

        <div className="max-h-60 overflow-y-auto">
          {isLoading ? (
            <div className="flex items-center justify-center py-8 text-sm text-tp-steel">
              Loading...
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <p className="text-sm text-tp-steel">No collections found</p>
            </div>
          ) : (
            <div className="space-y-1">
              {filtered.map(collection => (
                <button
                  key={collection.id}
                  type="button"
                  onClick={() => handleAdd(collection)}
                  disabled={isAdding}
                  className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-tp-surface disabled:opacity-50"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-tp-surface text-xs font-medium text-tp-ink">
                    {collection.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-tp-ink">{collection.name}</p>
                    <p className="truncate text-[11px] text-tp-steel">
                      {collection.organization.displayName || collection.organization.name}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={isAdding ? undefined : onClose}
            className="cursor-pointer rounded-lg px-4 py-1.5 text-xs font-medium text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink"
          >
            Cancel
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
