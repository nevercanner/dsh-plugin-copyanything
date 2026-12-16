// Live Windows OCR smoke test (only runs on Windows with Windows.Media.Ocr).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const isWindows = process.platform === "win32";
const probe = isWindows ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Windows.Media.Ocr.OcrEngine, Windows.Media, ContentType=WindowsRuntime] | Out-Null; 'ok'"], { encoding: "utf8", timeout: 15000 }) : null;
const winrtAvailable = !!probe && probe.status === 0 && /ok/.test(probe.stdout || "");

test("Windows OCR recognizes a rendered Chinese+English PNG", { skip: (!isWindows || !winrtAvailable) && "Windows.Media.Ocr not available", timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ca-ocr-live-"));
  const png = join(dir, "probe.png");
  const ps = [
    "Add-Type -AssemblyName System.Drawing",
    "$bmp = New-Object System.Drawing.Bitmap 760, 120",
    "$g = [System.Drawing.Graphics]::FromImage($bmp)",
    "$g.Clear([System.Drawing.Color]::White)",
    "$font = New-Object System.Drawing.Font('Microsoft YaHei', 36, [System.Drawing.FontStyle]::Bold)",
    "$brush = [System.Drawing.Brushes]::Black",
    "$g.DrawString('复制我 CopyAnything 12345', $font, $brush, 18, 28)",
    "$g.Dispose(); $bmp.Save('" + png.replace(/'/g, "''") + "', [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()",
  ].join("; ");
  const mk = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", timeout: 30000 });
  try {
    assert.equal(mk.status, 0, mk.stderr);
    assert.ok(existsSync(png), "probe PNG should exist");
    const { ocrImage } = await import("../lib/engine.js");
    const result = ocrImage(png, { lang: "zh-Hans-CN" });
    assert.equal(result.ok, true);
    assert.match(result.text, /CopyAnything/, "OCR text should contain latin token");
    assert.match(result.text, /12345/, "OCR text should contain numeric token");
    assert.match(result.text, /复制/, "OCR text should contain Chinese token");
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
});
