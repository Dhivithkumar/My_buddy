import { createHash } from 'node:crypto';
import { canonicalizeJsonValue, type DiscoverySourceCode } from '../../core/discovery/types';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../client';

export interface SourceRecord {
  id: string;
  code: DiscoverySourceCode;
  licence: string;
  attributionText: string;
}

export function computePayloadHash(payload: unknown): string {
  const serialized = JSON.stringify(canonicalizeJsonValue(payload));
  return createHash('sha256').update(serialized).digest('hex');
}

export class SourceRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getSourceByCode(code: DiscoverySourceCode): SourceRecord {
    const row = this.db
      .prepare<
        [string],
        { id: string; code: DiscoverySourceCode; licence: string; attribution_text: string }
      >('SELECT id, code, licence, attribution_text FROM source WHERE code = ?')
      .get(code);

    if (!row) {
      throw new Error(`Discovery source "${code}" is not registered in source table`);
    }

    return {
      id: row.id,
      code: row.code,
      licence: row.licence,
      attributionText: row.attribution_text,
    };
  }

  upsertRawRecord(input: {
    campaignId: string | null;
    sourceCode: DiscoverySourceCode;
    sourceRef: string;
    recordLicence: string | null;
    payload: unknown;
    fetchedAt?: string;
  }): { rawRecordId: string; sourceId: string; isNewObservation: boolean } {
    const source = this.getSourceByCode(input.sourceCode);
    const payloadJson = JSON.stringify(input.payload);
    const payloadHash = computePayloadHash(input.payload);
    const fetchedAt = input.fetchedAt ?? nowIsoUtc();

    const existing = this.db
      .prepare<[string, string, string], { id: string }>(
        `SELECT id FROM raw_record
         WHERE source_id = ? AND source_ref = ? AND payload_hash = ?`,
      )
      .get(source.id, input.sourceRef, payloadHash);

    if (existing) {
      return {
        rawRecordId: existing.id,
        sourceId: source.id,
        isNewObservation: false,
      };
    }

    const id = newUlid();
    this.db
      .prepare(
        `INSERT INTO raw_record (
          id, campaign_id, source_id, source_ref, record_licence, payload_json, payload_hash, fetched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.campaignId,
        source.id,
        input.sourceRef,
        input.recordLicence,
        payloadJson,
        payloadHash,
        fetchedAt,
      );

    return {
      rawRecordId: id,
      sourceId: source.id,
      isNewObservation: true,
    };
  }
}
