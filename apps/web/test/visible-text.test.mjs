import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inlineCopyOffsets } from '../scripts/visible-text.mjs';

test('localization checks JSX, conditional props, generated labels and non-DOM text', () => {
  for (const source of [
    '<p>Start</p>',
    '<p>{"Start"}</p>',
    '<p>{ready && "Send"}</p>',
    '<input placeholder="Nickname"/>',
    '<i aria-label={ready ? t("key") : "Wait"} />',
    'const data = { "title": "Archive" }',
    'const a = "中文"',
    'setError("Error")',
    'showSnackbar("Saved " + total)',
    'ctx.fillText("Visible", x, y)',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal TSX parser input
    'const title = `测试${count}`',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal TSX parser input
    '<input title={`${ok ? "Save" : "Cancel"}`} />',
  ]) {
    assert.ok(inlineCopyOffsets('source.tsx', source).length, source);
  }
  assert.throws(() => inlineCopyOffsets('broken.tsx', '<h1>'));
});

test('localization permits icons, message lookups, user content and non-visible attributes', () => {
  for (const source of [
    '<M3Icon>check</M3Icon>',
    '<m3e-icon>done</m3e-icon>',
    '<button type="button" aria-label={t("key")}>{card.name}</button>',
    '<p>{shown ? t("yes") : t("no")}</p>',
    'showSnackbar(t("key", { total }))',
    '<M3eFormField floatLabel="always"/>',
    '<div className="block">{count}</div>',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal TSX parser input
    '<p>{`${user}\\n${message}`}</p>',
  ]) {
    assert.deepEqual(inlineCopyOffsets('source.tsx', source), [], source);
  }
});
