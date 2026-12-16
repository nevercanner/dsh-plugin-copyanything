// copyanything — screenshot + OCR copying engine.
// Pure Node: no native deps, no network. Windows PowerShell + Windows.Media.Ocr.
import { spawnSync } from "node:child_process";
import { readFileSync, unlinkSync, existsSync, statSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const LIB_DIR = fileURLToPath(new URL(".", import.meta.url));
const CAPTURE_PS1 = join(LIB_DIR, "capture.ps1");
const OCR_PS1 = join(LIB_DIR, "ocr.ps1");
const PS = process.env.CA_POWERSHELL || "powershell.exe";
export const ENGINE_VERSION = "0.1.0";

function createScratchDir() {
  const dir = join(tmpdir(), `copyanything-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  return dir;
}

function runPowerShell(script, args, timeoutMs) {
  const child = spawnSync(PS, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, ...args], {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (child.error) throw new Error(`powershell spawn failed: ${child.error.message}`);
  if (child.status !== 0) {
    const detail = `${(child.stderr || "").trim()} ${(child.stdout || "").trim()}`.trim();
    throw new Error(`powershell ${script.split(/[\\/]/).pop()} exited ${child.status}: ${detail.slice(0, 600)}`);
  }
  return (child.stdout || "").trim();
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function cleanup(dir) {
  try {
    if (!existsSync(dir)) return;
    for (const name of ["shot.png", "shot.json", "shot.up.png", "shot.ocr.json", "shot.json.ocr.json"]) {
      const p = join(dir, name);
      if (existsSync(p)) { try { unlinkSync(p); } catch { } }
    }
    try { rmdirSync(dir); } catch { }
  } catch { }
}

/**
 * OCR an existing image file.
 * @returns {{ok:true,text:string,lines:Array,lineCount:number,language:string,engine:string}}
 */
export function ocrImage(imagePath, opts = {}) {
  const scale = Number.isFinite(opts.scale) ? opts.scale : 2.0;
  const outPath = join(tmpdir(), `copyanything-ocr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
  try {
    const args = ["-Image", imagePath, "-Out", outPath, "-Scale", String(scale)];
    if (opts.lang) args.push("-Lang", String(opts.lang));
    runPowerShell(OCR_PS1, args, opts.timeoutMs || 45000);
    if (!existsSync(outPath)) throw new Error("OCR produced no output file");
    const payload = readJson(outPath);
    return {
      ok: true,
      text: payload.text ?? "",
      lines: payload.lines ?? [],
      lineCount: payload.lineCount ?? (payload.lines || []).length,
      language: payload.language ?? "",
      languages: payload.languages ?? [],
      engine: payload.engine || "windows-ocr",
    };
  } finally {
    try { unlinkSync(outPath); } catch { }
  }
}

/**
 * Capture a region of the screen and OCR it.
 * @param {object} o
 * @param {"window"|"region"|"screen"} [o.mode="window"]
 * @param {number} [o.hwnd=0] target window handle (0 = current foreground)
 * @param {number} [o.x] region x for mode=region
 * @param {number} [o.y] region y for mode=region
 * @param {number} [o.w] region width
 * @param {number} [o.h] region height
 * @param {boolean} [o.noActivate]
 * @param {boolean} [o.keep] keep the PNG (returns path)
 */
export function copyRegion(o = {}) {
  const mode = o.mode || "window";
  const scratch = createScratchDir();
  const shot = join(scratch, "shot.png");
  const args = ["-Mode", mode, "-Out", shot];
  if (Number.isFinite(o.hwnd) && o.hwnd > 0) args.push("-Hwnd", String(o.hwnd));
  if (Number.isFinite(o.x)) args.push("-X", String(o.x));
  if (Number.isFinite(o.y)) args.push("-Y", String(o.y));
  if (Number.isFinite(o.w)) args.push("-W", String(o.w));
  if (Number.isFinite(o.h)) args.push("-H", String(o.h));
  if (o.noActivate) args.push("-NoActivatePage");
  try {
    runPowerShell(CAPTURE_PS1, args, o.timeoutMs || 20000);
    if (!existsSync(shot) || statSync(shot).size === 0) throw new Error("capture produced no image");
    const result = ocrImage(shot, { scale: o.scale, lang: o.lang, timeoutMs: o.ocrTimeoutMs });
    let meta = {};
    try { meta = readJson(join(scratch, "shot.json")); } catch { }
    return {
      ...result,
      imagePath: o.keep ? shot : undefined,
      shot: { mode, x: meta.x, y: meta.y, width: meta.width, height: meta.height, hwnd: meta.hwnd },
      text: result.text.trim(),
    };
  } finally {
    if (!o.keep) cleanup(scratch);
  }
}

/** Copy whatever is on screen right now (active window, screen, or region). */
export function copyAnything(o = {}) {
  if (!process.env.CA_TEST_IMAGE) {
    return copyRegion(o);
  }
  // test seam: CA_TEST_IMAGE lets the unit suite skip the live screen.
  return ocrImage(process.env.CA_TEST_IMAGE, o);
}

/** OCR availability probe. */
export function probe() {
  const r = spawnSync(PS, ["-NoProfile", "-NonInteractive", "-Command",
    "[Windows.Media.Ocr.OcrEngine, Windows.Media, ContentType=WindowsRuntime] | Out-Null; " +
    "[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag }"],
    { encoding: "utf8", timeout: 15000, windowsHide: true });
  const languages = (r.stdout || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return { available: r.status === 0, languages, powershell: PS, capture: existsSync(CAPTURE_PS1), ocr: existsSync(OCR_PS1) };
}
