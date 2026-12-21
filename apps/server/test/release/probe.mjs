// Executed over stdin with docker exec. The release image has no exposed test port,
// no additional HTTP client binary and no persistent cookie jar.
import { text } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';

const { path, cookie, body } = JSON.parse(await text(process.stdin));
const deadline = Date.now() + 10_000;
async function probe() {
  const url = new URL(path, 'http://127.0.0.1:3000/');
  try {
    return await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, ...(body ? { 'Content-Type': 'application/json', Origin: process.env.APP_ORIGIN } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    if (path !== '/api/health' || Date.now() >= deadline) throw error;
    await delay(150);
    return probe();
  }
}
const response = await probe();
console.log(
  JSON.stringify({
    status: response.status,
    cookie: response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie,
    body: Buffer.from(await response.arrayBuffer()).toString('base64'),
  }),
);
