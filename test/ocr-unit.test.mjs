// Node-only checks that do not need Windows or a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { readFileSync as _read } from "node:fs";
import vm from "node:vm";
const _ctx = vm.createContext({ self: {} });
_ctx.self = _ctx;
vm.runInContext(_read(new URL("../lib/extension/ocr.js", import.meta.url), "utf8"), _ctx);
const { ocrFetch, DEFAULT_OCR_URL } = _ctx.self.CopyAnythingOcr;

test("extension OCR client: successful response passes through", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, json: async () => ({ ok: true, text: "复制我 CopyAnything 12345", lineCount: 1 }) };
  };
  const r = await ocrFetch("http://127.0.0.1:17991/", { mode: "region", x: 1, y: 2, w: 3, h: 4 }, fakeFetch);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, DEFAULT_OCR_URL + "/ocr");
  assert.equal(calls[0].init.method, "POST");
  assert.match(calls[0].init.headers["Content-Type"], /json/);
  assert.deepEqual(JSON.parse(calls[0].init.body), { mode: "region", x: 1, y: 2, w: 3, h: 4 });
  assert.equal(r.ok, true);
  assert.equal(r.text, "复制我 CopyAnything 12345");
});

test("extension OCR client: network failure returns OCR_UNREACHABLE", async () => {
  const r = await ocrFetch("http://127.0.0.1:1", { mode: "screen" }, async () => { throw new Error("connect ECONNREFUSED"); });
  assert.equal(r.ok, false);
  assert.equal(r.error, "OCR_UNREACHABLE");
});

test("extension OCR client: non-2xx maps to OCR_HTTP_<status>", async () => {
  const r = await ocrFetch("http://127.0.0.1:17991", { mode: "screen" }, async () => ({ ok: false, status: 503, json: async () => ({}) }));
  assert.equal(r.ok, false);
  assert.equal(r.error, "OCR_HTTP_503");
});

test("extension OCR client: bad JSON is reported", async () => {
  const r = await ocrFetch("http://127.0.0.1:17991", { mode: "screen" }, async () => ({ ok: true, json: async () => { throw new SyntaxError("bad"); } }));
  assert.equal(r.ok, false);
  assert.equal(r.error, "OCR_BAD_JSON");
});

test("manifest is MV3, keeps the service worker and all-frames page guard", () => {
  const manifest = JSON.parse(readFileSync(new URL("../lib/extension/manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.service_worker, "background.js");
  const guard = manifest.content_scripts.find((c) => c.js.includes("page-guard.js"));
  assert.equal(guard.world, "MAIN");
  assert.equal(guard.all_frames, true);
  assert.equal(guard.run_at, "document_start");
  const content = manifest.content_scripts.find((c) => c.js.includes("content.js"));
  assert.equal(content.all_frames, true);
  assert.ok(content.css.includes("content.css"));
});
