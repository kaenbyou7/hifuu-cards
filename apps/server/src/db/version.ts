// Importing the version must never open the configured database.
export const SCHEMA_VERSION = 12;

export class UnsupportedDatabaseVersion extends Error {
  readonly version: number;

  constructor(version: number) {
    super(`不支持的 SQLite 存档版本 ${version}。只接受空库或 v${SCHEMA_VERSION} 存档，请使用新的数据目录。`);
    this.version = version;
  }
}
