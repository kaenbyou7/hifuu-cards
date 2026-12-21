import assert from 'node:assert/strict';
import type { ApiResponses } from '@hifuu/shared';
import type { serveScaleFixture } from './scale-fixture.js';
import { scaleClient, type Player } from './scale-http.js';

// Prepare independent expectations on the generator, before the first burst.
// The additional player who is still opening packs never appears in readers.
export function prepareAlbumSearch(
  { sqlite, origin }: Awaited<ReturnType<typeof serveScaleFixture>>,
  readers: Player[],
) {
  const { send, wave } = scaleClient(origin);
  const sample = sqlite.prepare<[string], { code: string; serial: number }>(`
    SELECT ci.code, c.serial FROM available_card_instances ci
    JOIN card_templates c ON c.id=ci.card_id
    WHERE ci.owner_uin=? LIMIT 1`);
  const copies = readers.map((p) => {
    const item = sample.get(p.uin);
    assert.ok(item);
    return item;
  });
  const prose = '合成记录';
  const tag = '夜猫子';
  const expected = sqlite
    .prepare<[string, string, string, string], number>(`
    SELECT c.serial FROM user_cards uc JOIN card_templates c ON c.id=uc.card_id
    WHERE uc.user_uin=? AND instr(c.search_text, ?) AND
      (?='' OR EXISTS (SELECT 1 FROM json_each(c.tags_json) WHERE value=?))
    ORDER BY c.serial`)
    .pluck();
  const check = (label: string) =>
    new Map([readers[0]!, readers.at(-1)!].map(({ uin }) => [uin, expected.all(uin, prose, label, label)]));
  const byText = check('');
  const byBoth = check(tag);

  async function search(player: Player, query: string) {
    const bytes = await send(player, 'collection/search', { query });
    const { matches }: ApiResponses['collectionSearch'] = JSON.parse(new TextDecoder().decode(bytes)).data;
    return matches;
  }
  const content = (query: string, reference: Map<string, number[]>) => async (p: Player) => {
    const found = await search(p, query);
    assert.ok(found.length > 0);
    const sampleIds = reference.get(p.uin);
    if (sampleIds) {
      assert.deepEqual(
        found.map((v) => v.serial).toSorted((a, b) => a - b),
        sampleIds,
      );
      assert.ok(found.every((v) => v.matchedInstanceCode === null));
    }
  };
  return async () => {
    await wave('search serial', readers, async (p, i) => {
      const { serial } = copies[i]!;
      assert.deepEqual(await search(p, `#${serial}`), [{ serial, matchedInstanceCode: null }]);
    });
    await wave('search available code', readers, async (p, i) => {
      const { code, serial } = copies[i]!;
      assert.deepEqual(await search(p, code), [{ serial, matchedInstanceCode: code }]);
    });
    await wave('search another player’s code', readers, async (p, i) => {
      assert.deepEqual(await search(p, copies[(i + 1) % readers.length]!.code), []);
    });
    await wave('search prose', readers, content(prose, byText));
    await wave('search tag and prose', readers, content(`#${tag} ${prose}`, byBoth));
  };
}
