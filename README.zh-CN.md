# gemini-task-bridge (`gtask`)

> **适用于 macOS 的 Gemini App 桥接工具——让你把 Gemini 额度用得更合理、更彻底。**

[English](./README.md) | **简体中文**

[![macOS](https://img.shields.io/badge/platform-macOS-black)](#环境要求)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](#环境要求)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-blue)](#安全与隐私)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](./LICENSE)

零依赖 macOS CLI 工具，把 **Gemini Mac App（任务模式 & 生图能力）** 变成可直接脚本调用的命令行 Worker——既能在终端单独使用，也可以一键接入 **Claude Code**、**Antigravity CLI (`agy`)**、**Codex**、**Cursor** 等任意 AI 编程工具（可选接入 **Herdr** 做多 Worker 状态监控）。

---

## 为什么做这个工具

- **把 Gemini 额度用得更合理、更彻底**：Gemini Mac App 的任务模式（本地目录读写 + 工具执行 + 生图）拥有独立额度池，和你的命令行编程 Agent 完美互补。`gtask` 把「规划 → 派单 → 等待 → 回流」全自动打通，彻底告别手工复制粘贴。
- **文件交接协议（`.gtask/inbox` → `.gtask/done`）**：完整计划和回执规范写入 `.gtask/inbox/<task-id>.md`，往 Gemini 输入框只贴 2 行短触发词，彻底避免长 Markdown 粘贴丢格式。
- **原生 Swift Accessibility 引擎（~30ms）**：自动退出 Antigravity 模式并切入任务模式、自动挂载 `--workspace` 文件夹、**逐张追踪图片上传进度（`AXBusyIndicator`）**确认传完再提交、自动导出生成图片（`save-images`），兼容中英文界面。
- **低打扰 + 支持多任务并发**：仅在粘贴瞬间（~0.3 秒）备份还原剪贴板，贴完字立刻还回终端焦点，大图在后台静默上传并自动提交；通过带租约的跨进程原子锁（`src/lock.mjs`）和侧边栏唯一会话 ID 支持单 `Gemini.app` 多对话并发。

---

## 工作原理

```mermaid
flowchart TD
    A["调用方: Shell / Claude Code / agy / Codex / Herdr"] --> B["1. 写完整任务到 .gtask/inbox/task-id.md"]
    B --> C["2. 获取跨进程租约锁 (src/lock.mjs)"]
    C --> D["3. 原生 Swift AX 投递 (bin/gemini-ax)"]

    subgraph AX["Swift AX 投递（仅占用前台 1~3 秒）"]
        D1["激活 Gemini / 校验 --new / 切入任务模式"] --> D2["自动挂载 --workspace & 选择 --image 文件"]
        D2 --> D3["粘贴 2 行短触发词（~0.3s 备份还原剪贴板）"]
        D3 --> D4["立刻将窗口焦点还给终端"]
        D4 --> D5["后台逐张检测 AXBusyIndicator + send_button 就绪"]
        D5 --> D6["后台 AXPress(send_button) 提交 & 记录侧边栏会话 ID"]
    end

    D --> D1
    D6 --> E["4. 释放 UI 锁（多个 Gemini 对话后台并行执行）"]
    E --> F{"5. 异步监控完成"}

    F -->|"文件通道: .gtask/done/task-id.md 写入稳定"| G["6. 读取回执并返回给调用方"]
    F -->|"UI 通道: 检测到安全审批弹窗"| H["上报 blocked 并桌面提醒人工确认（Herdr 模式）"]
    H --> F
    F -->|"UI 通道: 检测到回合错误"| I["快速失败并返回错误信息"]
```

---

## 环境要求

| 依赖 | 必需 / 可选 | 说明 |
| --- | --- | --- |
| macOS + `/Applications/Gemini.app` | **必需** | 仅支持 macOS 桌面版 Gemini |
| Node.js >= 20 | **必需** | 零第三方 npm 运行时依赖 |
| macOS 辅助功能（Accessibility）权限 | **必需** | 在「系统设置 → 隐私与安全性 → 辅助功能」勾选当前终端 |
| Xcode Command Line Tools | **强烈推荐** | **无需安装完整 Xcode！** 仅需一行 `xcode-select --install` 编译原生 Swift 助手（比 JXA 兜底快 25 倍以上，且支持传图/导图/并发） |
| Claude Code / `agy` / Codex / Cursor | **可选** | 运行 `gtask install-skill` 后即可让主控 Agent 自动派单给 Gemini |
| `herdr` | **可选** | 仅用于 `herdr-agent` / `herdr-prompt` 多分屏状态灯与桌面通知；**不装 `herdr` 也能使用全部核心功能** |

---

## 快速上手

### 1. 安装

```bash
# 方式 A：通过 npm 一行安装（postinstall 自动编译 bin/gemini-ax）
npm install -g github:Kelvin-Link/gemini-task-bridge

# 方式 B：克隆后本地安装
git clone https://github.com/Kelvin-Link/gemini-task-bridge.git
cd gemini-task-bridge
./install.sh   # 或者执行: npm link
```

### 2. 环境自检（纯只读，不会操作 Gemini）

```bash
gtask doctor
gtask inspect
```

### 3. 三步安全体验

```bash
# 第 1 步：干跑演练（不动 Gemini.app，也不动剪贴板）
gtask dispatch --file scripts/sample-task.md --dry-run

# 第 2 步：新建对话并粘贴，暂不按回车提交
gtask dispatch --file scripts/sample-task.md --new --no-submit

# 第 3 步：全自动闭环（派单并等待 .gtask/done/<task-id>.md 回执）
gtask dispatch --file scripts/sample-task.md --workspace "$PWD" --new --wait --timeout 900
```

> 建议把 `.gtask/` 加入你业务仓库的 `.gitignore`。

---

## 三种典型使用场景

### 场景 A：接入 Claude Code / Antigravity (`agy`) / Codex / Cursor（最推荐，无需 Herdr）

安装内置 Agent Skill：

```bash
# 默认安装到 ~/.agents/skills/gemini-task-bridge/
gtask install-skill

# 或安装到 ~/.gemini/skills/
gtask install-skill --target gemini
```

之后直接对你的主控 Agent 说：
> 「先写好执行计划，然后用 `gtask dispatch --file ... --workspace "$PWD" --new --wait` 派给 Gemini Mac App 执行，拿到回执后帮我做代码验收。」

### 场景 B：纯终端命令行（多图上传、生图导出、模型切换）

```bash
# 上传一张或多张参考图（也支持在任务 Markdown 的 YAML frontmatter 写 `images:`，或内联 `@image`）
gtask dispatch --file plan.md --image refs/ref1.jpg --image refs/ref2.png --workspace "$PWD" --new --wait

# 把 Gemini 生成的图片自动保存到本地目录
gtask save-images --out generated --prefix hero --conversation <conversation-id>
gtask save-images --out generated --prefix shot --all --conversation <conversation-id>

# 查看/切换后台会话或读取最后一条回复
gtask conversations
gtask switch <conversation-id>
gtask read-last --via-copy --conversation <conversation-id>
```

**模型选择**：默认保持 Gemini Mac App 当前所选模型不做强切。
- 单次自动切换：`--model Pro`（填 Gemini 模型选择器里显示的任意名称）
- 环境变量设默认模型：`export GTASK_DEFAULT_MODEL=Pro`
- 严格校验不自动切：`--require-model Pro`
- 跳过环境变量的默认校验：`--no-model`

### 场景 C（可选进阶）：接入 Herdr 多 Worker 并发监控

如果你本身使用 `herdr` 管理多 Agent，可以把多个 Gemini 对话注册为 `herdr` 一等公民 Agent（实时 `idle / working / blocked` 状态 + 审批弹窗桌面提醒）：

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

---

## 命令速查

| 命令 | 说明 |
| --- | --- |
| `gtask doctor [--json]` | 检查 Gemini.app、Swift AX 引擎、辅助功能权限与当前窗口状态 |
| `gtask inspect [--json]` | 读取实时窗口状态（会话 ID、当前模型、挂载目录、已传/上传中附件、计划状态） |
| `gtask dispatch [options]` | 生成 `.gtask/inbox/<id>.md` 并投递到 Gemini，支持 `--image`、`--new`、`--wait` |
| `gtask wait <task-id>` | 等待 `.gtask/done/<task-id>.md` 回执文件 |
| `gtask status` | 查看 `.gtask/` 下进行中与已完成的任务列表 |
| `gtask conversations` | 列出侧边栏会话及唯一 `sidebar.conversation.c_*` ID 与后台状态 |
| `gtask switch <id>` | 后台无焦点切换到指定会话 ID |
| `gtask read-last [--via-copy]` | 读取最后一条回复预览或通过复制按钮读取全文 |
| `gtask save-images --out <dir>` | 通过 `保存图片…` 将生成的图片导出到本地目录 |
| `gtask install-skill` | 一键安装内置 Skill 到 `~/.agents/skills` 或 `~/.gemini/skills` |
| `gtask build-ax [--optional]` | 编译原生 Swift AX 助手（`src/gemini-ax.swift` → `bin/gemini-ax`） |
| `gtask herdr-agent` | *（可选）* 作为受监控的 Herdr Worker 常驻运行 |
| `gtask herdr-prompt <target> <text>` | *（可选）* 向 `gtask herdr-agent` 派单并等待结果 |

运行 `gtask help` 查看全部参数，运行 `gtask --version` 查看版本号。

---

## 安全与隐私

- **100% 本地运行**：零外部网络请求，零统计上报。
- **仅使用 macOS 公开 API**：只调用官方文档公开的 `AXUIElement` / `NSWorkspace` / `NSPasteboard`，不读取任何账号 Cookie、Token 或未公开私有接口。
- **零第三方依赖**：纯原生 Node ESM + 单文件 Swift 源码（[`src/gemini-ax.swift`](./src/gemini-ax.swift)），全量代码透明可审计。
- **尊重安全审批**：不绕过 Gemini 的人工安全确认弹窗（遇到审批时上报 `blocked` 交由人工确认）。

---

## 常见问题排查

- **`gtask doctor` 显示 `Accessibility: DENIED`**：打开「系统设置 → 隐私与安全性 → 辅助功能」，勾选你正在使用的终端（Terminal / iTerm2 / Ghostty / Herdr），然后重启终端。
- **首次挂载新目录弹出授权框**：`gtask` 默认自动确认授权框；如需手动点允许，传 `--no-trust-folder`。
- **提示 `AX backend: jxa-fallback` 速度偏慢**：执行 `xcode-select --install && gtask build-ax` 编出原生 Swift 助手即可提速 25 倍以上。
- **Gemini App 更新后控件识别异常**：提 Issue 时请附带 `gtask doctor --json` 与 `gtask inspect --json` 的脱敏输出。

---

## 开发与测试

```bash
npm test          # 运行单元测试
gtask build-ax    # 修改 src/gemini-ax.swift 后重新编译 bin/gemini-ax
```

## 免责声明 & 开源协议

本项目为独立开源工具，与 Google 无任何关联、认可或赞助关系。

基于 [MIT License](./LICENSE) 开源。
