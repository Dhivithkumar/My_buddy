import fs from 'node:fs';
import path from 'node:path';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { PreviewMockupRecord, PsiResultDto } from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { AuditRepository } from './audit-repo';

interface PsiCacheRow {
  domain: string;
  requested_url: string;
  strategy: 'mobile';
  status: 'success' | 'failed' | 'rate_limited' | 'unavailable';
  performance_score: number | null;
  metrics_json: string;
  audit_snapshot_json: string;
  evidence_id: string | null;
  fetched_at: string;
  expires_at: string;
}

interface PreviewMockupRow {
  id: string;
  business_id: string;
  template_version: string;
  label: string;
  sourced_fields_json: string;
  artifact_path: string;
  reviewed_by_human: number;
  created_at: string;
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class Phase7EvidenceRepository {
  private readonly auditRepo: AuditRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.auditRepo = new AuditRepository(db);
  }

  getCachedPsi(domain: string, nowIso: string = nowIsoUtc()): PsiResultDto | null {
    const row = this.db
      .prepare<[string], PsiCacheRow>('SELECT * FROM psi_cache WHERE LOWER(domain) = LOWER(?)')
      .get(domain);
    if (!row) {
      return null;
    }
    const isExpired = Date.parse(row.expires_at) <= Date.parse(nowIso);
    if (isExpired) {
      return null;
    }
    return {
      domain: row.domain,
      requestedUrl: row.requested_url,
      strategy: row.strategy,
      status: row.status,
      performanceScore: row.performance_score,
      metrics: safeParseJson(row.metrics_json, {}),
      evidenceId: row.evidence_id,
      fetchedAt: row.fetched_at,
      expiresAt: row.expires_at,
      cached: true,
    };
  }

  upsertPsiCache(input: {
    domain: string;
    requestedUrl: string;
    status: 'success' | 'failed' | 'rate_limited' | 'unavailable';
    performanceScore: number | null;
    metrics: Record<string, number | null>;
    auditSnapshot: Record<string, unknown>;
    evidenceId: string | null;
    fetchedAt: string;
    expiresAt: string;
  }): PsiResultDto {
    const normDomain = input.domain.trim().toLowerCase();
    this.db
      .prepare(
        `INSERT INTO psi_cache (
          domain, requested_url, strategy, status, performance_score,
          metrics_json, audit_snapshot_json, evidence_id, fetched_at, expires_at
        ) VALUES (?, ?, 'mobile', ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(domain) DO UPDATE SET
          requested_url = excluded.requested_url,
          status = excluded.status,
          performance_score = excluded.performance_score,
          metrics_json = excluded.metrics_json,
          audit_snapshot_json = excluded.audit_snapshot_json,
          evidence_id = COALESCE(excluded.evidence_id, psi_cache.evidence_id),
          fetched_at = excluded.fetched_at,
          expires_at = excluded.expires_at`,
      )
      .run(
        normDomain,
        input.requestedUrl,
        input.status,
        input.performanceScore,
        JSON.stringify(input.metrics),
        JSON.stringify(input.auditSnapshot),
        input.evidenceId,
        input.fetchedAt,
        input.expiresAt,
      );

    return {
      domain: normDomain,
      requestedUrl: input.requestedUrl,
      strategy: 'mobile',
      status: input.status,
      performanceScore: input.performanceScore,
      metrics: input.metrics,
      evidenceId: input.evidenceId,
      fetchedAt: input.fetchedAt,
      expiresAt: input.expiresAt,
      cached: false,
    };
  }

  getLatestPsiForBusiness(businessId: string): PsiResultDto | null {
    const row = this.db
      .prepare<[string], { domain: string }>(
        `SELECT domain FROM website
         WHERE business_id = ?
         ORDER BY CASE WHEN classification = 'CONFIRMED_OFFICIAL_WEBSITE' THEN 0 ELSE 1 END,
                  updated_at DESC
         LIMIT 1`,
      )
      .get(businessId);
    if (!row) {
      return null;
    }
    const cacheRow = this.db
      .prepare<[string], PsiCacheRow>('SELECT * FROM psi_cache WHERE LOWER(domain) = LOWER(?)')
      .get(row.domain);
    if (!cacheRow) {
      return null;
    }
    return {
      domain: cacheRow.domain,
      requestedUrl: cacheRow.requested_url,
      strategy: cacheRow.strategy,
      status: cacheRow.status,
      performanceScore: cacheRow.performance_score,
      metrics: safeParseJson(cacheRow.metrics_json, {}),
      evidenceId: cacheRow.evidence_id,
      fetchedAt: cacheRow.fetched_at,
      expiresAt: cacheRow.expires_at,
      cached: true,
    };
  }

