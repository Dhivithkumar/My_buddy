import { z } from 'zod';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { EvidenceKind } from '../../core/webintel/types';
import type { EvidenceRecord, SharedEvidenceKind } from '../../shared/types';
import type { SqliteDatabase } from '../client';

interface EvidenceRow {
  id: string;
  business_id: string;
  kind: SharedEvidenceKind;
  url: string | null;
  observed_at: string;
  value_json: string;
  artifact_path: string | null;
  collector_version: string;
}

const GenericJsonObjectSchema = z.record(z.string(), z.unknown());

function mapEvidenceRow(row: EvidenceRow): EvidenceRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    kind: row.kind,
    url: row.url,
    observedAt: row.observed_at,
    valueJson: row.value_json,
    artifactPath: row.artifact_path,
    collectorVersion: row.collector_version,
  };
}

export class EvidenceRepository {
  constructor(private readonly db: SqliteDatabase) {}

  /**
   * Appends a new immutable evidence observation row. Evidence records are never updated or deleted.
   */
  append(input: {
    businessId: string;
    kind: EvidenceKind;
    url?: string | null;
    observedAt?: string;
    value: Record<string, unknown>;
    artifactPath?: string | null;
    collectorVersion: string;
  }): EvidenceRecord {
    const validatedValue = GenericJsonObjectSchema.parse(input.value);
    const id = newUlid();
    const observedAt = input.observedAt ?? nowIsoUtc();
    const valueJson = JSON.stringify(validatedValue);

    this.db
      .prepare(
        `INSERT INTO evidence (
          id, business_id, kind, url, observed_at, value_json, artifact_path, collector_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.businessId,
        input.kind,
        input.url ?? null,
        observedAt,
        valueJson,
        input.artifactPath ?? null,
        input.collectorVersion,
      );

    return {
      id,
      businessId: input.businessId,
      kind: input.kind,
      url: input.url ?? null,
      observedAt,
      valueJson,
      artifactPath: input.artifactPath ?? null,
      collectorVersion: input.collectorVersion,
    };
  }

  getById(id: string): EvidenceRecord | null {
    const row = this.db
      .prepare<[string], EvidenceRow>('SELECT * FROM evidence WHERE id = ?')
      .get(id);
    return row ? mapEvidenceRow(row) : null;
  }

  listByBusiness(businessId: string, limit = 200): EvidenceRecord[] {
    const rows = this.db
      .prepare<[string, number], EvidenceRow>(
        'SELECT * FROM evidence WHERE business_id = ? ORDER BY observed_at DESC, id DESC LIMIT ?',
      )
      .all(businessId, limit);
    return rows.map(mapEvidenceRow);
  }
}
