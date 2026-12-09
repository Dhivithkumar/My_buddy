import { describe, expect, it } from 'vitest';
import {
  buildCountryPolicyAuditDiff,
  DEFAULT_COUNTRY_COMPLIANCE_POLICY,
  evaluateCountryAndContactCompliance,
  evaluateCountryDiscoveryEligibility,
} from '../../../src/core/compliance/countries';

describe('Phase 6b Country Compliance & Contact Policy', () => {
  it('enforces Allow / Manual / Excluded tiers, unknown blocking, and blocks personal social emails', () => {
    const unknownRes = evaluateCountryAndContactCompliance({
      countryCode: null,
      contactType: 'email',
      contactEmail: 'info@clinic.in',
      contactVerificationLevel: 'published_on_official_site',
      contactHasPublishedEvidence: true,
    });
    expect(unknownRes.allowedToSend).toBe(false);
    expect(unknownRes.eligibleForAutoSchedule).toBe(false);
    expect(unknownRes.tier).toBe('unknown');

    const excludedDe = evaluateCountryAndContactCompliance({
      countryCode: 'DE',
      contactType: 'email',
      contactEmail: 'hallo@praxis.de',
      contactVerificationLevel: 'published_on_official_site',
      contactHasPublishedEvidence: true,
    });
    expect(excludedDe.allowedToSend).toBe(false);
    expect(excludedDe.tier).toBe('excluded');

    const manualSg = evaluateCountryAndContactCompliance({
      countryCode: 'SG',
      contactType: 'email',
      contactEmail: 'hello@clinic.sg',
      contactVerificationLevel: 'published_on_official_site',
      contactHasPublishedEvidence: true,
      hasManualCountryException: false,
    });
    expect(manualSg.eligibleForAutoSchedule).toBe(false);
    expect(manualSg.allowedToSend).toBe(false);
    expect(manualSg.requiresManualReview).toBe(true);

    const manualSgApproved = evaluateCountryAndContactCompliance({
      countryCode: 'SG',
      contactType: 'email',
      contactEmail: 'hello@clinic.sg',
      contactVerificationLevel: 'published_on_official_site',
      contactHasPublishedEvidence: true,
      hasManualCountryException: true,
    });
    expect(manualSgApproved.allowedToSend).toBe(true);
    expect(manualSgApproved.eligibleForAutoSchedule).toBe(false);

    // Social personal address must never be allowed
    const socialEmail = evaluateCountryAndContactCompliance({
      countryCode: 'US',
      contactType: 'social',
      contactEmail: 'owner@gmail.com',
      contactSourceOrigin: 'social_link',
      contactVerificationLevel: 'mx_present',
    });
    expect(socialEmail.blockedPersonalSocialEmail).toBe(true);
    expect(socialEmail.allowedToSend).toBe(false);
  });

  it('blocks UK businesses until explicit human corporate verification regardless of entityKind hints', () => {
    const unverifiedUk = evaluateCountryAndContactCompliance({
      countryCode: 'GB',
      entityLegalKind: 'company',
      entityLegalVerifiedByHuman: false,
      contactType: 'email',
      contactEmail: 'reception@londonclinic.co.uk',
      contactVerificationLevel: 'published_on_official_site',
      contactHasPublishedEvidence: true,
    });
    expect(unverifiedUk.allowedToSend).toBe(false);
    expect(unverifiedUk.eligibleForAutoSchedule).toBe(false);
    expect(unverifiedUk.requiresManualReview).toBe(true);

    const soleTraderUk = evaluateCountryAndContactCompliance({
      countryCode: 'GB',
      entityLegalKind: 'sole_trader',
      entityLegalVerifiedByHuman: true,
      contactType: 'email',
      contactEmail: 'john@johndental.co.uk',
      contactVerificationLevel: 'published_on_official_site',
      contactHasPublishedEvidence: true,
    });
    expect(soleTraderUk.allowedToSend).toBe(false);

    const verifiedUkCompany = evaluateCountryAndContactCompliance({
      countryCode: 'GB',
      entityLegalKind: 'company',
      entityLegalVerifiedByHuman: true,
      contactType: 'email',
      contactEmail: 'reception@londonclinic.co.uk',
      contactVerificationLevel: 'published_on_official_site',
      contactHasPublishedEvidence: true,
    });
    expect(verifiedUkCompany.allowedToSend).toBe(true);
    expect(verifiedUkCompany.eligibleForAutoSchedule).toBe(true);
  });

  it('requires AU published business contact + active role relevance and audits policy diffs', () => {
    const auNoOpp = evaluateCountryAndContactCompliance({
      countryCode: 'AU',
      contactType: 'email',
      contactEmail: 'care@sydneydental.com.au',
      contactVerificationLevel: 'published_on_official_site',
      contactHasPublishedEvidence: true,
      websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
      hasActiveServiceOpportunity: false,
    });
    expect(auNoOpp.allowedToSend).toBe(false);
    expect(auNoOpp.requiresManualReview).toBe(true);

    const diff = buildCountryPolicyAuditDiff(DEFAULT_COUNTRY_COMPLIANCE_POLICY, {
      ...DEFAULT_COUNTRY_COMPLIANCE_POLICY,
      allowDefault: [...DEFAULT_COUNTRY_COMPLIANCE_POLICY.allowDefault, 'SG'],
      manualApproval: ['AE', 'NZ', 'ZA'],
    });
    expect(diff.changed).toBe(true);
    expect(diff.addedAllow).toEqual(['SG']);
    expect(diff.removedManual).toEqual(['SG']);
  });

  it('allows international prospecting/discovery across valid ISO countries without weakening outreach rules', () => {
    for (const code of ['fr', 'DE', 'CA', 'jp', 'BR', 'US', 'IN']) {
      const res = evaluateCountryDiscoveryEligibility(code);
      expect(res.allowedForDiscovery).toBe(true);
      expect(res.normalizedCountry).toBe(code.toUpperCase());
    }

    const invalid = evaluateCountryDiscoveryEligibility('');
    expect(invalid.allowedForDiscovery).toBe(false);
    expect(invalid.normalizedCountry).toBeNull();
  });
});
