import type { SqliteDatabase } from '../../db/client';
import { RetentionRepository } from '../../db/repo/retention-repo';
import type {
  DeletionRequestRecord,
  RetentionExecutionResult,
  RetentionPreviewResult,
} from '../../shared/types';

export class MainRetentionService {
  constructor(
    private readonly getCurrentDb: () => SqliteDatabase,
    private readonly getArtifactsDir: () => string,
  ) {}

  previewTwelveMonthEligible(nowIso?: string): RetentionPreviewResult {
    return new RetentionRepository(this.getCurrentDb()).previewTwelveMonthEligible(nowIso);
  }

  listDeletionRequests(): DeletionRequestRecord[] {
    return new RetentionRepository(this.getCurrentDb()).listDeletionRequests();
  }

  executeRetentionSweep(input: {
    businessIds?: readonly string[];
    reason: string;
    nowIso?: string;
  }): RetentionExecutionResult {
    return new RetentionRepository(this.getCurrentDb()).executeRetentionScrub({
      scope: 'retention_12m_sweep',
      businessIds: input.businessIds,
      reason: input.reason,
      artifactsRootDir: this.getArtifactsDir(),
      nowIso: input.nowIso,
    });
  }

  executeSingleDeletionRequest(input: {
    businessId: string;
    reason: string;
    nowIso?: string;
  }): RetentionExecutionResult {
    return new RetentionRepository(this.getCurrentDb()).executeRetentionScrub({
      scope: 'single_prospect',
      businessIds: [input.businessId],
      reason: input.reason,
      artifactsRootDir: this.getArtifactsDir(),
      nowIso: input.nowIso,
    });
  }
}
