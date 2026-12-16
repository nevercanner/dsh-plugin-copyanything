import test from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../lib/server.js";

test("GET /health reports service and engine state", async () => {
  const { url, server } = await startServer({
    port: 0,
    engine: { probe: () => ({ available: true, languages: ["zh-Hans-CN"] }), copyRegion: () => ({ text: "", lines: [] }), ocrImage: () => ({ text: "", lines: [] }) },
  });
  try {
    const r = await fetch(url + "/health");
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, "copyanything");
    assert.equal(body.engine, "windows-ocr");
  } finally { server.close(); }
});

test("POST /ocr validates the mode and returns OCR text", async () => {
  const calls = [];
  const engine = {
    probe: () => ({ available: true, languages: ["zh-Hans-CN"] }),
    ocrImage: (image, opts) => { calls.push(["image", image, opts]); return { text: "识别结果", lines: [{ text: "识别结果" }], lineCount: 1 }; },
    copyRegion: (opts) => { calls.push(["region", opts]); return { text: "框选结果", lines: [{ text: "框选结果" }], lineCount: 1 }; },
  };
  const { url, server } = await startServer({ port: 0, engine });
  try {
    const bad = await fetch(url + "/ocr", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(bad.status, 400);
    const img = await fetch(url + "/ocr", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "image", image: "D:/pic.png" }) });
    assert.equal(img.status, 200);
    assert.equal((await img.json()).text, "识别结果");
    const reg = await fetch(url + "/ocr", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "region", x: 1, y: 2, w: 30, h: 40 }) });
    assert.equal(reg.status, 200);
    assert.equal((await reg.json()).text, "框选结果");
    assert.equal(calls[1][1].mode, "region");
    assert.equal(calls[1][1].w, 30);
  } finally { server.close(); }
});
