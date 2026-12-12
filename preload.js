"use strict";
/** preload.js — minimal, sandboxed bridge between splash page and main process. */
const { contextBridge, ipcRenderer } = require("electron");

// Subscribe immediately (preload runs BEFORE page scripts) and buffer the last
// status so the page never misses an update due to load-order races.
let last = null;
const subs = [];
ipcRenderer.on("status", (_event, s) => {
  last = s;
  subs.forEach((cb) => {
    try {
      cb(s);
    } catch { /* ignore renderer errors */ }
  });
});

contextBridge.exposeInMainWorld("clipgenius", {
  onStatus(cb) {
    if (last) cb(last);
    subs.push(cb);
  },
  retry: () => ipcRenderer.send("retry"),
  restart: () => ipcRenderer.send("restart"),
  installDeps: () => ipcRenderer.send("install-deps"),
  openLog: () => ipcRenderer.send("open-log"),
  platform: process.platform,
});
