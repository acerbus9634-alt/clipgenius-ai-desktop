"use strict";
/**
 * main.js — Electron main process.
 *
 * Flow: dark splash (live status) -> discover backend+python -> spawn FastAPI
 *       on a free port -> health OK -> window loads the EXISTING web build.
 *
 * The website project folder is only read from, never written to.
 */
const { app, BrowserWindow, ipcMain, shell, Menu } = require("electron");
const path = require("path");
const fs = require("fs");
const launcher = require("./launcher");

let win = null;
let backend = null;
let installing = false;
const status = { state: "starting", lines: [], canInstall: false };
let logFile = null;

function send() {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send("status", { ...status, lines: status.lines.slice(-40) });
  }
}

function setStatus(patch) {
  Object.assign(status, patch);
  send();
}

function logLine(s) {
  for (const raw of String(s).split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line) continue;
    status.lines.push(line);
    if (status.lines.length > 400) status.lines.splice(0, status.lines.length - 400);
    try {
      if (logFile) fs.appendFileSync(logFile, line + "\n");
    } catch { /* logging is best-effort */ }
  }
  send();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: "#0a0a0f",
    title: "ClipGenius AI",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  win.once("ready-to-show", () => win.show());
  win.loadFile(path.join(__dirname, "splash.html"));

  // re-push status once the page can receive it (race guard)
  win.webContents.on("did-finish-load", send);

  // external links open in the default browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.on("closed", () => {
    win = null;
  });
}

function buildMenu() {
  const template = [
    {
      label: "File",
      submenu: [
        {
          label: "Restart ClipGenius",
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => restart(),
        },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Open backend log",
          click: () => openLog(),
        },
        {
          label: "Open project folder (read-only)",
          click: () => {
            if (status.backendDir) shell.showItemInFolder(path.join(status.backendDir, "backend"));
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function boot() {
  setStatus({
    state: "starting",
    message: "Starting ClipGenius AI…",
    canInstall: false,
    port: undefined,
    health: undefined,
  });
  try {
    logLine("— ClipGenius desktop startup —");
    const b = await launcher.discoverBackend(logLine);
    setStatus({ backendDir: b.dir });
    if (!b.distOk) {
      logLine("warning: frontend/dist missing — UI may 404. Run `npm run build` in frontend/.");
    }

    const py = launcher.discoverPython(b.dir, logLine);
    setStatus({ python: py.python, version: py.version });
    if (!py.hasDeps) {
      setStatus({
        state: "need-install",
        message: `Python found (${py.version}) but required packages are missing.`,
        canInstall: true,
      });
      return;
    }

    if (backend) backend.stop();
    backend = new launcher.Backend();
    const r = await backend.start({ python: py.python, dir: b.dir, onLog: logLine });
    setStatus({
      state: "ready",
      port: r.port,
      health: r.health,
      message: `Ready — running on http://127.0.0.1:${r.port}`,
    });
    if (win && !win.isDestroyed()) win.loadURL(`${r.url}/`);
  } catch (e) {
    const msg = (e && e.message) || String(e);
    logLine(`ERROR: ${msg}`);
    setStatus({ state: "error", message: msg, canInstall: false });
  }
}

async function restart() {
  if (win && !win.isDestroyed()) win.loadFile(path.join(__dirname, "splash.html"));
  await boot();
}

function openLog() {
  if (!logFile) return;
  try {
    if (fs.existsSync(logFile)) shell.showItemInFolder(logFile);
  } catch { /* ignore */ }
}

// --- IPC from the splash screen -------------------------------------------
ipcMain.on("retry", () => boot());
ipcMain.on("open-log", () => openLog());
ipcMain.on("restart", () => restart());
ipcMain.on("install-deps", async () => {
  if (installing || !status.python || !status.backendDir) return;
  installing = true;
  setStatus({ state: "installing", message: "Installing Python dependencies (first run only)…", canInstall: false });
  try {
    const ok = await launcher.installDeps({
      python: status.python,
      dir: status.backendDir,
      onLog: logLine,
    });
    if (ok) {
      logLine("dependencies installed — restarting…");
      await boot();
    } else {
      setStatus({
        state: "error",
        message: "Dependency install failed — see log. You can also run pip manually:",
        canInstall: true,
      });
    }
  } finally {
    installing = false;
  }
});

// --- app lifecycle ---------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    try {
      logFile = path.join(app.getPath("userData"), "backend.log");
    } catch { /* ignore */ }
    buildMenu();
    createWindow();
    boot();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", () => {
    if (backend) backend.stop();
  });
}
