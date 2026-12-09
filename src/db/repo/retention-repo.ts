import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateTwelveMonthRetentionEligibility,
  RETENTION_REDACTED_NAME,
} from '../../core/hardening';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type {
  DeletionRequestRecord,
  RetentionCandidateItem,
  RetentionExecutionResult,
  RetentionPreviewResult,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { AuditRepository } from './audit-repo';

interface RetentionQueryRow {
  id: string;
  display_name: string;
  status: string;
  lost_at: string | null;
  crm_stage_updated_at: string | null;
  updated_at: string;
  pii_scrubbed_at: string | null;
  has_qualified_or_higher: number;
  has_pending_scheduled: number;
  contact_count: number;
  artifact_count: number;
}

interface DeletionRequestRow {
  id: string;
  business_id: string | null;
  scope: 'single_prospect' | 'retention_12m_sweep';
  reason: string;
  affected_records_json: string;
  status: 'previewed' | 'completed' | 'cancelled';
  executed_at: string | null;
  created_at: string;
}

function mapDeletionRow(row: DeletionRequestRow): DeletionRequestRecord {
  let affected: DeletionRequestRecord['affectedRecords'] = {
    businessCount: 0,
    contactsScrubbed: 0,
    artifactsRemoved: 0,
  };
  try {
    affected = JSON.parse(row.affected_records_json) as DeletionRequestRecord['affectedRecords'];
  } catch {
    // default fallback
  }
  return {
    id: row.id,
    businessId: row.business_id,
    scope: row.scope,
    reason: row.reason,
    affectedRecords: affected,
    status: row.status,
    executedAt: row.executed_at,
    createdAt: row.created_at,
  };
}

export class RetentionRepository {
  private readonly auditRepo: AuditRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.auditRepo = new AuditRepository(db);
  }

  previewTwelveMonthEligible(nowIso: string = nowIsoUtc()): RetentionPreviewResult {
    const rows = this.db
      .prepare<[], RetentionQueryRow>(
        `SELECT
           b.id,
           b.display_name,
           b.status,
           b.lost_at,
           b.crm_stage_updated_at,
           b.updated_at,
           b.pii_scrubbed_at,
           EXISTS (
             SELECT 1 FROM crm_stage_history h
             WHERE h.business_id = b.id
               AND h.to_stage IN ('Qualified', 'Drafted', 'Sent', 'Replied', 'Meeting', 'Won')
           ) AS has_qualified_or_higher,
           EXISTS (
             SELECT 1 FROM scheduled_send ss
             WHERE ss.business_id = b.id AND ss.status IN ('queued', 'sending', 'blocked_manual_review')
           ) AS has_pending_scheduled,
           (SELECT COUNT(*) FROM contact_point cp WHERE cp.business_id = b.id) AS contact_count,
           (
             SELECT COUNT(*) FROM evidence ev
             WHERE ev.business_id = b.id AND ev.artifact_path IS NOT NULL
           ) + (
             SELECT COUNT(*) FROM preview_mockup pm WHERE pm.business_id = b.id
           ) AS artifact_count
         FROM business b
         WHERE b.merged_into_id IS NULL
           AND b.pii_scrubbed_at IS NULL
           AND LOWER(b.status) IN ('lost', 'discovered')`,
      )
      .all();

    const candidates: RetentionCandidateItem[] = [];
    for (const row of rows) {
      const lastTouchedAt = row.crm_stage_updated_at ?? row.updated_at;
      const evalRes = evaluateTwelveMonthRetentionEligibility(
        {
          businessId: row.id,
          displayName: row.display_name,
          status: row.status,
          hasQualifiedOrHigherHistory: row.has_qualified_or_higher === 1,
          hasPendingScheduledSend: row.has_pending_scheduled === 1,
          lastTouchedAt,
          lostAt: row.lost_at,
          piiScrubbedAt: row.pii_scrubbed_at,
        },
        nowIso,
      );

      if (evalRes.eligible && (evalRes.category === 'lost_12m' || evalRes.category === 'not_qualified_12m')) {
        candidates.push({
          businessId: row.id,
          displayName: row.display_name,
          status: row.status,
          category: evalRes.category,
          cutoffDateUsed: evalRes.cutoffDateUsed ?? lastTouchedAt,
          contactCount: row.contact_count,
          artifactCount: row.artifact_count,
        });
      }
    }

    return {
      generatedAt: nowIso,
      candidates,
      totalBusinesses: candidates.length,
      totalContacts: candidates.reduce((acc, c) => acc + c.contactCount, 0),
      totalArtifacts: candidates.reduce((acc, c) => acc + c.artifactCount, 0),
    };
  }

  listDeletionRequests(): DeletionRequestRecord[] {
    const rows = this.db
      .prepare<[], DeletionRequestRow>(
        'SELECT * FROM deletion_request ORDER BY created_at DESC LIMIT 50',
      )
      .all();
    return rows.map(mapDeletionRow);
  }

  executeRetentionScrub(input: {
    scope: 'single_prospect' | 'retention_12m_sweep';
    businessIds?: readonly string[];
    reason: string;
    artifactsRootDir: string;
    nowIso?: string;
  }): RetentionExecutionResult {
    const now = input.nowIso ?? nowIsoUtc();
    const cleanReason = input.reason.trim();
    if (!cleanReason) {
      throw new Error('Retention/deletion reason is required for auditability.');
    }

    let targetBusinessIds: string[];
    if (input.scope === 'retention_12m_sweep') {
      const preview = this.previewTwelveMonthEligible(now);
      const allowedSet = new Set(preview.candidates.map((c) => c.businessId));
      targetBusinessIds = input.businessIds
        ? input.businessIds.filter((id) => allowedSet.has(id))
        : preview.candidates.map((c) => c.businessId);
    } else {
      targetBusinessIds = [...new Set((input.businessIds ?? []).map((s) => s.trim()).filter(Boolean))];
      if (targetBusinessIds.length === 0) {
        throw new Error('Provide at least one business ID for explicit deletion request.');
      }
    }

    const artifactPathsToUnlink: string[] = [];
    let scrubbedBusinesses = 0;
    let scrubbedContacts = 0;

    const requestId = newUlid();

    const tx = this.db.transaction(() => {
      for (const bizId of targetBusinessIds) {
        const biz = this.db
          .prepare<
            [string],
            { id: string; status: string; pii_scrubbed_at: string | null }
          >('SELECT id, status, pii_scrubbed_at FROM business WHERE id = ?')
          .get(bizId);

        if (!biz || biz.pii_scrubbed_at) {
          continue; // strict idempotency
        }

        // Gather local artifact files prior to nulling paths
        const evFiles = this.db
          .prepare<[string], { artifact_path: string }>(
            'SELECT artifact_path FROM evidence WHERE business_id = ? AND artifact_path IS NOT NULL',
          )
          .all(bizId);
        const mockupFiles = this.db
          .prepare<[string], { artifact_path: string }>(
            'SELECT artifact_path FROM preview_mockup WHERE business_id = ?',
          )
          .all(bizId);
        for (const f of [...evFiles, ...mockupFiles]) {
          if (f.artifact_path) {
            artifactPathsToUnlink.push(f.artifact_path);
          }
        }

        // Cancel active scheduled sends & scrub email PII
        this.db
          .prepare(
            `UPDATE scheduled_send
             SET status = CASE WHEN status IN ('queued', 'sending', 'blocked_manual_review') THEN 'cancelled' ELSE status END,
                 authorized_to_email = '[redacted]',
                 last_error = COALESCE(last_error, 'Cancelled due to prospect data retention deletion.'),
                 updated_at = ?
             WHERE business_id = ?`,
          )
          .run(now, bizId);

        this.db
          .prepare(
            `UPDATE draft
             SET subject = '[redacted]',
                 body = '[redacted]',
                 body_html = '<p>[redacted]</p>',
                 contact_point_id = NULL,
                 updated_at = ?
             WHERE business_id = ?`,
          )
          .run(now, bizId);

        this.db
          .prepare(
            `UPDATE message
             SET to_address = '[redacted]',
                 recipient_domain = '[redacted]'
             WHERE business_id = ?`,
          )
          .run(bizId);

        this.db
          .prepare('UPDATE reply SET notes = NULL, updated_at = ? WHERE business_id = ?')
          .run(now, bizId);

        // Preserve non-PII system activity & scrub personal note bodies
        this.db
          .prepare(
            `UPDATE activity
             SET body = CASE WHEN type IN ('note', 'reply', 'reply_corrected') THEN '[redacted]' ELSE body END
             WHERE business_id = ?`,
          )
          .run(bizId);

        this.db
          .prepare(
            `UPDATE evidence
             SET url = NULL,
                 artifact_path = NULL,
                 value_json = '{"redacted":true}'
             WHERE business_id = ?`,
          )
          .run(bizId);

        this.db
          .prepare('DELETE FROM preview_mockup WHERE business_id = ?')
          .run(bizId);

        this.db
          .prepare(
            `UPDATE website
             SET url = 'https://redacted.invalid',
                 final_url = NULL,
                 domain = 'redacted-' || id,
                 ownership_signals_json = '{}',
                 updated_at = ?
             WHERE business_id = ?`,
          )
          .run(now, bizId);

        // Count & handle contact points safely preserving message/scheduled_send FK constraints
        const cpCntRow = this.db
          .prepare<[string], { cnt: number }>(
            'SELECT COUNT(*) as cnt FROM contact_point WHERE business_id = ?',
          )
          .get(bizId);
        scrubbedContacts += cpCntRow?.cnt ?? 0;

        this.db
          .prepare(
            `DELETE FROM contact_point
             WHERE business_id = ?
               AND NOT EXISTS (SELECT 1 FROM message m WHERE m.contact_point_id = contact_point.id)
               AND NOT EXISTS (SELECT 1 FROM scheduled_send ss WHERE ss.authorized_contact_point_id = contact_point.id)`,
          )
          .run(bizId);

        this.db
          .prepare(
            `UPDATE contact_point
             SET value = '[redacted]',
                 value_norm = 'redacted:' || id,
                 source_evidence_id = NULL,
                 suppressed = 1,
                 updated_at = ?
             WHERE business_id = ?`,
          )
          .run(now, bizId);

        // Scrub raw_record payloads linked exclusively to scrubbed businesses
        this.db
          .prepare(
            `UPDATE raw_record
             SET payload_json = '{"redacted":true}'
             WHERE id IN (
               SELECT bsl.raw_record_id
               FROM business_source_link bsl
               WHERE bsl.business_id = ?
             )
             AND NOT EXISTS (
               SELECT 1
               FROM business_source_link bsl2
               JOIN business b2 ON b2.id = bsl2.business_id
               WHERE bsl2.raw_record_id = raw_record.id
                 AND b2.id <> ?
                 AND b2.pii_scrubbed_at IS NULL
             )`,
          )
          .run(bizId, bizId);

        // Delete FTS entry & scrub personal columns on business (retaining suppression & audit)
        this.db.prepare('DELETE FROM business_fts WHERE business_id = ?').run(bizId);

        this.db
          .prepare(
            `UPDATE business
             SET display_name = ?,
                 name_norm = '',
                 lat = NULL,
                 lon = NULL,
                 geohash7 = NULL,
                 address_json = '{}',
                 city = NULL,
                 state = NULL,
                 primary_phone_e164 = NULL,
                 primary_phone_raw = NULL,
                 registrable_domain = NULL,
                 website_raw = NULL,
                 email_raw = NULL,
                 notes = '[Personal contact data removed per retention policy]',
                 pii_scrubbed_at = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(RETENTION_REDACTED_NAME, now, now, bizId);

        // Append non-PII retention event to activity
        this.db
          .prepare(
            `INSERT INTO activity (id, business_id, actor_type, type, title, body, metadata_json, dedupe_key, created_at)
             VALUES (?, ?, 'system', 'retention_scrubbed', 'Personal contact data deleted per retention policy', ?, ?, ?, ?)`,
          )
          .run(
            newUlid(),
            bizId,
            `Scope: ${input.scope} · Reason: ${cleanReason}`,
            JSON.stringify({ requestId, scope: input.scope }),
            `retention:${requestId}:${bizId}`,
            now,
          );

        scrubbedBusinesses += 1;
      }

      // Safely remove local screenshot/mockup artifacts inside artifactsRootDir ONLY
      let artifactsRemoved = 0;
      const rootResolved = path.resolve(input.artifactsRootDir);
      for (const filePath of artifactPathsToUnlink) {
        try {
          const targetResolved = path.resolve(filePath);
          const rel = path.relative(rootResolved, targetResolved);
          if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(targetResolved)) {
            fs.unlinkSync(targetResolved);
            artifactsRemoved += 1;
          }
        } catch {
          // continue cleanly while DB references remain cleared
        }
      }

      const affectedSummary = {
        businessCount: scrubbedBusinesses,
        contactsScrubbed: scrubbedContacts,
        artifactsRemoved,
      };

      this.db
        .prepare(
          `INSERT INTO deletion_request (id, business_id, scope, reason, affected_records_json, status, executed_at, created_at)
           VALUES (?, ?, ?, ?, ?, 'completed', ?, ?)`,
        )
        .run(
          requestId,
          input.scope === 'single_prospect' ? (targetBusinessIds[0] ?? null) : null,
          input.scope,
          cleanReason,
          JSON.stringify(affectedSummary),
          now,
          now,
        );

      this.auditRepo.record({
        actor: 'human',
        action:
          input.scope === 'single_prospect'
            ? 'retention.deletion_request_completed'
            : 'retention.12m_sweep_completed',
        entity: 'deletion_request',
        entityId: requestId,
        after: {
          scope: input.scope,
          ...affectedSummary,
          suppressionPreserved: true,
        },
      });

      return {
        requestId,
        scope: input.scope,
        scrubbedBusinesses,
        scrubbedContacts,
        artifactsRemoved,
        executedAt: now,
      };
    });

    return tx.immediate();
  }
}
