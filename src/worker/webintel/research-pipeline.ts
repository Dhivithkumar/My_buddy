import type { Dispatcher } from 'undici';
import type {
  SnippetEmailExtractionInput,
  WebsiteDisambiguationInput,
} from '../../core/ai/prompts';
import {
  SnippetEmailExtractionSchema,
  WebsiteDisambiguationResultSchema,
  type SnippetEmailExtractionResult,
  type WebsiteDisambiguationResult,
} from '../../core/ai/schemas';
import {
  extractContactsFromHtmlSignals,
  extractContactsFromRawBusiness,
  isOfficialWebsiteClass,
} from '../../core/contacts/extract';
import { normalizeEmailAddresses } from '../../core/contacts/normalize';
import { nowIsoUtc } from '../../core/ids';
import { buildCandidateDomainProbes } from '../../core/webintel/candidate-probe';
import { collectWebsiteCandidates } from '../../core/webintel/candidates';
import {
  classifyWebsiteCandidate,
  resolveBusinessOverallWebsiteClass,
} from '../../core/webintel/classifier';
import { computeOwnershipScore } from '../../core/webintel/ownership-scorer';
import {
  COLLECTOR_VERSION,
  NO_WEBSITE_DISPLAY_TEXT,
  SIX_HOURS_MS,
  SOURCE_RANK,
  type HttpFailureCategory,
  type WebsiteCandidate,
  type WebsiteClassification,
} from '../../core/webintel/types';
import { normalizeWebsiteUrl } from '../../core/webintel/url';
import type { SqliteDatabase } from '../../db/client';
import { BusinessRepository } from '../../db/repo/business-repo';
import { ContactPointRepository } from '../../db/repo/contact-repo';
import { CtCacheRepository } from '../../db/repo/ct-cache-repo';
import { EvidenceRepository } from '../../db/repo/evidence-repo';
import { FactRepository } from '../../db/repo/fact-repo';
import { WebsiteRepository } from '../../db/repo/website-repo';
import type { GlobalRateGovernor } from '../governor';
import { verifyAndPersistContacts } from './contact-verifier';
import { lookupCrtShCandidates } from './crt-sh';
import { defaultDnsAndTlsAdapter, type DnsAndTlsAdapter } from './dns-tls';
import { fetchWebsiteSafely } from './http-fetcher';
import { searchBusinessWebPresence } from './web-search';

export interface ResearchPipelineOptions {
  denylist: ReadonlySet<string>;
  governor?: GlobalRateGovernor;
  dnsTlsAdapter?: DnsAndTlsAdapter;
  sharedDispatcher?: Dispatcher;
  signal?: AbortSignal;
  enableCandidateProbe?: boolean;
  enableCtLookup?: boolean;
  enableWebSearch?: boolean;
  webSearchFetchImpl?: typeof fetch;
  aiDisambiguateWebsite?: (
    input: WebsiteDisambiguationInput,
  ) => Promise<WebsiteDisambiguationResult | null>;
  aiExtractSnippetEmails?: (
    input: SnippetEmailExtractionInput,
  ) => Promise<SnippetEmailExtractionResult | null>;
  manualCandidateUrl?: string;
  nowIso?: string;
}

export interface ResearchBusinessResult {
  businessId: string;
  overallClassification: WebsiteClassification;
  websitesChecked: number;
  contactsPersisted: number;
}

/**
 * Executes complete Phase 3 evidence-based website intelligence and contact discovery
 * for a single business entity:
 * 1) Candidate collection + optional crt.sh / domain probe
 * 2) Safe HTTP/DNS/TLS/robots/Cheerio inspection
 * 3) Ownership scoring + 6-state classification + 2-attempt >=6h inaccessible rule
 * 4) Append-only evidence + immutable fact supersession + deduplicated contact verification
 */
