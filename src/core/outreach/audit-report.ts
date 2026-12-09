import type {
  BusinessRecord,
  EvidenceRecord,
  FactRecord,
  PsiResultDto,
  WebsiteDetectorsBundleDto,
  WebsiteRecord,
} from '../../shared/types';

export interface MiniAuditObservationItem {
  label: string;
  detail: string;
  evidenceId: string;
  observedAt: string;
}

export interface MiniAuditRecommendationItem {
  title: string;
  detail: string;
  evidenceId: string;
}

export interface MiniAuditModel {
  businessName: string;
  websiteUrl: string;
  assessmentDateIso: string;
  psiSummary: {
    score: number;
    lcpMs: number | null;
    cls: number | null;
    fcpMs: number | null;
    evidenceId: string;
  } | null;
  observations: MiniAuditObservationItem[];
  recommendations: MiniAuditRecommendationItem[];
  disclaimer: string;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Builds an evidence-strict 1-page mini-audit model from verified stored records only.
 * Omits any section or metric lacking stored evidence rather than inventing gaps.
 */
export function buildMiniAuditModel(input: {
  business: BusinessRecord;
  website: WebsiteRecord | null;
  psi: PsiResultDto | null;
  detectors: WebsiteDetectorsBundleDto | null;
  detectorEvidenceId?: string | null;
  evidence: readonly EvidenceRecord[];
  facts: readonly FactRecord[];
  assessmentDateIso: string;
}): MiniAuditModel {
  const observations: MiniAuditObservationItem[] = [];
  const recommendations: MiniAuditRecommendationItem[] = [];

  const httpEv = input.evidence.find((e) => e.kind === 'http_check') ?? null;
  const htmlEv = input.evidence.find((e) => e.kind === 'html_signal') ?? null;
  const detectorEv =
    (input.detectorEvidenceId
      ? input.evidence.find((e) => e.id === input.detectorEvidenceId)
      : input.evidence.find((e) => e.kind === 'detector')) ?? null;

  if (input.website && httpEv) {
    observations.push({
      label: 'Website Verification Status',
      detail: `${input.website.classification.replace(/_/g, ' ')} (${input.website.url})`,
      evidenceId: httpEv.id,
      observedAt: httpEv.observedAt,
    });
  }

  let psiSummary: MiniAuditModel['psiSummary'] = null;
  if (input.psi && input.psi.status === 'success' && input.psi.performanceScore !== null && input.psi.evidenceId) {
    psiSummary = {
      score: input.psi.performanceScore,
      lcpMs: input.psi.metrics.lcpMs ?? null,
      cls: input.psi.metrics.cls ?? null,
      fcpMs: input.psi.metrics.fcpMs ?? null,
      evidenceId: input.psi.evidenceId,
    };
    observations.push({
      label: 'Google PageSpeed Mobile Performance (Measured Snapshot)',
      detail: `Score ${input.psi.performanceScore}/100${
        input.psi.metrics.lcpMs ? `, LCP ${Math.round(input.psi.metrics.lcpMs)} ms` : ''
      }${input.psi.metrics.cls !== undefined && input.psi.metrics.cls !== null ? `, CLS ${input.psi.metrics.cls}` : ''}`,
      evidenceId: input.psi.evidenceId,
      observedAt: input.psi.fetchedAt,
    });
    if (input.psi.performanceScore < 50) {
      recommendations.push({
        title: 'Review mobile loading performance',
        detail: `Measured mobile PageSpeed score was ${input.psi.performanceScore}/100 at snapshot time; image sizing or script deferral may help mobile visitors.`,
        evidenceId: input.psi.evidenceId,
      });
    }
  }

  if (input.detectors && detectorEv) {
    if (input.detectors.cms.detectedLabel && input.detectors.cms.status !== 'unknown') {
      observations.push({
        label: 'Detected Platform / CMS',
        detail: `${input.detectors.cms.detectedLabel} (${input.detectors.cms.confidence} confidence)`,
        evidenceId: detectorEv.id,
        observedAt: input.detectors.observedAt,
      });
    }
    if (input.detectors.booking.status === 'confirmed' || input.detectors.booking.status === 'probable') {
      observations.push({
        label: 'Online Booking Signals',
        detail: `Detected (${input.detectors.booking.detectedLabel ?? 'booking path'})`,
        evidenceId: detectorEv.id,
        observedAt: input.detectors.observedAt,
      });
    } else if (input.detectors.booking.status === 'confirmed_absent') {
      observations.push({
        label: 'Online Booking Signals',
        detail: 'Explicitly absent on inspected pages',
        evidenceId: detectorEv.id,
        observedAt: input.detectors.observedAt,
      });
      recommendations.push({
        title: 'Consider adding an online enquiry/booking link',
        detail: 'No online booking link was present on the checked public page; adding a clear enquiry flow can assist after-hours visitors.',
        evidenceId: detectorEv.id,
      });
    }
    if (input.detectors.ecommerce.detectedLabel) {
      observations.push({
        label: 'E-commerce Indicators',
        detail: `${input.detectors.ecommerce.detectedLabel} (${input.detectors.ecommerce.confidence} confidence)`,
        evidenceId: detectorEv.id,
        observedAt: input.detectors.observedAt,
      });
    }
  }

  const verifiedFacts = input.facts.filter(
    (f) => f.status === 'verified' || f.status === 'observed',
  );
  for (const fact of verifiedFacts) {
    if (observations.length >= 6) break;
    if (fact.key === 'missing_viewport_meta' && htmlEv) {
      observations.push({
        label: 'Mobile Viewport Meta',
        detail: 'No <meta name="viewport"> tag detected on homepage',
        evidenceId: htmlEv.id,
        observedAt: fact.createdAt,
      });
      recommendations.push({
        title: 'Add responsive mobile viewport tag',
        detail: 'Adding a standard viewport meta declaration improves mobile scaling across phone screens.',
        evidenceId: htmlEv.id,
      });
    }
  }

  return {
    businessName: input.business.displayName,
    websiteUrl: input.website?.url ?? input.business.websiteRaw ?? 'No confirmed website URL',
    assessmentDateIso: input.assessmentDateIso,
    psiSummary,
    observations: observations.slice(0, 6),
    recommendations: recommendations.slice(0, 4),
    disclaimer:
      'Automated technical snapshot based strictly on stored public observations on the assessment date shown above. Not a comprehensive security, legal, or WCAG accessibility audit.',
  };
}

/**
 * Renders self-contained offline 1-page A4 HTML for `webContents.printToPDF`.
 * Zero external requests, zero scripts, strict HTML escaping.
 */
export function renderMiniAuditHtml(model: MiniAuditModel): string {
  const obsHtml =
    model.observations.length > 0
      ? model.observations
          .map(
            (o) =>
              `<li><strong>${escapeHtml(o.label)}:</strong> ${escapeHtml(o.detail)} <span class="ev">[Evidence: ${escapeHtml(o.evidenceId)}]</span></li>`,
          )
          .join('')
      : '<li>Insufficient stored technical observations to list measured findings.</li>';

  const recHtml =
    model.recommendations.length > 0
      ? model.recommendations
          .map(
            (r) =>
              `<li><strong>${escapeHtml(r.title)}:</strong> ${escapeHtml(r.detail)} <span class="ev">[Evidence: ${escapeHtml(r.evidenceId)}]</span></li>`,
          )
          .join('')
      : '<li>No specific evidenced changes flagged in this snapshot.</li>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
<title>Website Mini-Audit — ${escapeHtml(model.businessName)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; color: #0f172a; font-size: 11px; line-height: 1.45; margin: 0; }
  .header { border-bottom: 2px solid #0284c7; padding-bottom: 10px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
  h1 { font-size: 18px; margin: 0 0 3px 0; color: #0f172a; }
  .meta { color: #475569; font-size: 10px; }
  .badge { background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; padding: 3px 8px; border-radius: 4px; font-weight: 600; font-size: 10px; }
  .grid { display: flex; gap: 10px; margin-bottom: 12px; }
  .card { flex: 1; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; background: #f8fafc; }
  .card-title { font-size: 9px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; margin-bottom: 2px; }
  .card-val { font-size: 16px; font-weight: 700; color: #0f172a; }
  h2 { font-size: 12px; color: #0369a1; margin: 10px 0 6px 0; text-transform: uppercase; letter-spacing: 0.03em; }
  ul { margin: 0 0 10px 0; padding-left: 16px; }
  li { margin-bottom: 5px; }
  .ev { color: #64748b; font-family: monospace; font-size: 9px; }
  .disclaimer { margin-top: 14px; padding-top: 8px; border-top: 1px solid #cbd5e1; font-size: 9.5px; color: #475569; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>Website Evidence Snapshot</h1>
      <div class="meta"><strong>${escapeHtml(model.businessName)}</strong> &bull; ${escapeHtml(model.websiteUrl)}</div>
    </div>
    <div style="text-align:right">
      <div class="badge">One-Page Technical Audit</div>
      <div class="meta" style="margin-top:4px">Observed: ${escapeHtml(model.assessmentDateIso.slice(0, 10))}</div>
    </div>
  </div>

  ${
    model.psiSummary
      ? `<div class="grid">
    <div class="card"><div class="card-title">PSI Mobile Score</div><div class="card-val">${model.psiSummary.score}/100</div></div>
    <div class="card"><div class="card-title">Largest Contentful Paint</div><div class="card-val">${model.psiSummary.lcpMs !== null ? `${Math.round(model.psiSummary.lcpMs)} ms` : 'Unavailable'}</div></div>
    <div class="card"><div class="card-title">First Contentful Paint</div><div class="card-val">${model.psiSummary.fcpMs !== null ? `${Math.round(model.psiSummary.fcpMs)} ms` : 'Unavailable'}</div></div>
    <div class="card"><div class="card-title">Layout Shift (CLS)</div><div class="card-val">${model.psiSummary.cls !== null ? String(model.psiSummary.cls) : 'Unavailable'}</div></div>
  </div>`
      : ''
  }

  <h2>Measured Observations</h2>
  <ul>${obsHtml}</ul>

  <h2>Evidence-Backed Recommendations</h2>
  <ul>${recHtml}</ul>

  <div class="disclaimer">
    <strong>Snapshot Notice:</strong> ${escapeHtml(model.disclaimer)}
  </div>
</body>
</html>`;
}
