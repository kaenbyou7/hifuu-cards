import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

// TypeScript leaves output for deleted sources behind. Only clear our two
// compiler output directories, never a caller-supplied location.
const cwd = process.cwd();
if (!['apps/server', 'packages/shared'].some((workspace) => cwd === resolve(import.meta.dirname, '..', workspace))) {
  throw new Error('Expected the server or shared workspace');
}
rmSync(resolve(cwd, 'dist'), { recursive: true, force: true });
