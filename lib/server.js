// copyanything local OCR service — loopback only.
// The browser extension (or any local caller) POSTs {mode, x, y, w, h, ...} and
// gets back {ok, text, lines, ...}. Everything stays on this machine.
import http from "node:http";
import { copyRegion, ocrImage, probe } from "./engine.js";

export const DEFAULT_PORT = 17991;
export const DEFAULT_HOST = "127.0.0.1";

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(new Error("body too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(data);
}

/**
 * Create (but do not listen) the OCR HTTP server.
 * @param {{port?:number,host?:string, engine?:object}} options
 */
export function createServer(options = {}) {
  const engine = options.engine || { copyRegion, ocrImage, probe };
  let busy = false;
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") { res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" }); res.end(); return; }
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") {
        const p = engine.probe ? engine.probe() : {};
        sendJson(res, 200, { ok: true, service: "copyanything", version: "0.1.0", engine: p.available ? "windows-ocr" : "unavailable", languages: p.languages || [], busy });
        return;
      }
      if (req.method === "POST" && url.pathname === "/ocr") {
        if (busy) { sendJson(res, 429, { ok: false, error: "BUSY" }); return; }
        busy = true;
        try {
          const raw = await readBody(req);
          let body;
          try { body = JSON.parse(raw || "{}"); } catch { sendJson(res, 400, { ok: false, error: "BAD_JSON" }); return; }
          let result;
          if (body.mode === "image" && typeof body.image === "string" && body.image) {
            result = engine.ocrImage(body.image, { scale: body.scale, lang: body.lang });
          } else if (body.mode === "window" || body.mode === "screen" || body.mode === "region") {
            const opts = { mode: body.mode, scale: body.scale, lang: body.lang };
            if (Number.isFinite(body.hwnd)) opts.hwnd = body.hwnd;
            if (Number.isFinite(body.x)) opts.x = body.x;
            if (Number.isFinite(body.y)) opts.y = body.y;
            if (Number.isFinite(body.w)) opts.w = body.w;
            if (Number.isFinite(body.h)) opts.h = body.h;
            if (body.noActivate) opts.noActivate = true;
            result = engine.copyRegion(opts);
          } else {
            sendJson(res, 400, { ok: false, error: "MODE_REQUIRED" });
            return;
          }
          sendJson(res, 200, { ok: true, text: result.text || "", lines: result.lines || [], lineCount: result.lineCount || 0, language: result.language || "", engine: result.engine || "windows-ocr", elapsedMs: 0 });
        } finally {
          busy = false;
        }
        return;
      }
      sendJson(res, 404, { ok: false, error: "NOT_FOUND" });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err && err.message || err).slice(0, 500) });
    }
  });
  return server;
}

/** Start the loopback service. Resolves with {url, port, server}. */
export function startServer(options = {}) {
  const host = options.host || DEFAULT_HOST;
  const port = options.port === 0 ? 0 : (options.port || DEFAULT_PORT);
  const server = createServer(options);
  return new Promise((resolve, reject) => {
    const onError = (err) => { server.removeListener("listening", onListening); reject(err); };
    const onListening = () => {
      server.removeListener("error", onError);
      const addr = server.address();
      resolve({ url: `http://${host}:${addr.port}`, port: addr.port, server });
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}
