#!/usr/bin/env node
// Standalone launcher for the CopyAnything loopback OCR service.
// Usage: node bin/ocr-server.mjs [--port 17991] [--host 127.0.0.1]
import { startServer, DEFAULT_PORT, DEFAULT_HOST } from "../lib/server.js";

function parseArgs(argv) {
  const out = { port: DEFAULT_PORT, host: DEFAULT_HOST };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) { out.port = Number(argv[++i]); }
    else if (a === "--host" && argv[i + 1]) { out.host = argv[++i]; }
    else if (a === "--help" || a === "-h") { out.help = true; }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log("CopyAnything 本地 OCR 服务\n  node bin/ocr-server.mjs [--port 17991] [--host 127.0.0.1]\n  GET /health   POST /ocr");
  process.exit(0);
}
if (args.host !== "127.0.0.1" && args.host !== "localhost" && args.host !== "::1") {
  console.error("CopyAnything: --host 只允许回环地址 127.0.0.1 / localhost / ::1");
  process.exit(2);
}
try {
  const { url, server } = await startServer({ port: args.port, host: args.host === "localhost" ? "127.0.0.1" : args.host });
  console.log(`CopyAnything OCR 服务已启动：${url}  (Ctrl+C 退出)`);
  process.on("SIGINT", () => { server.close(() => process.exit(0)); });
  process.on("SIGTERM", () => { server.close(() => process.exit(0)); });
} catch (err) {
  console.error("CopyAnything OCR 服务启动失败：" + (err && err.message || err));
  process.exit(1);
}
