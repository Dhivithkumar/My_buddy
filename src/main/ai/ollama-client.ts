import os from 'node:os';
import {
  AiProviderError,
  buildOllamaOpenAiChatBody,
  DEFAULT_OLLAMA_MODEL,
  OLLAMA_MIN_FREE_RAM_MB,
  parseOllamaOpenAiChatResponse,
  parseOllamaTagsResponse,
  validateOllamaEndpoint,
  type AiBatchRequest,
  type AiProviderAdapter,
  type AiProviderResult,
} from '../../core/ai';

const BYTES_PER_MB = 1024 * 1024;

export interface OllamaResourceGuards {
  getFreeSystemMb: () => number;
  isMemoryGuardPaused: () => boolean;
  isHeavyJobActive: () => boolean;
  isRenderWindowActive: () => boolean;
}

export class OllamaClient implements AiProviderAdapter {
  readonly id = 'ollama';
  readonly model: string;
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly guards: OllamaResourceGuards;
  private inferenceInProgress = false;

  constructor(options: {
    endpoint: string;
    model?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    guards?: Partial<OllamaResourceGuards>;
  }) {
    this.endpoint = validateOllamaEndpoint(options.endpoint);
    this.model = options.model?.trim() || DEFAULT_OLLAMA_MODEL;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.guards = {
      getFreeSystemMb:
        options.guards?.getFreeSystemMb ??
        (() => Math.round(os.freemem() / BYTES_PER_MB)),
      isMemoryGuardPaused: options.guards?.isMemoryGuardPaused ?? (() => false),
      isHeavyJobActive: options.guards?.isHeavyJobActive ?? (() => false),
      isRenderWindowActive: options.guards?.isRenderWindowActive ?? (() => false),
    };
  }

  checkResourceEligibility(): { ready: boolean; reason: string } {
    if (this.inferenceInProgress) {
      return { ready: false, reason: 'Another local Ollama inference is already running.' };
    }
    if (this.guards.isHeavyJobActive()) {
      return { ready: false, reason: 'Local Ollama deferred while heavy DuckDB/discovery job is active.' };
    }
    if (this.guards.isRenderWindowActive()) {
      return { ready: false, reason: 'Local Ollama deferred while hidden render window is open.' };
    }
    if (this.guards.isMemoryGuardPaused()) {
      return { ready: false, reason: 'System memory guard paused (< 2 GB free RAM); aborting local inference.' };
    }
    const freeMb = this.guards.getFreeSystemMb();
    if (freeMb < OLLAMA_MIN_FREE_RAM_MB) {
      return {
        ready: false,
        reason: `Free RAM (${freeMb} MB) below ${OLLAMA_MIN_FREE_RAM_MB} MB threshold required for local Qwen3 inference.`,
      };
    }
    return { ready: true, reason: `OK (${freeMb} MB free RAM)` };
  }

  async checkServerAndModel(): Promise<{
    reachable: boolean;
    modelAvailable: boolean;
    availableModels: string[];
    error: string | null;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await this.fetchImpl(`${this.endpoint}/api/tags`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) {
        return {
          reachable: false,
          modelAvailable: false,
          availableModels: [],
          error: `Ollama HTTP ${res.status}`,
        };
      }
      const raw = (await res.json()) as unknown;
      const availableModels = parseOllamaTagsResponse(raw);
      const normalizedTarget = this.model.toLowerCase();
      const modelAvailable = availableModels.some(
        (m) => m.toLowerCase() === normalizedTarget || m.toLowerCase().startsWith(`${normalizedTarget}:`),
      );
      return {
        reachable: true,
        modelAvailable,
        availableModels,
        error: modelAvailable
          ? null
          : `Model "${this.model}" not installed locally in Ollama. Run "ollama pull ${this.model}" manually if desired.`,
      };
    } catch (err) {
      return {
        reachable: false,
        modelAvailable: false,
        availableModels: [],
        error: err instanceof Error ? err.message : 'Local Ollama server is unreachable.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async generateBatchDrafts(request: AiBatchRequest): Promise<AiProviderResult> {
    if (request.signal?.aborted) {
      throw new AiProviderError({
        code: 'cancelled',
        providerId: 'ollama',
        message: 'Local Ollama request cancelled',
        retryable: false,
      });
    }

    const preCheck = this.checkResourceEligibility();
    if (!preCheck.ready) {
      throw new AiProviderError({
        code: 'resource_guard',
        providerId: 'ollama',
        message: preCheck.reason,
        retryable: true,
      });
    }

    const activeModel = request.model?.trim() || this.model;
    const body = buildOllamaOpenAiChatBody(request, activeModel);

    this.inferenceInProgress = true;
    const controller = new AbortController();
    let timedOut = false;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    const onCallerAbort = () => controller.abort(new Error('Local Ollama request cancelled'));
    request.signal?.addEventListener('abort', onCallerAbort, { once: true });

    // Recheck memory mid-inference (Decision 5) every 1500 ms so memory pressure aborts safely
    const memWatcher = setInterval(() => {
      if (
        this.guards.isMemoryGuardPaused() ||
        this.guards.getFreeSystemMb() < 2048
      ) {
        controller.abort(new Error('Aborted local Ollama inference due to low free RAM pressure.'));
      }
    }, 1500);

    const startedMs = Date.now();
    try {
      const response = await this.fetchImpl(`${this.endpoint}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      // Re-verify memory immediately after response arrival before accepting output
      if (this.guards.isMemoryGuardPaused() || this.guards.getFreeSystemMb() < 2048) {
        throw new AiProviderError({
          code: 'resource_guard',
          providerId: 'ollama',
          message: 'Memory guard triggered during local Ollama inference.',
          retryable: true,
        });
      }

      if (!response.ok) {
        throw new AiProviderError({
          code: response.status >= 500 ? 'server_error' : 'network_error',
          providerId: 'ollama',
          status: response.status,
          message: `Ollama returned HTTP ${response.status}.`,
          retryable: true,
        });
      }

      const raw = (await response.json()) as unknown;
      return parseOllamaOpenAiChatResponse(raw, activeModel, Date.now() - startedMs);
    } catch (err) {
      if (request.signal?.aborted) {
        throw new AiProviderError({
          code: 'cancelled',
          providerId: 'ollama',
          message: 'Local Ollama request cancelled',
          retryable: false,
        });
      }
      if (err instanceof AiProviderError) {
        throw err;
      }
      if (timedOut) {
        throw new AiProviderError({
          code: 'timeout',
          providerId: 'ollama',
          message: `Ollama request timeout after ${this.timeoutMs}ms.`,
          retryable: true,
        });
      }
      throw err;
    } finally {
      clearInterval(memWatcher);
      clearTimeout(timeoutTimer);
      request.signal?.removeEventListener('abort', onCallerAbort);
      this.inferenceInProgress = false;
    }
  }
}
