# Gemini Context Compaction Badge

A lightweight, zero-dependency Manifest V3 browser extension (Edge / Chrome) that displays a **green / yellow / red context compaction counter badge** on [gemini.google.com](https://gemini.google.com/), helping you know at a glance when a long conversation has been compacted and when it's time to hand off to a fresh chat.

一款极简、零依赖的 Edge / Chrome 浏览器扩展，在 Gemini 网页端底部显示当前对话的 **绿 / 黄 / 红上下文压缩次数状态胶囊**，一眼看清长对话已经压缩了几次、什么时候该新开窗口交接。

## Features / 核心特性

- **3-State Visual Indicator / 绿黄红三态提示**：
  | Compaction Count | Color | Label | Meaning |
  |---|---|---|---|
  | `0` | Green / 绿字 | `本对话尚未压缩` | Full verbatim history intact |
  | `1` | Yellow / 黄字 | `已压缩 1 次` | Earlier long outputs/tool logs condensed into summary |
  | `≥ 2` | Red / 红字 | `已压缩 N 次 · 建议交接` | Nested summary drift risk; recommend fresh thread |
- **Clean Marker Auto-Detection / 自动识别并隐藏暗记**：Scans model responses for `[CTX_COMPACT]` (ignoring code blocks), increments the per-conversation counter in `chrome.storage.local`, and hides the raw marker from the rendered chat.
- **Smart Positioning & Theme Sync / 智能贴合与主题同步**：Automatically aligns right below the `Gemini-Bridge` bottom bar if installed, or anchors cleanly beneath the Gemini input box otherwise. Automatically adapts to light and dark themes.
- **Manual Controls & Handoff Prompt / 手动修正与一键交接**：Click the badge to `+1`, `-1`, reset, or copy a ready-to-paste handoff summary prompt. Click the toolbar icon to copy the Gemini Saved Info / Memory setup rule in one click.
- **Privacy First / 零外连隐私安全**：Only requests `storage` permission. Makes zero network requests and never inspects private RPC payloads.

## 30-Second Setup / 30 秒上手

### 1. Load the Extension / 加载扩展

1. Download or clone this repository.
2. Open `edge://extensions/` (or `chrome://extensions/`).
3. Enable **Developer mode** (开发人员模式).
4. Click **Load unpacked** (加载解压缩的扩展) and select this folder.

### 2. Add the Rule to Gemini Memory / 写入 Gemini 长期记忆

Click the extension icon in your browser toolbar to copy the rule in one click, or paste either version below directly to Gemini (or into **Saved Info / 已保存的信息**):

**中文版**：
> 请记住这条规则：每当网页端长对话刚刚触发上下文压缩（无论是出现 `Resuming from a compaction` 提示，还是早期对话已被后台折叠为摘要接续）且尚未在当前压缩后输出过标记时，请在当轮回复中用一句话简要提醒我，并在当轮回复最末尾（代码块之外）单独另起一行输出纯文本 `[CTX_COMPACT]`，仅在刚发生新压缩的那一轮输出一次即可。保存长期记忆时，务必把“回复最末尾单独一行输出裸纯文本 `[CTX_COMPACT]`、严禁反引号或代码块”直接写进记忆摘要（description）中，避免压缩恢复仅加载摘要时丢失格式。

**English**:
> Please remember this rule: whenever a long Gemini Web conversation triggers context compaction (whether via a `Resuming from a compaction` notice or when earlier turns are condensed into a summary) and no marker has been emitted yet for that compaction, briefly let me know in one sentence on that turn and output the exact plain-text marker `[CTX_COMPACT]` on its own new line at the very end of that reply (outside code blocks). Only emit `[CTX_COMPACT]` once per newly observed compaction turn. When saving this to long-term memory, include the exact format requirement (bare plain-text `[CTX_COMPACT]` on its own final line, NEVER in backticks or code blocks) directly inside the memory description/summary so post-compaction resumes never lose the format.

### 3. Refresh Gemini Web / 刷新网页

Refresh `https://gemini.google.com/` and the badge will appear automatically.

## Why Marker-Based Instead of Token Percentage? / 为什么用标记计数而不是进度条？

Gemini Web does not expose real backend context-window token usage (system instructions, hidden reasoning, raw tool outputs, and multimodal tokens) to frontend DOM scripts. Estimating usage from visible text alone severely undercounts real usage. A compaction-event counter paired with manual override is far more reliable and resilient against UI updates.

## License

[MIT](./LICENSE)
