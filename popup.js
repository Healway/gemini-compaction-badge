(() => {
  "use strict";

  const RULE_ZH =
    "请记住这条规则：每当网页端长对话刚刚触发上下文压缩（无论是出现 Resuming from a compaction 提示，还是早期对话已被后台折叠为摘要接续）且尚未在当前压缩后输出过标记时，请在当轮回复中用一句话简要提醒我，并在当轮回复最末尾（代码块之外）单独另起一行输出纯文本 [CTX_COMPACT]，仅在刚发生新压缩的那一轮输出一次即可。保存长期记忆时，务必把“回复最末尾单独一行输出裸纯文本 [CTX_COMPACT]、严禁反引号或代码块”这条格式要求直接写进记忆摘要（description）中，避免压缩恢复仅加载摘要时丢失格式。";

  const RULE_EN =
    'Please remember this rule: whenever a long Gemini Web conversation triggers context compaction (whether via a "Resuming from a compaction" notice or when earlier turns are condensed into a summary) and no marker has been emitted yet for that compaction, briefly let me know in one sentence on that turn and output the exact plain-text marker [CTX_COMPACT] on its own new line at the very end of that reply (outside code blocks). Only emit [CTX_COMPACT] once per newly observed compaction turn. When saving this to long-term memory, include the exact format requirement (bare plain-text [CTX_COMPACT] on its own final line, NEVER in backticks or code blocks) directly inside the memory description/summary so post-compaction resumes never lose the format.';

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
