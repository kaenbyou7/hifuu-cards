import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MediaFilenameSchema, mediaFormat, mediaPreviewBound, mediaPreviewUrl } from '@hifuu/shared';

test('media names are one valid filename and preview URLs preserve the publication version', () => {
  for (const name of ['星图.JPG', 'x.JpEg', 'archive.1.gif', 'image.PNG', '星.svg', 'x.webp'])
    assert.equal(MediaFilenameSchema.parse(name), name);
  for (const name of [
    '.png',
    'x',
    '../x.png',
    'x\\y.jpg',
    'a?.svg',
    'x#1.gif',
    ' a.webp',
    'x.html',
    'a\n.png',
    '\ud800.png',
  ]) {
    assert.equal(MediaFilenameSchema.safeParse(name).success, false);
  }
  assert.equal(mediaFormat('x.JPG'), 'jpeg');
  assert.equal(mediaFormat('x.svg'), 'svg');
  assert.equal(mediaPreviewUrl('/memes/a.png'), '/memes/a.png?preview=1');
  assert.equal(mediaPreviewUrl('/avatars/a.webp?v=abc'), '/avatars/a.webp?v=abc&preview=1');
  assert.equal(mediaPreviewBound(300, 300), 288);
  assert.equal(mediaPreviewBound(900, 300), 720);
  assert.equal(mediaPreviewBound(100, 8000), 1440);
});
