import { relative } from 'node:path';
import { Readable } from 'node:stream';
import { spec } from 'node:test/reporters';
import { stripVTControlCharacters } from 'node:util';

// Keep Node's full report and link failed tests from the Actions check.
export default async function* report(source) {
  const events = Readable.from(source);
  const root = process.env.GITHUB_WORKSPACE;
  if (process.env.GITHUB_ACTIONS === 'true' && root) {
    events.on('data', ({ type, data }) => {
      if (type !== 'test:fail' || data.todo || data.skip || !data.file) return;
      const { error } = data.details;
      const message = stripVTControlCharacters(`${data.name} — ${error?.cause?.message ?? error?.message ?? ''}`)
        .replace(/\s+/g, ' ')
        .slice(0, 600)
        .replaceAll('%', '%25');
      console.error(`::error file=${relative(root, data.file)},line=${data.line ?? 1}::${message}`);
    });
  }
  yield* events.pipe(new spec());
}
