import { getLocalDayBoundsIso, nowIsoUtc } from '../../core/ids';
import type { HomeSummaryDto } from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { QuotaRepository } from './quota-repo';
import { SettingRepository } from './setting-repo';

/**
 * Aggregates real SQLite operational counters for the Home action center.
 */
export class HomeRepository {
  private readonly quotaRepo: QuotaRepository;
  private readonly settingRepo: SettingRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.quotaRepo = new QuotaRepository(db);
    this.settingRepo = new SettingRepository(db);
  }

  getSummary(): HomeSummaryDto {
    const nowIso = nowIsoUtc();
    const { startIso, endIso } = getLocalDayBoundsIso();

    const totalRow = this.db
      .prepare<[], { cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM business WHERE merged_into_id IS NULL',
      )
      .get();

    const newTodayRow = this.db
      .prepare<[string], { cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM business WHERE merged_into_id IS NULL AND created_at >= ?',
      )
      .get(startIso);

    const qualifiedRow = this.db
      .prepare<[], { cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM business
         WHERE merged_into_id IS NULL
           AND status IN ('Qualified', 'Drafted', 'Sent', 'Replied', 'Meeting', 'Won')`,
      )
      .get();

    const highPriorityRow = this.db
      .prepare<[], { cnt: number }>(
        `SELECT COUNT(DISTINCT s.business_id) AS cnt
         FROM score s
         JOIN business b ON b.id = s.business_id
         WHERE b.merged_into_id IS NULL AND s.is_current = 1 AND s.displayed_total >= 65`,
      )
      .get();

    const verifiedEmailRow = this.db
      .prepare<[], { cnt: number }>(
        `SELECT COUNT(DISTINCT c.business_id) AS cnt
         FROM contact_point c
         JOIN business b ON b.id = c.business_id
         WHERE b.merged_into_id IS NULL
           AND c.suppressed = 0
           AND c.type = 'email'
           AND c.verification_level IN ('human_confirmed', 'published_on_official_site')`,
      )
      .get();

    const sentRow = this.db
      .prepare<[], { cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM message WHERE direction = 'out'`,
      )
      .get();

    const replyRow = this.db
      .prepare<[], { cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM reply WHERE status = 'active'`,
      )
      .get();

    const followUpRow = this.db
      .prepare<[string], { cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM reminder WHERE status = 'pending' AND due_at <= ?`,
      )
      .get(endIso);

    const pendingDraftRow = this.db
      .prepare<[], { cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM draft
         WHERE channel = 'email' AND status IN ('DRAFT', 'AWAITING_APPROVAL')`,
      )
      .get();

    const mergeReviewRow = this.db
      .prepare<[], { cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM merge_candidate WHERE status = 'pending'`,
      )
      .get();

    const activeJobs = this.db
      .prepare<[], { type: string; status: string }>(
        `SELECT type, status FROM jobs WHERE status IN ('queued', 'running') ORDER BY updated_at DESC`,
      )
      .all();

    const latestCampaign = this.db
      .prepare<
        [],
        {
          id: string;
          name: string;
          status: string;
          config_json: string;
          updated_at: string;
        }
      >('SELECT id, name, status, config_json, updated_at FROM campaign ORDER BY updated_at DESC LIMIT 1')
      .get();

    let latestSearch: HomeSummaryDto['latestSearch'] = null;
    if (latestCampaign) {
      let targetCount = 50;
      try {
        const cfg = JSON.parse(latestCampaign.config_json) as { targetCount?: number };
        if (typeof cfg.targetCount === 'number' && Number.isFinite(cfg.targetCount)) {
          targetCount = cfg.targetCount;
        }
      } catch {
        targetCount = 50;
      }

      const runRow = this.db
        .prepare<[string], { state: string; counters_json: string }>(
          'SELECT state, counters_json FROM discovery_run WHERE campaign_id = ? ORDER BY updated_at DESC LIMIT 1',
        )
        .get(latestCampaign.id);

      let createdCount = 0;
      if (runRow) {
        try {
          const counters = JSON.parse(runRow.counters_json) as { created?: number };
          if (typeof counters.created === 'number') {
            createdCount = counters.created;
          }
        } catch {
          createdCount = 0;
        }
      } else {
        const countLinked = this.db
          .prepare<[string], { cnt: number }>(
            'SELECT COUNT(*) AS cnt FROM campaign_business WHERE campaign_id = ?',
          )
          .get(latestCampaign.id);
        createdCount = countLinked?.cnt ?? 0;
      }

      latestSearch = {
        campaignId: latestCampaign.id,
        name: latestCampaign.name,
        status: latestCampaign.status,
        runState: runRow?.state ?? null,
        targetCount,
        createdCount,
        updatedAt: latestCampaign.updated_at,
      };
    }

    const activeServiceRow = this.db
      .prepare<[], { cnt: number }>('SELECT COUNT(*) AS cnt FROM service WHERE active = 1')
      .get();

    const profile = this.settingRepo.getProfile();
    const governor = this.quotaRepo.getGovernorSettings();
    const gmailMeta = this.settingRepo.getGmailMeta();

    const activeJobSummary =
      activeJobs.length > 0
        ? activeJobs.some((j) => j.type.includes('discovery'))
          ? 'Finding businesses in background'
          : activeJobs.some((j) => j.type.includes('research'))
            ? 'Checking websites and contacts'
            : activeJobs.some((j) => j.type.includes('opportunity') || j.type.includes('scoring'))
              ? 'Scoring leads and matching services'
              : `${activeJobs.length} background task(s) running`
        : null;

    return {
      totalBusinesses: totalRow?.cnt ?? 0,
      newTodayCount: newTodayRow?.cnt ?? 0,
      qualifiedCount: qualifiedRow?.cnt ?? 0,
      highPriorityCount: highPriorityRow?.cnt ?? 0,
      verifiedEmailCount: verifiedEmailRow?.cnt ?? 0,
      emailsSentCount: sentRow?.cnt ?? 0,
      repliesReceivedCount: replyRow?.cnt ?? 0,
      followUpsDueCount: followUpRow?.cnt ?? 0,
      pendingDraftsCount: pendingDraftRow?.cnt ?? 0,
      pendingMergeReviewsCount: mergeReviewRow?.cnt ?? 0,
      activeJobsCount: activeJobs.length,
      activeJobSummary,
      latestSearch,
      onboarding: {
        hasProfile: Boolean(
          profile?.yourName.trim() && profile?.businessName.trim() && profile?.physicalAddress.trim(),
        ),
        hasGovernorEmail: Boolean(governor.nominatimContactEmail.trim()),
        activeServiceCount: activeServiceRow?.cnt ?? 0,
        hasGmailConnected: gmailMeta.connected,
      },
      generatedAt: nowIso,
    };
  }
}
