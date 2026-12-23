(() => {
  "use strict";

  const HOST_ID = "gemini-compaction-badge-host";
  const LEGACY_STORAGE_KEY = "gcb_conv_state_v1";
  const MIGRATED_KEY = "gcb_migrated_v2";
  const CONV_KEY_PREFIX = "gcb_v2:";
  const MARKER_REGEX = /\[CTX_COMPACT\]/g;
  const MEME_TAG_REGEX = /\[表情\s*[:：]\s*[^\]]+\]/g;
  const HANDOFF_PROMPT =
    "请帮我把当前对话的核心结论、已修改的文件路径、未完成事项和下一步计划整理成一份精简交接摘要，方便我新开窗口无缝继续。";

  if (document.getElementById(HOST_ID)) return;

  let currentConvId = getConversationId();
  const recordsByConvId = {};
  const loadedConvIds = new Set();
  const pendingLoads = new Map();
  let menuOpen = false;
  let scanScheduled = false;
  let positionRaf = null;

  // ---------- 工具函数 ----------

  function getConversationId() {
    const p = location.pathname || "/";
    const appMatch = p.match(/\/app\/([^/?#]+)/);
    if (appMatch && appMatch[1]) return `app:${appMatch[1]}`;
    const gemMatch = p.match(/\/gem\/[^/?#]+\/([^/?#]+)/);
    if (gemMatch && gemMatch[1]) return `gem:${gemMatch[1]}`;
    return `path:${p}`;
  }

  function isDarkTheme() {
    const gbTheme = document.documentElement?.getAttribute("data-gb-theme");
    if (gbTheme === "dark") return true;
    if (gbTheme === "light") return false;
    if (document.body?.classList?.contains("dark-theme")) return true;
    return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches || false;
  }

  function convStorageKey(convId) {
    return `${CONV_KEY_PREFIX}${convId}`;
  }

  function normalizeRecord(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const detectedCount = Number.isFinite(src.detectedCount) ? Math.max(0, src.detectedCount) : 0;
    const manualDelta = Number.isFinite(src.manualDelta) ? src.manualDelta : 0;
    const seenKeys = Array.isArray(src.seenKeys)
      ? Array.from(new Set(src.seenKeys.filter((k) => typeof k === "string" && k)))
      : [];
    return { detectedCount, manualDelta, seenKeys };
  }

  function getConvRecord(convId) {
    if (!recordsByConvId[convId]) recordsByConvId[convId] = normalizeRecord(null);
    return recordsByConvId[convId];
  }

  function hashText(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  function getEffectiveCount(convId) {
    const rec = getConvRecord(convId);
    return Math.max(0, (rec.detectedCount || 0) + (rec.manualDelta || 0));
  }

  function storageGet(keys) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(keys, (res) => resolve(res || {}));
      } catch {
        resolve({});
      }
    });
  }

  function storageSet(obj) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set(obj, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  async function migrateLegacyStorageIfNeeded() {
    const metaRes = await storageGet([MIGRATED_KEY, LEGACY_STORAGE_KEY]);
    if (metaRes[MIGRATED_KEY]) return;
    const legacy = metaRes[LEGACY_STORAGE_KEY];
    if (legacy && typeof legacy === "object") {
      const convIds = Object.keys(legacy);
      if (convIds.length) {
        const targetKeys = convIds.map(convStorageKey);
        const existing = await storageGet(targetKeys);
        const toWrite = {};
        for (const cid of convIds) {
          const key = convStorageKey(cid);
          if (existing[key] === undefined && legacy[cid] && typeof legacy[cid] === "object") {
            toWrite[key] = normalizeRecord(legacy[cid]);
          }
        }
        toWrite[MIGRATED_KEY] = true;
        await storageSet(toWrite);
        return;
      }
    }
    await storageSet({ [MIGRATED_KEY]: true });
  }

  function ensureConvLoaded(convId) {
    if (loadedConvIds.has(convId)) return Promise.resolve(getConvRecord(convId));
    if (pendingLoads.has(convId)) return pendingLoads.get(convId);
    const key = convStorageKey(convId);
    const p = storageGet([key]).then((res) => {
      if (!loadedConvIds.has(convId)) {
        recordsByConvId[convId] = normalizeRecord(res[key]);
        loadedConvIds.add(convId);
      }
      pendingLoads.delete(convId);
      return recordsByConvId[convId];
    });
    pendingLoads.set(convId, p);
    return p;
  }

  function saveConvRecord(convId) {
    const rec = normalizeRecord(recordsByConvId[convId]);
    recordsByConvId[convId] = rec;
    loadedConvIds.add(convId);
    storageSet({
      [convStorageKey(convId)]: {
        detectedCount: rec.detectedCount,
        manualDelta: rec.manualDelta,
        seenKeys: rec.seenKeys.slice(),
      },
    });
  }

  async function syncConvSwitch(nextConvId) {
    if (nextConvId === currentConvId && loadedConvIds.has(nextConvId)) return;
    currentConvId = nextConvId;
    menuOpen = false;
    menu.classList.remove("open");
    await ensureConvLoaded(nextConvId);
    if (currentConvId !== nextConvId) return;
    renderUI();
    scheduleScan();
  }

  // ---------- Shadow DOM UI ----------

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.cssText = [
    "position: fixed",
    "z-index: 2147483640",
    "pointer-events: none",
    "left: 0",
    "top: 0",
    "width: 0",
    "height: 0",
  ].join(";");

  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    }

    .gcb-wrap {
      position: fixed;
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      user-select: none;
      transition: right 120ms ease, top 120ms ease, bottom 120ms ease, opacity 150ms ease;
    }

    .gcb-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 24px;
      padding: 0 11px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 500;
      line-height: 1;
      letter-spacing: 0.015em;
      cursor: pointer;
      border: 1px solid transparent;
      white-space: nowrap;
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
      transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease, box-shadow 150ms ease, transform 80ms ease;
    }

    .gcb-pill:hover {
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
      filter: brightness(0.98);
      transform: translateY(-0.5px);
    }

    .gcb-pill:active {
      transform: scale(0.98);
    }

    /* 亮色主题（低饱和半透明，贴近原生工具栏质感） */
    .gcb-wrap[data-theme="light"] .gcb-pill[data-level="green"] {
      color: rgba(56, 94, 72, 0.88);
      background: rgba(232, 240, 235, 0.56);
      border-color: rgba(82, 122, 98, 0.26);
    }

    .gcb-wrap[data-theme="light"] .gcb-pill[data-level="yellow"] {
      color: rgba(133, 88, 32, 0.92);
      background: rgba(247, 241, 229, 0.68);
      border-color: rgba(168, 120, 52, 0.30);
    }

    .gcb-wrap[data-theme="light"] .gcb-pill[data-level="red"] {
      color: rgba(158, 56, 56, 0.94);
      background: rgba(250, 236, 236, 0.72);
      border-color: rgba(186, 74, 74, 0.32);
    }

    /* 暗色主题 */
    .gcb-wrap[data-theme="dark"] .gcb-pill[data-level="green"] {
      color: rgba(148, 189, 164, 0.90);
      background: rgba(34, 48, 40, 0.56);
      border-color: rgba(134, 179, 152, 0.24);
    }

    .gcb-wrap[data-theme="dark"] .gcb-pill[data-level="yellow"] {
      color: rgba(224, 186, 114, 0.92);
      background: rgba(52, 43, 28, 0.64);
      border-color: rgba(214, 172, 96, 0.28);
    }

    .gcb-wrap[data-theme="dark"] .gcb-pill[data-level="red"] {
      color: rgba(226, 134, 134, 0.94);
      background: rgba(56, 32, 34, 0.68);
      border-color: rgba(218, 116, 116, 0.32);
    }

    /* 悬浮菜单（右对齐向上弹出） */
    .gcb-menu {
      position: absolute;
      bottom: calc(100% + 8px);
      right: 0;
      min-width: 224px;
      padding: 10px 12px;
      border-radius: 12px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.18);
      font-size: 12px;
      display: none;
      flex-direction: column;
      gap: 8px;
    }

    .gcb-menu.open {
      display: flex;
    }

    .gcb-wrap[data-theme="light"] .gcb-menu {
      background: #ffffff;
      color: #1f2937;
      border: 1px solid #e5e7eb;
    }

    .gcb-wrap[data-theme="dark"] .gcb-menu {
      background: #1f2024;
      color: #e5e7eb;
      border: 1px solid #35373e;
    }

    .gcb-meta {
      font-size: 11px;
      opacity: 0.78;
      line-height: 1.45;
      white-space: pre-line;
    }

    .gcb-actions {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .gcb-btn {
      flex: 1;
      min-width: 54px;
      padding: 5px 8px;
      border-radius: 7px;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      border: 1px solid transparent;
      text-align: center;
    }

    .gcb-wrap[data-theme="light"] .gcb-btn {
      background: #f3f4f6;
      color: #111827;
      border-color: #e5e7eb;
    }
    .gcb-wrap[data-theme="light"] .gcb-btn:hover {
      background: #e5e7eb;
    }

    .gcb-wrap[data-theme="dark"] .gcb-btn {
      background: #2c2e34;
      color: #f3f4f6;
      border-color: #3f424a;
    }
    .gcb-wrap[data-theme="dark"] .gcb-btn:hover {
      background: #3a3d45;
    }

    .gcb-btn-primary {
      width: 100%;
      flex: none;
    }

    .gcb-toast {
      font-size: 11px;
      color: #16a34a;
      min-height: 14px;
    }
    .gcb-wrap[data-theme="dark"] .gcb-toast {
      color: #4ade80;
    }
  `;

  const wrap = document.createElement("div");
  wrap.className = "gcb-wrap";
  wrap.setAttribute("data-theme", isDarkTheme() ? "dark" : "light");

  const pill = document.createElement("button");
  pill.type = "button";
  pill.className = "gcb-pill";
  pill.setAttribute("data-level", "green");
  pill.title = "点击查看详情、手动修正次数或复制交接提示词";

  const label = document.createElement("span");
  label.textContent = "本对话尚未压缩";
  pill.append(label);

  const menu = document.createElement("div");
  menu.className = "gcb-menu";

  const meta = document.createElement("div");
  meta.className = "gcb-meta";

  const actions = document.createElement("div");
  actions.className = "gcb-actions";

  const btnInc = document.createElement("button");
  btnInc.type = "button";
  btnInc.className = "gcb-btn";
  btnInc.textContent = "+1 次";

  const btnDec = document.createElement("button");
  btnDec.type = "button";
  btnDec.className = "gcb-btn";
  btnDec.textContent = "-1 次";

  const btnReset = document.createElement("button");
  btnReset.type = "button";
  btnReset.className = "gcb-btn";
  btnReset.textContent = "归零";

  actions.append(btnInc, btnDec, btnReset);

  const btnCopy = document.createElement("button");
  btnCopy.type = "button";
  btnCopy.className = "gcb-btn gcb-btn-primary";
  btnCopy.textContent = "复制交接摘要提示词";

  const toast = document.createElement("div");
  toast.className = "gcb-toast";

  menu.append(meta, actions, btnCopy, toast);
  wrap.append(pill, menu);
  shadow.append(style, wrap);
  document.documentElement.appendChild(host);

  // ---------- 渲染与交互 ----------

  function renderUI() {
    wrap.setAttribute("data-theme", isDarkTheme() ? "dark" : "light");
    const rec = getConvRecord(currentConvId);
    const total = getEffectiveCount(currentConvId);

    if (total <= 0) {
      pill.setAttribute("data-level", "green");
      label.textContent = "本对话尚未压缩";
    } else if (total === 1) {
      pill.setAttribute("data-level", "yellow");
      label.textContent = "已压缩 1 次";
    } else {
      pill.setAttribute("data-level", "red");
      label.textContent = `已压缩 ${total} 次 · 建议交接`;
    }

    const shortId =
      currentConvId.length > 26 ? `${currentConvId.slice(0, 26)}…` : currentConvId;
    meta.textContent = `会话：${shortId}\n自动识别：${rec.detectedCount || 0} 次 ｜ 手动修正：${
      rec.manualDelta >= 0 ? `+${rec.manualDelta || 0}` : rec.manualDelta
    } 次`;
  }

  function showToast(msg) {
    toast.textContent = msg;
    setTimeout(() => {
      if (toast.textContent === msg) toast.textContent = "";
    }, 1800);
  }

  pill.addEventListener("click", (e) => {
    e.stopPropagation();
    menuOpen = !menuOpen;
    menu.classList.toggle("open", menuOpen);
    renderUI();
  });

  document.addEventListener("click", (e) => {
    if (!menuOpen) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (!path.includes(host)) {
      menuOpen = false;
      menu.classList.remove("open");
    }
  });

  btnInc.addEventListener("click", async (e) => {
    e.stopPropagation();
    const cid = currentConvId;
    const rec = await ensureConvLoaded(cid);
    rec.manualDelta = (rec.manualDelta || 0) + 1;
    saveConvRecord(cid);
    renderUI();
  });

  btnDec.addEventListener("click", async (e) => {
    e.stopPropagation();
    const cid = currentConvId;
    const rec = await ensureConvLoaded(cid);
    if (getEffectiveCount(cid) > 0) {
      rec.manualDelta = (rec.manualDelta || 0) - 1;
      saveConvRecord(cid);
      renderUI();
    }
  });

  btnReset.addEventListener("click", async (e) => {
    e.stopPropagation();
    const cid = currentConvId;
    const rec = await ensureConvLoaded(cid);
    rec.manualDelta = -(rec.detectedCount || 0);
    saveConvRecord(cid);
    renderUI();
    showToast("已归零");
  });

  btnCopy.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(HANDOFF_PROMPT);
      showToast("已复制，直接粘贴发送即可");
    } catch {
      showToast("复制失败，请手动复制");
    }
  });

  // ---------- 智能定位：输入框底部工具栏空白处（模型选择器左侧，避开 Gemini-Bridge） ----------

  let observedInputEl = null;
  const inputResizeObserver =
    typeof ResizeObserver === "function" ? new ResizeObserver(() => schedulePositionUpdate()) : null;

  function findInputArea() {
    return (
      document.querySelector("input-area-v2") ||
      document.querySelector(".input-area-container") ||
      document.querySelector("rich-textarea")?.closest("form, .text-input-field, div")
    );
  }

  function updatePosition() {
    const pillRect = pill.getBoundingClientRect();
    const badgeH = Math.round(pillRect.height || 24);
    const badgeW = Math.round(pillRect.width || 110);
    const inputArea = findInputArea();

    if (inputResizeObserver && inputArea && inputArea !== observedInputEl) {
      if (observedInputEl) inputResizeObserver.unobserve(observedInputEl);
      inputResizeObserver.observe(inputArea);
      observedInputEl = inputArea;
    }

    if (inputArea) {
      const iRect = inputArea.getBoundingClientRect();
      if (iRect.width > 240 && iRect.height >= 40 && iRect.bottom > 40 && iRect.top < window.innerHeight) {
        const btns = Array.from(inputArea.querySelectorAll("button, [role='button']"))
          .map((el) => el.getBoundingClientRect())
          .filter(
            (r) =>
              r.width >= 16 && r.height >= 18 && r.height <= 56 &&
              r.bottom <= iRect.bottom + 6 && r.top >= iRect.bottom - 64 &&
              r.left >= iRect.left - 4 && r.right <= iRect.right + 4
          );

        const midX = iRect.left + iRect.width * 0.45;
        const leftBtns = btns.filter((r) => r.left < midX);
        const rightBtns = btns.filter((r) => r.left >= midX);

        if (rightBtns.length > 0) {
          const rightLeft = Math.min(...rightBtns.map((r) => r.left));
          const leftRight = leftBtns.length ? Math.max(...leftBtns.map((r) => r.right)) : iRect.left + 16;
          if (rightLeft - leftRight >= badgeW + 16) {
            const centerY = rightBtns.reduce((acc, r) => acc + (r.top + r.bottom) / 2, 0) / rightBtns.length;
            const editorEl =
              inputArea.querySelector("rich-textarea .ql-editor") ||
              inputArea.querySelector("[contenteditable='true']") ||
              inputArea.querySelector("rich-textarea") ||
              inputArea.querySelector("textarea");
            const eRect = editorEl ? editorEl.getBoundingClientRect() : null;
            const pillRight = rightLeft - 10;
            const pillLeft = pillRight - badgeW;
            const pillTop = centerY - badgeH / 2;
            const pillBottom = centerY + badgeH / 2;
            const overlapsEditor =
              (eRect &&
                eRect.width > 0 &&
                eRect.height > 0 &&
                eRect.bottom > pillTop - 2 &&
                eRect.top < pillBottom + 2 &&
                eRect.right > pillLeft - 6 &&
                eRect.left < pillRight + 2) ||
              (!eRect && iRect.height < 84);

            if (!overlapsEditor) {
              wrap.style.left = "auto";
              wrap.style.right = `${Math.max(12, Math.round(window.innerWidth - rightLeft + 10))}px`;
              wrap.style.top = `${Math.max(8, Math.round(centerY - badgeH / 2))}px`;
              wrap.style.bottom = "auto";
              wrap.style.opacity = "1";
              return;
            }
          }
        }

        const aboveTop = Math.round(iRect.top - badgeH - 6);
        if (aboveTop >= 8) {
          wrap.style.left = "auto";
          wrap.style.right = `${Math.max(12, Math.round(window.innerWidth - iRect.right + 16))}px`;
          wrap.style.top = `${aboveTop}px`;
          wrap.style.bottom = "auto";
          wrap.style.opacity = "1";
          return;
        }
      }
    }

    wrap.style.left = "auto";
    wrap.style.right = "18px";
    wrap.style.top = "auto";
    wrap.style.bottom = "10px";
    wrap.style.opacity = "1";
  }

  function schedulePositionUpdate() {
    if (positionRaf) return;
    positionRaf = requestAnimationFrame(() => {
      positionRaf = null;
      updatePosition();
    });
  }

  // ---------- 扫描 [CTX_COMPACT] 标记并优雅隐藏 ----------

  const RESP_SEL = "model-response, .model-response-text, message-content, [data-test-id='model-response'], structured-content-container, .response-container";
  const IGNORE_SEL = `pre, textarea, input, [contenteditable='true'], #${HOST_ID}, user-query, .user-query-container, user-query-content`;

  function getResponseContainers() {
    const a = Array.from(document.querySelectorAll(RESP_SEL));
    return a.filter((el) => !a.some((o) => o !== el && o.contains(el)));
  }

  const PROSE_SKIP_SEL = `model-thoughts, button, mat-icon, svg, style, script, .response-footer, .actions-container, #${HOST_ID}`;
  const canonicalRespRoot = (el) => el?.closest?.("model-response, [data-test-id='model-response'], .response-container") || el;

  function extractStableProse(el) {
    const root = canonicalRespRoot(el);
    if (!root) return "";
    const proseRoot = root.querySelector?.("message-content, .model-response-text, .markdown") || root;
    const parts = [];
    const w = document.createTreeWalker(proseRoot, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        return n.parentElement?.closest?.(PROSE_SKIP_SEL) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    let n;
    while ((n = w.nextNode())) parts.push(n.nodeValue);
    return parts
      .join("")
      .replace(MARKER_REGEX, "")
      .replace(MEME_TAG_REGEX, "")
      .replace(/[\s\u200b\u00a0]+/g, "")
      .trim()
      .slice(0, 160);
  }

  function getFp(el) {
    const root = canonicalRespRoot(el);
    if (!root) return "v3:unknown";
    let fp = root.getAttribute("data-gcb-fp");
    if (fp && fp.startsWith("v3:")) return fp;
    const prose = extractStableProse(root);
    fp = prose ? `v3:${hashText(prose)}` : `v3:turn:${Math.max(0, getResponseContainers().indexOf(root))}`;
    root.setAttribute("data-gcb-fp", fp);
    return fp;
  }

  function isAllowedCodeMarker(tn) {
    const codeEl = tn.parentElement?.closest("code");
    if (!codeEl) return true;
    if (codeEl.closest("pre")) return false;
    if ((codeEl.textContent || "").trim() !== "[CTX_COMPACT]") return false;
    const block = codeEl.closest("p, div, li") || codeEl.parentElement;
    const blockText = (block?.textContent || "").trim();
    return blockText.startsWith("[CTX_COMPACT]") || blockText.endsWith("[CTX_COMPACT]");
  }

  function stripNode(tn) {
    const codeEl = tn.parentElement?.closest("code");
    if (codeEl && (codeEl.textContent || "").trim() === "[CTX_COMPACT]") {
      const nextSib = codeEl.nextSibling;
      codeEl.style.display = "none";
      codeEl.textContent = "";
      if (nextSib && nextSib.nodeType === Node.TEXT_NODE) {
        nextSib.nodeValue = nextSib.nodeValue.replace(/^[ \t]+/, "");
      }
      const blk = codeEl.parentElement;
      if (blk && /^(P|DIV|SPAN)$/.test(blk.tagName) && !(blk.textContent || "").trim()) {
        blk.style.display = "none";
      }
      return;
    }
    const p = tn.parentElement;
    tn.nodeValue = tn.nodeValue.replace(MARKER_REGEX, "").replace(/[ \t]+$/g, "");
    if (p && /^(P|DIV|SPAN)$/.test(p.tagName) && !p.children.length && !(p.textContent || "").trim()) {
      p.style.display = "none";
    }
  }

  function collectNodes(root) {
    const out = [];
    if (!root) return out;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue || !n.nodeValue.includes("[CTX_COMPACT]")) return NodeFilter.FILTER_REJECT;
        if (n.parentElement?.closest(IGNORE_SEL)) return NodeFilter.FILTER_REJECT;
        return isAllowedCodeMarker(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    let n;
    while ((n = w.nextNode())) out.push(n);
    return out;
  }

  function scanResponses() {
    scanScheduled = false;
    const cid = getConversationId();
    if (cid !== currentConvId) {
      syncConvSwitch(cid);
      return;
    }
    if (!loadedConvIds.has(cid)) {
      ensureConvLoaded(cid).then(() => {
        if (currentConvId === cid) {
          renderUI();
          scheduleScan();
        }
      });
      return;
    }
    const rec = getConvRecord(cid);
    let marked = 0, changed = false;
    const hadLegacy = rec.seenKeys.some((k) => !k.startsWith("v3:"));
    if (hadLegacy) { rec.seenKeys = rec.seenKeys.filter((k) => k.startsWith("v3:")); changed = true; }
    const mark = (el) => {
      const root = canonicalRespRoot(el);
      if (!root) return;
      const fp = getFp(root);
      root.setAttribute("data-gcb-compact-hit", "1");
      if (!rec.seenKeys.includes(fp)) { rec.seenKeys.push(fp); changed = true; }
    };
    for (const el of getResponseContainers()) {
      const ns = collectNodes(el);
      if (ns.length || el.getAttribute("data-gcb-compact-hit") === "1") { mark(el); ns.forEach(stripNode); marked += 1; }
    }
    for (const tn of collectNodes(document.body)) {
      const p = tn.parentElement;
      const own = canonicalRespRoot(p?.closest(RESP_SEL) || p?.closest("article, section, [role='region'], .conversation-container") || p);
      if (own) mark(own);
      stripNode(tn);
    }
    const next = hadLegacy ? Math.max(rec.seenKeys.length, marked) : Math.max(rec.detectedCount || 0, rec.seenKeys.length, marked);
    if (next !== (rec.detectedCount || 0)) { rec.detectedCount = next; changed = true; }
    if (changed) saveConvRecord(cid);
    renderUI();
    schedulePositionUpdate();
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    setTimeout(scanResponses, 250);
  }

  // ---------- 启动监听 ----------

  async function init() {
    await migrateLegacyStorageIfNeeded();
    await ensureConvLoaded(currentConvId);
    renderUI();
    updatePosition();
    scheduleScan();

    try {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local" || !changes) return;
        let affectsCurrent = false;
        for (const [key, change] of Object.entries(changes)) {
          if (!key.startsWith(CONV_KEY_PREFIX)) continue;
          const cid = key.slice(CONV_KEY_PREFIX.length);
          recordsByConvId[cid] = normalizeRecord(change.newValue);
          loadedConvIds.add(cid);
          if (cid === currentConvId) affectsCurrent = true;
        }
        if (affectsCurrent) renderUI();
      });
    } catch {
      // 忽略扩展上下文失效
    }

    const observer = new MutationObserver(() => {
      scheduleScan();
      schedulePositionUpdate();
    });
    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    window.addEventListener("resize", schedulePositionUpdate, { passive: true });
    window.addEventListener("scroll", schedulePositionUpdate, { passive: true, capture: true });

    setInterval(() => {
      const id = getConversationId();
      if (id !== currentConvId) {
        syncConvSwitch(id);
      }
      schedulePositionUpdate();
    }, 1000);
  }

  init();
})();
