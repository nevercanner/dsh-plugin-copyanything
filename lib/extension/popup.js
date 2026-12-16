// CopyAnything popup controller.
const DEFAULTS = {
  ocrUrl: "http://127.0.0.1:17991",
  unlockByDefault: true,
  showOnSelection: true,
};

const $ = (id) => document.getElementById(id);
const statusEl = $("status");

function setStatus(text, isError) {
  statusEl.textContent = text || "";
  statusEl.className = isError ? "err" : "";
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(DEFAULTS);
  const settings = Object.assign({}, DEFAULTS, stored);
  $("ocrUrl").value = settings.ocrUrl;
  $("unlockByDefault").checked = !!settings.unlockByDefault;
  $("showOnSelection").checked = !!settings.showOnSelection;
  return settings;
}

async function saveSettings() {
  const settings = {
    ocrUrl: $("ocrUrl").value.trim().replace(/\/+$/, "") || DEFAULTS.ocrUrl,
    unlockByDefault: $("unlockByDefault").checked,
    showOnSelection: $("showOnSelection").checked,
  };
  await chrome.storage.local.set(settings);
  return settings;
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToTab(tabId, message, allFrames = false) {
  const opts = allFrames ? { frameId: 0 } : undefined;
  try { return opts ? await chrome.tabs.sendMessage(tabId, message, opts) : await chrome.tabs.sendMessage(tabId, message); }
  catch (_) {
    // Content script not present on this page (e.g. loaded before install): inject it.
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      await chrome.scripting.insertCSS({ target: { tabId }, files: ["content.css"] });
      return opts ? await chrome.tabs.sendMessage(tabId, message, opts) : await chrome.tabs.sendMessage(tabId, message);
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  }
}

async function ensureUnlock(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: "MAIN", files: ["page-guard.js"] });
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true }, world: "MAIN",
      func: () => { try { return window.__copyAnythingUnlock ? window.__copyAnythingUnlock() : false; } catch (_) { return false; } },
    });
    return true;
  } catch (err) { return false; }
}

async function copyWithFallback(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (_) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (_2) { return false; }
  }
}

$("btnSelect").addEventListener("click", async () => {
  const tab = await activeTab();
  const resp = await sendToTab(tab.id, { type: "CA_SHOW", mode: "select" });
  if (resp && resp.ok) setStatus("已显示操作条：拖选文字后点“复制选区”，或直接 Ctrl+C。");
  else setStatus("此页面无法注入（浏览器内置页/商店页除外）。", true);
});

$("btnPick").addEventListener("click", async () => {
  const tab = await activeTab();
  const resp = await sendToTab(tab.id, { type: "CA_SHOW", mode: "pick" });
  if (resp && resp.ok) setStatus("已进入框选模式：在页面上拖一个矩形，自动 OCR 并复制。");
  else setStatus("此页面无法注入（浏览器内置页/商店页除外）。", true);
});

$("btnOcrTab").addEventListener("click", async () => {
  setStatus("正在对当前窗口做 OCR…（先让弹窗消失并保持目标窗口在前台）");
  const resp = await chrome.runtime.sendMessage({ type: "CA_OCR_TAB" });
  if (resp && resp.ok) {
    const text = String(resp.text || "").trim();
    const copied = text ? await copyWithFallback(text) : false;
    setStatus(text ? (copied ? "已复制：" : "已识别（剪贴板不可用）：") + text.slice(0, 80) : "未识别到文字。");
  } else setStatus((resp && resp.error) || "OCR 失败", true);
});

$("btnUnlock").addEventListener("click", async () => {
  const tab = await activeTab();
  const ok = await ensureUnlock(tab.id);
  setStatus(ok ? "已解除当前页面的选择/复制限制（含同源子框架）。" : "此页面无法解除限制。", !ok);
});

$("btnTest").addEventListener("click", async () => {
  const url = ($("ocrUrl").value.trim() || DEFAULTS.ocrUrl).replace(/\/+$/, "");
  setStatus("正在连接 " + url + " …");
  try {
    const res = await fetch(url + "/health");
    const data = await res.json();
    setStatus(data && data.ok ? "OCR 服务在线（" + (data.engine || "windows-ocr") + "）" : "服务返回异常：" + (data && data.error || res.status), !(data && data.ok));
  } catch (err) {
    setStatus("连接失败：" + String(err && err.message || err).slice(0, 80), true);
  }
});

$("btnSave").addEventListener("click", async () => {
  const s = await saveSettings();
  const tab = await activeTab();
  if (tab && s.unlockByDefault) await ensureUnlock(tab.id);
  setStatus("已保存。OCR 地址：" + s.ocrUrl);
});

loadSettings().catch((err) => setStatus("读取设置失败：" + String(err).slice(0, 80), true));
