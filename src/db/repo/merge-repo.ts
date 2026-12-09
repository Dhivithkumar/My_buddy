import type {
  MergeAuditSnapshot,
  MergeCampaignLinkSnapshot,
  MergeSourceLinkSnapshot,
} from '../../core/entity/merge';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { MergeCandidateItem } from '../../shared/types';
import type { SqliteDatabase } from '../client';
import {
  BusinessRepository,
  type BusinessDetailsRecord,
} from './business-repo';

export type { MergeCandidateItem };

interface MergeCandidateRow {
  id: string;
  existing_business_id: string;
  candidate_business_id: string;
  match_method: string;
  similarity_score: number | null;
  distance_meters: number | null;
  status: 'pending' | 'merged' | 'rejected';
  decided_at: string | null;
  created_at: string;
}

export class MergeRepository {
  private readonly businessRepo: BusinessRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.businessRepo = new BusinessRepository(db);
  }

  listCandidates(status: 'pending' | 'merged' | 'rejected' = 'pending'): MergeCandidateItem[] {
    const rows = this.db
      .prepare<[string], MergeCandidateRow>(
        'SELECT * FROM merge_candidate WHERE status = ? ORDER BY created_at DESC LIMIT 100',
      )
      .all(status);

    const items: MergeCandidateItem[] = [];
    for (const row of rows) {
      const existing = this.businessRepo.getBusinessDetails(row.existing_business_id);
      const candidate = this.businessRepo.getBusinessDetails(row.candidate_business_id);
      if (!existing || !candidate) {
        continue;
      }
      items.push({
        id: row.id,
        matchMethod: row.match_method,
        similarityScore: row.similarity_score,
        distanceMeters: row.distance_meters,
        status: row.status,
        createdAt: row.created_at,
        decidedAt: row.decided_at,
        existing,
        candidate,
      });
    }
    return items;
  }

  confirmMerge(input: {
    mergeCandidateId?: string;
    winnerBusinessId: string;
    loserBusinessId: string;
    actor?: string;
  }): MergeAuditSnapshot {
    if (input.winnerBusinessId === input.loserBusinessId) {
      throw new Error('Cannot merge a business into itself');
    }

    const tx = this.db.transaction(() => {
      const now = nowIsoUtc();
      const winner = this.businessRepo.getById(input.winnerBusinessId);
      const loser = this.businessRepo.getById(input.loserBusinessId);

      if (!winner || !loser) {
        throw new Error('One or both businesses selected for merge no longer exist');
      }
      if (winner.mergedIntoId !== null) {
        throw new Error('Target business has already been merged into another record');
      }
      if (loser.mergedIntoId !== null) {
        throw new Error('Candidate business is already merged');
      }

      // Snapshot source links on loser before moving
      const loserSourceLinks = this.db
        .prepare<
          [string],
          {
            business_id: string;
            raw_record_id: string;
            match_method: string;
            match_confidence: number;
            created_at: string;
          }
        >('SELECT * FROM business_source_link WHERE business_id = ?')
        .all(loser.id);

      const movedSourceLinks: MergeSourceLinkSnapshot[] = [];
      for (const link of loserSourceLinks) {
        const existsOnWinner = this.db
          .prepare<[string, string], { raw_record_id: string }>(
            'SELECT raw_record_id FROM business_source_link WHERE business_id = ? AND raw_record_id = ?',
          )
          .get(winner.id, link.raw_record_id);

        if (!existsOnWinner) {
          this.db
            .prepare(
              `INSERT INTO business_source_link (
                business_id, raw_record_id, match_method, match_confidence, created_at
              ) VALUES (?, ?, ?, ?, ?)`,
            )
            .run(
              winner.id,
              link.raw_record_id,
              'manual_merge',
              link.match_confidence,
              link.created_at,
            );
          movedSourceLinks.push({
            businessId: link.business_id,
            rawRecordId: link.raw_record_id,
            matchMethod: link.match_method,
            matchConfidence: link.match_confidence,
            createdAt: link.created_at,
          });
        }
      }

      // Snapshot and link campaign associations onto winner
      const loserCampaignLinks = this.db
        .prepare<
          [string],
          { campaign_id: string; business_id: string; added_at: string; stage: string }
        >('SELECT * FROM campaign_business WHERE business_id = ?')
        .all(loser.id);

      const movedCampaignLinks: MergeCampaignLinkSnapshot[] = [];
      for (const cl of loserCampaignLinks) {
        const existsOnWinner = this.db
          .prepare<[string, string], { campaign_id: string }>(
            'SELECT campaign_id FROM campaign_business WHERE campaign_id = ? AND business_id = ?',
          )
          .get(cl.campaign_id, winner.id);

        if (!existsOnWinner) {
          this.db
            .prepare(
              `INSERT INTO campaign_business (campaign_id, business_id, added_at, stage)
               VALUES (?, ?, ?, ?)`,
            )
            .run(cl.campaign_id, winner.id, cl.added_at, cl.stage);
          movedCampaignLinks.push({
            campaignId: cl.campaign_id,
            businessId: cl.business_id,
            addedAt: cl.added_at,
            stage: cl.stage,
          });
        }
      }

      // Mark loser as merged_into_id = winner.id without deleting it
      this.db
        .prepare('UPDATE business SET merged_into_id = ?, updated_at = ? WHERE id = ?')
        .run(winner.id, now, loser.id);

      // Enrich winner missing fields from loser if needed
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
          loser.primaryPhoneE164,
          loser.primaryPhoneRaw,
          loser.registrableDomain,
          loser.websiteRaw,
          loser.emailRaw,
          now,
          winner.id,
        );

      if (input.mergeCandidateId) {
        this.db
          .prepare(`UPDATE merge_candidate SET status = 'merged', decided_at = ? WHERE id = ?`)
          .run(now, input.mergeCandidateId);
      }

      const snapshot: MergeAuditSnapshot = {
        winnerBusinessId: winner.id,
        loserBusinessId: loser.id,
        mergeCandidateId: input.mergeCandidateId ?? null,
        movedSourceLinks,
        movedCampaignLinks,
        loserPreviousMergedIntoId: loser.mergedIntoId,
      };

      this.db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, entity, entity_id, before_json, after_json)
           VALUES (?, ?, ?, 'merge_business', 'business', ?, ?, ?)`,
        )
        .run(
          newUlid(),
          now,
          input.actor ?? 'user',
          loser.id,
          JSON.stringify({ mergedIntoId: null }),
          JSON.stringify(snapshot),
        );

      return snapshot;
    });

    return tx.immediate();
  }

  rejectCandidate(mergeCandidateId: string, actor = 'user'): void {
    const tx = this.db.transaction(() => {
      const now = nowIsoUtc();
      const info = this.db
        .prepare(`UPDATE merge_candidate SET status = 'rejected', decided_at = ? WHERE id = ?`)
        .run(now, mergeCandidateId);

      if (info.changes === 0) {
        throw new Error(`Merge candidate "${mergeCandidateId}" not found`);
      }

      this.db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, entity, entity_id, before_json, after_json)
           VALUES (?, ?, ?, 'reject_merge_candidate', 'merge_candidate', ?, ?, ?)`,
        )
        .run(
          newUlid(),
          now,
          actor,
          mergeCandidateId,
          JSON.stringify({ status: 'pending' }),
          JSON.stringify({ status: 'rejected' }),
        );
    });

    tx.immediate();
  }

  reverseMerge(loserBusinessId: string, actor = 'user'): void {
    const tx = this.db.transaction(() => {
      const now = nowIsoUtc();
      const loser = this.businessRepo.getById(loserBusinessId);
      if (!loser || !loser.mergedIntoId) {
        throw new Error(`Business "${loserBusinessId}" is not currently merged`);
      }

      const auditRow = this.db
        .prepare<[string], { id: string; after_json: string | null }>(
          `SELECT id, after_json FROM audit_log
           WHERE action = 'merge_business' AND entity = 'business' AND entity_id = ?
           ORDER BY at DESC LIMIT 1`,
        )
        .get(loserBusinessId);

      if (auditRow?.after_json) {
        const snapshot = JSON.parse(auditRow.after_json) as MergeAuditSnapshot;
        for (const movedLink of snapshot.movedSourceLinks) {
          this.db
            .prepare(
              'DELETE FROM business_source_link WHERE business_id = ? AND raw_record_id = ?',
            )
            .run(snapshot.winnerBusinessId, movedLink.rawRecordId);
        }
        for (const movedCamp of snapshot.movedCampaignLinks) {
          this.db
            .prepare('DELETE FROM campaign_business WHERE campaign_id = ? AND business_id = ?')
            .run(movedCamp.campaignId, snapshot.winnerBusinessId);
        }
        if (snapshot.mergeCandidateId) {
          this.db
            .prepare(
              `UPDATE merge_candidate SET status = 'pending', decided_at = NULL WHERE id = ?`,
            )
            .run(snapshot.mergeCandidateId);
        }
      }

      this.db
        .prepare('UPDATE business SET merged_into_id = NULL, updated_at = ? WHERE id = ?')
        .run(now, loserBusinessId);

      this.db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, entity, entity_id, before_json, after_json)
           VALUES (?, ?, ?, 'unmerge_business', 'business', ?, ?, ?)`,
        )
        .run(
          newUlid(),
          now,
          actor,
          loserBusinessId,
          JSON.stringify({ mergedIntoId: loser.mergedIntoId }),
          JSON.stringify({ mergedIntoId: null }),
        );
    });

    tx.immediate();
  }
}
