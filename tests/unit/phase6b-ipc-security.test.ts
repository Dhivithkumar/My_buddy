import { describe, expect, it, vi } from 'vitest';
import { buildGmailAuthorizationUrl } from '../../src/main/gmail/oauth';

vi.mock('electron', () => ({
  shell: { openExternal: vi.fn() },
}));
import {
  DAILY_LEAD_DROP_CLI_FLAG,
  DAILY_LEAD_DROP_TASK_NAME,
  WindowsTaskScheduler,
} from '../../src/main/scheduler/task-scheduler';
import {
  parseAuthorizeScheduledSendInput,
  parseCountryCompliancePolicyUpdateInput,
  parseMarketCellCreateInput,
  parseOutreachLimitsUpdateInput,
  parseSetBusinessLegalVerificationInput,
} from '../../src/shared/ipc-validation';

describe('Phase 6b IPC Validation, Task Scheduler Security & Minimal OAuth Scopes', () => {
  it('validates Zod schemas cleanly and enforces max 20/day cap & legal disclaimer acknowledgement', () => {
    expect(
      parseMarketCellCreateInput({
        countryCode: 'in',
        city: 'Bengaluru',
        categoryCode: 'dental',
      }),
    ).toMatchObject({
      countryCode: 'IN',
      city: 'Bengaluru',
      categoryCode: 'dental',
      enabled: true,
    });

    expect(() =>
      parseMarketCellCreateInput({
        countryCode: 'INDIA',
        city: 'Bengaluru',
        categoryCode: 'dental',
      }),
    ).toThrow();

    expect(() =>
      parseOutreachLimitsUpdateInput({
        dailySendCap: 25,
        minSendIntervalSeconds: 120,
        allowedCountries: ['IN'],
      }),
    ).toThrow();

    expect(() =>
      parseCountryCompliancePolicyUpdateInput({
        allowDefault: ['IN'],
        manualApproval: ['SG'],
        excluded: ['DE'],
        acknowledgeLegalDisclaimer: false,
      }),
    ).toThrow();

    expect(() =>
      parseAuthorizeScheduledSendInput({
        draftId: 'd1',
        confirmToken: 'short',
      }),
    ).toThrow();

    expect(
      parseSetBusinessLegalVerificationInput({
        businessId: 'biz_1',
        legalKind: 'company',
        verifiedByHuman: true,
        verificationNote: 'Checked Companies House #12345678',
      }).legalKind,
    ).toBe('company');
  });

  it('registers, queries, repairs path drift, and deletes Task Scheduler using literal args only', async () => {
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    let registeredCommand = '';
    let taskExists = false;

    const scheduler = new WindowsTaskScheduler({
      currentExePath: 'C:\\Program Files\\MyBuddyAI\\MyBuddyAI.exe',
      isPackaged: true,
      platform: 'win32',
      runner: vi.fn(async (file, args) => {
        calls.push({ file, args: [...args] });
        if (args[0] === '/Create') {
          taskExists = true;
          const trIdx = args.indexOf('/TR');
          registeredCommand = args[trIdx + 1] ?? '';
          return { stdout: 'SUCCESS', stderr: '' };
        }
        if (args[0] === '/Delete') {
          if (!taskExists) {
            throw new Error('ERROR: The system cannot find the file specified.');
          }
          taskExists = false;
          registeredCommand = '';
          return { stdout: 'SUCCESS', stderr: '' };
        }
        if (args[0] === '/Query') {
          if (!taskExists) {
            throw new Error('ERROR: The system cannot find the file specified.');
          }
          return {
            stdout: `"HOST","${DAILY_LEAD_DROP_TASK_NAME}","Ready","Enabled","","","0","","${registeredCommand.replace(/"/g, '""')}"`,
            stderr: '',
          };
        }
        return { stdout: '', stderr: '' };
      }),
    });

    const initial = await scheduler.getStatus();
    expect(initial.registered).toBe(false);

    const enabled = await scheduler.enableLoginTask();
    expect(enabled.registered).toBe(true);
    expect(enabled.pathMatches).toBe(true);
    expect(calls.some((c) => c.file === 'schtasks.exe' && c.args.includes('/SC') && c.args.includes('ONLOGON'))).toBe(true);
    expect(registeredCommand).toBe(`"C:\\Program Files\\MyBuddyAI\\MyBuddyAI.exe" ${DAILY_LEAD_DROP_CLI_FLAG}`);

    // Simulate updated executable path after upgrade -> repairIfPathDrifted updates cleanly
    const upgradedScheduler = new WindowsTaskScheduler({
      currentExePath: 'C:\\Users\\dhivi\\AppData\\Local\\MyBuddyAI\\app-0.2.0\\MyBuddyAI.exe',
      isPackaged: true,
      platform: 'win32',
      runner: vi.fn(async (file, args) => {
        if (args[0] === '/Query') {
          return {
            stdout: `"HOST","${DAILY_LEAD_DROP_TASK_NAME}","Ready","Enabled","","","0","","""C:\\Old\\MyBuddyAI.exe"" --daily-lead-drop"`,
            stderr: '',
          };
        }
        if (args[0] === '/Create') {
          const trIdx = args.indexOf('/TR');
          registeredCommand = args[trIdx + 1] ?? '';
          return { stdout: 'SUCCESS', stderr: '' };
        }
        return { stdout: '', stderr: '' };
      }),
    });

    await upgradedScheduler.repairIfPathDrifted(true);
    expect(registeredCommand).toContain('app-0.2.0\\MyBuddyAI.exe');

    const disabled = await scheduler.disableLoginTask();
    expect(disabled.registered).toBe(false);
    // Repeated disable when already missing succeeds cleanly without throwing
    await expect(scheduler.disableLoginTask()).resolves.toMatchObject({ registered: false });
  });

  it('requests strictly gmail.send scope and never gmail.readonly', () => {
    const authUrl = new URL(
      buildGmailAuthorizationUrl({
        clientId: '12345.apps.googleusercontent.com',
        redirectUri: 'http://127.0.0.1:41234/callback',
        state: 'state_123',
        codeChallenge: 'challenge_123',
      }),
    );
    const scope = authUrl.searchParams.get('scope') ?? '';
    expect(scope).toBe('https://www.googleapis.com/auth/gmail.send');
    expect(scope).not.toContain('readonly');
  });
});
