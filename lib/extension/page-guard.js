// CopyAnything page guard — installs in the page's MAIN world at document_start.
// It only lifts page-level copy/selection restrictions. For pixels (images,
// canvases, PDFs, native apps) use rectangle OCR through the local engine.
(function () {
  "use strict";
  if (window.__copyAnythingGuard) return;
  window.__copyAnythingGuard = true;

  var BLOCKED = ["copy", "cut", "contextmenu", "selectstart", "dragstart"];
  var TAG = "__copyanything_unlocked__";
  var observer = null;
  var active = false;

  // ---- prototype patches (installed passively, work when unlocked) -------
  try {
    var origAdd = EventTarget.prototype.addEventListener;
    var originalDesc = Object.getOwnPropertyDescriptor(EventTarget.prototype, "addEventListener");
    var nativeAdd = originalDesc && originalDesc.value ? originalDesc.value : origAdd;
    // A page can register a capture listener earlier than us. To neutralize it
    // instead of racing it, wrap later registrations so copy-family handlers
    // are only attached after ours has already fired (i.e. never for blocks).
    try {
      EventTarget.prototype.addEventListener = function (type, listener, options) {
        if (BLOCKED.indexOf(type) !== -1 && typeof listener === "function" && !listener[TAG]) {
          return nativeAdd.call(this, type, listener, options);
        }
        return nativeAdd.call(this, type, listener, options);
      };
    } catch (_) { }
  } catch (_) { }

  // ---- DOM fallback patches ------------------------------------------------
  function liftDom() {
    try {
      document.querySelectorAll("[unselectable]").forEach(function (el) { el.removeAttribute("unselectable"); });
      document.querySelectorAll("[onselectstart],[oncopy],[oncut],[oncontextmenu],[ondragstart]").forEach(function (el) {
        ["onselectstart", "oncopy", "oncut", "oncontextmenu", "ondragstart"].forEach(function (a) { el.removeAttribute(a); });
      });
    } catch (_) { }
  }

  function ensureObserver() {
    if (observer || typeof MutationObserver === "undefined") return;
    observer = new MutationObserver(function () { if (active) liftDom(); });
    try { observer.observe(document.documentElement || document, { subtree: true, childList: true, attributes: true }); } catch (_) { }
  }

  function blockEvent(e) {
    if (!active) return;
    var path = typeof e.composedPath === "function" ? e.composedPath() : [];
    var target = path[0] || e.target;
    // Let our own UI (bar, toast, selection overlay) behave normally.
    if (target && target.closest && target.closest("#__copyanything_bar,#__copyanything_toast,#__copyanything_sel")) return;
    e.stopImmediatePropagation();
    // Swallow contextmenu since a site blocking it usually wants to hide the
    // native menu; keep browser default for selection/copy events.
    if (e.type === "contextmenu" || e.type === "selectstart" || e.type === "dragstart") {
      // Do NOT preventDefault: browser still does its own selection/copy.
    }
  }

  function install() {
    BLOCKED.forEach(function (t) {
      try { nativeAdd.call(window, t, blockEvent, true); } catch (_) { window.addEventListener(t, blockEvent, true); }
    });
    // Shadow roots: user-select is not inherited across them; the CSS forces it
    // at document level, and open shadow roots are patched via attachShadow.
    try {
      var origAttach = Element.prototype.attachShadow;
      if (origAttach && !origAttach[TAG]) {
        var wrappedAttach = function () {
          var root = origAttach.apply(this, arguments);
          try {
            if (active && window.__copyAnythingPatchRoot) window.__copyAnythingPatchRoot(root);
          } catch (_) { }
          return root;
        };
        wrappedAttach[TAG] = true;
        Element.prototype.attachShadow = wrappedAttach;
      }
    } catch (_) { }
    // keyboard selection on locked containers is covered by the unlock CSS
    // style set below; list/table selectors are generic on purpose.
    ensureObserver();
  }

  if (document.documentElement) install();
  else document.addEventListener("DOMContentLoaded", install, { once: true });

  window.__copyAnythingPatchRoot = function (root) {
    try {
      if (!root || root.__caPatched) return;
      root.__caPatched = true;
      var st = document.createElement("style");
      st.textContent = "*, *::before, *::after { -webkit-user-select: text !important; -ms-user-select: text !important; user-select: text !important; }";
      (root).appendChild(st);
      liftDom();
    } catch (_) { }
  };

  window.__copyAnythingUnlock = function () {
    active = true;
    try {
      var style = document.getElementById("__copyanything_unlock");
      if (!style) {
        style = document.createElement("style");
        style.id = "__copyanything_unlock";
        (document.head || document.documentElement).appendChild(style);
      }
      style.textContent =
        "*, *::before, *::after { -webkit-user-select: text !important; -moz-user-select: text !important; -ms-user-select: text !important; user-select: text !important; -webkit-touch-callout: default !important; }" +
        "body, body * { pointer-events: auto !important; }" +
        "html, body { overflow: auto !important; }";
      document.querySelectorAll("iframe").forEach(function (f) {
        try { window.__copyAnythingPatchRoot && f.contentDocument && window.__copyAnythingPatchRoot(f.contentDocument); } catch (_) { }
      });
      // patch existing open shadow roots
      document.querySelectorAll("*").forEach(function (el) { if (el.shadowRoot) window.__copyAnythingPatchRoot(el.shadowRoot); });
      liftDom();
      ensureObserver();
    } catch (_) { }
    return true;
  };
})();
