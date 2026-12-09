import { newUlid, nowIsoUtc } from '../../core/ids';
import type { AiConclusionInput } from '../../core/ai';
import type { SqliteDatabase } from '../client';

interface AiCacheRow {
  cache_key: string;
  fact_ids_json: string;
  prompt_version: string;
  response_json: string;
  provider: string;
  model: string;
  created_at: string;
}

export interface AiConclusionRecord {
  id: string;
  businessId: string;
  task: 'draft_slots' | 'classify';
  provider: string;
  model: string;
  promptVersion: string;
  inputHash: string;
  outputJson: string;
  usageJson: string;
  createdAt: string;
}

export class AiRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getCachedDraft(cacheKey: string): string | null {
    const row = this.db
      .prepare<[string], AiCacheRow>('SELECT * FROM ai_draft_cache WHERE cache_key = ?')
      .get(cacheKey);
    return row?.response_json ?? null;
  }

  putCachedDraft(input: {
    cacheKey: string;
    factIds: readonly string[];
    promptVersion: string;
    responseJson: string;
    provider: string;
    model: string;
  }): void {
    const now = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO ai_draft_cache
          (cache_key, fact_ids_json, prompt_version, response_json, provider, model, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           fact_ids_json = excluded.fact_ids_json,
           prompt_version = excluded.prompt_version,
           response_json = excluded.response_json,
           provider = excluded.provider,
           model = excluded.model,
           created_at = excluded.created_at`,
      )
      .run(
        input.cacheKey,
        JSON.stringify([...input.factIds]),
        input.promptVersion,
        input.responseJson,
        input.provider,
        input.model,
        now,
      );
  }

  recordConclusion(input: AiConclusionInput & { inputHash: string }): string {
    const id = newUlid();
    const now = nowIsoUtc();
    const usageJson = JSON.stringify({
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      latencyMs: input.latencyMs,
      cacheHit: input.cacheHit,
    });
    this.db
      .prepare(
        `INSERT INTO ai_conclusion
          (id, business_id, task, provider, model, prompt_version, input_hash, output_json, usage_json, created_at)
         VALUES (?, ?, 'draft_slots', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.businessId,
        input.provider,
        input.model,
        input.promptVersion,
        input.inputHash,
        input.payloadJson,
        usageJson,
        now,
      );
    return id;
  }

  invalidateDraftCache(): number {
    const info = this.db.prepare('DELETE FROM ai_draft_cache').run();
    return info.changes;
  }
}
