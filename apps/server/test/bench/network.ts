import type { CDPSession } from 'playwright';

interface Link {
  latency: number;
  downloadThroughput: number;
  uploadThroughput: number;
}

// Keep the network exposed to the page consistent with actual request
// throttling. An empty URL pattern applies the cap across all resources.
export async function throttleNetwork(session: CDPSession, link: Link) {
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditionsByRule', {
    matchedNetworkConditions: [{ urlPattern: '', ...link }],
  });
  await session.send('Network.overrideNetworkState', { offline: false, ...link });
}
