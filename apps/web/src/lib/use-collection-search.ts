import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { searchQueryOptions } from './queries.js';
import { usePlayerSession } from './player-session.js';

export function useCollectionSearch(revision: string | undefined) {
  const player = usePlayerSession();
  const [search, setSearch] = useState('');
  const [settledSearch, setSettledSearch] = useState('');
  const searchTerm = search.trim();
  useEffect(() => {
    if (searchTerm === settledSearch) return;
    const timer = window.setTimeout(() => setSettledSearch(searchTerm), 220);
    return () => window.clearTimeout(timer);
  }, [searchTerm, settledSearch]);
  const searchQuery = useQuery({
    ...searchQueryOptions(player, searchTerm ? settledSearch : '', revision),
    enabled: !!revision && searchTerm !== '' && searchTerm === settledSearch,
  });
  const searchPending = searchTerm !== '' && (searchTerm !== settledSearch || searchQuery.isPending);
  const searchFailed = searchTerm !== '' && searchTerm === settledSearch && searchQuery.isError;
  // Commit only a complete response for the current text. Keep the last
  // result mounted throughout debounce, network waits and superseded reads.
  const [shown, setShown] = useState<typeof searchQuery.data>();
  const previous = searchPending ? shown : searchQuery.data;
  const applied = searchTerm && previous?.revision === revision ? previous : undefined;
  if (shown !== applied) setShown(applied);
  const matches = useMemo(
    () =>
      applied
        ? new Map(applied.matches.map(({ serial, matchedInstanceCode }) => [serial, matchedInstanceCode]))
        : undefined,
    [applied],
  );
  return {
    search,
    setSearch,
    matches,
    searchPending,
    searchError: searchFailed ? searchQuery.error : null,
    retrySearch: searchQuery.refetch,
  };
}
