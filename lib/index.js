// copyanything — DeepSeek Harness host plugin.
// Registers copy-from-screen tools and (optionally) keeps the loopback OCR
// service running for the bundled browser extension.
import { defineTool } from "@deepseek-ai/dsh-tools";
import z from "@deepseek-ai/schemastery";
import { copyAnything, copyRegion, ocrImage, probe } from "./engine.js";
import { startServer, DEFAULT_PORT, DEFAULT_HOST } from "./server.js";

export const name = "copyanything";
export const inject = ["tools"];

export const Config = z.object({
  autoStart: z.boolean().default(true).description("插件加载时启动本地 OCR 服务"),
  port: z.number().min(1).max(65535).default(DEFAULT_PORT).description("本地 OCR 服务端口"),
});

function renderText(_args, value) {
  return [{ type: "text", text: String(value) }];
}

function normalizeMode(mode) {
  return mode === "region" || mode === "screen" || mode === "window" ? mode : "window";
}

function assertRegion(args) {
  if (!Number.isFinite(args.x) || !Number.isFinite(args.y) || !Number.isFinite(args.w) || !Number.isFinite(args.h)) {
    throw new Error("mode=region 需要 x,y,w,h 四个数字");
  }
  if (args.w < 1 || args.h < 1) throw new Error("w/h 必须大于 0");
}

export function apply(ctx, config) {
  const cfg = Object.assign({ autoStart: true, port: DEFAULT_PORT }, config || {});
  let svc = null;

  async function ensureServer() {
    if (svc) return svc;
    svc = await startServer({ port: cfg.port, host: DEFAULT_HOST });
    return svc;
  }

  if (cfg.autoStart) {
    ensureServer().then((s) => {
      ctx.logger?.info?.("[copyanything] 本地 OCR 服务：" + s.url);
    }).catch((err) => {
      ctx.logger?.warn?.("[copyanything] 本地 OCR 服务启动失败（可用工具 ocr_service 重试）：" + String(err && err.message || err));
    });
  }

  ctx.effect(() => () => {
    if (svc) { try { svc.server.close(); } catch (_) { } svc = null; }
  }, "copyanything: ocr server");

  ctx.effect(() => ctx.tools.register(defineTool({
    name: "copyanything_copy_screen",
    description: "对屏幕/窗口/区域截图并用 Windows OCR 提取文字，返回文本（用于不能选中、复制的内容）。",
    parameters: {
      mode: { type: "string", description: "window=当前/指定窗口, screen=整屏, region=指定矩形", enum: ["window", "screen", "region"] },
      hwnd: { type: "number", description: "窗口句柄，仅 mode=window 可选" },
      x: { type: "number", description: "region 的 x（屏幕像素）" },
      y: { type: "number", description: "region 的 y（屏幕像素）" },
      w: { type: "number", description: "region 的宽" },
      h: { type: "number", description: "region 的高" },
      lang: { type: "string", description: "OCR 语言标签，默认中文（zh-Hans-CN）" },
    },
    output: { schema: { type: "string" }, render: renderText },
    async execute(args) {
      const mode = normalizeMode(args && args.mode);
      if (mode === "region") assertRegion(args || {});
      const result = copyRegion({
        mode,
        hwnd: args && Number.isFinite(args.hwnd) ? args.hwnd : undefined,
        x: args && Number.isFinite(args.x) ? args.x : undefined,
        y: args && Number.isFinite(args.y) ? args.y : undefined,
        w: args && Number.isFinite(args.w) ? args.w : undefined,
        h: args && Number.isFinite(args.h) ? args.h : undefined,
        lang: args && args.lang ? String(args.lang) : undefined,
      });
      const text = (result.text || "").trim();
      return text || "（未识别到文字）";
    },
  })), "copyanything: copy screen tool");

  ctx.effect(() => ctx.tools.register(defineTool({
    name: "copyanything_ocr_image",
    description: "对本地图片文件做 Windows OCR，返回识别文本。",
    parameters: {
      imagePath: { type: "string", required: true, description: "图片文件绝对路径（PNG/JPG/BMP 等）" },
      lang: { type: "string", description: "OCR 语言标签，默认中文" },
    },
    output: { schema: { type: "string" }, render: renderText },
    async execute(args) {
      const result = ocrImage(args.imagePath, { lang: args.lang ? String(args.lang) : undefined });
      return (result.text || "").trim() || "（未识别到文字）";
    },
  })), "copyanything: ocr image tool");

  ctx.effect(() => ctx.tools.register(defineTool({
    name: "copyanything_ocr_service",
    description: "查看或启动 CopyAnything 本地 OCR HTTP 服务（浏览器扩展框选识图依赖它）。",
    parameters: {
      action: { type: "string", required: true, enum: ["status", "start", "stop"], description: "status=状态, start=启动, stop=停止" },
    },
    output: { schema: { type: "string" }, render: renderText },
    async execute(args) {
      const action = args && args.action;
      if (action === "start") {
        const s = await ensureServer();
        return JSON.stringify({ ok: true, url: s.url, port: s.port, engine: probe() });
      }
      if (action === "stop") {
        if (svc) { const s = svc; svc = null; await new Promise((resolve) => s.server.close(() => resolve())); }
        return JSON.stringify({ ok: true, stopped: true });
      }
      return JSON.stringify({
        ok: true,
        running: !!svc,
        url: svc ? svc.url : null,
        configuredUrl: `http://${DEFAULT_HOST}:${cfg.port}`,
        engine: probe(),
      });
    },
  })), "copyanything: ocr service tool");
}
