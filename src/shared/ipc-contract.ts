import type {
  AppStatus,
  CampaignRecord,
  CampaignTemplateRecord,
  CategoryLoadResult,
  CreateCampaignFromTemplateInput,
  CreateCampaignInput,
  CreateServiceInput,
  CreateTemplateInput,
  DuplicateCampaignInput,
  DuplicateTemplateInput,
  EnqueueDummyJobInput,
  JobRecord,
  ListJobsInput,
  PlaybookLoadResult,
  PlaybookRecord,
  PlaybookValidationResult,
  ProfileSettings,
  ProfileSettingsInput,
  ServiceRecord,
  SetServiceActiveInput,
  UpdateCampaignInput,
  UpdatePlaybookInput,
  UpdateServiceInput,
  UpdateTemplateInput,
  ValidatePlaybookInput,
} from './schemas';

export const IPC_CHANNELS = {
  // Phase 0
  APP_GET_STATUS: 'buddy:app:get-status',
  JOBS_ENQUEUE_DUMMY: 'buddy:jobs:enqueue-dummy',
  JOBS_LIST_RECENT: 'buddy:jobs:list-recent',
  EVENT_STATUS_UPDATE: 'buddy:event:status-update',

  // Phase 1: Services
  SERVICES_LIST: 'buddy:services:list',
  SERVICES_CREATE: 'buddy:services:create',
  SERVICES_UPDATE: 'buddy:services:update',
  SERVICES_SET_ACTIVE: 'buddy:services:set-active',

  // Phase 1: Categories & Playbooks
  CATALOG_LIST_CATEGORIES: 'buddy:catalog:list-categories',
  CATALOG_LIST_PLAYBOOKS: 'buddy:catalog:list-playbooks',
  CATALOG_GET_PLAYBOOK: 'buddy:catalog:get-playbook',
  CATALOG_VALIDATE_PLAYBOOK: 'buddy:catalog:validate-playbook',
  CATALOG_UPDATE_PLAYBOOK: 'buddy:catalog:update-playbook',
  CATALOG_RESET_PLAYBOOK: 'buddy:catalog:reset-playbook',

  // Phase 1: Campaigns
  CAMPAIGNS_LIST: 'buddy:campaigns:list',
  CAMPAIGNS_GET: 'buddy:campaigns:get',
  CAMPAIGNS_CREATE: 'buddy:campaigns:create',
  CAMPAIGNS_UPDATE: 'buddy:campaigns:update',
  CAMPAIGNS_DUPLICATE: 'buddy:campaigns:duplicate',
  CAMPAIGNS_DELETE: 'buddy:campaigns:delete',

  // Phase 1: Templates
  TEMPLATES_LIST: 'buddy:templates:list',
  TEMPLATES_CREATE: 'buddy:templates:create',
  TEMPLATES_UPDATE: 'buddy:templates:update',
  TEMPLATES_DUPLICATE: 'buddy:templates:duplicate',
  TEMPLATES_DELETE: 'buddy:templates:delete',
  TEMPLATES_CREATE_CAMPAIGN: 'buddy:templates:create-campaign',

  // Phase 1: Settings
  SETTINGS_GET_PROFILE: 'buddy:settings:get-profile',
  SETTINGS_UPDATE_PROFILE: 'buddy:settings:update-profile',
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
  services: {
    list: () => Promise<ServiceRecord[]>;
    create: (input: CreateServiceInput) => Promise<ServiceRecord>;
    update: (input: UpdateServiceInput) => Promise<ServiceRecord>;
    setActive: (input: SetServiceActiveInput) => Promise<ServiceRecord>;
  };
  catalog: {
    listCategories: () => Promise<CategoryLoadResult>;
    listPlaybooks: () => Promise<PlaybookLoadResult>;
    getPlaybook: (categoryCode: string) => Promise<PlaybookRecord>;
    validatePlaybook: (input: ValidatePlaybookInput) => Promise<PlaybookValidationResult>;
    updatePlaybook: (input: UpdatePlaybookInput) => Promise<PlaybookRecord>;
    resetPlaybook: (categoryCode: string) => Promise<PlaybookRecord>;
  };
  campaigns: {
    list: () => Promise<CampaignRecord[]>;
    get: (id: string) => Promise<CampaignRecord>;
    create: (input: CreateCampaignInput) => Promise<CampaignRecord>;
    update: (input: UpdateCampaignInput) => Promise<CampaignRecord>;
    duplicate: (input: DuplicateCampaignInput) => Promise<CampaignRecord>;
    delete: (id: string) => Promise<{ deleted: boolean }>;
  };
  templates: {
    list: () => Promise<CampaignTemplateRecord[]>;
    create: (input: CreateTemplateInput) => Promise<CampaignTemplateRecord>;
    update: (input: UpdateTemplateInput) => Promise<CampaignTemplateRecord>;
    duplicate: (input: DuplicateTemplateInput) => Promise<CampaignTemplateRecord>;
    delete: (id: string) => Promise<{ deleted: boolean }>;
    createCampaignFromTemplate: (
      input: CreateCampaignFromTemplateInput,
    ) => Promise<CampaignRecord>;
  };
  settings: {
    getProfile: () => Promise<ProfileSettings | null>;
    updateProfile: (input: ProfileSettingsInput) => Promise<ProfileSettings>;
  };
}
