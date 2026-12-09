import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getAutoUpdatePolicy } from '../../src/main/hardening/auto-update';
import { IPC_CHANNELS } from '../../src/shared/ipc-contract';
import {
  parseConfirmRestoreBackupInput,
  parseCorrectManualReplyInput,
  parseDecideWeightSuggestionInput,
  parseExecuteRetentionSweepInput,
  parseExecuteSingleDeletionInput,
  parseLearningCampaignFilterInput,
  parseRecordManualReplyInput,
} from '../../src/shared/ipc-validation';

describe('Phase 8 IPC validation, privacy, and update security boundaries', () => {
  it('validates reply, learning, restore, and retention IPC payloads strictly with Zod', () => {
    expect(() =>
      parseRecordManualReplyInput({
        businessId: 'biz-1',
        outboundMessageId: 'msg-1',
        outcome: 'interested',
        replyDate: '2026-11-27T10:00:00Z',
        extraField: 'reject-me',
      }),
    ).toThrow(/Unrecognized key/i);

    expect(() =>
      parseCorrectManualReplyInput({
        replyId: 'rep-1',
        outcome: 'not_now',
        replyDate: '2026-11-27T10:00:00Z',
        correctionReason: 'ok',
      }),
    ).toThrow(/Correction reason is required/i);

    expect(() =>
      parseDecideWeightSuggestionInput({
        suggestionId: 'sug-1',
        decision: 'auto_apply',
      }),
    ).toThrow(/Invalid IPC payload/i);

    expect(() =>
      parseConfirmRestoreBackupInput({
        backupRef: 'ref-1',
        confirmationText: 'confirm',
      }),
    ).toThrow(/Invalid IPC payload/i);

    expect(() =>
      parseExecuteRetentionSweepInput({
        reason: 'Cleanup',
        confirmSweep: false,
      }),
    ).toThrow(/Invalid IPC payload/i);

    expect(() =>
      parseExecuteSingleDeletionInput({
        businessId: 'biz-1',
        reason: 'User opt out request',
        confirmDelete: false,
      }),
    ).toThrow(/Invalid IPC payload/i);

    expect(parseLearningCampaignFilterInput(undefined)).toEqual({});

    expect(
      parseConfirmRestoreBackupInput({
        backupRef: 'ref-1',
        confirmationText: 'RESTORE',
      }),
    ).toEqual({
      backupRef: 'ref-1',
      confirmationText: 'RESTORE',
    });
  });

  it('keeps automatic updates explicitly disabled and excludes electron-updater', () => {
    const policy = getAutoUpdatePolicy();
    expect(policy.autoCheckEnabled).toBe(false);
    expect(policy.autoDownloadEnabled).toBe(false);
    expect(policy.autoInstallEnabled).toBe(false);
    expect(policy.provider).toBeNull();
    expect(policy.codeSigningConfigured).toBe(false);
    expect(policy.installerFormat).toBe('nsis-x64');

    const pkgPath = path.resolve(__dirname, '../../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.['electron-updater']).toBeUndefined();
    expect(pkg.devDependencies?.['electron-updater']).toBeUndefined();
  });

  it('exposes narrow Phase 8 IPC channels without Gmail inbox reading permissions or generic shell/SQL channels', () => {
    const channels = Object.values(IPC_CHANNELS);
    expect(
      channels.some((c) => typeof c === 'string' && /(?:^|[:.])(?:sql|exec|shell|eval|inbox)(?:$|\b)/i.test(c)),
    ).toBe(false);

    const oauthPath = path.resolve(__dirname, '../../src/main/gmail/oauth.ts');
    const oauthSource = fs.readFileSync(oauthPath, 'utf8');
    expect(oauthSource).not.toMatch(/gmail\.readonly|gmail\.modify|mail\.google\.com/i);
  });
});
