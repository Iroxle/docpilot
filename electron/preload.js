'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const inv = (c) => (...a) => ipcRenderer.invoke(`dp:${c}`, ...a);
const listen = (c) => (cb) => ipcRenderer.on(`dp:${c}`, (_e, ...a) => cb(...a));

contextBridge.exposeInMainWorld('dp', {
  platform: process.platform,
  ready: inv('ready'), closeOk: inv('close-ok'), setTitle: inv('set-title'), fullscreen: inv('fullscreen'), version: inv('version'), policy: inv('policy'),
  menu: inv('menu'), titlebar: inv('titlebar'), windowState: inv('window-state'), onWindowState: listen('window-state'),
  openDialog: inv('open-dialog'), saveDialog: inv('save-dialog'), folderDialog: inv('folder-dialog'),
  readFile: inv('read-file'), writeFile: inv('write-file'), fileStat: inv('file-stat'),
  reveal: inv('reveal'), openExternal: inv('open-external'), openPath: inv('open-path'),
  recentGet: inv('recent-get'), recentAdd: inv('recent-add'), recentRemove: inv('recent-remove'), recentThumb: inv('recent-thumb'),
  settingsGet: inv('settings-get'), settingsSet: inv('settings-set'),
  font: inv('font'), fonts: inv('fonts'), fontFace: inv('font-face'), fontShapes: inv('font-shapes'), heicToPng: inv('heic-to-png'), srgbIcc: inv('srgb-icc'), clipboardImage: inv('clipboard-image'), clipboardWriteImage: inv('clipboard-write-image'),
  officeAvailable: inv('office-available'), officeToPdf: inv('office-to-pdf'), scan: inv('scan'),
  autosaveWrite: inv('autosave-write'), autosaveRemove: inv('autosave-remove'), autosaveRead: inv('autosave-read'), autosaveList: inv('autosave-list'),
  htmlToPdf: inv('html-to-pdf'), printers: inv('printers'), print: inv('print'),
  updateCheck: inv('update-check'), updateOpen: inv('update-open'),
  aiStatus: inv('ai-status'), aiInstall: inv('ai-install'), aiCancel: inv('ai-cancel'), aiRemove: inv('ai-remove'), onAiProgress: listen('ai-progress'),
  pathForFile: (f) => webUtils.getPathForFile(f),
  onCommand: listen('command'), onOpenPaths: listen('open-paths'), onRequestClose: listen('request-close'),
});
