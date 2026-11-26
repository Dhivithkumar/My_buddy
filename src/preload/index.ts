import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS, type BuddyApi } from '../shared/ipc-contract';
import type { AppStatus, EnqueueDummyJobInput, ListJobsInput } from '../shared/schemas';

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
};

contextBridge.exposeInMainWorld('buddy', buddyApi);
