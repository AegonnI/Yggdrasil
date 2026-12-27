import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('desktop', {
  exportBook: () => ipcRenderer.invoke('book:pdf'),
  openMapCredits: () => ipcRenderer.invoke('map:credits'),
  openGoogleMaps: (query: string) => ipcRenderer.invoke('map:google', query),
  searchPlaces: (query: string, near?: {latitude:number; longitude:number}) => ipcRenderer.invoke('map:search', query, near),
  recent: () => ipcRenderer.invoke('project:recent'),
  open: (path?: string) => ipcRenderer.invoke('project:open', path),
  save: (project: unknown, saveAs: boolean) => ipcRenderer.invoke('project:save', project, saveAs),
  dirty: (value: boolean) => ipcRenderer.send('project:dirty', value),
  initial: () => ipcRenderer.invoke('project:initial'),
  checkpoint: (snapshot: unknown) => ipcRenderer.invoke('project:checkpoint', snapshot),
  checkpointView: (id: string, view: unknown) => ipcRenderer.invoke('project:checkpoint-view', id, view),
  recordUsage: (batch: unknown) => ipcRenderer.invoke('usage:record', batch),
  clearRecovery: () => ipcRenderer.invoke('project:recovery-clear'),
  onRecoveryError: (callback: (text: string) => void) => ipcRenderer.on('project:recovery-error', (_, text: string) => callback(text)),
  onSaveBeforeClose: (callback: () => void) => ipcRenderer.on('project:save-before-close', () => callback()),
  closeSaved: () => ipcRenderer.send('project:close-saved')
});
