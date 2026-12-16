// CopyAnything content script — in-page selection recovery and rectangle OCR.
//   select : normal drag-selection with copy/selection restrictions lifted
//   pick   : drag a rectangle to OCR that region (images / canvas / blocked text)
(function () {
  "use strict";
  if (window.__copyAnythingContent) return;
  window.__copyAnythingContent = true;

  const state = { mode: null, bar: null, toastTimer: null, pickOverlay: null, dragging: false, start: null, settings: { showOnSelection: true } };

  try {
    chrome.storage.local.get({ showOnSelection: true }).then((s) => { state.settings = Object.assign({}, state.settings, s); }).catch(() => { });
  } catch (_) { }

  function ensureBar() {
    if (state.bar && document.body.contains(state.bar)) return state.bar;
    const bar = document.createElement("div");
    bar.id = "__copyanything_bar";
    const hint = document.createElement("span");
    hint.className = "ca-hint";
    bar.appendChild(hint);

    const mk = (label, primary, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      if (primary) b.dataset.primary = "1";
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
      bar.appendChild(b);
      return b;
    };
    mk("复制选区", true, copySelection);
    mk("框选识图", false, startPick);
    mk("全选复制", false, selectAllAndCopy);
    mk("关闭", false, hideBar);
    document.body.appendChild(bar);
    state.bar = bar;
    return bar;
  }

  function updateBar() {
    if (!state.bar || !state.bar.isConnected) return;
    const mode = state.mode;
    const hint = state.bar.querySelector(".ca-hint");
    if (hint) {
      hint.textContent = mode === "pick"
        ? "拖动框选要读取的区域（ESC 取消）"
        : (window.getSelection && String(window.getSelection()) ? "已选 " + String(window.getSelection()).length + " 字" : "拖选文字后点复制");
    }
  }

  function showBar() {
    ensureBar();
    updateBar();
  }

  function hideBar() {
    if (state.bar && state.bar.isConnected) state.bar.remove();
    state.bar = null;
    pickReset();
    state.mode = null;
  }

  function toast(msg) {
    let el = document.getElementById("__copyanything_toast");
    if (!el) { el = document.createElement("div"); el.id = "__copyanything_toast"; document.body.appendChild(el); }
    el.textContent = msg;
    el.classList.add("ca-show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove("ca-show"), 2200);
  }

  // ---- selection copy with fallbacks -------------------------------------
  function getSelectedText() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return "";
    return sel.toString();
  }

  async function copyText(text) {
    if (!text) return false;
    // 1) navigator.clipboard (may be denied in insecure contexts or without gesture)
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (_) { }
    // 2) execCommand via a temp textarea inside the page (works in secure and many restricted pages)
    try {
      const prevFocus = document.activeElement;
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      ta.remove();
      if (prevFocus && prevFocus.focus) { try { prevFocus.focus(); } catch (_2) { } }
      return ok;
    } catch (_3) { return false; }
  }

  async function copySelection() {
    const text = getSelectedText();
    if (!text) { toast("没有选中文字，先拖选要复制的内容"); return false; }
    const ok = await copyText(text);
    toast(ok ? "已复制 " + text.length + " 字" : "复制失败，请重试");
    return ok;
  }

  async function selectAllAndCopy() {
    const sel = window.getSelection();
    if (!sel) return;
    const r = document.createRange();
    r.selectNodeContents(document.body);
    sel.removeAllRanges();
    sel.addRange(r);
    updateBar();
    await copySelection();
  }

  // ---- rectangle pick mode -----------------------------------------------
  function ensureOverlay() {
    if (state.pickOverlay && document.body.contains(state.pickOverlay)) return state.pickOverlay;
    const o = document.createElement("div");
    o.id = "__copyanything_sel";
    document.body.appendChild(o);
    state.pickOverlay = o;
    return o;
  }

  function startPick() {
    state.mode = "pick";
    state.dragging = false;
    state.start = null;
    ensureBar();
    updateBar();
    document.documentElement.style.cursor = "crosshair";
    if (state.bar) state.bar.style.display = "none";
  }

  function pickReset() {
    state.dragging = false;
    state.start = null;
    if (state.pickOverlay) state.pickOverlay.style.display = "none";
    document.documentElement.style.cursor = "";
    if (state.bar) state.bar.style.display = "";
  }

  function targetOf(e) {
    return e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
  }

  function onMouseDown(e) {
    if (state.mode !== "pick" || e.button !== 0) return;
    const t = targetOf(e);
    if (t && t.closest && t.closest("#__copyanything_bar")) return;
    e.preventDefault();
    e.stopPropagation();
    state.dragging = true;
    state.start = { x: e.clientX, y: e.clientY };
    const o = ensureOverlay();
    o.style.display = "block";
    o.style.left = e.clientX + "px";
    o.style.top = e.clientY + "px";
    o.style.width = "0px";
    o.style.height = "0px";
  }

  function onMouseMove(e) {
    if (!state.dragging || !state.start) return;
    const x = Math.min(state.start.x, e.clientX);
    const y = Math.min(state.start.y, e.clientY);
    const w = Math.abs(e.clientX - state.start.x);
    const h = Math.abs(e.clientY - state.start.y);
    const o = state.pickOverlay;
    if (!o) return;
    o.style.left = x + "px";
    o.style.top = y + "px";
    o.style.width = w + "px";
    o.style.height = h + "px";
  }

  function onMouseUp(e) {
    if (!state.dragging || !state.start) return;
    state.dragging = false;
    const rect = {
      x: Math.min(state.start.x, e.clientX),
      y: Math.min(state.start.y, e.clientY),
      w: Math.abs(e.clientX - state.start.x),
      h: Math.abs(e.clientY - state.start.y),
    };
    state.start = null;
    if (rect.w < 4 || rect.h < 4) { pickReset(); return; }
    if (state.pickOverlay) state.pickOverlay.style.display = "none";
    document.documentElement.style.cursor = "";
    const dpr = window.devicePixelRatio || 1;
    // viewport offsets are relative to the top-level browser window, even from a frame.
    const msg = {
      type: "CA_REGION",
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) },
      viewport: { x: window.screenX, y: window.screenY, dpr },
    };
    toast("正在识别…");
    chrome.runtime.sendMessage(msg).then(async (resp) => {
      if (resp && resp.ok) {
        const text = String(resp.text || "");
        if (!text) { toast("未识别到文字"); return; }
        const copied = await copyText(text);
        toast(copied ? "已复制 " + text.length + " 字" : "已识别，但写入剪贴板失败");
      } else toast("识别失败：" + (resp && resp.error ? resp.error : "本地 OCR 服务未启动"));
      updateBar();
    }).catch((err) => toast("识别失败：" + String(err && err.message || err).slice(0, 60)));
  }

  function onKeyDown(e) {
    if (state.mode && e.key === "Escape") { e.preventDefault(); hideBar(); }
  }

  function onSelectionChange() {
    updateBar();
    if (state.settings && state.settings.showOnSelection === false) return;
    const sel = window.getSelection();
    if (sel && String(sel) && !state.mode) showBar();
  }

  window.addEventListener("mousedown", onMouseDown, true);
  window.addEventListener("mousemove", onMouseMove, true);
  window.addEventListener("mouseup", onMouseUp, true);
  window.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("selectionchange", onSelectionChange, true);

  // ---- messages from popup / background ----------------------------------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === "CA_PING") {
      sendResponse({ ok: true, url: location.href, title: document.title });
    } else if (msg.type === "CA_SHOW") {
      state.mode = msg.mode === "pick" ? "pick" : "select";
      showBar();
      if (state.mode === "pick") startPick();
      sendResponse({ ok: true, mode: state.mode });
    } else if (msg.type === "CA_COPY") {
      copySelection().then((ok) => sendResponse({ ok, text: getSelectedText() }));
      return true;
    } else if (msg.type === "CA_UNLOCK") {
      try { window.__copyAnythingUnlock && window.__copyAnythingUnlock(); } catch (_) { }
      sendResponse({ ok: true });
    } else if (msg.type === "CA_HIDE") {
      hideBar();
      sendResponse({ ok: true });
    }
  });
})();
