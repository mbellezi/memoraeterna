/** The part of a driver the KPI reads need; a `pg` client or pool satisfies it. */
export interface Db {
  query<T = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rows: T[] }>;
}

export class SchemaInfo {
  public constructor(private readonly columns: ReadonlyMap<string, ReadonlySet<string>>) {}

  public static async load(db: Db): Promise<SchemaInfo> {
    const { rows } = await db.query<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns where table_schema = 'public'`
    );
    const columns = new Map<string, Set<string>>();
    for (const row of rows) {
      const set = columns.get(row.table_name);
      if (set) set.add(row.column_name);
      else columns.set(row.table_name, new Set([row.column_name]));
    }
    return new SchemaInfo(columns);
  }

  public hasTable(table: string): boolean {
    return this.columns.has(table);
  }

  public hasColumns(table: string, ...columns: string[]): boolean {
    const present = this.columns.get(table);
    return !!present && columns.every((column) => present.has(column));
  }

  /** Describes what is missing, or null when the table has all the columns. */
  public missing(table: string, ...columns: string[]): string | null {
    const present = this.columns.get(table);
    if (!present) return `missing table ${table}`;
    const absent = columns.filter((column) => !present.has(column));
    return absent.length > 0 ? `${table} lacks ${absent.join(", ")}` : null;
  }
}
