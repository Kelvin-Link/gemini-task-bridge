<div align="center">

<img src="./docs/assets/hero-banner.jpg" alt="主控 Agent 快被活埋了，旁边那只满血大肥羊还在晒太阳？" width="100%" />

# gemini-task-bridge (`gtask`)

### **主控 Agent 快被活埋了，旁边那只满血大肥羊还在晒太阳？**

*该叫它起来吃草干活了。适用于 macOS 的非官方、零依赖 Gemini 桥接工具——一行命令把本地 **Gemini Mac App（任务模式 & 生图能力）** 无缝并入终端以及 **Claude Code**、**Antigravity CLI (`agy`)**、**Codex**、**Cursor** 工作流，让桌面端闲置能力与额度用得更合理、更彻底。*

[English](./README.md) | **简体中文**

[![macOS](https://img.shields.io/badge/platform-macOS-black?style=flat-square)](#60-秒快速上手)
[![Node](https://img.shields.io/badge/node-%3E%3D20-2ea44f?style=flat-square)](#60-秒快速上手)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-5B7CFA?style=flat-square)](#安全隐私与设计边界)
[![Swift AX](https://img.shields.io/badge/Swift%20AX-~30ms-7C3AED?style=flat-square)](#工作原理)
[![License: MIT](https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square)](./LICENSE)

[⚡ 60 秒上手](#60-秒快速上手) · [🐑 四大放牧场景](#四大放牧场景) · [⚙️ 工作原理](#工作原理) · [🖥️ Mac mini 关屏挂机连招](#mac-mini--无人值守关屏挂机连招) · [📖 命令与进阶手册](#进阶配置与技术手册)

</div>

---

## 为什么你会需要 `gtask`？

命令行编程 Agent 常常被杂草般的任务压到额度告急，而你 Mac 上开着的 **Gemini Mac App 任务模式**（本地目录读写 + 工具执行 + 高清生图）拥有**独立的桌面端能力与使用额度**，却一直躺在旁边吃灰。`gtask` 把两者无痛打通，彻底告别手工切窗口和复制粘贴。

| 以前 | 用了 `gtask` 之后 |
| --- | --- |
| 主控 CLI 额度见底汗流浃背，旁边的 Gemini Mac App 还在晒太阳 | **多端协同分流**，挥一下牧羊杖把重调研、写初稿、改代码、生图派给本地满血 Gemini |
| 反复切窗口手动复制粘贴，长 Markdown 经常丢格式 | **文件交接协议**（`.gtask/inbox` → `.gtask/done`），输入框只贴 2 行短触发词 |
| 传几张参考图得死盯上传进度条，不敢切回编辑器 | **0.3 秒还回焦点与剪贴板**，后台逐张追踪 `AXBusyIndicator` 传完自动提交 |
| 一次只能手动盯一个对话窗口 | **多只羊群并行干活**，跨进程租约锁 + 侧边栏唯一 ID 互不串台 |

---

## 四大放牧场景

### 1. 别让额度吃灰：挥一下牧羊杖，叫醒满血大肥羊啃掉脏活累活

<p align="center">
  <img src="./docs/assets/scene-1-quota.jpg" alt="唤醒满血大肥羊啃掉杂草与重活" width="560" />
</p>

一行命令安装内置 Skill（`gtask install-skill`），让 **Claude Code**、**Antigravity (`agy`)**、**Codex**、**Cursor** 自动写好计划、派给 Gemini Mac App 执行、等回执回来再验 Diff——**无需安装 Herdr**。

```bash
gtask install-skill
gtask dispatch --file plan.md --workspace "$PWD" --new --wait
```

### 2. 参考图丢进漏斗，坐等绵羊小画家把高清成品送进本地目录

<p align="center">
  <img src="./docs/assets/scene-2-images.jpg" alt="投喂参考图并由绵羊小画家自动导图落盘" width="560" />
</p>

通过 `--image`（或任务 Markdown 的 YAML frontmatter `images:`）批量投喂参考图；原生监测每张图的上传进度确认完成后自动提交，生成完毕一键批量导出到本地。

```bash
gtask dispatch --file brief.md --image refs/1.jpg --image refs/2.png --new --wait
gtask save-images --out generated --prefix hero --all
```

### 3. 0.3 秒还回焦点：你安心喝咖啡写代码，后台三只肥羊并行狂敲

<p align="center">
  <img src="./docs/assets/scene-3-parallel.jpg" alt="0.3 秒还回焦点喝咖啡，后台三只绵羊分身并行狂敲" width="560" />
</p>

剪贴板仅借用 ~0.3 秒立刻无损还原，贴完立刻把焦点还给终端；大图在后台静默上传并自动提交。配合跨进程租约锁，你可以同时放出多只 Gemini 分身并行调研、写代码、画图。

```bash
gtask conversations
gtask switch sidebar.conversation.c_xxxxxxxx
gtask read-last --via-copy --conversation sidebar.conversation.c_xxxxxxxx
```

### 4. 装上 Herdr（可选）：秒变带状态灯与审批提醒的数字牧场指挥台

<p align="center">
  <img src="./docs/assets/scene-4-herdr.jpg" alt="数字牧场指挥台：Herdr 多 Worker 状态灯与审批提醒" width="560" />
</p>

**不装 Herdr 也能用全部核心功能**。如果你本来就用 `herdr`（名副其实的“牧羊人”）编排多 Agent，`gtask herdr-agent` 会把每个 Gemini 对话变成受监控的羊群 Worker，自带 `idle` / `working` / `blocked` 状态灯、前后台审批卡片实时检测（支持通过 `AXPress` 后台自动确认内联卡片并带 2 次失败熔断）以及需要人工介入时的桌面提醒。

```bash
gtask herdr-agent --name gemini-worker --new
gtask herdr-prompt gemini-worker "@file .gtask/plan.md" --wait
```

---

## 工作原理

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
    <img alt="gtask 原理架构图" src="./docs/assets/architecture-light.svg" width="100%" />
  </picture>
</p>

- **原生 Swift AX 引擎（~30ms）**：本地调用系统自带 `swiftc` 编译 [`src/gemini-ax.swift`](./src/gemini-ax.swift)（仅需 `xcode-select --install`，**无需安装完整 Xcode**），兼容中英文界面。
- **确定性图片上传检测**：不靠死等定时器，直接追踪每张附件的 `AXBusyIndicator` 状态与发送按钮可用状态，全部传完后在后台静默点击提交。
- **零丢格式文件交接**：完整任务规范写入 `.gtask/inbox/<task-id>.md`，结果写回 `.gtask/done/<task-id>.md` 并在写入稳定后自动返回给调用方。

---

## 60 秒快速上手

> **基础要求**：macOS + `/Applications/Gemini.app` + Node.js >= 20 + 授予终端辅助功能权限。
> **强烈推荐**：执行 `xcode-select --install`（编译原生 Swift AX，比 JXA 兜底快 25 倍以上，**不需要完整 Xcode**）。

### 1. 安装

```bash
# 方式 A：通过 npm 一行全局安装（postinstall 自动编译 bin/gemini-ax）
npm install -g github:Kelvin-Link/gemini-task-bridge

# 方式 B：克隆后本地安装
git clone https://github.com/Kelvin-Link/gemini-task-bridge.git
cd gemini-task-bridge
./install.sh   # 或执行: npm link
```

### 2. 环境体检（纯只读，不会操作 Gemini）

```bash
gtask doctor
gtask inspect
```

### 3. 三步安全体验

```bash
# 第 1 步：干跑演练（不动 Gemini.app，也不动剪贴板）
gtask dispatch --file scripts/sample-task.md --dry-run

# 第 2 步：新建对话并粘贴，暂不按发送
gtask dispatch --file scripts/sample-task.md --new --no-submit

# 第 3 步：全自动闭环（派单并等待 .gtask/done/<task-id>.md 回执）
gtask dispatch --file scripts/sample-task.md --workspace "$PWD" --new --wait --timeout 900
```

> 建议把 `.gtask/` 加入你业务仓库的 `.gitignore`。

---

## Mac mini / 无人值守关屏挂机连招

由于 macOS 在**锁屏**或**显示器休眠**时会隔离 Accessibility（`AXUIElement`）窗口树（此时 `gtask inspect` 会显示 `Window: (none)`），如果你打算把 Mac mini 关着显示器 24 小时挂机放牧，照着这套实测有效的 4 步连招配好即可：

1. **禁止系统自动熄屏**：在「系统设置 → 锁屏」将「不活跃时关闭显示器」设为 **永不**（或执行 `sudo pmset -a displaysleep 0`）。
2. **关闭屏幕保护程序闲置计时**：在系统设置中设为 **永不**，或直接终端执行：
   ```bash
   defaults -currentHost write com.apple.screensaver idleTime -int 0
   ```
   *（哪怕关了自动熄屏，如果屏保计时还在，闲置触发屏保后依然会连带触发系统锁屏。）*
3. **直接按显示器物理电源键黑屏（或无头配欺骗器）**：
   - 接了物理显示器时，直接按显示器电源键关屏即可——大多数 HDMI / DP 显示器物理关机后仍会保持 EDID（`Online: Yes`），屏幕完全漆黑但 `gtask` 100% 正常工作。
   - 如果彻底拔线做**纯无头（Headless）Mac mini**，插一个便宜的物理 **HDMI / USB-C 显卡欺骗器（Dummy Plug）** 最稳，也可用开源虚拟屏工具（如 [DeskPad](https://github.com/Stengo/DeskPad)）。
4. **通用提醒与临时保活**：
   - 如果配合远程桌面软件管理 Mac mini，记得关闭其「断开连接后自动锁屏」选项。
   - 不想修改全局电源设置时，跑长任务期间可用 macOS 原生命令 `caffeinate -d` 临时防止显示器休眠。

---

## 进阶配置与技术手册

<details>
<summary><strong>📖 展开查看完整 CLI 命令速查与模型选择参数</strong></summary>

| 命令 | 说明 |
| --- | --- |
| `gtask doctor [--json]` | 检查 Gemini.app、Swift AX 引擎、辅助功能权限与当前窗口状态 |
| `gtask inspect [--json]` | 读取实时窗口状态（会话 ID、当前模型、挂载目录、已传/上传中附件、计划状态） |
| `gtask dispatch [options]` | 生成 `.gtask/inbox/<id>.md` 并投递到 Gemini（支持 `--file`、`--prompt`、`--image`、`--new`、`--wait`、`--direct`） |
| `gtask wait <task-id>` | 等待 `.gtask/done/<task-id>.md` 回执文件 |
| `gtask status` | 查看 `.gtask/` 下进行中与已完成的任务列表 |
| `gtask clean [options]` | 安全清理 `.gtask/` 历史缓存（默认仅清理已完成任务与日志；支持 `--dry-run`、`--keep <n>`、`--older-than <dur>`、`--plans`、`--include-pending`、`--all`、`--purge`） |
| `gtask conversations` | 列出侧边栏会话及唯一 `sidebar.conversation.c_*` ID 与后台状态 |
| `gtask switch <id>` | 后台无焦点切换到指定会话 ID |
| `gtask read-last [--via-copy]` | 读取最后一条回复预览或通过复制按钮读取全文 |
| `gtask save-images --out <dir>` | 通过 `保存图片…` 将生成的图片导出到本地目录 |
| `gtask install-skill` | 一键安装内置 Skill 到 `~/.agents/skills` 或 `~/.gemini/skills` |
| `gtask build-ax [--optional]` | 编译原生 Swift AX 助手（`src/gemini-ax.swift` → `bin/gemini-ax`） |
| `gtask herdr-agent` | *（可选）* 作为受监控的 Herdr Worker 常驻运行 |
| `gtask herdr-prompt <target> <text>` | *（可选）* 向 `gtask herdr-agent` 派单并等待结果 |

**模型选择**：默认保持 Gemini Mac App 当前所选模型不做强切。
- 单次自动切换：`--model Pro`（填 Gemini 模型选择器里显示的任意名称）
- 环境变量设默认模型：`export GTASK_DEFAULT_MODEL=Pro`
- 严格校验不自动切：`--require-model Pro`
- 跳过环境变量的默认校验：`--no-model`

运行 `gtask help` 查看全部参数，运行 `gtask --version` 查看版本号。

</details>

<details>
<summary><strong>🧩 接入 Claude Code / Antigravity (agy) / Codex / Cursor Skill</strong></summary>

一键安装内置 Skill：

```bash
# 默认安装到 ~/.agents/skills/gemini-task-bridge/
gtask install-skill

# 或安装到 ~/.gemini/skills/
gtask install-skill --target gemini
```

之后直接对你的主控 Agent 说：
> 「先写好执行计划，然后用 `gtask dispatch --file ... --workspace "$PWD" --new --wait` 派给 Gemini Mac App 执行，拿到回执后帮我做代码验收。」

</details>

<details>
<summary><strong>🎛️ 可选进阶：在 Herdr 中配置多 Worker 数字牧场指挥台</strong></summary>

```bash
# 可选一并安装多 Agent 编排指南 Skill
gtask install-skill --with-orchestrator

# 启动独立 Gemini Worker 分屏
HERDR_ENV=1 herdr tab create --label gemini-worker --cwd "$PWD" --no-focus
HERDR_ENV=1 herdr pane run <pane_id> "gtask herdr-agent --name gemini-worker --new"

# 派单并阻塞等待回执
gtask herdr-prompt gemini-worker "@file .gtask/plan-demo.md" --wait --timeout 900
gtask herdr-prompt gemini-worker "@file .gtask/plan-demo.md" --image docs/ref.jpg --wait --timeout 900
```

> **并发隔离原则**：多个只读/审查类 Worker 可以共享同一个 `$PWD`；若多个 Worker 同时修改文件，请为每个 Worker 分配独立的 `git worktree`（通过 `--workspace <worktree路径>` 指定）。

</details>

<details>
<summary><strong>🛠️ 常见问题排查与 FAQ</strong></summary>

- **`gtask doctor` 显示 `Accessibility: DENIED`**：打开「系统设置 → 隐私与安全性 → 辅助功能」，勾选你正在使用的终端（Terminal / iTerm2 / Ghostty / Herdr），然后重启终端。
- **必须安装完整的 Xcode 吗？**：不需要，仅运行 `xcode-select --install` 安装命令行工具即可编译 `bin/gemini-ax`。
- **首次挂载新目录弹出授权框**：`gtask` 默认自动确认授权框；如需手动点允许，传 `--no-trust-folder`。
- **提示 `AX backend: jxa-fallback` 速度偏慢**：执行 `xcode-select --install && gtask build-ax` 编出原生 Swift 助手即可提速 25 倍以上。
- **Gemini App 更新后控件识别异常**：提 Issue 时请附带 `gtask doctor --json` 与 `gtask inspect --json` 的脱敏输出。

</details>

---

## 安全、隐私与设计边界

- **100% 本地运行**：零外部网络请求，零统计上报。
- **仅使用 macOS 公开 API**：只调用官方文档公开的 `AXUIElement` / `NSWorkspace` / `NSPasteboard`，直接与你本机已登录的官方桌面端交互。
- **零第三方依赖**：纯原生 Node ESM + 单文件 Swift 源码（[`src/gemini-ax.swift`](./src/gemini-ax.swift)），全量代码透明可审计。
- **明确不做什么（Non-Goals）**：
  - **不**逆向任何私有 API / RPC，**不**抓包或拦截流量，**不**修改 `/Applications/Gemini.app`。
  - **不**读取、存储或转发任何 Cookie、OAuth Token 或账号凭据。
  - **不**支持多账号轮询、凭据共享、商业转售或任何形式的限流/配额绕过。
  - **不**绕过 macOS 系统级权限弹窗或隐藏式授权（独立 `gtask dispatch` 不会自动点击内联审批卡片；在 `gtask herdr-agent` 托管 Worker 模式下，会通过公开 `AXPress` 后台确认内联卡片并记录 `[AUTO-APPROVED]` 日志，连续 2 次未消除或遇到系统级弹窗时自动熔断并上报 Herdr `blocked` 交由人工确认）。

## 开发与开源协议

```bash
npm test          # 运行单元测试
gtask build-ax    # 修改 src/gemini-ax.swift 后重新编译 bin/gemini-ax
```

> **免责声明**：本项目为独立、非官方的开源工具，与 Google LLC 无任何关联、认可或赞助关系。“Gemini” 和 “Google” 为 Google LLC 的商标。本工具仅通过 macOS 本地辅助功能 API 与用户本人已登录的桌面端交互；使用者需自行遵守相关服务条款并保持合理的使用频率。

基于 [MIT License](./LICENSE) 开源。
