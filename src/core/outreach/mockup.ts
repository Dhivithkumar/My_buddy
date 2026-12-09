import type { BusinessRecord } from '../../shared/types';
import { escapeHtml } from './audit-report';

export const MOCKUP_TEMPLATE_VERSION = 'v1-concept-preview';
export const MOCKUP_CONCEPT_LABEL = 'CONCEPT PREVIEW — DRAFT HOMEPAGE MOCKUP (NOT AN EXISTING WEBSITE)';

export interface PreviewMockupTemplateData {
  templateVersion: string;
  label: string;
  businessName: string;
  categoryLabel: string;
  locationLabel: string;
  phone: string | null;
  html: string;
}

/**
 * Generates a strictly controlled single-page HTML preview mockup ONLY for businesses
 * classified with no confirmed website, using exclusively public sourced business data.
 */
export function buildPreviewMockupTemplate(input: {
  business: BusinessRecord;
  websiteClassification: string;
  categoryLabel: string;
}): PreviewMockupTemplateData {
  if (input.websiteClassification !== 'NO_WEBSITE_FOUND') {
    throw new Error(
      `Concept preview mockups apply only to businesses classified as NO_WEBSITE_FOUND (current: ${input.websiteClassification}).`,
    );
  }

  const locationLabel = [input.business.city, input.business.state, input.business.countryCode]
    .filter((p): p is string => Boolean(p && p.trim()))
    .join(', ');
  const phone = input.business.primaryPhoneE164 ?? input.business.primaryPhoneRaw ?? null;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
<title>${escapeHtml(input.business.displayName)} — Concept Preview</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: #f8fafc; color: #0f172a; }
  .banner { background: #fef3c7; color: #92400e; border-bottom: 1px solid #fcd34d; padding: 8px 24px; font-size: 11px; font-weight: 700; text-align: center; letter-spacing: 0.04em; }
  .hero { background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%); color: #ffffff; padding: 52px 36px; }
  .tag { display: inline-block; background: #0284c7; color: #ffffff; font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 999px; margin-bottom: 14px; }
  h1 { margin: 0 0 10px 0; font-size: 30px; }
  .sub { margin: 0 0 20px 0; color: #cbd5e1; font-size: 15px; max-width: 620px; }
  .cta { display: inline-block; background: #38bdf8; color: #0f172a; font-weight: 700; font-size: 13px; padding: 10px 18px; border-radius: 6px; }
  .grid { display: flex; gap: 16px; padding: 28px 36px; }
  .card { flex: 1; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; }
  .card h3 { margin: 0 0 6px 0; font-size: 14px; color: #0f172a; }
  .card p { margin: 0; font-size: 12px; color: #475569; }
</style>
</head>
<body>
  <div class="banner">${escapeHtml(MOCKUP_CONCEPT_LABEL)}</div>
  <section class="hero">
    <div class="tag">${escapeHtml(input.categoryLabel)}</div>
    <h1>${escapeHtml(input.business.displayName)}</h1>
    <p class="sub">Sample local presence preview${locationLabel ? ` for ${escapeHtml(locationLabel)}` : ''} showing how clear service hours and contact info can appear online.</p>
    <div class="cta">${phone ? `Call ${escapeHtml(phone)}` : 'Contact Business'}</div>
  </section>
  <section class="grid">
    <div class="card">
      <h3>Location</h3>
      <p>${locationLabel ? escapeHtml(locationLabel) : 'Local service area'}</p>
    </div>
    <div class="card">
      <h3>Primary Category</h3>
      <p>${escapeHtml(input.categoryLabel)}</p>
    </div>
    <div class="card">
      <h3>Direct Contact</h3>
      <p>${phone ? escapeHtml(phone) : 'Public phone not listed in checked sources'}</p>
    </div>
  </section>
</body>
</html>`;

  return {
    templateVersion: MOCKUP_TEMPLATE_VERSION,
    label: MOCKUP_CONCEPT_LABEL,
    businessName: input.business.displayName,
    categoryLabel: input.categoryLabel,
    locationLabel,
    phone,
    html,
  };
}
