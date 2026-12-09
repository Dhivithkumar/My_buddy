import { describe, expect, it } from 'vitest';
import {
  classifyEmailQuality,
  extractContactsFromHtmlSignals,
  extractContactsFromRawBusiness,
  extractHtmlSignals,
  isContactSendable,
  isContactVerifiedForUi,
  isDisposableEmailDomain,
  normalizeContactPhone,
  normalizeEmailAddress,
  normalizeWhatsappContact,
  resolveEmailVerificationLevel,
} from '../../src/core';
import { normalizeEmailAddresses } from '../../src/core/contacts/normalize';

describe('Phase 3 contact extraction, normalization & 6-level verification', () => {
  it('validates email syntax, rejects static assets, and never synthesizes addresses', () => {
    const valid = normalizeEmailAddress('mailto:Sales@KovaiTextiles.IN?subject=Enquiry');
    expect(valid.valid).toBe(true);
    expect(valid.emailNorm).toBe('sales@kovaitextiles.in');
    expect(valid.domain).toBe('kovaitextiles.in');

    expect(normalizeEmailAddress('logo@2x.png').valid).toBe(false);
    expect(normalizeEmailAddress('hero.svg').valid).toBe(false);
    expect(normalizeEmailAddress('invalid..dot@example.com').valid).toBe(false);
    expect(normalizeEmailAddress('user@localhost').valid).toBe(false);
  });

  it('normalizes Indian phones and WhatsApp links cleanly', () => {
    const phone = normalizeContactPhone('0421 224 5678', 'IN');
    expect(phone.valid).toBe(true);
    expect(phone.valueNorm).toBe('+914212245678');

    const wa = normalizeWhatsappContact('https://api.whatsapp.com/send?phone=919842212345', 'IN');
    expect(wa.valid).toBe(true);
    expect(wa.valueNorm).toBe('https://wa.me/919842212345');
  });

  it('extracts deduplicated contacts from HTML without guessing missing emails', () => {
    const signals = extractHtmlSignals(
      `
        <a href="mailto:hello@kovaicare.in">Mail</a>
        <p>Write to HELLO@kovaicare.in or banner@2x.png</p>
        <a href="tel:+919842211223">Call</a>
        <a href="https://wa.me/919842211223">WA</a>
        <a href="/contact">Contact</a>
      `,
      'https://kovaicare.in/',
    );
    const extracted = extractContactsFromHtmlSignals(signals, 'IN', true);
    const emails = extracted.filter((c) => c.type === 'email');
    expect(emails).toHaveLength(1);
    expect(emails[0]?.valueNorm).toBe('hello@kovaicare.in');
    expect(emails[0]?.fromOfficialWebsite).toBe(true);
    expect(extracted.some((c) => c.type === 'contact_page')).toBe(true);
  });

  it('enforces 6-level email verification and strict UI verified/sendable gates', () => {
    expect(
      resolveEmailVerificationLevel({
        dns: {
          checked: true,
          hasAddressRecords: false,
          aRecords: [],
          aaaaRecords: [],
          mxHosts: [],
          hasValidMx: false,
          hasNullMx: false,
          errorCode: 'ENOTFOUND',
        },
        publishedOnOfficialSite: true,
        hasOfficialEvidenceId: true,
      }),
    ).toBe('invalid');

    expect(
      resolveEmailVerificationLevel({
        dns: {
          checked: true,
          hasAddressRecords: true,
          aRecords: ['1.2.3.4'],
          aaaaRecords: [],
          mxHosts: [],
          hasValidMx: false,
          hasNullMx: true,
        },
        publishedOnOfficialSite: false,
        hasOfficialEvidenceId: false,
      }),
    ).toBe('invalid');

    const mxOnly = resolveEmailVerificationLevel({
      dns: {
        checked: true,
        hasAddressRecords: true,
        aRecords: ['1.2.3.4'],
        aaaaRecords: [],
        mxHosts: ['mx.kovaicare.in'],
        hasValidMx: true,
        hasNullMx: false,
      },
      publishedOnOfficialSite: false,
      hasOfficialEvidenceId: false,
    });
    expect(mxOnly).toBe('mx_present');
    expect(isContactVerifiedForUi(mxOnly)).toBe(false);
    expect(isContactSendable(mxOnly, false)).toBe(false);

    const published = resolveEmailVerificationLevel({
      dns: {
        checked: true,
        hasAddressRecords: true,
        aRecords: ['1.2.3.4'],
        aaaaRecords: [],
        mxHosts: ['mx.kovaicare.in'],
        hasValidMx: true,
        hasNullMx: false,
      },
      publishedOnOfficialSite: true,
      hasOfficialEvidenceId: true,
    });
    expect(published).toBe('published_on_official_site');
    expect(isContactVerifiedForUi(published)).toBe(true);
    expect(isContactSendable(published)).toBe(true);
    expect(isContactVerifiedForUi('human_confirmed')).toBe(true);
    expect(isContactVerifiedForUi('domain_exists')).toBe(false);
    expect(isContactVerifiedForUi('syntax_valid')).toBe(false);
  });

  it('extracts emails arrays from Overture/raw payloads in extractContactsFromRawBusiness', () => {
    const extracted = extractContactsFromRawBusiness({
      primaryPhoneRaw: null,
      primaryPhoneE164: null,
      emailRaw: 'primary@kovaicare.in',
      countryCode: 'IN',
      denylistedSocialUrls: [],
      rawPayloads: [
        {
          payloadJson: JSON.stringify({
            emails: ['hello@kovaicare.in', 'sales@kovaicare.in', 'invalid-not-email'],
          }),
        },
        {
          payloadJson: JSON.stringify({
            tags: {
              'contact:email': 'desk@kovaicare.in',
              emails: ['support@kovaicare.in', 'HELLO@kovaicare.in'],
            },
            emails: ['billing@kovaicare.in'],
          }),
        },
      ],
    });

    const emailNorms = extracted.filter((c) => c.type === 'email').map((c) => c.valueNorm);
    expect(emailNorms).toEqual([
      'primary@kovaicare.in',
      'hello@kovaicare.in',
      'sales@kovaicare.in',
      'desk@kovaicare.in',
      'support@kovaicare.in',
      'billing@kovaicare.in',
    ]);
  });

  it('splits and normalizes comma- and semicolon-separated mailto email strings', () => {
    const single = normalizeEmailAddress('mailto:sales@kovaicare.in,support@kovaicare.in?subject=Quote');
    expect(single.valid).toBe(true);
    expect(single.emailNorm).toBe('sales@kovaicare.in');

    const multiComma = normalizeEmailAddresses(
      'mailto:sales@kovaicare.in, support@kovaicare.in?subject=Quote',
    );
    expect(multiComma.map((r) => r.emailNorm)).toEqual([
      'sales@kovaicare.in',
      'support@kovaicare.in',
    ]);

    const multiSemicolon = normalizeEmailAddresses(
      'mailto:one@kovaicare.in; two@kovaicare.in ; logo@2x.png ; ONE@kovaicare.in',
    );
    expect(multiSemicolon.map((r) => r.emailNorm)).toEqual([
      'one@kovaicare.in',
      'two@kovaicare.in',
    ]);
  });

  it('identifies disposable email domains and classifies email quality', () => {
    expect(isDisposableEmailDomain('mailinator.com')).toBe(true);
    expect(isDisposableEmailDomain('TempMail.COM')).toBe(true);
    expect(isDisposableEmailDomain('sub.guerrillamail.com')).toBe(true);
    expect(isDisposableEmailDomain('yopmail.com')).toBe(true);
    expect(isDisposableEmailDomain('kovaicare.in')).toBe(false);
    expect(isDisposableEmailDomain('gmail.com')).toBe(false);
    expect(isDisposableEmailDomain('')).toBe(false);
    expect(isDisposableEmailDomain(null)).toBe(false);

    expect(classifyEmailQuality('arun.kumar@kovaicare.in')).toBe('direct');
    expect(classifyEmailQuality('info@kovaicare.in')).toBe('role');
    expect(classifyEmailQuality('sales+web@kovaicare.in')).toBe('role');
    expect(classifyEmailQuality('support@kovaicare.in')).toBe('role');
    expect(classifyEmailQuality('john@mailinator.com')).toBe('disposable');
    expect(classifyEmailQuality('info@yopmail.com')).toBe('disposable');
  });
});
