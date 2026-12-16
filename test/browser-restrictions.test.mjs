// Live browser test: load the unpacked extension in headless Edge (or Chrome),
// serve a page that aggressively blocks copy/selection, and verify that the
// extension lifts the restrictions and copies the original text.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const CANDIDATES = [
  process.env.CA_BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].filter(Boolean);
const executable = CANDIDATES.find((p) => existsSync(p));

const blockedPage = `<!doctype html><html><head><meta charset="utf-8"><title>禁止转载测试</title>
<style>
  body { -webkit-user-select: none; user-select: none; -ms-user-select: none; }
  .locked { -webkit-user-select: none; user-select: none; }
  #guard { position: fixed; inset: 0; background: transparent; }
</style></head><body>
<div id="content" class="locked" unselectable="on" onselectstart="return false" oncopy="return false">这是一段禁止转载和复制的机密文字 CopyAnything Original 12345</div>
<div id="guard"></div>
<input id="paste" placeholder="粘贴到这里">
<script>
  document.addEventListener('copy', (e) => { e.preventDefault(); e.clipboardData.setData('text/plain', 'BLOCKED'); }, true);
  document.addEventListener('selectstart', (e) => { e.preventDefault(); }, true);
  window.addEventListener('contextmenu', (e) => e.preventDefault(), { capture: true });
  document.getElementById('content').addEventListener('copy', (e) => { e.preventDefault(); }, true);
  window.__caLog = [];
  document.addEventListener('copy', (e) => { window.__caLog.push('after-copy:' + e.defaultPrevented); });
</script>
</body></html>`;

test("extension lifts page copy blockers and copies original text", { skip: !executable && "no Chromium browser found", timeout: 120000 }, async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(blockedPage);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const userDataDir = mkdtempSync(join(tmpdir(), "ca-browser-test-"));
  const extDir = join(process.cwd(), "lib", "extension");
  const child = spawn(executable, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions-except=" + extDir, "--load-extension=" + extDir,
    "--remote-debugging-port=0", `--user-data-dir=${userDataDir}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore"], detached: false });
  try {
    let dbg = null;
    for (let i = 0; i < 80 && !dbg; i++) {
      await new Promise((r) => setTimeout(r, 150));
      try {
        const s = readFileSync(join(userDataDir, "DevToolsActivePort"), "utf8").trim().split(/\r?\n/);
        if (s[0] && s[1]) dbg = "http://127.0.0.1:" + s[0];
      } catch (_) {}
    }
    assert.ok(dbg, "browser did not expose a DevTools port");
    const targets = await fetch(dbg + "/json/list").then((r) => r.json());
    const page = targets.find((t) => t.type === "page");
    assert.ok(page, "no page target");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let seq = 0; const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
      }
    };
    const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => {
      const r = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
      return r.result.value;
    };
    await call("Page.enable");
    await call("Page.navigate", { url: `http://127.0.0.1:${port}/blocked` });
    await new Promise((r) => setTimeout(r, 1200));
    const before = await evaluate(`(function(){ const el = document.getElementById('content'); const s = getComputedStyle(el); return { guard: typeof window.__copyAnythingGuard, guardState: window.__copyAnythingGuard, userSelect: s.webkitUserSelect || s.userSelect, unlocked: !!window.__copyAnythingUnlock }; })()`);
    assert.equal(before.unlocked, true, "page-guard must be present in the page's MAIN world");
    await evaluate("window.__copyAnythingUnlock && window.__copyAnythingUnlock()");
    const after = await evaluate(`(function(){ const el = document.getElementById('content'); const s = getComputedStyle(el); return { userSelect: s.webkitUserSelect || s.userSelect, hasStyle: !!document.getElementById('__copyanything_unlock') }; })()`);
    assert.equal(after.userSelect, "text", "unlock CSS must make text selectable");
    assert.equal(after.hasStyle, true);
    const selected = await evaluate(`(function(){ const r = document.createRange(); r.selectNodeContents(document.getElementById('content')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()`);
    assert.equal(selected, "这是一段禁止转载和复制的机密文字 CopyAnything Original 12345");
    // Put sentinel content on the clipboard, grant permission, then simulate Ctrl+C.
    await call("Browser.grantPermissions", { origin: `http://127.0.0.1:${port}`, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] }).catch(() => {});
    await evaluate("navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText('sentinel').catch(() => {}) : Promise.resolve()");
    await call("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 2, key: "c", code: "KeyC", windowsVirtualKeyCode: 67 });
    await call("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key: "c", code: "KeyC", windowsVirtualKeyCode: 67 });
    await new Promise((r) => setTimeout(r, 500));
    const pasted = await evaluate(`(async function(){ try { return await navigator.clipboard.readText(); } catch (e) { return 'READERR:' + e.message; } })()`);
    ws.close();
    assert.equal(pasted, "这是一段禁止转载和复制的机密文字 CopyAnything Original 12345", `clipboard after Ctrl+C was: ${JSON.stringify(pasted)} (guard: ${JSON.stringify(before)})`);
  } finally {
    try { server.close(); } catch (_) {}
    try { child.kill(); } catch (_) {}
  }
});
