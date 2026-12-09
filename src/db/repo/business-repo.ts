import type { DiscoveryRawCandidate, DiscoverySourceCode } from '../../core/discovery/types';
import {
  evaluateDedupMatch,
  type ExistingBusinessCandidate,
} from '../../core/entity/dedup';
import { newUlid, nowIsoUtc } from '../../core/ids';
import { getGeohashNeighbors } from '../../core/normalize/geo';
import { normalizeRawCandidate } from '../../core/normalize/index';
import { resolveRecipientTimezone } from '../../core/outreach/send-window';
import type {
  BatchIngestStats,
  BusinessDetailsRecord,
  BusinessRecord,
  BusinessSourceProvenance,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { AuditRepository } from './audit-repo';
import { invalidateScheduledSendsByBusiness } from './scheduled-invalidation';
import { SourceRepository } from './source-repo';

export type {
  BatchIngestStats,
  BusinessDetailsRecord,
  BusinessRecord,
  BusinessSourceProvenance,
};

interface BusinessRow {
  id: string;
  display_name: string;
  name_norm: string;
  category_code: string;
  lat: number | null;
  lon: number | null;
  geohash7: string | null;
  address_json: string;
  city: string | null;
  state: string | null;
  country_code: string | null;
  primary_phone_e164: string | null;
  primary_phone_raw: string | null;
  registrable_domain: string | null;
  website_raw: string | null;
  email_raw: string | null;
  notes: string | null;
  status: string;
  do_not_contact: number;
  merged_into_id: string | null;
  lost_reason?: string | null;
  lost_at?: string | null;
  crm_stage_updated_at?: string | null;
  iana_timezone?: string | null;
  timezone_confidence?: 'high' | 'unknown';
  timezone_source?: 'tz_lookup' | 'human_entered' | 'unknown' | null;
  entity_legal_kind?: 'company' | 'sole_trader' | 'unknown';
  entity_legal_verified_by_human?: number;
  entity_legal_verified_at?: string | null;
  entity_legal_verification_note?: string | null;
  created_at: string;
  updated_at: string;
}

export function mapBusinessRow(row: BusinessRow): BusinessRecord {
  return {
    id: row.id,
    displayName: row.display_name,
    nameNorm: row.name_norm,
    categoryCode: row.category_code,
    lat: row.lat,
    lon: row.lon,
    geohash7: row.geohash7,
    addressJson: row.address_json,
    city: row.city,
    state: row.state,
    countryCode: row.country_code,
    primaryPhoneE164: row.primary_phone_e164,
    primaryPhoneRaw: row.primary_phone_raw,
    registrableDomain: row.registrable_domain,
    websiteRaw: row.website_raw,
    emailRaw: row.email_raw,
    notes: row.notes,
    status: row.status,
    doNotContact: row.do_not_contact === 1,
    mergedIntoId: row.merged_into_id,
    lostReason: row.lost_reason ?? null,
    lostAt: row.lost_at ?? null,
    crmStageUpdatedAt: row.crm_stage_updated_at ?? null,
    ianaTimezone: row.iana_timezone ?? null,
    timezoneConfidence: row.timezone_confidence ?? 'unknown',
    timezoneSource: row.timezone_source ?? null,
    entityLegalKind: row.entity_legal_kind ?? 'unknown',
    entityLegalVerifiedByHuman: row.entity_legal_verified_by_human === 1,
    entityLegalVerifiedAt: row.entity_legal_verified_at ?? null,
    entityLegalVerificationNote: row.entity_legal_verification_note ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toDedupCandidate(row: BusinessRow): ExistingBusinessCandidate {
  return {
    id: row.id,
    displayName: row.display_name,
    nameNorm: row.name_norm,
    lat: row.lat,
    lon: row.lon,
    geohash7: row.geohash7,
    primaryPhoneE164: row.primary_phone_e164,
    registrableDomain: row.registrable_domain,
    mergedIntoId: row.merged_into_id,
  };
}

export class BusinessRepository {
  private readonly sourceRepo: SourceRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.sourceRepo = new SourceRepository(db);
  }

  private hasTimezoneColumns(): boolean {
    const cols = this.db
      .prepare<[], { name: string }>('PRAGMA table_info(business)')
      .all();
    return cols.some((c) => c.name === 'iana_timezone');
  }

  getById(id: string): BusinessRecord | null {
    const row = this.db
      .prepare<[string], BusinessRow>('SELECT * FROM business WHERE id = ?')
      .get(id);
    return row ? mapBusinessRow(row) : null;
  }

  /**
   * Resolves canonical active business ID following `merged_into_id` chain if merged.
   */
  resolveCanonicalBusinessId(businessId: string): string {
    let currentId = businessId;
    const visited = new Set<string>();
    while (!visited.has(currentId)) {
      visited.add(currentId);
      const row = this.db
        .prepare<[string], { merged_into_id: string | null }>(
          'SELECT merged_into_id FROM business WHERE id = ?',
        )
        .get(currentId);
      if (!row || !row.merged_into_id) {
        return currentId;
      }
      currentId = row.merged_into_id;
    }
    return currentId;
  }

  ingestCandidatesBatch(
    candidates: readonly DiscoveryRawCandidate[],
    options: {
      campaignId: string | null;
      denylistDomains: ReadonlySet<string>;
      fallbackCountryCode?: string | null;
      initialStage?: string;
    },
  ): BatchIngestStats {
    const stats: BatchIngestStats = {
      retrieved: candidates.length,
      created: 0,
      duplicatesLinked: 0,
      mergeReviewQueued: 0,
      skipped: 0,
    };

    const tx = this.db.transaction(() => {
      for (const candidate of candidates) {
        if (!candidate.displayName || !candidate.displayName.trim() || !candidate.sourceRef) {
          stats.skipped += 1;
          continue;
        }

        const now = nowIsoUtc();
        const rawInsert = this.sourceRepo.upsertRawRecord({
          campaignId: options.campaignId,
          sourceCode: candidate.sourceCode,
          sourceRef: candidate.sourceRef,
          recordLicence: candidate.recordLicence,
          payload: candidate.rawPayload,
          fetchedAt: now,
        });

        // If this exact raw record is already linked to a business, ensure campaign link exists and count idempotently
        const existingExactRawLink = this.db
          .prepare<[string], { business_id: string }>(
            'SELECT business_id FROM business_source_link WHERE raw_record_id = ? LIMIT 1',
          )
          .get(rawInsert.rawRecordId);

        if (existingExactRawLink) {
          const canonicalId = this.resolveCanonicalBusinessId(existingExactRawLink.business_id);
          if (options.campaignId) {
            this.db
              .prepare(
                `INSERT OR IGNORE INTO campaign_business (campaign_id, business_id, added_at, stage)
                 VALUES (?, ?, ?, ?)`,
              )
              .run(options.campaignId, canonicalId, now, options.initialStage ?? 'discovered');
          }
          continue;
        }

        const normalized = normalizeRawCandidate(
          candidate,
          options.denylistDomains,
          options.fallbackCountryCode,
        );

        // Rule 1 lookup: same source_id + source_ref across any prior payload hash
        const sameSourceRow = this.db
          .prepare<[string, string], { business_id: string }>(
            `SELECT bsl.business_id
             FROM business_source_link bsl
             JOIN raw_record rr ON rr.id = bsl.raw_record_id
             WHERE rr.source_id = ? AND rr.source_ref = ?
             LIMIT 1`,
          )
          .get(rawInsert.sourceId, candidate.sourceRef);

        const sameSourceBusinessId = sameSourceRow
          ? this.resolveCanonicalBusinessId(sameSourceRow.business_id)
          : null;

        // Rule 2 lookup: normalized phone
        const phoneMatches = normalized.primaryPhoneE164
          ? this.db
              .prepare<[string], BusinessRow>(
                `SELECT * FROM business WHERE primary_phone_e164 = ? AND merged_into_id IS NULL`,
              )
              .all(normalized.primaryPhoneE164)
              .map(toDedupCandidate)
          : [];

        // Rule 3 lookup: registrable domain
        const domainMatches = normalized.registrableDomain
          ? this.db
              .prepare<[string], BusinessRow>(
                `SELECT * FROM business WHERE registrable_domain = ? AND merged_into_id IS NULL`,
              )
              .all(normalized.registrableDomain)
              .map(toDedupCandidate)
          : [];

        // Rule 4 lookup: geohash7 neighbors
        let geoNeighborMatches: ExistingBusinessCandidate[] = [];
        if (normalized.geohash7) {
          const cells = getGeohashNeighbors(normalized.geohash7);
          const placeholders = cells.map(() => '?').join(',');
          geoNeighborMatches = this.db
            .prepare<string[], BusinessRow>(
              `SELECT * FROM business
               WHERE geohash7 IN (${placeholders}) AND merged_into_id IS NULL`,
            )
            .all(...cells)
            .map(toDedupCandidate);
        }

        const decision = evaluateDedupMatch(normalized, {
          sameSourceBusinessId,
          phoneMatches,
          domainMatches,
          geoNeighborMatches,
        });

        if (decision.action === 'link_existing') {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO business_source_link (
                business_id, raw_record_id, match_method, match_confidence, created_at
              ) VALUES (?, ?, ?, ?, ?)`,
            )
            .run(
              decision.businessId,
              rawInsert.rawRecordId,
              decision.matchMethod,
              decision.confidence,
              now,
            );

          // Enrich missing contact fields only when target business currently lacks them
          this.db
            .prepare(
              `UPDATE business
               SET primary_phone_e164 = COALESCE(primary_phone_e164, ?),
                   primary_phone_raw = COALESCE(primary_phone_raw, ?),
                   registrable_domain = COALESCE(registrable_domain, ?),
                   website_raw = COALESCE(website_raw, ?),
                   email_raw = COALESCE(email_raw, ?),
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(
              normalized.primaryPhoneE164,
              normalized.primaryPhoneRaw,
              normalized.registrableDomain,
              normalized.websiteRaw,
              normalized.emailRaw,
              now,
              decision.businessId,
            );

          if (options.campaignId) {
            this.db
              .prepare(
                `INSERT OR IGNORE INTO campaign_business (campaign_id, business_id, added_at, stage)
                 VALUES (?, ?, ?, ?)`,
              )
              .run(
                options.campaignId,
                decision.businessId,
                now,
                options.initialStage ?? 'discovered',
              );
          }
          stats.duplicatesLinked += 1;
          continue;
        }

        // Create new business row (for both create_new and review_candidate)
        const businessId = newUlid();
        const addressJson = JSON.stringify(normalized.address);
        const addressText = [
          normalized.address.freeform,
          normalized.address.street,
          normalized.city,
          normalized.state,
          normalized.countryCode,
        ]
          .filter(Boolean)
          .join(' ');

        if (this.hasTimezoneColumns()) {
          const tzResolution = resolveRecipientTimezone({
            lat: normalized.lat,
            lon: normalized.lon,
          });

          this.db
            .prepare(
              `INSERT INTO business (
                id, display_name, name_norm, category_code, lat, lon, geohash7, address_json,
                city, state, country_code, primary_phone_e164, primary_phone_raw,
                registrable_domain, website_raw, email_raw, notes, status, do_not_contact,
                merged_into_id, iana_timezone, timezone_confidence, timezone_source, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered', 0, NULL, ?, ?, ?, ?, ?)`,
            )
            .run(
              businessId,
              normalized.displayName,
              normalized.nameNorm,
              normalized.categoryCode,
              normalized.lat,
              normalized.lon,
              normalized.geohash7,
              addressJson,
              normalized.city,
              normalized.state,
              normalized.countryCode,
              normalized.primaryPhoneE164,
              normalized.primaryPhoneRaw,
              normalized.registrableDomain,
              normalized.websiteRaw,
              normalized.emailRaw,
              normalized.notes,
              tzResolution.ianaTimezone,
              tzResolution.confidence,
              tzResolution.source,
              now,
              now,
            );
        } else {
          this.db
            .prepare(
              `INSERT INTO business (
                id, display_name, name_norm, category_code, lat, lon, geohash7, address_json,
                city, state, country_code, primary_phone_e164, primary_phone_raw,
                registrable_domain, website_raw, email_raw, notes, status, do_not_contact,
                merged_into_id, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered', 0, NULL, ?, ?)`,
            )
            .run(
              businessId,
              normalized.displayName,
              normalized.nameNorm,
              normalized.categoryCode,
              normalized.lat,
              normalized.lon,
              normalized.geohash7,
              addressJson,
              normalized.city,
              normalized.state,
              normalized.countryCode,
              normalized.primaryPhoneE164,
              normalized.primaryPhoneRaw,
              normalized.registrableDomain,
              normalized.websiteRaw,
              normalized.emailRaw,
              normalized.notes,
              now,
              now,
            );
        }

        this.db
          .prepare(
            `INSERT INTO business_fts (business_id, display_name, city, address_text)
             VALUES (?, ?, ?, ?)`,
          )
          .run(businessId, normalized.displayName, normalized.city ?? '', addressText);

        this.db
          .prepare(
            `INSERT INTO business_source_link (
              business_id, raw_record_id, match_method, match_confidence, created_at
            ) VALUES (?, ?, ?, ?, ?)`,
          )
          .run(
            businessId,
            rawInsert.rawRecordId,
            decision.action === 'review_candidate' ? 'review_flagged' : 'new_entity',
            decision.confidence,
            now,
          );

        if (options.campaignId) {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO campaign_business (campaign_id, business_id, added_at, stage)
               VALUES (?, ?, ?, ?)`,
            )
            .run(options.campaignId, businessId, now, options.initialStage ?? 'discovered');
        }

        if (decision.action === 'review_candidate') {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO merge_candidate (
                id, existing_business_id, candidate_business_id, match_method,
                similarity_score, distance_meters, status, decided_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, ?)`,
            )
            .run(
              newUlid(),
              decision.existingBusinessId,
              businessId,
              decision.matchMethod,
              decision.similarityScore,
              decision.distanceMeters,
              now,
            );
          stats.mergeReviewQueued += 1;
        }

        stats.created += 1;
      }
    });

    tx.immediate();
    return stats;
  }

  listBusinesses(
    filters: {
      search?: string;
      categoryCode?: string;
      sourceCode?: string;
      campaignId?: string;
      includeMerged?: boolean;
      limit?: number;
      offset?: number;
    } = {},
  ): BusinessRecord[] {
    const params: Array<string | number> = [];
    const conditions: string[] = [];

    if (!filters.includeMerged) {
      conditions.push('b.merged_into_id IS NULL');
    }

    if (filters.categoryCode) {
      conditions.push('b.category_code = ?');
      params.push(filters.categoryCode);
    }

    if (filters.campaignId) {
      conditions.push(
        'EXISTS (SELECT 1 FROM campaign_business cb WHERE cb.business_id = b.id AND cb.campaign_id = ?)',
      );
      params.push(filters.campaignId);
    }

    if (filters.sourceCode) {
      conditions.push(
        `EXISTS (
          SELECT 1 FROM business_source_link bsl
          JOIN raw_record rr ON rr.id = bsl.raw_record_id
          JOIN source s ON s.id = rr.source_id
          WHERE bsl.business_id = b.id AND s.code = ?
        )`,
      );
      params.push(filters.sourceCode);
    }

    if (filters.search && filters.search.trim().length > 0) {
      const term = `%${filters.search.trim().toLowerCase()}%`;
      conditions.push(
        `(LOWER(b.display_name) LIKE ? OR LOWER(COALESCE(b.city, '')) LIKE ? OR LOWER(COALESCE(b.primary_phone_e164, '')) LIKE ? OR LOWER(COALESCE(b.registrable_domain, '')) LIKE ?)`,
      );
      params.push(term, term, term, term);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(200, filters.limit ?? 100));
    const offset = Math.max(0, filters.offset ?? 0);
    params.push(limit, offset);

    const rows = this.db
      .prepare<Array<string | number>, BusinessRow>(
        `SELECT b.* FROM business b ${whereSql} ORDER BY b.created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...params);

    return rows.map(mapBusinessRow);
  }

  getBusinessDetails(id: string): BusinessDetailsRecord | null {
    const business = this.getById(id);
    if (!business) {
      return null;
    }

    const sources = this.db
      .prepare<
        [string],
        {
          raw_record_id: string;
          source_code: DiscoverySourceCode;
          source_ref: string;
          source_licence: string;
          record_licence: string | null;
          attribution_text: string;
          match_method: string;
          match_confidence: number;
          payload_json: string;
          fetched_at: string;
        }
      >(
        `SELECT
          bsl.raw_record_id,
          s.code AS source_code,
          rr.source_ref,
          s.licence AS source_licence,
          rr.record_licence,
          s.attribution_text,
          bsl.match_method,
          bsl.match_confidence,
          rr.payload_json,
          rr.fetched_at
         FROM business_source_link bsl
         JOIN raw_record rr ON rr.id = bsl.raw_record_id
         JOIN source s ON s.id = rr.source_id
         WHERE bsl.business_id = ?
         ORDER BY rr.fetched_at ASC`,
      )
      .all(id)
      .map((row) => ({
        rawRecordId: row.raw_record_id,
        sourceCode: row.source_code,
        sourceRef: row.source_ref,
        sourceLicence: row.source_licence,
        recordLicence: row.record_licence,
        attributionText: row.attribution_text,
        matchMethod: row.match_method,
        matchConfidence: row.match_confidence,
        payloadJson: row.payload_json,
        fetchedAt: row.fetched_at,
      }));

    const mergedChildren = this.db
      .prepare<[string], BusinessRow>('SELECT * FROM business WHERE merged_into_id = ?')
      .all(id)
      .map(mapBusinessRow);

    return {
      business,
      sources,
      mergedChildren,
    };
  }

  setEntityLegalVerification(input: {
    businessId: string;
    legalKind: 'company' | 'sole_trader' | 'unknown';
    verifiedByHuman: boolean;
    verificationNote: string;
  }): BusinessRecord {
    const existing = this.getById(input.businessId);
    if (!existing) {
      throw new Error(`Business not found: ${input.businessId}`);
    }
    const note = input.verificationNote.trim();
    if (input.verifiedByHuman && note.length < 3) {
      throw new Error('Verification note is required when confirming legal company status.');
    }

    const now = nowIsoUtc();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE business
           SET entity_legal_kind = ?,
               entity_legal_verified_by_human = ?,
               entity_legal_verified_at = ?,
               entity_legal_verification_note = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.legalKind,
          input.verifiedByHuman ? 1 : 0,
          input.verifiedByHuman ? now : null,
          note || null,
          now,
          input.businessId,
        );

      if (!input.verifiedByHuman || input.legalKind !== 'company') {
        invalidateScheduledSendsByBusiness(
          this.db,
          input.businessId,
          `Business legal status updated (${input.legalKind}, humanVerified=${String(input.verifiedByHuman)}).`,
        );
      }

      const after = this.getById(input.businessId)!;
      new AuditRepository(this.db).record({
        actor: 'human',
        action: 'business_legal_verification_updated',
        entity: 'business',
        entityId: input.businessId,
        before: {
          entityLegalKind: existing.entityLegalKind,
          entityLegalVerifiedByHuman: existing.entityLegalVerifiedByHuman,
        },
        after: {
          entityLegalKind: after.entityLegalKind,
          entityLegalVerifiedByHuman: after.entityLegalVerifiedByHuman,
          verificationNote: after.entityLegalVerificationNote,
        },
      });
      return after;
    });

    return tx();
  }

  setBusinessDoNotContact(businessId: string, doNotContact: boolean): BusinessRecord {
    const existing = this.getById(businessId);
    if (!existing) {
      throw new Error(`Business not found: ${businessId}`);
    }
    const now = nowIsoUtc();
    this.db
      .prepare('UPDATE business SET do_not_contact = ?, updated_at = ? WHERE id = ?')
      .run(doNotContact ? 1 : 0, now, businessId);
    if (doNotContact) {
      invalidateScheduledSendsByBusiness(
        this.db,
        businessId,
        'Business was marked Do Not Contact.',
      );
    }
    return this.getById(businessId)!;
  }
}
