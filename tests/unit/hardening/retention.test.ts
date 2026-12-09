import { describe, expect, it } from 'vitest';
import {
  computeRequiredBackupFreeBytes,
  evaluateTwelveMonthRetentionEligibility,
  formatBackupFilename,
  formatSafetyBackupFilename,
  isDailyBackupDue,
} from '../../../src/core/hardening';

describe('Phase 8 retention and backup core predicates', () => {
  const nowIso = '2026-11-27T12:00:00.000Z';
  const over12MonthsIso = '2025-11-01T12:00:00.000Z';
  const under12MonthsIso = '2026-06-01T12:00:00.000Z';

  it('selects Lost >= 12 months and never-qualified Discovered >= 12 months while protecting active CRM stages', () => {
    const lostOld = evaluateTwelveMonthRetentionEligibility(
      {
        businessId: 'b-lost-old',
        displayName: 'Old Lost Clinic',
        status: 'Lost',
        hasQualifiedOrHigherHistory: true,
        hasPendingScheduledSend: false,
        lastTouchedAt: over12MonthsIso,
        lostAt: over12MonthsIso,
        piiScrubbedAt: null,
      },
      nowIso,
    );
    expect(lostOld.eligible).toBe(true);
    expect(lostOld.category).toBe('lost_12m');

    const neverQualifiedOld = evaluateTwelveMonthRetentionEligibility(
      {
        businessId: 'b-disc-old',
        displayName: 'Old Never Qualified',
        status: 'Discovered',
        hasQualifiedOrHigherHistory: false,
        hasPendingScheduledSend: false,
        lastTouchedAt: over12MonthsIso,
        lostAt: null,
        piiScrubbedAt: null,
      },
      nowIso,
    );
    expect(neverQualifiedOld.eligible).toBe(true);
    expect(neverQualifiedOld.category).toBe('not_qualified_12m');

    // Never qualified guard: if Discovered prospect ever reached Qualified earlier, skip automatic retention
    const revertedDiscovered = evaluateTwelveMonthRetentionEligibility(
      {
        businessId: 'b-reverted',
        displayName: 'Previously Qualified',
        status: 'Discovered',
        hasQualifiedOrHigherHistory: true,
        hasPendingScheduledSend: false,
        lastTouchedAt: over12MonthsIso,
        lostAt: null,
        piiScrubbedAt: null,
      },
      nowIso,
    );
    expect(revertedDiscovered.eligible).toBe(false);

    // Recent Lost prospect (< 365 days) must NOT be purged
    const lostRecent = evaluateTwelveMonthRetentionEligibility(
      {
        businessId: 'b-lost-recent',
        displayName: 'Recent Lost',
        status: 'Lost',
        hasQualifiedOrHigherHistory: true,
        hasPendingScheduledSend: false,
        lastTouchedAt: under12MonthsIso,
        lostAt: under12MonthsIso,
        piiScrubbedAt: null,
      },
      nowIso,
    );
    expect(lostRecent.eligible).toBe(false);

    // All active pipeline stages remain protected regardless of age
    for (const stage of ['Qualified', 'Drafted', 'Sent', 'Replied', 'Meeting', 'Won']) {
      const evalActive = evaluateTwelveMonthRetentionEligibility(
        {
          businessId: `b-${stage}`,
          displayName: `${stage} Co`,
          status: stage,
          hasQualifiedOrHigherHistory: true,
          hasPendingScheduledSend: false,
          lastTouchedAt: over12MonthsIso,
          lostAt: null,
          piiScrubbedAt: null,
        },
        nowIso,
      );
      expect(evalActive.eligible).toBe(false);
    }

    // Pending scheduled send & already-scrubbed rows stay excluded
    expect(
      evaluateTwelveMonthRetentionEligibility(
        {
          businessId: 'b-pending',
          displayName: 'Pending Co',
          status: 'Lost',
          hasQualifiedOrHigherHistory: true,
          hasPendingScheduledSend: true,
          lastTouchedAt: over12MonthsIso,
          lostAt: over12MonthsIso,
          piiScrubbedAt: null,
        },
        nowIso,
      ).eligible,
    ).toBe(false);

    expect(
      evaluateTwelveMonthRetentionEligibility(
        {
          businessId: 'b-scrubbed',
          displayName: '[REDACTED_BY_RETENTION]',
          status: 'Lost',
          hasQualifiedOrHigherHistory: true,
          hasPendingScheduledSend: false,
          lastTouchedAt: over12MonthsIso,
          lostAt: over12MonthsIso,
          piiScrubbedAt: '2026-10-01T00:00:00Z',
        },
        nowIso,
      ).eligible,
    ).toBe(false);
  });

  it('computes safe backup filenames, free-space headroom, and 24-hour daily due schedule accurately', () => {
    expect(formatBackupFilename('2026-11-27T10:15:30.123Z', '01ABCDEF')).toBe(
      'my-buddy-backup-20261127-101530Z-01ABCDEF.sqlite',
    );
    expect(formatSafetyBackupFilename('2026-11-27T10:15:30.123Z', '01XYZ')).toBe(
      'pre-restore-safety-20261127-101530Z-01XYZ.sqlite',
    );

    expect(computeRequiredBackupFreeBytes(1024, 1024)).toBe(64 * 1024 * 1024);
    expect(computeRequiredBackupFreeBytes(40 * 1024 * 1024, 20 * 1024 * 1024)).toBe(
      150 * 1024 * 1024,
    );

    expect(isDailyBackupDue(null, nowIso)).toBe(true);
    expect(isDailyBackupDue('2026-11-27T01:00:00.000Z', nowIso)).toBe(false);
    expect(isDailyBackupDue('2026-11-26T11:59:00.000Z', nowIso)).toBe(true);
  });
});
