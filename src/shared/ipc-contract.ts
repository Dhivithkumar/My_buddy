import type { AppStatus, EnqueueDummyJobInput, JobRecord, ListJobsInput } from './schemas';

export const IPC_CHANNELS = {
  APP_GET_STATUS: 'buddy:app:get-status',
  JOBS_ENQUEUE_DUMMY: 'buddy:jobs:enqueue-dummy',
  JOBS_LIST_RECENT: 'buddy:jobs:list-recent',
  EVENT_STATUS_UPDATE: 'buddy:event:status-update',
} as const;

export interface BuddyApi {
  app: {
    getStatus: () => Promise<AppStatus>;
  };
  jobs: {
    enqueueDummy: (input: EnqueueDummyJobInput) => Promise<JobRecord>;
    listRecent: (input?: ListJobsInput) => Promise<JobRecord[]>;
  };
  events: {
    onStatusUpdate: (listener: (status: AppStatus) => void) => () => void;
  };
}
