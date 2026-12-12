"use strict";
/**
 * test_launcher.js — headless proof that the desktop launcher works
 * (no Electron needed): discover backend + python, boot uvicorn on a free
 * port, verify the SPA is served, then shut down cleanly.
 *
 * Run:  node test_launcher.js
 */
const launcher = require("./launcher");

let failures = 0;
function check(name, cond, extra = "") {
  console.log(`  [${cond ? "PASS" : "FAIL"}] ${name}${extra ? "  " + extra : ""}`);
  if (!cond) failures++;
}

(async () => {
  console.log("Desktop launcher checks\n");

  // 1) backend discovery (read-only)
  const b = await launcher.discoverBackend(console.log);
  check("backend discovered", !!b.dir, b.dir);
  check("frontend/dist present (UI will load)", b.distOk);

  // 2) python discovery
  const py = launcher.discoverPython(b.dir, console.log);
  check("python discovered", !!py.python, py.python);
  check("backend deps installed", py.hasDeps, py.version);

  // 3) boot uvicorn on a free port
  const backend = new launcher.Backend();
  const r = await backend.start({ python: py.python, dir: b.dir, onLog: (s) => process.stdout.write(s) });
  check("backend healthy", r.health && r.health.status === "ok", `:${r.port} ${JSON.stringify(r.health)}`);

  // 4) SPA served from the same origin (what the app window loads)
  const html = await (await fetch(`${r.url}/`)).text();
  check("SPA index served", html.includes('<div id="root"'));

  const api = await (await fetch(`${r.url}/api/stats`)).json();
  check("API reachable", typeof api.processed === "number", JSON.stringify(api));

  // 5) clean shutdown
  backend.stop();
  await new Promise((res) => setTimeout(res, 1200));
  let dead = false;
  try {
    await fetch(`${r.url}/api/health`, { signal: AbortSignal.timeout(1500) });
  } catch {
    dead = true;
  }
  check("backend stopped on demand", dead);

  console.log(failures ? `\nLAUNCHER CHECK FAILED: ${failures}` : "\nLAUNCHER OK — desktop app can start the engine");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});
