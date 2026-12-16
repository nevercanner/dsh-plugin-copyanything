// CopyAnything OCR service client.
// This file has no chrome.* dependency so it can be unit-tested in Node.
// The extension service worker imports it via importScripts("ocr.js") and talks
// to the loopback OCR engine started by the DSH plugin.

const DEFAULT_OCR_URL = "http://127.0.0.1:17991";

async function ocrFetch(baseUrl, payload, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const base = String(baseUrl || DEFAULT_OCR_URL).replace(/\/+$/, "");
  let res;
  try {
    res = await doFetch(base + "/ocr", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    return { ok: false, error: "OCR_UNREACHABLE", detail: String(err && err.message || err) };
  }
  if (!res.ok) return { ok: false, error: "OCR_HTTP_" + res.status };
  try {
    const data = await res.json();
    return data && data.ok ? data : { ok: false, error: (data && data.error) || "OCR_FAILED" };
  } catch (err) {
    return { ok: false, error: "OCR_BAD_JSON", detail: String(err && err.message || err) };
  }
}

// Service worker global API (used by background.js via importScripts).
self.CopyAnythingOcr = { ocrFetch, DEFAULT_OCR_URL };
