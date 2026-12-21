import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Use the same Vite config as pnpm dev, with the isolated test API on loopback.
export async function startDevServer(api: string) {
  const proxy = Object.fromEntries(['/api', '/avatars', '/memes'].map((path) => [path, { target: api }]));
  const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, proxy },
    logLevel: 'error',
  });
  await server.listen();
  return server;
}
