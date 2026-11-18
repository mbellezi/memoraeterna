import { createSimilarityDebugRepository, type PgPool } from "@app/db";

export class SimilarityDebugService {
  public constructor(private readonly getPool: () => PgPool | null) {}

  public async clear(): Promise<{ deletedCount: number }> {
    return { deletedCount: await createSimilarityDebugRepository(this.requirePool()).clear() };
  }

  private requirePool(): PgPool {
    const pool = this.getPool();
    if (!pool) throw new Error("errors.database.notReady");
    return pool;
  }
}
