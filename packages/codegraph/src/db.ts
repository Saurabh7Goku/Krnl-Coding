/** The slice of `bun:sqlite` and `node:sqlite` the code graph uses, so it runs under either. */
export type SqlValue = string | number | bigint | null | Uint8Array

export interface Statement {
  all(...params: SqlValue[]): unknown[]
  get(...params: SqlValue[]): unknown
  run(...params: SqlValue[]): unknown
}

export interface Database {
  exec(sql: string): void
  prepare(sql: string): Statement
  close(): void
}

/** Runs `body` in one transaction, rolling back if it throws. */
export function transaction<T>(db: Database, body: () => T): T {
  db.exec("BEGIN")

  try {
    const result = body()
    db.exec("COMMIT")

    return result
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

/** Typed rows from a statement: the database returns plain objects whose shape the SQL fixes. */
export const rows = <T>(statement: Statement, ...params: SqlValue[]) =>
  // SAFETY: the column list of the SQL behind `statement` defines T; callers write both together.
  statement.all(...params) as T[]

export const row = <T>(statement: Statement, ...params: SqlValue[]) =>
  // SAFETY: as for `rows`; bun returns null and node undefined for no row, both mapped to undefined.
  (statement.get(...params) ?? undefined) as T | undefined
