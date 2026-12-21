import { useIsMutating, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useMutationLock, usePlayerSession } from '../lib/player-session.js';
import { sessionView } from '../lib/queries.js';

// One synchronous guard closes the gap between two activations. The query
// cache keeps all related controls disabled across Activity hide/show.
export function useGifts() {
  const player = usePlayerSession();
  const run = useMutationLock();
  const busy = useIsMutating({ mutationKey: player.keys.gifts }) > 0;
  const giftsQuery = useQuery({
    queryKey: player.keys.gifts,
    ...sessionView,
    queryFn: ({ signal }) => api.gifts(player, signal),
    refetchOnMount: 'always',
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always',
  });

  return { giftsQuery, actions: { run, busy } };
}
export type GiftActions = ReturnType<typeof useGifts>['actions'];
