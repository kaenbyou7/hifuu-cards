import { lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { SeedBundleSchema } from '@hifuu/shared';
import { writeDemoArt } from './art.js';
import { demoBundle } from './catalog.js';

// Export only authoring inputs. No account, database, session or local config is involved.
export function exportDemo(dir: string) {
  mkdirSync(dir, { mode: 0o700, recursive: true });
  if (!lstatSync(dir).isDirectory() || readdirSync(dir).length) throw new Error('请选择空的导出目录');
  const bundle = demoBundle();
  writeDemoArt(dir);
  const file = join(dir, 'seed_bundle.json');
  const schema = SeedBundleSchema.toJSONSchema({ io: 'input', target: 'draft-2020-12' });
  schema.$comment = '编辑器只检查结构。跨记录引用、卡牌身份、素材和入库规则以预检结果为准。';
  for (const [path, content] of [
    [file, bundle],
    [join(dir, 'seed_bundle.schema.json'), schema],
  ] as const) {
    writeFileSync(path, `${JSON.stringify(content, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  }
  return file;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { dir: { type: 'string', multiple: true } } });
  const [dir] = values.dir ?? [];
  if (!dir || values.dir?.length !== 1) throw new Error('Usage: pnpm demo:export --dir <empty directory>');
  console.log(exportDemo(resolve(process.env.INIT_CWD || process.cwd(), dir)));
}
