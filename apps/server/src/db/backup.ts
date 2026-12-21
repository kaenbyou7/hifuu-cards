import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { env } from '../env.js';
import { verifyMedia } from './media-files.js';
import { isEmptyDatabase } from './structure.js';

function prepareTarget(directory: string) {
  const parent = realpathSync(dirname(directory));
  const target = join(parent, basename(directory));
  const repo = realpathSync(env.repoRoot);
  if (target === repo || target.startsWith(repo + sep)) throw new Error('请在项目目录之外保存备份');
  if (lstatSync(target, { throwIfNoEntry: false })) throw new Error('备份目录已存在');
  return target;
}

async function copyDatabase(file: string) {
  const source = new Database(env.databasePath, { readonly: true, fileMustExist: true });
  try {
    if (isEmptyDatabase(source)) throw new Error('空库没有可备份的卡池');
    await source.backup(file);
  } finally {
    source.close();
  }

  chmodSync(file, 0o600);
  const copy = new Database(file, { fileMustExist: true });
  try {
    // The snapshot must be self-contained even when the live database uses WAL.
    copy.pragma('journal_mode = DELETE');
    if (
      isEmptyDatabase(copy) ||
      copy.pragma('integrity_check', { simple: true }) !== 'ok' ||
      copy.prepare('PRAGMA foreign_key_check').get()
    )
      throw new Error('备份数据库校验失败');
    const row = copy.prepare<[], { media: string }>('SELECT media_json AS media FROM catalog WHERE id=1').get();
    if (!row) throw new Error('尚未发布卡池');
    return row.media;
  } finally {
    copy.close();
  }
}

// Bind the asset list to the completed copy. A concurrently changed publication
// must either give a consistent snapshot or fail before the directory is visible.
export async function backup(directory: string) {
  const target = prepareTarget(resolve(directory));
  const stage = mkdtempSync(join(dirname(target), '.hifuu-backup-'));
  try {
    const media = await copyDatabase(join(stage, 'gacha.sqlite'));
    mkdirSync(join(stage, 'avatars'), { mode: 0o700 });
    mkdirSync(join(stage, 'memes'), { mode: 0o700 });
    await verifyMedia(media, stage);
    renameSync(stage, prepareTarget(target));
    return target;
  } catch (error) {
    rmSync(stage, { force: true, recursive: true });
    throw error;
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { dir: { type: 'string', multiple: true } } });
  const [dir] = values.dir ?? [];
  if (!dir || values.dir?.length !== 1) throw new Error('Usage: pnpm db:backup --dir <new directory>');
  console.log(await backup(resolve(process.env.INIT_CWD || process.cwd(), dir)));
}
