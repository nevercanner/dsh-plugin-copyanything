// CopyAnything service worker — talks to the local OCR engine (loopback only)
// and keeps page-side unlock state consistent with the saved settings.
importScripts("ocr.js");

const DEFAULTS = {
  ocrUrl: "http://127.0.0.1:17991",
  unlockByDefault: true,
  showOnSelection: true,
};

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULTS);
  return Object.assign({}, DEFAULTS, stored);
}

async function unlockTab(tabId, allFrames = true) {
  try {
    const target = allFrames ? { tabId, allFrames: true } : { tabId };
    await chrome.scripting.executeScript({ target, world: "MAIN", files: ["page-guard.js"] });
    await chrome.scripting.executeScript({
      target, world: "MAIN",
      func: () => { try { return window.__copyAnythingUnlock ? window.__copyAnythingUnlock() : false; } catch (_) { return false; } },
    });
    return true;
  } catch (_) { return false; }
}

async function ocrRegion(payload) {
  const settings = await getSettings();
  return self.CopyAnythingOcr.ocrFetch(settings.ocrUrl || DEFAULTS.ocrUrl, payload);
}

// Screen-space rectangle for a content-script region selection.
// rect is in viewport CSS pixels; viewport.x/y is the browser window origin and
// dpr scales CSS pixels to physical screen pixels.
function regionToScreen(rect, viewport) {
  const dpr = viewport && viewport.dpr ? viewport.dpr : 1;
  const vx = viewport && Number.isFinite(viewport.x) ? viewport.x : 0;
  const vy = viewport && Number.isFinite(viewport.y) ? viewport.y : 0;
  return {
    x: Math.round(rect.x * dpr + vx * dpr),
    y: Math.round(rect.y * dpr + vy * dpr),
    w: Math.max(1, Math.round(rect.w * dpr)),
    h: Math.max(1, Math.round(rect.h * dpr)),
  };
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await getSettings();
  await chrome.storage.local.set(settings);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") return;
  if (!tab || !tab.url || /^(chrome|edge|about|devtools|chrome-extension):/i.test(tab.url)) return;
  const settings = await getSettings();
  if (settings.unlockByDefault) await unlockTab(tabId);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === "CA_REGION") {
    (async () => {
      const rect = regionToScreen(msg.rect, msg.viewport);
      const result = await ocrRegion({ mode: "region", x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      sendResponse(result);
    })();
    return true;
  }
  if (msg.type === "CA_ENSURE_UNLOCK") {
    unlockTab(msg.tabId).then((ok) => sendResponse({ ok }));
    return true;
  }
  if (msg.type === "CA_OCR_TAB") {
    (async () => {
      const result = await ocrRegion({ mode: "window" });
      sendResponse(result);
    })();
    return true;
  }
});