  savePreviewMockup(input: {
    businessId: string;
    templateVersion: string;
    label: string;
    sourcedFields: Record<string, string | null>;
    artifactPath: string;
  }): PreviewMockupRecord {
    const id = newUlid();
    const now = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO preview_mockup (
          id, business_id, template_version, label, sourced_fields_json,
          artifact_path, reviewed_by_human, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        id,
        input.businessId,
        input.templateVersion,
        input.label,
        JSON.stringify(input.sourcedFields),
        input.artifactPath,
        now,
      );
    return this.listMockupsForBusiness(input.businessId).find((m) => m.id === id)!;
  }

  listMockupsForBusiness(businessId: string): PreviewMockupRecord[] {
    const rows = this.db
      .prepare<[string], PreviewMockupRow>(
        'SELECT * FROM preview_mockup WHERE business_id = ? ORDER BY created_at DESC',
      )
      .all(businessId);
    return rows.map((r) => ({
      id: r.id,
      businessId: r.business_id,
      templateVersion: r.template_version,
      label: r.label,
      sourcedFields: safeParseJson(r.sourced_fields_json, {}),
      artifactPath: r.artifact_path,
      reviewedByHuman: r.reviewed_by_human === 1,
      createdAt: r.created_at,
    }));
  }

  getMockupById(mockupId: string): PreviewMockupRecord | null {
    const row = this.db
      .prepare<[string], PreviewMockupRow>('SELECT * FROM preview_mockup WHERE id = ?')
      .get(mockupId);
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      businessId: row.business_id,
      templateVersion: row.template_version,
      label: row.label,
      sourcedFields: safeParseJson(row.sourced_fields_json, {}),
      artifactPath: row.artifact_path,
      reviewedByHuman: row.reviewed_by_human === 1,
      createdAt: row.created_at,
    };
  }

  markMockupReviewed(mockupId: string): PreviewMockupRecord {
    this.db
      .prepare('UPDATE preview_mockup SET reviewed_by_human = 1 WHERE id = ?')
      .run(mockupId);
    const row = this.db
      .prepare<[string], PreviewMockupRow>('SELECT * FROM preview_mockup WHERE id = ?')
      .get(mockupId);
    if (!row) {
      throw new Error(`Preview mockup not found: ${mockupId}`);
    }
    return {
      id: row.id,
      businessId: row.business_id,
      templateVersion: row.template_version,
      label: row.label,
      sourcedFields: safeParseJson(row.sourced_fields_json, {}),
      artifactPath: row.artifact_path,
      reviewedByHuman: row.reviewed_by_human === 1,
      createdAt: row.created_at,
    };
  }

  /**
   * Decision 6: Safely delete local screenshot artifact file first; ONLY upon successful
   * filesystem deletion set `artifact_path = NULL` while preserving original observation
   * metadata (URL, timestamp, MIME type, size, hash) and recording `screenshot_deleted` in audit_log.
   */
  deleteScreenshotArtifact(input: {
    evidenceId: string;
    allowedArtifactsRoot: string;
    unlinkFile?: (targetPath: string) => void;
  }): { deleted: boolean; evidenceId: string } {
    const row = this.db
      .prepare<
        [string],
        {
          id: string;
          business_id: string;
          kind: string;
          url: string | null;
          observed_at: string;
          value_json: string;
          artifact_path: string | null;
        }
      >('SELECT id, business_id, kind, url, observed_at, value_json, artifact_path FROM evidence WHERE id = ?')
      .get(input.evidenceId);

    if (!row) {
      throw new Error(`Evidence record not found: ${input.evidenceId}`);
    }
    if (row.kind !== 'screenshot') {
      throw new Error('Only screenshot evidence artifacts can be deleted through this action.');
    }
    if (!row.artifact_path) {
      return { deleted: true, evidenceId: row.id };
    }

    const rootResolved = path.resolve(input.allowedArtifactsRoot);
    const targetResolved = path.resolve(row.artifact_path);
    const relative = path.relative(rootResolved, targetResolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('Refused to delete artifact outside managed application directory.');
    }

    const unlinkFn = input.unlinkFile ?? ((p: string) => {
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
      }
    });

    // If file deletion throws, we abort cleanly BEFORE mutating `artifact_path`
    unlinkFn(targetResolved);

    const tx = this.db.transaction(() => {
      this.db
        .prepare('UPDATE evidence SET artifact_path = NULL WHERE id = ?')
        .run(row.id);

      this.auditRepo.record({
        actor: 'human',
        action: 'screenshot_deleted',
        entity: 'evidence',
        entityId: row.id,
        before: {
          artifactPath: row.artifact_path,
          url: row.url,
          observedAt: row.observed_at,
        },
        after: {
          artifactPath: null,
          preservedObservationMetadata: safeParseJson(row.value_json, {}),
        },
      });
    });

    tx();
    return { deleted: true, evidenceId: row.id };
  }
}

