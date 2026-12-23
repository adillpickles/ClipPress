import type { RemoteRpcApi, StartupInfoReply } from '../main/index.ts';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ipcRenderer } = require('electron');

const apiProxy = new Proxy(
  {} as RemoteRpcApi,
  {
    get(_target, method: keyof RemoteRpcApi) {
      return (...args: unknown[]) => (
        ipcRenderer.invoke('__electron_rpc__', method, args)
      );
    },
  },
);

// todo use contextBridge instead once we get rid of @electron/remote
// @ts-expect-error we don't need to type this
window.electron = apiProxy;

// The page's one blocking call at start (see startupInfo.ts).
const reply = ipcRenderer.sendSync('get-startup-info') as StartupInfoReply;
if ('error' in reply) throw new Error(`Failed to get what the page needs to start: ${reply.error}`);
// @ts-expect-error we don't need to type this either
window.startupInfo = reply.info;
// contextBridge.exposeInMainWorld('electron', apiProxy);
