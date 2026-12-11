export declare const RESOURCE_STORAGE_SCHEMA_VERSION: 1;
export declare const RESOURCE_STORAGE_SCHEMA_SQL: string;

export interface ExpoSQLiteTransactionLike {
  getFirstAsync<T>(sql: string, ...params: unknown[]): Promise<T | null>;
  execAsync(sql: string): Promise<void>;
}

export interface ExpoSQLiteDatabaseLike {
  execAsync(sql: string): Promise<void>;
  withExclusiveTransactionAsync(
    task: (transaction: ExpoSQLiteTransactionLike) => Promise<void>
  ): Promise<void>;
}

export declare function migrateResourceStorage(
  database: ExpoSQLiteDatabaseLike
): Promise<1>;
