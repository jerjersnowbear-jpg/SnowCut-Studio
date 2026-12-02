'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_e, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('snow', {
  pickMedia: () => ipcRenderer.invoke('pick-media'),
  kindOf: (p) => ipcRenderer.invoke('kind-of', p),
  localAiRun: (action,p) => ipcRenderer.invoke('local-ai-run',action,p),
  localAiCancel: () => ipcRenderer.invoke('local-ai-cancel'),
  probe: (p) => ipcRenderer.invoke('probe', p),
  thumbnail: (p, kind, duration) => ipcRenderer.invoke('thumbnail', p, kind, duration),
  waveform: (p) => ipcRenderer.invoke('waveform', p),
  makeProxy: (p, opts) => ipcRenderer.invoke('make-proxy', p, opts),
  fileExists: (p) => ipcRenderer.invoke('file-exists', p),
  saveProject: (json, filePath, saveAs) => ipcRenderer.invoke('save-project', json, filePath, saveAs),
  openProject: (p) => ipcRenderer.invoke('open-project', p),
  pendingOpen: () => ipcRenderer.invoke('pending-open'),
  relinkMedia: (name) => ipcRenderer.invoke('relink-media', name),
  pickLut: () => ipcRenderer.invoke('pick-lut'),
  readLut: (p) => ipcRenderer.invoke('read-lut', p),
  pickExportPath: (name) => ipcRenderer.invoke('pick-export-path', name),
  startExport: (job, files) => ipcRenderer.invoke('start-export', job, files),
  cancelExport: () => ipcRenderer.invoke('cancel-export'),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  setDirty: (d) => ipcRenderer.invoke('set-dirty', d),
  setTitle: (t) => ipcRenderer.invoke('set-title', t),
  closeNow: () => ipcRenderer.invoke('close-now'),
  appInfo: () => ipcRenderer.invoke('app-info'),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },
  beats: (p) => ipcRenderer.invoke('beats', p),
  colorStats: (p, kind, a, b) => ipcRenderer.invoke('color-stats', p, kind, a, b),
  stabilize: (p) => ipcRenderer.invoke('stabilize', p),
  cleanAudio: (p, level) => ipcRenderer.invoke('clean-audio', p, level),
  captions: (job, files, opts) => ipcRenderer.invoke('captions', job, files, opts),
  whisperStatus: (model) => ipcRenderer.invoke('whisper-status', model),
  offlineModelStatus:()=>ipcRenderer.invoke('offline-model-status'),
  offlineModelInstall:(kind,id)=>ipcRenderer.invoke('offline-model-install',kind,id),
  offlineModelFolder:()=>ipcRenderer.invoke('offline-model-folder'),
  ttsVoices: (engine) => ipcRenderer.invoke('tts-voices', engine),
  ttsSpeak: (opts) => ipcRenderer.invoke('tts-speak', opts),
  setSecret: (name, value) => ipcRenderer.invoke('set-secret', name, value),
  hasSecret: (name) => ipcRenderer.invoke('has-secret', name),
  platform: () => ipcRenderer.invoke('platform'),
  pickImage: () => ipcRenderer.invoke('pick-image'),
  resolveRel: (projectPath, rel) => ipcRenderer.invoke('resolve-rel', projectPath, rel),
  collect: (name, files) => ipcRenderer.invoke('collect', name, files),
  saveText: (name, text, ext) => ipcRenderer.invoke('save-text', name, text, ext),
  writeProject: (p, json) => ipcRenderer.invoke('write-project', p, json),
  transcribeMedia: (p, opts) => ipcRenderer.invoke('transcribe-media', p, opts),
  detectSilence: (p, opts) => ipcRenderer.invoke('detect-silence', p, opts),
  detectScenes: (p, opts) => ipcRenderer.invoke('detect-scenes', p, opts),
  syncAudio: (ref, other, opts) => ipcRenderer.invoke('sync-audio', ref, other, opts),
  freezeFrame: (p, t) => ipcRenderer.invoke('freeze-frame', p, t),
  reverseClip: (p, a, d, hasAudio) => ipcRenderer.invoke('reverse-clip', p, a, d, hasAudio),
  saveRecording: (bytes, name) => ipcRenderer.invoke('save-recording', bytes, name),
  listSfx: () => ipcRenderer.invoke('list-sfx'),
  brandKit: () => ipcRenderer.invoke('brand-kit'),
  saveBrandKit: (kit) => ipcRenderer.invoke('save-brand-kit', kit),
  pickFont: () => ipcRenderer.invoke('pick-font'),
  pickFile: (title, exts) => ipcRenderer.invoke('pick-file', title, exts),
  translate: (texts, target, source) => ipcRenderer.invoke('translate', texts, target, source),
  ytStatus: () => ipcRenderer.invoke('yt-status'),
  ytConnect: (opts) => ipcRenderer.invoke('yt-connect', opts),
  ytDisconnect: () => ipcRenderer.invoke('yt-disconnect'),
  ytUpload: (opts) => ipcRenderer.invoke('yt-upload', opts),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  saveImage: (name, dataUrl) => ipcRenderer.invoke('save-image', name, dataUrl),
  tempImage: (name, dataUrl) => ipcRenderer.invoke('temp-image', name, dataUrl),
  tempText: (name, text) => ipcRenderer.invoke('temp-text', name, text),
  writeBeside: (videoPath, suffix, text) => ipcRenderer.invoke('write-beside', videoPath, suffix, text),
  onTaskProgress: on('task-progress'),
  onExportProgress: on('export-progress'),
  onProxyProgress: on('proxy-progress'),
  onSaveAndClose: on('save-and-close'),
  onOpenProjectFile: on('open-project-file'),
});
