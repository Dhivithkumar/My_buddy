import fs from 'node:fs';
import { dialog } from 'electron';
import { nowIsoUtc } from '../../core/ids';
import { buildMiniAuditModel, renderMiniAuditHtml } from '../../core/outreach/audit-report';
import type { SqliteDatabase } from '../../db/client';
import { BusinessRepository } from '../../db/repo/business-repo';
import { EvidenceRepository } from '../../db/repo/evidence-repo';
import { FactRepository } from '../../db/repo/fact-repo';
import { Phase7EvidenceRepository } from '../../db/repo/phase7-evidence-repo';
import { WebsiteRepository } from '../../db/repo/website-repo';
import type { WebsiteDetectorsBundleDto } from '../../shared/types';
import type { MainRenderWindowManager } from '../render-window';

function parseDetectorEvidence(rawJson: string): WebsiteDetectorsBundleDto | null {
  try {
    const parsed = JSON.parse(rawJson) as { detectors?: WebsiteDetectorsBundleDto };
    return parsed.detectors ?? null;
  } catch {
    return null;
  }
}

/**
 * Generates an evidence-strict 1-page PDF mini-audit via offline isolated Chromium
 * and saves strictly through a user-approved file dialog.
 */
export class MainMiniAuditPdfExporter {
  private readonly businessRepo: BusinessRepository;
  private readonly websiteRepo: WebsiteRepository;
  private readonly evidenceRepo: EvidenceRepository;
  private readonly factRepo: FactRepository;
  private readonly phase7Repo: Phase7EvidenceRepository;

  constructor(
    db: SqliteDatabase,
    private readonly renderManager: MainRenderWindowManager,
  ) {
    this.businessRepo = new BusinessRepository(db);
    this.websiteRepo = new WebsiteRepository(db);
    this.evidenceRepo = new EvidenceRepository(db);
    this.factRepo = new FactRepository(db);
    this.phase7Repo = new Phase7EvidenceRepository(db);
  }

  buildAuditHtmlForBusiness(businessId: string): {
    businessName: string;
    html: string;
    observationCount: number;
  } {
    const business = this.businessRepo.getById(businessId);
    if (!business) {
      throw new Error(`Business not found: ${businessId}`);
    }
    const websites = this.websiteRepo.listByBusiness(businessId);
    const primaryWebsite = websites[0] ?? null;
    const evidence = this.evidenceRepo.listByBusiness(businessId);
    const facts = this.factRepo.listByBusiness(businessId);
    const psi = this.phase7Repo.getLatestPsiForBusiness(businessId);
    const detectorEv = evidence.find((e) => e.kind === 'detector') ?? null;
    const detectors = detectorEv ? parseDetectorEvidence(detectorEv.valueJson) : null;

    const model = buildMiniAuditModel({
      business,
      website: primaryWebsite,
      psi,
      detectors,
      detectorEvidenceId: detectorEv?.id ?? null,
      evidence,
      facts,
      assessmentDateIso: nowIsoUtc(),
    });

    return {
      businessName: business.displayName,
      html: renderMiniAuditHtml(model),
      observationCount: model.observations.length,
    };
  }

  async promptAndExportMiniAuditPdf(businessId: string): Promise<{
    saved: boolean;
    cancelled?: boolean;
    filePath?: string;
    observationCount: number;
  }> {
    const { businessName, html, observationCount } =
      this.buildAuditHtmlForBusiness(businessId);

    const safeSlug =
      businessName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'prospect';

    const saveResult = await dialog.showSaveDialog({
      title: 'Save One-Page Website Mini-Audit PDF',
      defaultPath: `${safeSlug}-mini-audit-${new Date().toISOString().slice(0, 10)}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { saved: false, cancelled: true, observationCount };
    }

    const pdfBuffer = await this.renderManager.renderOfflineHtmlToPdf(html);
    fs.writeFileSync(saveResult.filePath, pdfBuffer);

    return {
      saved: true,
      filePath: saveResult.filePath,
      observationCount,
    };
  }
}
