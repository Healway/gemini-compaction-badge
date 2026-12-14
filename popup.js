(() => {
  "use strict";

  const RULE_ZH =
    "请记住这条规则：每当网页端长对话刚刚触发上下文压缩（历史对话被折成摘要）时，请在当轮回复中用一句话简要提醒我，并在当轮回复最末尾（代码块之外）附带固定标记 [CTX_COMPACT]，仅在刚发生新压缩的那一轮输出一次即可。";

  const RULE_EN =
    "Please remember this rule: whenever a long Gemini Web conversation triggers context compaction (condensing earlier turns into a summary), briefly let me know in one sentence on that turn and append the exact literal marker [CTX_COMPACT] at the very end of that reply (outside code blocks). Only emit [CTX_COMPACT] once per newly observed compaction turn.";

  const toastEl = document.getElementById("toast");
  const versionEl = document.getElementById("ext-version");
  const manifestVersion = chrome?.runtime?.getManifest?.()?.version;
  if (versionEl && manifestVersion) {
    versionEl.textContent = `v${manifestVersion}`;
  }

  function showToast(text) {
    toastEl.textContent = text;
    setTimeout(() => {
      if (toastEl.textContent === text) toastEl.textContent = "";
    }, 2200);
  }

  async function copyText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMsg);
    } catch {
      showToast("复制失败，请检查剪贴板权限");
    }
  }

  document.getElementById("copy-zh")?.addEventListener("click", () => {
    copyText(RULE_ZH, "已复制中文规则，直接发给 Gemini 记住即可");
  });

  document.getElementById("copy-en")?.addEventListener("click", () => {
    copyText(RULE_EN, "Copied! Send to Gemini or paste into Saved Info.");
  });
})();
