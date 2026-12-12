"use strict";
/**
 * launcher.js — pure Node (NO electron imports) so it can be unit-tested with plain node.
 *
 * Responsibilities:
 *   1. discoverBackend()  -> find the ClipGenius project folder (read-only!)
 *   2. discoverPython()   -> find an interpreter that has the backend deps
 *   3. Backend            -> spawn uvicorn on a free port, health-poll, stop (kills tree)
 *   4. installDeps()      -> pip install -r backend/requirements.txt (first-run repair)
 *
 * The website/project folder is only ever READ from — never written to.
 */
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const net = require("net");
const path = require("path");

const IMPORT_CHECK = "import fastapi, uvicorn, multipart, numpy, httpx";
const HEALTH_TIMEOUT_MS = 60000;

function run(cmd, args, opts = {}) {
  try {
    return spawnSync(cmd, args, {
      encoding: "utf8",
      timeout: 20000,
      windowsHide: true,
      ...opts,
    });
  } catch {
    return null;
  }
}

function logLines(log, prefix, result) {
  const txt = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (txt) txt.split(/\r?\n/).forEach((l) => log(`${prefix}${l}`));
}

// ---------------------------------------------------------------------------
// Backend discovery (read-only)
// ---------------------------------------------------------------------------
function looksLikeBackend(dir) {
  try {
    return !!dir && fs.existsSync(path.join(dir, "backend", "app", "main.py"));
  } catch {
    return false;
  }
}

function hasDist(dir) {
  try {
    return fs.existsSync(path.join(dir, "frontend", "dist", "index.html"));
  } catch {
    return false;
  }
}

async function discoverBackend(log = () => {}) {
  const candidates = [];
  if (process.env.CLIPGENIUS_HOME) candidates.push(process.env.CLIPGENIUS_HOME);

  // optional per-machine override next to this app
  const cfg = path.join(__dirname, "desktop.config.json");
  if (fs.existsSync(cfg)) {
    try {
      const c = JSON.parse(fs.readFileSync(cfg, "utf8"));
      if (c.backendDir) candidates.push(c.backendDir);
    } catch (e) {
      log(`config parse failed: ${e.message}`);
    }
  }

  // the bundled app copy (this desktop build's own project — always preferred)
  candidates.push(path.resolve(__dirname, "app"));

  // sibling folders (portable defaults — this app sits NEXT TO the project)
  candidates.push(path.resolve(__dirname, "..", "Default Project"));
  candidates.push(path.resolve(__dirname, "ClipGenius"));
  candidates.push(path.resolve(__dirname, "..", "ClipGenius"));
  // known location on this machine (last resort)
  candidates.push("C:\\Users\\Lenovo\\OneDrive\\Apps");

  let fallback = null;
  for (const c of candidates) {
    if (!looksLikeBackend(c)) continue;
    log(`backend candidate: ${c}`);
    if (hasDist(c)) return { dir: c, distOk: true };
    if (!fallback) fallback = c; // has backend but no built frontend
  }
  if (fallback) {
    log("warning: frontend/dist missing — run `npm run build` inside frontend/");
    return { dir: fallback, distOk: false };
  }
  throw new Error(
    "ClipGenius project folder not found. Set CLIPGENIUS_HOME or create desktop.config.json " +
      'with {"backendDir": "C:\\\\path\\\\to\\\\project"}.'
  );
}

// ---------------------------------------------------------------------------
// Python discovery
// ---------------------------------------------------------------------------
function isWindowsApps(p) {
  return /windowsapps/i.test(p);
}

