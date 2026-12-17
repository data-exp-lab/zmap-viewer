import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { DesktopBridge } from '../../src/desktop';

// The page's only way to the main process. Each call is one fixed IPC message; the main process
// checks the sender and the arguments.
const bridge: DesktopBridge = {
  openDatasetFolder: () => ipcRenderer.invoke('zmap:open-dataset-folder'),
  // The path comes from the File itself, so the page cannot name an arbitrary folder.
  openDroppedFolder: (file) => ipcRenderer.invoke('zmap:open-dropped-folder', webUtils.getPathForFile(file)),
  openScene: () => ipcRenderer.invoke('zmap:open-scene'),
  saveScene: (viewJson, saveAs) => ipcRenderer.invoke('zmap:save-scene', String(viewJson), saveAs === true),
  takeSceneView: () => ipcRenderer.invoke('zmap:take-scene-view'),
  setEdited: (edited) => ipcRenderer.send('zmap:set-edited', edited === true),
  onSaveRequest(listener) {
    const handler = (_e: unknown, saveAs: unknown): void => listener(saveAs === true);
    ipcRenderer.on('zmap:save-request', handler);
    return () => ipcRenderer.removeListener('zmap:save-request', handler);
  },
};

contextBridge.exposeInMainWorld('zmapDesktop', bridge);
