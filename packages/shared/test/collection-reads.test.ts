import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cooperativeCollectionReads, responses } from '@hifuu/shared';

test('the browser can pause a large response but never publish the valid prefix of a damaged one', async () => {
  const sample = {
    revision: 'a'.repeat(64),
    matches: Array.from({ length: 1701 }, (_, i) => ({ serial: i + 1, matchedInstanceCode: null })),
  };
  const barrier = Promise.withResolvers<void>();
  let pauses = 0;
  const reader = cooperativeCollectionReads(async () => {
    pauses++;
    await barrier.promise;
  });
  let done = false;
  const result = reader.collectionSearch.parseAsync(sample).then((data) => {
    done = true;
    return data;
  });
  await Promise.resolve();
  assert.ok(pauses);
  assert.equal(done, false);
  barrier.resolve();
  assert.deepEqual(await result, responses.collectionSearch.parse(sample));
  for (const malformed of [
    null,
    undefined,
    {},
    'text',
    { length: 0 },
    [...sample.matches, { serial: 1.5, matchedInstanceCode: null }],
    [...sample.matches, { serial: 2, matchedInstanceCode: null, old: true }],
  ]) {
    const invalid = { ...sample, matches: malformed };
    assert.equal(responses.collectionSearch.safeParse(invalid).success, false);
    assert.equal((await reader.collectionSearch.safeParseAsync(invalid)).success, false);
  }
});
