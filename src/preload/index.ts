import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS, type BuddyApi } from '../shared/ipc-contract';
import type {
  AppStatus,
  CreateCampaignFromTemplateInput,
  CreateCampaignInput,
  CreateServiceInput,
  CreateTemplateInput,
  DuplicateCampaignInput,
  DuplicateTemplateInput,
  EnqueueDummyJobInput,
  ListJobsInput,
  ProfileSettingsInput,
  SetServiceActiveInput,
  UpdateCampaignInput,
  UpdatePlaybookInput,
  UpdateServiceInput,
  UpdateTemplateInput,
  ValidatePlaybookInput,
} from '../shared/schemas';

const buddyApi: BuddyApi = {
  app: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_STATUS),
  },
  jobs: {
    enqueueDummy: (input: EnqueueDummyJobInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.JOBS_ENQUEUE_DUMMY, input),
    listRecent: (input?: ListJobsInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.JOBS_LIST_RECENT, input),
  },
  events: {
    onStatusUpdate: (listener: (status: AppStatus) => void) => {
      const handler = (_event: IpcRendererEvent, status: AppStatus) => {
        listener(status);
      };
      ipcRenderer.on(IPC_CHANNELS.EVENT_STATUS_UPDATE, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.EVENT_STATUS_UPDATE, handler);
      };
    },
  },
  services: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.SERVICES_LIST),
    create: (input: CreateServiceInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SERVICES_CREATE, input),
    update: (input: UpdateServiceInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SERVICES_UPDATE, input),
    setActive: (input: SetServiceActiveInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SERVICES_SET_ACTIVE, input),
  },
  catalog: {
    listCategories: () => ipcRenderer.invoke(IPC_CHANNELS.CATALOG_LIST_CATEGORIES),
    listPlaybooks: () => ipcRenderer.invoke(IPC_CHANNELS.CATALOG_LIST_PLAYBOOKS),
    getPlaybook: (categoryCode: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_GET_PLAYBOOK, { categoryCode }),
    validatePlaybook: (input: ValidatePlaybookInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_VALIDATE_PLAYBOOK, input),
    updatePlaybook: (input: UpdatePlaybookInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_UPDATE_PLAYBOOK, input),
    resetPlaybook: (categoryCode: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_RESET_PLAYBOOK, { categoryCode }),
  },
  campaigns: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_LIST),
    get: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_GET, { id }),
    create: (input: CreateCampaignInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_CREATE, input),
    update: (input: UpdateCampaignInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_UPDATE, input),
    duplicate: (input: DuplicateCampaignInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_DUPLICATE, input),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_DELETE, { id }),
  },
  templates: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_LIST),
    create: (input: CreateTemplateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_CREATE, input),
    update: (input: UpdateTemplateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_UPDATE, input),
    duplicate: (input: DuplicateTemplateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_DUPLICATE, input),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_DELETE, { id }),
    createCampaignFromTemplate: (input: CreateCampaignFromTemplateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_CREATE_CAMPAIGN, input),
  },
  settings: {
    getProfile: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_PROFILE),
    updateProfile: (input: ProfileSettingsInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE_PROFILE, input),
  },
};

contextBridge.exposeInMainWorld('buddy', buddyApi);