export async function researchBusinessWebPresence(
  db: SqliteDatabase,
  businessId: string,
  options: ResearchPipelineOptions,
): Promise<ResearchBusinessResult> {
  const businessRepo = new BusinessRepository(db);
  const details = businessRepo.getBusinessDetails(businessId);
  if (!details) {
    throw new Error(`Business ${businessId} not found`);
  }

  const evidenceRepo = new EvidenceRepository(db);
  const websiteRepo = new WebsiteRepository(db);
  const contactRepo = new ContactPointRepository(db);
  const factRepo = new FactRepository(db);
  const ctCacheRepo = new CtCacheRepository(db);
  const dnsAdapter = options.dnsTlsAdapter ?? defaultDnsAndTlsAdapter;
  const nowIso = options.nowIso ?? nowIsoUtc();

  const candidateCollection = collectWebsiteCandidates({
    businessWebsiteRaw: details.business.websiteRaw,
    businessEmailRaw: details.business.emailRaw,
    humanEnteredUrls: options.manualCandidateUrl ? [options.manualCandidateUrl] : [],
    rawRecords: details.sources.map((s) => ({
      sourceCode: s.sourceCode,
      payloadJson: s.payloadJson,
    })),
    denylist: options.denylist,
  });

  // Store immutable raw tag snapshot evidence & extract raw contacts
  const rawEvidence = evidenceRepo.append({
    businessId,
    kind: 'osm_tag',
    observedAt: nowIso,
    value: {
      sourceCount: details.sources.length,
      candidateCount: candidateCollection.candidates.length,
      denylistedSocialOrDirectoryUrls: candidateCollection.denylistedSocialOrDirectoryUrls,
      osmEmailDomains: candidateCollection.osmEmailDomains,
    },
    collectorVersion: COLLECTOR_VERSION,
  });

  const rawContacts = extractContactsFromRawBusiness({
    primaryPhoneRaw: details.business.primaryPhoneRaw,
    primaryPhoneE164: details.business.primaryPhoneE164,
    emailRaw: details.business.emailRaw,
    countryCode: details.business.countryCode,
    denylistedSocialUrls: candidateCollection.denylistedSocialOrDirectoryUrls,
    rawPayloads: details.sources.map((s) => ({ payloadJson: s.payloadJson })),
  });

  let contactsPersisted = 0;
  if (rawContacts.length > 0) {
    const savedRawContacts = await verifyAndPersistContacts({
      businessId,
      candidates: rawContacts,
      siteEvidenceId: null,
      rawEvidenceId: rawEvidence.id,
      dnsAdapter,
      contactRepo,
      evidenceRepo,
      observedAt: nowIso,
    });
    contactsPersisted += savedRawContacts.length;
  }

  const allCandidates = new Map<string, WebsiteCandidate>();
  const strongCandidateDomains = new Set<string>();
  const websiteFailureDetails = new Map<
    string,
    { httpStatus: number | null; failureCategory: HttpFailureCategory | null }
  >();
  for (const c of candidateCollection.candidates) {
    allCandidates.set(c.domain, c);
  }

  // Optional CT Lookup via crt.sh (opt-in, governor rate-limited & SQLite cached)
  if (options.enableCtLookup && options.governor && allCandidates.size === 0) {
    const ctResult = await lookupCrtShCandidates({
      businessDisplayName: details.business.displayName,
      denylist: options.denylist,
      governor: options.governor,
      ctCacheRepo,
      signal: options.signal,
    });

    evidenceRepo.append({
      businessId,
      kind: 'ct_lookup',
      observedAt: nowIso,
      value: {
        queryTerm: ctResult.queryTerm,
        fromCache: ctResult.fromCache,
        domains: ctResult.domains,
        error: ctResult.error,
      },
      collectorVersion: COLLECTOR_VERSION,
    });

    for (const domain of ctResult.domains) {
      strongCandidateDomains.add(domain);
      if (!allCandidates.has(domain)) {
        allCandidates.set(domain, {
          url: `https://${domain}`,
          domain,
          sourceOrigin: 'ct_log',
          sourceDetail: `Certificate Transparency log (${ctResult.queryTerm})`,
          osmEmailDomains: candidateCollection.osmEmailDomains,
        });
      }
    }
  }

  // Optional polite web search discovery (finds different-named websites & snippet emails)
  const canRunWebSearch =
    Boolean(options.enableWebSearch) &&
    (Boolean(options.webSearchFetchImpl) || process.env.VITEST !== 'true');
  if (canRunWebSearch && allCandidates.size === 0) {
    const searchRes = await searchBusinessWebPresence({
      businessName: details.business.displayName,
      city: details.business.city,
      country: details.business.countryCode,
      primaryPhoneE164: details.business.primaryPhoneE164,
      denylist: options.denylist,
      governor: options.governor,
      fetchImpl: options.webSearchFetchImpl,
      signal: options.signal,
    });

    const searchEvidence = evidenceRepo.append({
      businessId,
      kind: 'http_check',
      url: 'https://html.duckduckgo.com/html/',
      observedAt: nowIso,
      value: {
        purpose: 'web_search',
        query: searchRes.query,
        candidateCount: searchRes.candidateUrls.length,
        emailCount: searchRes.emails.length,
        blockedByBotCheck: searchRes.blockedByBotCheck,
        error: searchRes.error,
      },
      collectorVersion: COLLECTOR_VERSION,
    });

    const mergedSnippetEmails = [...searchRes.emails];
    if (options.aiExtractSnippetEmails && searchRes.results.length > 0) {
      const snippets = searchRes.results
        .filter((r) => r.snippet.trim().length > 0)
        .map((r) => ({ url: r.url, text: r.snippet }));
      if (snippets.length > 0) {
        try {
          const aiEmailRaw = await options.aiExtractSnippetEmails({
            businessName: details.business.displayName,
            snippets,
          });
          const aiEmailParsed = aiEmailRaw
            ? SnippetEmailExtractionSchema.safeParse(aiEmailRaw)
            : null;
          if (aiEmailParsed?.success) {
            const seenNorms = new Set(mergedSnippetEmails.map((e) => e.emailNorm));
            for (const item of aiEmailParsed.data.emails) {
              const normalizedList = normalizeEmailAddresses(item.email);
              for (const norm of normalizedList) {
                if (norm.emailNorm && norm.domain && !seenNorms.has(norm.emailNorm)) {
                  seenNorms.add(norm.emailNorm);
                  mergedSnippetEmails.push({
                    email: item.email.trim(),
                    emailNorm: norm.emailNorm,
                    domain: norm.domain,
                    sourceUrl: item.source_url ?? 'search_snippet',
                  });
                }
              }
            }
          }
        } catch {
          // Non-fatal: continue with deterministic snippet emails
        }
      }
    }

    const newSnippetEmails = mergedSnippetEmails.filter(
      (e) => !contactRepo.getByUniqueKey(businessId, 'email', e.emailNorm),
    );
    if (newSnippetEmails.length > 0) {
      const savedSnippetContacts = await verifyAndPersistContacts({
        businessId,
        candidates: newSnippetEmails.map((e) => ({
          type: 'email' as const,
          value: e.email,
          valueNorm: e.emailNorm,
          fromOfficialWebsite: false,
          emailDomain: e.domain,
          sourceUrl: e.sourceUrl || 'search_snippet',
        })),
        siteEvidenceId: null,
        rawEvidenceId: searchEvidence.id,
        dnsAdapter,
        contactRepo,
        evidenceRepo,
        observedAt: nowIso,
      });
      contactsPersisted += savedSnippetContacts.length;
    }

    let aiPromotedUrl: { url: string; domain: string; isHighConfidence: boolean } | null = null;
    if (options.aiDisambiguateWebsite && searchRes.results.length > 0) {
      try {
        const aiDisambigRaw = await options.aiDisambiguateWebsite({
          businessName: details.business.displayName,
          city: details.business.city,
          countryCode: details.business.countryCode,
          category: details.business.categoryCode,
          results: searchRes.results.map((r) => ({
            title: r.title,
            url: r.url,
            snippet: r.snippet,
          })),
        });
        const aiDisambigParsed = aiDisambigRaw
          ? WebsiteDisambiguationResultSchema.safeParse(aiDisambigRaw)
          : null;
        if (
          aiDisambigParsed?.success &&
          aiDisambigParsed.data.official_url &&
          aiDisambigParsed.data.confidence !== 'low'
        ) {
          const normalizedUrl = normalizeWebsiteUrl(
            aiDisambigParsed.data.official_url,
            options.denylist,
          );
          if (normalizedUrl && !normalizedUrl.isDenylisted && normalizedUrl.registrableDomain) {
            aiPromotedUrl = {
              url: normalizedUrl.normalizedUrl,
              domain: normalizedUrl.registrableDomain,
              isHighConfidence: aiDisambigParsed.data.confidence === 'high',
            };
          }
        }
      } catch {
        // Non-fatal: continue with deterministic search candidates
      }
    }

    const prioritizedCandidates = [
      ...searchRes.candidateUrls.filter((c) => c.isStrongCandidate),
      ...searchRes.candidateUrls.filter((c) => !c.isStrongCandidate),
    ].slice(0, 3);

    if (aiPromotedUrl) {
      if (aiPromotedUrl.isHighConfidence) {
        strongCandidateDomains.add(aiPromotedUrl.domain);
      }
      if (!allCandidates.has(aiPromotedUrl.domain)) {
        allCandidates.set(aiPromotedUrl.domain, {
          url: aiPromotedUrl.url,
          domain: aiPromotedUrl.domain,
          sourceOrigin: aiPromotedUrl.isHighConfidence ? 'discovery_raw' : 'candidate_probe',
          sourceDetail: 'Web search (ai_disambiguated)',
          osmEmailDomains: candidateCollection.osmEmailDomains,
        });
      }
    }

    for (const candidate of prioritizedCandidates) {
      if (candidate.isStrongCandidate) {
        strongCandidateDomains.add(candidate.domain);
      }
      if (!allCandidates.has(candidate.domain)) {
        allCandidates.set(candidate.domain, {
          url: candidate.url,
          domain: candidate.domain,
          sourceOrigin: candidate.isStrongCandidate ? 'discovery_raw' : 'candidate_probe',
          sourceDetail: `Web search (${candidate.strongMatchReasons.join(', ') || 'organic'})`,
          osmEmailDomains: candidateCollection.osmEmailDomains,
        });
      }
    }
  }

  // Optional deterministic domain candidate probe (strictly bounded, DNS pre-checked)
  if (options.enableCandidateProbe && allCandidates.size === 0) {
    const probes = buildCandidateDomainProbes(
      details.business.displayName,
      details.business.countryCode,
      4,
    );
    for (const probe of probes) {
      if (options.denylist.has(probe.domain) || allCandidates.has(probe.domain)) {
        continue;
      }
      const probeDns = await dnsAdapter.inspectDomainDns(probe.domain);
      if (probeDns.hasAddressRecords || probeDns.hasValidMx) {
        allCandidates.set(probe.domain, {
          url: probe.url,
          domain: probe.domain,
          sourceOrigin: 'candidate_probe',
          sourceDetail: 'Opt-in candidate domain probe (DNS positive)',
          osmEmailDomains: candidateCollection.osmEmailDomains,
        });
      }
    }
  }

  const candidateList = [...allCandidates.values()];
  let websitesChecked = 0;

  for (const candidate of candidateList) {
    if (options.signal?.aborted) {
      throw new Error('Website research cancelled');
    }

    const existingWebsite = websiteRepo.getByBusinessAndDomain(businessId, candidate.domain);
    const fetchResult = await fetchWebsiteSafely(candidate.url, {
      denylist: options.denylist,
      governor: options.governor,
      dnsTlsAdapter: dnsAdapter,
      sharedDispatcher: options.sharedDispatcher,
      signal: options.signal,
    });
    websiteFailureDetails.set(candidate.domain, {
      httpStatus: fetchResult.observation.status,
      failureCategory: fetchResult.observation.failureCategory,
    });
    websitesChecked += 1;

    const httpEvidence = evidenceRepo.append({
      businessId,
      kind: 'http_check',
      url: fetchResult.observation.finalUrl ?? candidate.url,
      observedAt: nowIso,
      value: {
        requestedUrl: fetchResult.observation.requestedUrl,
        finalUrl: fetchResult.observation.finalUrl,
        status: fetchResult.observation.status,
        https: fetchResult.observation.https,
        redirects: fetchResult.observation.redirects,
        fetchMs: fetchResult.observation.fetchMs,
        truncatedBody: fetchResult.observation.truncatedBody,
        failureCategory: fetchResult.observation.failureCategory,
        errorMessage: fetchResult.observation.errorMessage,
        tls: fetchResult.observation.tls,
        fetchedSubpages: fetchResult.fetchedSubpages,
        robotsDisallowedPaths: fetchResult.robotsDisallowedPaths,
        redirectedToDenylistedUrl: fetchResult.redirectedToDenylistedUrl,
      },
      collectorVersion: COLLECTOR_VERSION,
    });

    const dnsEvidence = evidenceRepo.append({
      businessId,
      kind: 'dns_mx',
      url: candidate.url,
      observedAt: nowIso,
      value: {
        domain: candidate.domain,
        purpose: 'website_dns_check',
        ...fetchResult.observation.dns,
      },
      collectorVersion: COLLECTOR_VERSION,
    });

    let htmlEvidenceId: string | null = null;
    if (fetchResult.signals) {
      const htmlEvidence = evidenceRepo.append({
        businessId,
        kind: 'html_signal',
        url: fetchResult.observation.finalUrl ?? candidate.url,
        observedAt: nowIso,
        value: { ...fetchResult.signals },
        collectorVersion: COLLECTOR_VERSION,
      });
      htmlEvidenceId = htmlEvidence.id;
    }

    let detectorEvidenceId: string | null = null;
    if (fetchResult.detectors) {
      const detectorEvidence = evidenceRepo.append({
        businessId,
        kind: 'detector',
        url: fetchResult.observation.finalUrl ?? candidate.url,
        observedAt: nowIso,
        value: { detectors: fetchResult.detectors },
        collectorVersion: COLLECTOR_VERSION,
      });
      detectorEvidenceId = detectorEvidence.id;
    }

    const redirectedDenylist = fetchResult.redirectedToDenylistedUrl !== null;
    const isDenylisted = options.denylist.has(candidate.domain) || redirectedDenylist;

    if (fetchResult.redirectedToDenylistedUrl) {
      await verifyAndPersistContacts({
        businessId,
        candidates: extractContactsFromRawBusiness({
          primaryPhoneRaw: null,
          primaryPhoneE164: null,
          emailRaw: null,
          countryCode: details.business.countryCode,
          denylistedSocialUrls: [fetchResult.redirectedToDenylistedUrl],
          rawPayloads: [],
        }),
        siteEvidenceId: null,
        rawEvidenceId: httpEvidence.id,
        dnsAdapter,
        contactRepo,
        evidenceRepo,
        observedAt: nowIso,
      });
    }

    const ownership = computeOwnershipScore({
      business: {
        displayName: details.business.displayName,
        nameNorm: details.business.nameNorm,
        primaryPhoneE164: details.business.primaryPhoneE164,
        countryCode: details.business.countryCode,
        city: details.business.city,
        addressJson: details.business.addressJson,
        osmEmailDomains: candidate.osmEmailDomains,
      },
      candidateDomain: candidate.domain,
      sourceOrigin: candidate.sourceOrigin,
      isDenylisted,
      signals: fetchResult.signals,
    });

    const priorAttempts = existingWebsite?.attemptCount ?? 0;
    const priorFirstFailure = existingWebsite?.lastTargetFailureAt ?? null;
    const classificationRes = classifyWebsiteCandidate({
      observation: fetchResult.observation,
      signals: fetchResult.signals,
      ownership,
      priorAttemptCount: priorAttempts,
      priorFirstFailureAt: priorFirstFailure,
      nowIso,
    });

    const isSuccess =
      fetchResult.observation.status !== null &&
      fetchResult.observation.status >= 200 &&
      fetchResult.observation.status < 400 &&
      fetchResult.observation.failureCategory === null;

    const nextAttemptCount = isSuccess
      ? 0
      : fetchResult.observation.isTargetFailure
        ? priorAttempts + 1
        : priorAttempts;

    const nextFailureAnchor = isSuccess
      ? null
      : fetchResult.observation.isTargetFailure
        ? priorFirstFailure ?? nowIso
        : priorFirstFailure;

    const nextRecheckAt =
      classificationRes.nextRecheckAt ??
      (!isSuccess && fetchResult.observation.isTargetFailure && classificationRes.classification !== 'WEBSITE_INACCESSIBLE'
        ? new Date(Date.parse(nowIso) + SIX_HOURS_MS).toISOString()
        : null);

    websiteRepo.upsertObservation({
      businessId,
      url: candidate.url,
      domain: candidate.domain,
      sourceOrigin: candidate.sourceOrigin,
      classification: classificationRes.classification,
      ownership,
      httpStatus: fetchResult.observation.status,
      finalUrl: fetchResult.observation.finalUrl,
      attemptCount: nextAttemptCount,
      lastTargetFailureAt: nextFailureAnchor,
      nextRecheckAt,
      lastCheckedAt: nowIso,
    });

    const evidenceIds = [
      httpEvidence.id,
      dnsEvidence.id,
      ...(htmlEvidenceId ? [htmlEvidenceId] : []),
      ...(detectorEvidenceId ? [detectorEvidenceId] : []),
    ];
    const officialSite = isOfficialWebsiteClass(classificationRes.classification);
    const factRank =
      candidate.sourceOrigin === 'human_entered'
        ? SOURCE_RANK.HUMAN_CONFIRMED
        : officialSite
          ? SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE
          : SOURCE_RANK.DIRECT_TECHNICAL;

    // Persist key verified/observed technical facts
    if (fetchResult.signals && (officialSite || ownership.clampedScore >= 25)) {
      const siteContacts = extractContactsFromHtmlSignals(
        fetchResult.signals,
        details.business.countryCode,
        officialSite,
      );
      if (siteContacts.length > 0) {
        const savedSiteContacts = await verifyAndPersistContacts({
          businessId,
          candidates: siteContacts,
          siteEvidenceId: htmlEvidenceId ?? httpEvidence.id,
          rawEvidenceId: httpEvidence.id,
          dnsAdapter,
          contactRepo,
          evidenceRepo,
          observedAt: nowIso,
        });
        contactsPersisted += savedSiteContacts.length;
      }
    }

    if (officialSite) {
      factRepo.recordFact({
        businessId,
        key: 'official_website_url',
        value: fetchResult.observation.finalUrl ?? candidate.url,
        evidenceIds,
        confirmedBy: candidate.sourceOrigin === 'human_entered' ? 'human' : 'rule',
        sourceRank: factRank,
      });
      factRepo.recordFact({
        businessId,
        key: 'has_https',
        value: fetchResult.observation.https,
        evidenceIds: [httpEvidence.id],
        confirmedBy: 'rule',
        sourceRank: SOURCE_RANK.DIRECT_TECHNICAL,
      });
      if (fetchResult.observation.tls?.checked) {
        factRepo.recordFact({
          businessId,
          key: 'tls_valid',
          value: fetchResult.observation.tls.valid,
          evidenceIds: [httpEvidence.id],
          confirmedBy: 'rule',
          sourceRank: SOURCE_RANK.DIRECT_TECHNICAL,
        });
      }
      if (htmlEvidenceId && fetchResult.signals) {
        factRepo.recordFact({
          businessId,
          key: 'has_viewport_meta',
          value: fetchResult.signals.viewportMeta,
          evidenceIds: [htmlEvidenceId],
          confirmedBy: 'rule',
          sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
        });
        if (fetchResult.signals.copyrightYear !== null) {
          factRepo.recordFact({
            businessId,
            key: 'copyright_year',
            value: fetchResult.signals.copyrightYear,
            evidenceIds: [htmlEvidenceId],
            confirmedBy: 'rule',
            sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
          });
        }
        factRepo.recordFact({
          businessId,
          key: 'outdated_signals_count',
          value: classificationRes.outdatedSignals.length,
          evidenceIds,
          confirmedBy: 'rule',
          sourceRank: SOURCE_RANK.DIRECT_TECHNICAL,
        });
        if (fetchResult.signals.cms) {
          factRepo.recordFact({
            businessId,
            key: 'cms_detected',
            value: fetchResult.signals.cms,
            evidenceIds: [htmlEvidenceId],
            confirmedBy: 'rule',
            sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
          });
        }
        factRepo.recordFact({
          businessId,
          key: 'has_booking_widget',
          value: fetchResult.signals.bookingWidgets.length > 0,
          evidenceIds: [htmlEvidenceId],
          confirmedBy: 'rule',
          sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
        });
        factRepo.recordFact({
          businessId,
          key: 'has_ecommerce',
          value: fetchResult.signals.ecommerce.length > 0,
          evidenceIds: [htmlEvidenceId],
          confirmedBy: 'rule',
          sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
        });
        factRepo.recordFact({
          businessId,
          key: 'has_whatsapp_widget',
          value: fetchResult.signals.whatsappLinks.length > 0,
          evidenceIds: [htmlEvidenceId],
          confirmedBy: 'rule',
          sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
        });
        factRepo.recordFact({
          businessId,
          key: 'needs_js_render',
          value: fetchResult.signals.needsJsRender,
          evidenceIds: [htmlEvidenceId],
          confirmedBy: 'rule',
          sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
        });
        const attributedPeople = (fetchResult.signals.personRoles ?? []).filter((p) =>
          Boolean(p.personName),
        );
        if (attributedPeople.length > 0) {
          factRepo.recordFact({
            businessId,
            key: 'decision_maker_identified',
            value: {
              personName: attributedPeople[0]!.personName,
              roleDesignation: attributedPeople[0]!.roleDesignation,
              sourceUrl: attributedPeople[0]!.sourceUrl,
              totalCount: attributedPeople.length,
            },
            evidenceIds: [htmlEvidenceId],
            confirmedBy: 'rule',
            sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
          });
        }
      }
    }
  }

  // Compute overall classification across all persisted websites & record authoritative summary fact
  const persistedWebsites = websiteRepo.listByBusiness(businessId);
  const existingFacts = factRepo.listByBusiness(businessId);
  const hasHumanNoWebsite = existingFacts.some(
    (f) =>
      f.key === 'no_website_found_in_checked_sources' &&
      (f.status === 'observed' || f.status === 'verified') &&
      f.confirmedBy === 'human' &&
      f.valueJson === 'true',
  );

  const overallClassification = resolveBusinessOverallWebsiteClass({
    hasNonDenylistedDiscoveryWebsiteTag: candidateCollection.hasNonDenylistedOsmTag,
    hasLinkedOfficialSiteFromSocial: persistedWebsites.some(
      (w) => w.sourceOrigin === 'social_link',
    ),
    hasHumanOverrideOfficialUrl: persistedWebsites.some(
      (w) => w.sourceOrigin === 'human_entered',
    ),
    hasHumanMarkedNoWebsite: hasHumanNoWebsite,
    hasStrongDiscoveryCandidate: strongCandidateDomains.size > 0,
    checkedWebsites: persistedWebsites.map((w) => {
      const obs = websiteFailureDetails.get(w.domain);
      return {
        classification: w.classification,
        ownershipScore: w.ownershipScore,
        httpStatus: w.httpStatus ?? obs?.httpStatus ?? null,
        failureCategory: obs?.failureCategory ?? null,
        sourceOrigin: w.sourceOrigin,
        isStrongCandidate: strongCandidateDomains.has(w.domain),
      };
    }),
  });

  const latestEvidenceIds = evidenceRepo
    .listByBusiness(businessId, 5)
    .map((e) => e.id);

  factRepo.recordFact({
    businessId,
    key: 'website_classification',
    value: overallClassification,
    evidenceIds: latestEvidenceIds.length > 0 ? latestEvidenceIds : [rawEvidence.id],
    confirmedBy: 'rule',
    sourceRank:
      overallClassification === 'CONFIRMED_OFFICIAL_WEBSITE' ||
      overallClassification === 'WEBSITE_POSSIBLY_OUTDATED'
        ? SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE
        : SOURCE_RANK.DIRECT_TECHNICAL,
  });

  if (overallClassification === 'NO_WEBSITE_FOUND') {
    factRepo.recordFact({
      businessId,
      key: 'no_website_found_in_checked_sources',
      value: true,
      evidenceIds: latestEvidenceIds.length > 0 ? latestEvidenceIds : [rawEvidence.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.DIRECT_TECHNICAL,
    });
  } else if (overallClassification === 'CONFIRMED_OFFICIAL_WEBSITE' || overallClassification === 'WEBSITE_POSSIBLY_OUTDATED') {
    factRepo.recordFact({
      businessId,
      key: 'no_website_found_in_checked_sources',
      value: false,
      evidenceIds: latestEvidenceIds.length > 0 ? latestEvidenceIds : [rawEvidence.id],
      confirmedBy: 'rule',
      sourceRank: SOURCE_RANK.CONFIRMED_OFFICIAL_WEBSITE,
    });
  }

  void NO_WEBSITE_DISPLAY_TEXT;

  return {
    businessId,
    overallClassification,
    websitesChecked,
    contactsPersisted,
  };
}
