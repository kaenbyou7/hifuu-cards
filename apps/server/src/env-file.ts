import path from 'node:path';

export const repoRoot = path.resolve(import.meta.dirname, '../../..');

// Explicit environment variables take precedence. A missing local file is normal.
if (process.env.NODE_ENV !== 'test') {
  try {
    process.loadEnvFile(path.join(repoRoot, '.env'));
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}

export function invalidConfiguration(fields: string[]): never {
  console.error(JSON.stringify({ event: 'configuration_error', fields }));
  throw new Error(`请检查配置项 ${fields.join(', ')}`);
}

const storageDefaults = {
  DATABASE_PATH: './data/gacha.sqlite',
  AVATARS_DIR: './data/avatars',
  MEMES_DIR: './data/memes',
};

// The import preview must resolve its source before loading the DB client.
export function storagePath(field: keyof typeof storageDefaults) {
  const value = process.env[field] ?? storageDefaults[field];
  if (!value.trim()) invalidConfiguration([field]);
  return path.resolve(repoRoot, value);
}
