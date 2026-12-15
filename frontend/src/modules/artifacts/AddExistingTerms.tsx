import { useState } from 'react';
import AddExistingArtifacts from './AddExistingArtifacts';
import { useTerms, type Summary } from './api';
export function availableTerm(term: Summary) {
  return !term.collectionId && term.canMove === true && term.revision !== undefined;
}

export function matchesTerm(term: Summary, query: string) {
  return [term.name, term.description, ...term.badges]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase());
}

interface Props {
  org: string;
  onAdd: (term: Summary) => Promise<unknown>;
  onAdded: () => void;
  onClose: () => void;
}

export default function AddExistingTerms({ org, onAdd, onAdded, onClose }: Props) {
  const [revision, refresh] = useState(0);
  const { data, error } = useTerms(org, undefined, undefined, false, revision);
  return (
    <AddExistingArtifacts
      noun="consumption term"
      placeholder="Search by name, description or badge"
      data={data?.filter(availableTerm)}
      error={error}
      matchesQuery={matchesTerm}
      onAdd={onAdd}
      onAdded={onAdded}
      onClose={onClose}
      reload={() => refresh(x => x + 1)}
    />
  );
}
