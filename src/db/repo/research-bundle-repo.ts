import { collectWebsiteCandidates } from '../../core/webintel/candidates';
import { resolveBusinessOverallWebsiteClass } from '../../core/webintel/classifier';
import { isFactOlderThan30Days } from '../../core/evidence/fact-rules';
import { NO_WEBSITE_DISPLAY_TEXT, type WebsiteClassification } from '../../core/webintel/types';
import { nowIsoUtc } from '../../core/ids';
import type {
  BusinessResearchBundle,
  BusinessResearchSummaryItem,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { BusinessRepository } from './business-repo';
import { ContactPointRepository } from './contact-repo';
import { EvidenceRepository } from './evidence-repo';
import { FactRepository } from './fact-repo';
import { WebsiteRepository } from './website-repo';

export function formatWebsiteDisplayStatusText(classification: WebsiteClassification): string {
  switch (classification) {
    case 'CONFIRMED_OFFICIAL_WEBSITE':
      return 'Confirmed official website';
    case 'WEBSITE_FOUND_BUT_UNVERIFIED':
      return 'Website found, ownership unverified';
    case 'WEBSITE_INACCESSIBLE':
      return 'Website inaccessible across >= 2 attempts (>= 6h apart)';
    case 'WEBSITE_POSSIBLY_OUTDATED':
      return 'Confirmed official website — possibly outdated';
    case 'NO_WEBSITE_FOUND':
      return NO_WEBSITE_DISPLAY_TEXT;
    case 'INSUFFICIENT_EVIDENCE':
      return 'Insufficient evidence';
  }
}

export class ResearchBundleRepository {
  private readonly businessRepo: BusinessRepository;
  private readonly websiteRepo: WebsiteRepository;
  private readonly contactRepo: ContactPointRepository;
  private readonly evidenceRepo: EvidenceRepository;
  private readonly factRepo: FactRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.businessRepo = new BusinessRepository(db);
    this.websiteRepo = new WebsiteRepository(db);
    this.contactRepo = new ContactPointRepository(db);
    this.evidenceRepo = new EvidenceRepository(db);
    this.factRepo = new FactRepository(db);
  }

  getBusinessResearchBundle(
    businessId: string,
    denylist: ReadonlySet<string>,
    nowIso = nowIsoUtc(),
  ): BusinessResearchBundle | null {
    const details = this.businessRepo.getBusinessDetails(businessId);
    if (!details) {
      return null;
    }

    const websites = this.websiteRepo.listByBusiness(businessId);
    const contacts = this.contactRepo.listByBusiness(businessId);
    const evidence = this.evidenceRepo.listByBusiness(businessId);
    const facts = this.factRepo.listByBusiness(businessId);

    const candidateInfo = collectWebsiteCandidates({
      businessWebsiteRaw: details.business.websiteRaw,
      businessEmailRaw: details.business.emailRaw,
      rawRecords: details.sources.map((s) => ({
        sourceCode: s.sourceCode,
        payloadJson: s.payloadJson,
      })),
      denylist,
    });

    const activeFacts = facts.filter((f) => f.status === 'observed' || f.status === 'verified');
    const hasHumanOfficial = websites.some((w) => w.sourceOrigin === 'human_entered');
    const hasHumanNoWebsite = activeFacts.some(
      (f) =>
        f.key === 'no_website_found_in_checked_sources' &&
        f.confirmedBy === 'human' &&
        f.valueJson === 'true',
    );
    const hasLinkedOfficialFromSocial = websites.some(
      (w) => w.sourceOrigin === 'social_link',
    );

    const overallClassification = resolveBusinessOverallWebsiteClass({
      hasNonDenylistedDiscoveryWebsiteTag: candidateInfo.hasNonDenylistedOsmTag,
      hasLinkedOfficialSiteFromSocial: hasLinkedOfficialFromSocial,
      hasHumanOverrideOfficialUrl: hasHumanOfficial,
      hasHumanMarkedNoWebsite: hasHumanNoWebsite,
      checkedWebsites: websites.map((w) => ({
        classification: w.classification,
        ownershipScore: w.ownershipScore,
      })),
    });

    const conflictKeys = [...new Set(activeFacts.filter((f) => f.hasConflict).map((f) => f.key))];
    const staleFactCount = activeFacts.filter((f) => isFactOlderThan30Days(f.createdAt, nowIso)).length;

    return {
      businessId,
      overallClassification,
      displayStatusText: formatWebsiteDisplayStatusText(overallClassification),
      websites,
      contacts,
      evidence,
      facts,
      conflictKeys,
      staleFactCount,
    };
  }

  listSummariesForBusinesses(
    businessIds: readonly string[],
    denylist: ReadonlySet<string>,
  ): BusinessResearchSummaryItem[] {
    if (businessIds.length === 0) return [];

    const websites = this.websiteRepo.listByBusinessIds(businessIds);
    const contacts = this.contactRepo.listByBusinessIds(businessIds);
    const activeFacts = this.factRepo.listActiveByBusinessIds(businessIds);

    const websitesByBiz = new Map<string, typeof websites>();
    for (const w of websites) {
      const arr = websitesByBiz.get(w.businessId) ?? [];
      arr.push(w);
      websitesByBiz.set(w.businessId, arr);
    }

    const contactsByBiz = new Map<string, typeof contacts>();
    for (const c of contacts) {
      const arr = contactsByBiz.get(c.businessId) ?? [];
      arr.push(c);
      contactsByBiz.set(c.businessId, arr);
    }

    const factsByBiz = new Map<string, typeof activeFacts>();
    for (const f of activeFacts) {
      const arr = factsByBiz.get(f.businessId) ?? [];
      arr.push(f);
      factsByBiz.set(f.businessId, arr);
    }

    return businessIds.map((businessId) => {
      const biz = this.businessRepo.getById(businessId);
      const bizWebsites = websitesByBiz.get(businessId) ?? [];
      const bizContacts = contactsByBiz.get(businessId) ?? [];
      const bizFacts = factsByBiz.get(businessId) ?? [];

      const hasHumanNoWebsite = bizFacts.some(
        (f) =>
          f.key === 'no_website_found_in_checked_sources' &&
          f.confirmedBy === 'human' &&
          f.valueJson === 'true',
      );
      const hasHumanOfficial = bizWebsites.some((w) => w.sourceOrigin === 'human_entered');
      const hasNonDenylistedTag = Boolean(biz?.registrableDomain && !denylist.has(biz.registrableDomain));

      const classification =
        bizWebsites.length === 0 && bizFacts.length === 0
          ? 'INSUFFICIENT_EVIDENCE'
          : resolveBusinessOverallWebsiteClass({
              hasNonDenylistedDiscoveryWebsiteTag: hasNonDenylistedTag,
              hasLinkedOfficialSiteFromSocial: bizWebsites.some((w) => w.sourceOrigin === 'social_link'),
              hasHumanOverrideOfficialUrl: hasHumanOfficial,
              hasHumanMarkedNoWebsite: hasHumanNoWebsite,
              checkedWebsites: bizWebsites.map((w) => ({
                classification: w.classification,
                ownershipScore: w.ownershipScore,
              })),
            });

      const bestSite = bizWebsites[0] ?? null;
      const verifiedEmail =
        bizContacts.find(
          (c) =>
            c.type === 'email' &&
            (c.verificationLevel === 'published_on_official_site' ||
              c.verificationLevel === 'human_confirmed'),
        )?.valueNorm ?? null;
      const bestPhone =
        bizContacts.find((c) => c.type === 'phone' && c.verificationLevel !== 'invalid')?.valueNorm ??
        biz?.primaryPhoneE164 ??
        null;

      return {
        businessId,
        classification,
        websiteUrl: bestSite?.finalUrl ?? bestSite?.url ?? biz?.websiteRaw ?? null,
        verifiedEmail,
        bestPhone,
        hasConflicts: bizFacts.some((f) => f.hasConflict),
      };
    });
  }

  listCampaignBusinessIdsForResearch(
    campaignId: string,
    limit: number,
    recheckStaleOnly: boolean,
    nowIso = nowIsoUtc(),
  ): string[] {
    if (recheckStaleOnly) {
      const staleCutoff = new Date(Date.parse(nowIso) - 30 * 24 * 60 * 60 * 1000).toISOString();
      const rows = this.db
        .prepare<[string, string, string, number], { business_id: string }>(
          `SELECT cb.business_id
           FROM campaign_business cb
           JOIN business b ON b.id = cb.business_id
           WHERE cb.campaign_id = ?
             AND b.merged_into_id IS NULL
             AND (
               EXISTS (
                 SELECT 1 FROM website w
                 WHERE w.business_id = b.id AND w.next_recheck_at IS NOT NULL AND w.next_recheck_at <= ?
               )
               OR EXISTS (
                 SELECT 1 FROM fact f
                 WHERE f.business_id = b.id AND f.status IN ('observed', 'verified') AND f.created_at < ?
               )
             )
           ORDER BY cb.added_at ASC
           LIMIT ?`,
        )
        .all(campaignId, nowIso, staleCutoff, limit);
      return rows.map((r) => r.business_id);
    }

    const rows = this.db
      .prepare<[string, number], { business_id: string }>(
        `SELECT cb.business_id
         FROM campaign_business cb
         JOIN business b ON b.id = cb.business_id
         WHERE cb.campaign_id = ? AND b.merged_into_id IS NULL
         ORDER BY cb.added_at ASC
         LIMIT ?`,
      )
      .all(campaignId, limit);
    return rows.map((r) => r.business_id);
  }

  updateCampaignBusinessStage(
    campaignId: string,
    businessId: string,
    stage: 'discovered' | 'researching' | 'researched',
  ): void {
    this.db
      .prepare(
        `UPDATE campaign_business SET stage = ? WHERE campaign_id = ? AND business_id = ?`,
      )
      .run(stage, campaignId, businessId);
  }
}
