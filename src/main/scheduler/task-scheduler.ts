import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Logger } from 'pino';

const execFileAsync = promisify(execFile);

export const DAILY_LEAD_DROP_TASK_NAME = 'MyBuddyAI\\DailyLeadDrop';
export const DAILY_LEAD_DROP_CLI_FLAG = '--daily-lead-drop';

export interface SchedulerExecResult {
  stdout: string;
  stderr: string;
}

export type SchtasksExecRunner = (
  file: 'schtasks.exe',
  args: readonly string[],
) => Promise<SchedulerExecResult>;

export interface TaskSchedulerStatus {
  supported: boolean;
  packaged: boolean;
  taskName: string;
  registered: boolean;
  enabledInOs: boolean;
  registeredExePath: string | null;
  currentExePath: string;
  pathMatches: boolean;
  nextRunInfo: string | null;
  lastOsResult: string | null;
  error: string | null;
}

const defaultRunner: SchtasksExecRunner = async (file, args) => {
  const { stdout, stderr } = await execFileAsync(file, [...args], {
    windowsHide: true,
    timeout: 10_000,
    encoding: 'utf8',
  });
  return { stdout: stdout ?? '', stderr: stderr ?? '' };
};

export function sanitizeExePathForSchtasks(exePath: string): string {
  const trimmed = exePath.trim();
  if (!trimmed || /[\r\n"&|<>^]/.test(trimmed)) {
    throw new Error('Executable path contains unsafe characters for Windows Task Scheduler.');
  }
  return trimmed;
}

export function buildScheduledTaskCommand(exePath: string): string {
  const safePath = sanitizeExePathForSchtasks(exePath);
  return `"${safePath}" ${DAILY_LEAD_DROP_CLI_FLAG}`;
}

export function extractExePathFromTaskCommand(command: string): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"')) {
    const closeQuote = trimmed.indexOf('"', 1);
    if (closeQuote > 1) {
      return trimmed.slice(1, closeQuote);
    }
  }
  const flagIdx = trimmed.indexOf(DAILY_LEAD_DROP_CLI_FLAG);
  if (flagIdx > 0) {
    return trimmed.slice(0, flagIdx).trim();
  }
  return trimmed.split(/\s+/)[0] ?? null;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Narrow Main-process wrapper for Windows Task Scheduler (`schtasks.exe`).
 * Uses strict literal argument arrays + `windowsHide: true` + NO shell.
 * Never accepts paths or arguments supplied from renderer IPC.
 */
export class WindowsTaskScheduler {
  constructor(
    private readonly options: {
      currentExePath: string;
      isPackaged: boolean;
      platform?: NodeJS.Platform;
      runner?: SchtasksExecRunner;
      logger?: Logger;
    },
  ) {}

  private get runner(): SchtasksExecRunner {
    return this.options.runner ?? defaultRunner;
  }

  private get isSupportedPlatform(): boolean {
    return (this.options.platform ?? process.platform) === 'win32';
  }

  async getStatus(): Promise<TaskSchedulerStatus> {
    const base: TaskSchedulerStatus = {
      supported: this.isSupportedPlatform,
      packaged: this.options.isPackaged,
      taskName: DAILY_LEAD_DROP_TASK_NAME,
      registered: false,
      enabledInOs: false,
      registeredExePath: null,
      currentExePath: this.options.currentExePath,
      pathMatches: false,
      nextRunInfo: 'At next Windows user login (when enabled)',
      lastOsResult: null,
      error: null,
    };

    if (!this.isSupportedPlatform) {
      return {
        ...base,
        error: 'Windows Task Scheduler is supported only on Windows.',
      };
    }

    try {
      const { stdout } = await this.runner('schtasks.exe', [
        '/Query',
        '/TN',
        DAILY_LEAD_DROP_TASK_NAME,
        '/FO',
        'CSV',
        '/V',
        '/NH',
      ]);

      const firstLine = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0);
      if (!firstLine) {
        return base;
      }

      const cols = parseCsvLine(firstLine);
      // Standard schtasks /V /FO CSV column positions:
      // col 3 = Scheduled Task State / Status, col 6 = Last Result, col 8 = Task To Run
      const statusCol = cols[3] ?? '';
      const lastResultCol = cols[6] ?? null;
      const commandCol = cols[8] ?? '';
      const registeredExePath = extractExePathFromTaskCommand(commandCol);
      const pathMatches =
        Boolean(registeredExePath) &&
        registeredExePath!.toLowerCase() === this.options.currentExePath.toLowerCase();

      return {
        ...base,
        registered: true,
        enabledInOs: !/disabled/i.test(statusCol),
        registeredExePath,
        pathMatches,
        lastOsResult: lastResultCol,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/cannot find|not found|ERROR:\s*The system cannot find/i.test(msg)) {
        return base;
      }
      this.options.logger?.warn({ err: msg }, 'Failed querying Windows scheduled task');
      return {
        ...base,
        error: msg,
      };
    }
  }

  async enableLoginTask(): Promise<TaskSchedulerStatus> {
    if (!this.isSupportedPlatform) {
      throw new Error('Windows Task Scheduler is supported only on Windows.');
    }
    if (!this.options.isPackaged) {
      return {
        ...(await this.getStatus()),
        error:
          'Login task registration requires a packaged Windows build; Daily Lead Drop config is saved and you can run cycles manually.',
      };
    }

    const command = buildScheduledTaskCommand(this.options.currentExePath);
    await this.runner('schtasks.exe', [
      '/Create',
      '/SC',
      'ONLOGON',
      '/RL',
      'LIMITED',
      '/TN',
      DAILY_LEAD_DROP_TASK_NAME,
      '/TR',
      command,
      '/F',
    ]);
    return this.getStatus();
  }

  async disableLoginTask(): Promise<TaskSchedulerStatus> {
    if (!this.isSupportedPlatform) {
      return this.getStatus();
    }
    try {
      await this.runner('schtasks.exe', [
        '/Delete',
        '/TN',
        DAILY_LEAD_DROP_TASK_NAME,
        '/F',
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/cannot find|not found/i.test(msg)) {
        throw err;
      }
    }
    return this.getStatus();
  }

  async repairIfPathDrifted(shouldBeEnabled: boolean): Promise<TaskSchedulerStatus> {
    const status = await this.getStatus();
    if (!this.isSupportedPlatform || !this.options.isPackaged || !shouldBeEnabled) {
      return status;
    }
    if (!status.registered || !status.pathMatches || !status.enabledInOs) {
      return this.enableLoginTask();
    }
    return status;
  }
}
