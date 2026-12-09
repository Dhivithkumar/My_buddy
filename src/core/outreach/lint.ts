import type { DraftLintIssue, DraftLintResult } from '../../shared/types';

export interface DraftLintInput {
  subject: string;
  bodyText: string;
  recipientEmail: string | null;
  profile: {
    yourName: string;
    businessName: string;
    physicalAddress: string;
    email: string;
  };
}

const BANNED_SPAM_PHRASES = [
  'guaranteed #1',
  '100% guarantee',
  'act now',
  'limited time offer',
  'urgent response required',
  'claim your prize',
  'wire transfer',
  'you are losing customers',
  "you're losing customers",
  'losing customers',
  'your website is broken',
  'website is broken',
  'site is broken',
];

const INVENTED_REVENUE_CLAIM_REGEX =
  /(?:(?:\$|₹|£|€|rs\.?\s*)\s*\d[\d,]*(?:\.\d+)?(?:\s*[km])?|\b\d[\d,]*(?:\.\d+)?\s*[km]?\b)[^.\n]{0,40}\b(?:revenue|sales|profit|income)\b/i;

const PLACEHOLDER_REGEX = /\{\{[^}]+\}\}|\[(?:insert|todo|name|company)[^\]]*\]/i;
const EMAIL_SYNTAX_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function lintOutreachDraft(input: DraftLintInput): DraftLintResult {
  const errors: DraftLintIssue[] = [];
  const warnings: DraftLintIssue[] = [];
  const subject = input.subject.trim();
  const body = input.bodyText.trim();
  const bodyLower = body.toLowerCase();

  if (subject.length < 3) {
    errors.push({
      code: 'subject_empty',
      message: 'Subject must be at least 3 characters.',
      location: 'subject',
    });
  }

  const subjectWords = subject ? subject.split(/\s+/).length : 0;
  if (subjectWords > 8) {
    warnings.push({
      code: 'subject_too_long',
      message: `Subject has ${subjectWords} words; aim for 8 words or fewer.`,
      location: 'subject',
    });
  }

  if (body.length < 20) {
    errors.push({
      code: 'body_too_short',
      message: 'Email body is too short or empty.',
      location: 'body',
    });
  }

  const address = input.profile.physicalAddress.trim();
  if (!address) {
    errors.push({
      code: 'missing_profile_address',
      message: 'Business physical address is missing in Profile Settings.',
      location: 'profile',
    });
  } else if (!bodyLower.includes(address.toLowerCase())) {
    errors.push({
      code: 'missing_body_address',
      message: 'Email body must include your physical business address.',
      location: 'footer',
    });
  }

  if (!bodyLower.includes('reply stop to opt out')) {
    errors.push({
      code: 'missing_opt_out',
      message: 'Email body must include "Reply STOP to opt out".',
      location: 'footer',
    });
  }

  if (!input.profile.email.trim() || !EMAIL_SYNTAX_REGEX.test(input.profile.email.trim())) {
    errors.push({
      code: 'missing_sender_email',
      message: 'Sender email in Profile Settings must be a valid email address.',
      location: 'profile',
    });
  }

  if (input.recipientEmail !== null) {
    const recipient = input.recipientEmail.trim();
    if (!recipient || !EMAIL_SYNTAX_REGEX.test(recipient)) {
      errors.push({
        code: 'invalid_recipient_email',
        message: 'Recipient email address is malformed.',
        location: 'to',
      });
    } else if (/^no[-_]?reply@/i.test(recipient)) {
      errors.push({
        code: 'noreply_recipient',
        message: 'Recipient uses a no-reply address and should not be emailed.',
        location: 'to',
      });
    }
  }

  if (PLACEHOLDER_REGEX.test(subject) || PLACEHOLDER_REGEX.test(body)) {
    errors.push({
      code: 'unresolved_placeholder',
      message: 'Remove unresolved template placeholders ({{...}} or [insert ...]) before approving.',
      location: 'body',
    });
  }

  const subjectLower = subject.toLowerCase();
  for (const phrase of BANNED_SPAM_PHRASES) {
    if (subjectLower.includes(phrase) || bodyLower.includes(phrase)) {
      errors.push({
        code: 'spam_phrase',
        message: `Remove hype/spam phrase "${phrase}".`,
        location: 'body',
      });
    }
  }

  if (INVENTED_REVENUE_CLAIM_REGEX.test(subject) || INVENTED_REVENUE_CLAIM_REGEX.test(body)) {
    errors.push({
      code: 'revenue_claim',
      message: 'Remove unsupported financial or revenue projection claims.',
      location: 'body',
    });
  }

  const capsWords = (subject + ' ' + body).match(/\b[A-Z]{4,}\b/g) ?? [];
  const filteredCaps = capsWords.filter((w) => w !== 'STOP' && w !== 'HTML' && w !== 'HTTPS');
  if (filteredCaps.length >= 2) {
    warnings.push({
      code: 'excessive_caps',
      message: `Reduce ALL CAPS words (${filteredCaps.slice(0, 3).join(', ')}).`,
      location: 'body',
    });
  }

  const exclamationCount = (subject + body).split('!').length - 1;
  if (exclamationCount >= 2) {
    warnings.push({
      code: 'exclamation_spam',
      message: 'Avoid multiple exclamation marks in consultative outreach.',
      location: 'body',
    });
  }

  const urls = body.match(/https?:\/\/[^\s]+/gi) ?? [];
  if (urls.length > 2) {
    warnings.push({
      code: 'too_many_links',
      message: 'Keep outreach emails to at most 1–2 links for better deliverability.',
      location: 'body',
    });
  }

  const wordCount = body ? body.split(/\s+/).length : 0;
  if (wordCount > 240) {
    warnings.push({
      code: 'body_verbose',
      message: `Body is ${wordCount} words; shorter emails (<200 words) convert better.`,
      location: 'body',
    });
  }

  return {
    passed: errors.length === 0,
    errors,
    warnings,
  };
}
