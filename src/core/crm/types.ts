import type {
  CrmActivityRecord,
  CrmActivityType,
  CrmReminderBucket,
  CrmReminderRecord,
  CrmStageHistoryRecord,
  CrmStageTransitionSource,
  InsightsDashboardDto,
  SharedCrmStage,
} from '../../shared/types';

export type {
  CrmActivityRecord,
  CrmActivityType,
  CrmReminderBucket,
  CrmReminderRecord,
  CrmStageHistoryRecord,
  CrmStageTransitionSource,
  InsightsDashboardDto,
  SharedCrmStage,
};

export const CRM_FUNNEL_STAGES: readonly SharedCrmStage[] = [
  'Discovered',
  'Qualified',
  'Drafted',
  'Sent',
  'Replied',
  'Meeting',
  'Won',
] as const;

export const ALL_CRM_STAGES: readonly SharedCrmStage[] = [
  ...CRM_FUNNEL_STAGES,
  'Lost',
] as const;