function discoverPython(backendDir, log = () => {}) {
  const seen = new Set();
  const cands = [];
  const push = (p) => {
    if (p && !seen.has(p)) {
      seen.add(p);
      cands.push(p);
    }
  };

  push(process.env.CLIPGENIUS_PYTHON);
  const cfg = path.join(__dirname, "desktop.config.json");
  if (fs.existsSync(cfg)) {
    try {
      const c = JSON.parse(fs.readFileSync(cfg, "utf8"));
      if (c.python) push(c.python);
    } catch { /* ignore */ }
  }
  // venv living next to the backend (most correct)
  push(path.join(backendDir, ".venv", "Scripts", "python.exe"));
  push(path.join(backendDir, ".venv", "bin", "python3"));
  // PATH python — but never the Microsoft Store stub
  const where = run("where", ["python"]);
  if (where && where.status === 0) {
    (where.stdout || "").split(/\r?\n/).forEach((l) => {
      const p = l.trim();
      if (p && !isWindowsApps(p)) push(p);
    });
  }
  push("python");
  push("py");
  // known installs on this machine (rescue order)
  push("C:\\Users\\Lenovo\\AppData\\Local\\Programs\\Python\\Python314\\python.exe");
  push("C:\\Users\\Lenovo\\AppData\\Local\\Programs\\Python\\Python312\\python.exe");
  push("C:\\Users\\Lenovo\\OneDrive\\Apps\\backend\\.venv\\Scripts\\python.exe");

  let firstFound = null;
  for (const c of cands) {
    const isPath = c.includes("/") || c.includes("\\");
    if (isPath && !fs.existsSync(c)) continue;
    const v = run(c, ["--version"]);
    if (!v || v.status !== 0) continue;
    const version = (v.stdout || v.stderr || "").trim();
    if (!/Python 3\./.test(version)) continue; // store stub / broken
    const chk = run(c, ["-c", IMPORT_CHECK]);
    const hasDeps = !!chk && chk.status === 0;
    log(`python: ${c} (${version}) deps=${hasDeps ? "ok" : "MISSING"}`);
    if (!firstFound) firstFound = { python: c, version, hasDeps };
    if (hasDeps) return { python: c, version, hasDeps };
  }
  if (firstFound) return firstFound;
  throw new Error("Python 3.10+ not found. Install it from python.org, then retry.");
}

// ---------------------------------------------------------------------------
// Backend process
// ---------------------------------------------------------------------------
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Backend {
  constructor() {
    this.child = null;
    this.port = null;
  }

  async start({ python, dir, onLog = () => {} }) {
    this.port = await getFreePort();
    this.child = spawn(
      python,
      ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(this.port)],
      {
        // uvicorn must run from <project>/backend so `app.main` resolves
        cwd: path.join(dir, "backend"),
        windowsHide: true,
        env: { ...process.env, PYTHONUNBUFFERED: "1" },
      }
    );
    this.child.stdout.on("data", (d) => onLog(d.toString()));
    this.child.stderr.on("data", (d) => onLog(d.toString()));
    this.child.on("error", (e) => onLog(`spawn error: ${e.message}`));
    this.child.on("exit", (code, sig) => onLog(`backend exited (code=${code} sig=${sig})`));

    const url = `http://127.0.0.1:${this.port}`;
    const deadline = Date.now() + HEALTH_TIMEOUT_MS;
    let lastErr = "";
    while (Date.now() < deadline) {
      if (this.child.exitCode !== null) {
        throw new Error(`Backend process died during startup. ${lastErr}`.trim());
      }
      try {
        const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
        if (r.ok) {
          const health = await r.json();
          onLog(`health OK: ${JSON.stringify(health)}`);
          return { port: this.port, url, health };
        }
        lastErr = `HTTP ${r.status}`;
      } catch (e) {
        lastErr = e.message;
      }
      await sleep(400);
    }
    throw new Error(`Backend did not become healthy in ${HEALTH_TIMEOUT_MS / 1000}s. ${lastErr}`);
  }

  stop() {
    if (!this.child || this.child.exitCode !== null) return;
    const pid = this.child.pid;
    try {
      if (process.platform === "win32" && pid) {
        spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
      } else {
        this.child.kill("SIGTERM");
      }
    } catch { /* already gone */ }
    this.child = null;
  }
}

// ---------------------------------------------------------------------------
// First-run dependency repair (pip install into the discovered interpreter)
// ---------------------------------------------------------------------------
function installDeps({ python, dir, onLog = () => {} }) {
  return new Promise((resolve) => {
    const req = path.join(dir, "backend", "requirements.txt");
    if (!fs.existsSync(req)) {
      onLog(`requirements.txt not found: ${req}`);
      return resolve(false);
    }
    onLog(`> ${python} -m pip install -r ${req}`);
    const p = spawn(python, ["-m", "pip", "install", "-r", req], {
      cwd: dir,
      windowsHide: true,
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });
    p.stdout.on("data", (d) => onLog(d.toString()));
    p.stderr.on("data", (d) => onLog(d.toString()));
    p.on("error", (e) => {
      onLog(`pip spawn error: ${e.message}`);
      resolve(false);
    });
    p.on("exit", (code) => {
      onLog(`pip finished (code=${code})`);
      resolve(code === 0);
    });
  });
}

module.exports = {
  discoverBackend,
  discoverPython,
  getFreePort,
  Backend,
  installDeps,
  IMPORT_CHECK,
};
