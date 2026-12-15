# 实践 07 运行手册（六个扩展命令）

本目录记录实践 07 的交付物：在 Pi 之上补充的 6 个命令扩展。目标是**没参与开发的人也能照着跑通**。

- 源码：`.pi/extensions/` 下的 `stale.ts`、`redact.ts`、`timeline.ts`、`undo.ts`、`dry-run.ts`、`replay.ts`
- 演示脚本：`scripts/demo.mjs`

---

## 1. 环境要求

| 项目 | 要求 | 本次验证环境 |
| --- | --- | --- |
| Node.js | ≥ 22.19 | v22.23.2 |
| 系统 | Windows / macOS / Linux | Windows 11 |
| 终端 | 需要真终端（TUI 命令依赖上下键与 Esc） | Windows Terminal |
| 模型 | 任一 Pi 支持的 provider | 按个人配置 |
| 网络 | 构建时能访问 models.dev / OpenRouter 等目录源 | 按个人环境，必要时设 `HTTPS_PROXY` |

## 2. 安装

```powershell
git clone https://github.com/<你的账号>/pi-hunnu-2026.git
cd pi-hunnu-2026
npm install --ignore-scripts
npm run build
```

`--ignore-scripts` 是必须的：本仓库的依赖安装不跑生命周期脚本，去掉它会在部分机器上触发额外的原生依赖编译。

`npm run build` 不能省：`npm install` 只装依赖、不构建 workspace 包。跳过它时 `@earendil-works/pi-tui` 没有 `dist`，`/timeline` 会报 `ERR_MODULE_NOT_FOUND ... pi-tui\dist\index.js`。

`build` 会顺带跑 `packages/ai` 的 `generate-models` 拉取模型目录（models.dev / OpenRouter 等，落到 `packages/ai/src/providers/data/`），所以需要联网；网络不通会 `ECONNRESET` 中断构建，国内网络先设 `HTTPS_PROXY`（Node 24+ 也可用 `NODE_USE_ENV_PROXY=1`）。已经有模型目录、只想离线重建时用 `npm run build:offline`。

## 3. 启动与版本确认

Windows：

```powershell
./pi-test.ps1
```

macOS / Linux：

```bash
./pi-test.sh
```

确认版本（需先执行过上面的 `npm run build`）：

```powershell
./pi-test.ps1 --version
# 1.5.2
```

`pi-test` 用源码直接启动（`node --import ... packages/coding-agent/src/cli.ts`），不依赖全局安装的 `pi`。

首次启动会问是否信任本项目，选**信任**（或启动时加 `-a`）：

```powershell
./pi-test.ps1 -a
```

项目不被信任时 `.pi/extensions` 不会加载，所有 `/xxx` 命令都不存在。

## 4. 扩展如何加载

- 自动发现：项目被信任后，`.pi/extensions/*.ts` 全部自动加载，无需配置。
- 改完代码后：在 Pi 里输入 `/reload` 重新加载，不用退出。
- 检查是否加载成功：输入 `/` 看命令补全里有没有 `stale`、`redact`、`timeline`、`undo`、`dry-run`、`replay`。

## 5. 六个命令一览

| 命令 | 作用 | 触发方式 | 交互 |
| --- | --- | --- | --- |
| `/stale` | 列出本会话读取过、但之后被外部改过的文件 | `/stale`；`/stale clear` 清空记录 | 对话框或通知 |
| `/redact` | 发送前把密钥、token 等敏感信息替换为 `[REDACTED:规则名]` | `/redact` 查看状态；`/redact on`、`/redact off` | 状态栏 + 通知 |
| `/timeline` | 最近工具调用耗时条形图与按工具汇总 | `/timeline`（默认 15 条）、`/timeline 40` | TUI 面板，Enter / Esc 关闭 |
| `/undo` | 按“一轮对话”回滚文件改动 | `/undo`（默认 1 轮）、`/undo 2` | 冲突时三选一弹框 |
| `/dry-run` | 预览并逐项批准 bash / write / edit | `/dry-run on`、`off`、`review`、`list`、`clear` | 预览面板，Enter 批准 |
| `/replay` | 只读回放当前分支或指定会话文件 | `/replay`；`/replay <会话.jsonl>` | TUI 分页面板 |

`/stale`、`/undo`、`/dry-run`、`/replay` 都在**当前会话**内生效；`/new` 之后记录清空。

## 6. 每个命令的示例输入与预期结果

### 6.1 `/stale`：读后被外部改过，写前拦截

示例输入：

```text
先用 read 读 demo.txt，然后我用别的编辑器改了它，再让 Pi 写入
```

预期：

```text
文件已被外部修改：demo.txt（9 B → 21 B），第 1 轮读取。请重新 read 该文件后再写入。
```

交互式终端会先弹三选一：

```text
文件已被外部修改：demo.txt（9 B → 21 B）
  重新读取后再写（推荐）
  仍然按当前内容覆盖
  取消这次写入
```

选“重新读取后再写”→ 本次写入被拦，提示重新 read；选“仍然按当前内容覆盖”→ 以磁盘内容为新基线，写入放行；选“取消”→ 文件不动。

查看清单：

```text
/stale
→ 过期引用（已跟踪 1 个文件）
  demo.txt  9 B → 21 B  第 1 轮读取
```

没有过期引用时提示 `没有过期引用（已跟踪 N 个文件）`。

清空记录：

```text
/stale clear
→ 已清空 1 条记录
```

清空后再查，回到空态：

```text
/stale
→ 没有过期引用（已跟踪 0 个文件）
```

参数写错时只给用法，不动记录：

```text
/stale foo
→ 用法：/stale 列出记录，/stale clear 清空记录
```

跟踪范围：只记录 `read` 成功读过的文件（`write`、`edit` 成功后把新内容作为基线）；单个文件超过 5 MB 不记录；最多保留 200 条，超出按最久未用淘汰。

### 6.2 `/redact`：发送前脱敏

```text
/redact          → 发送前脱敏当前已开启
/redact off      → 发送前脱敏已关闭，原文将直通
/redact on       → 发送前脱敏已开启
```

开启后，输入里的敏感内容会被替换成 `[REDACTED:规则名]`，并提示 `已脱敏 N 处敏感内容`，状态栏显示 `已脱敏 N 处`。命中规则：

| 规则名 | 命中内容 |
| --- | --- |
| `api_key` | `api_key: xxx`、`api-key=xxx` 这类赋值（保留键名遮值） |
| `env_value` | `KEY=xxx`、`TOKEN=`、`DB_PASSWORD=` 等环境变量赋值（保留键名遮值） |
| `openai_key` | `sk-` 开头、长度 ≥ 20 的 key |
| `github_token` | `ghp_` / `gho_` / `ghu_` / `ghs_` / `ghr_` 前缀 |
| `github_pat` | `github_pat_` 前缀 |
| `aws_access_key` | `AKIA` + 16 位大写字母数字 |
| `slack_token` | `xoxb-` / `xoxa-` / `xoxp-` 等前缀 |
| `google_api_key` | `AIza` 开头、35 位 |
| `jwt` | `eyJ...` 三段式 token |
| `private_key` | `-----BEGIN ... PRIVATE KEY-----` 整块（可跨行） |

默认开启；`/redact off` 后原文直通。扩展自己发出的消息（`source === "extension"`）不参与脱敏，避免二次处理。

### 6.3 `/timeline`：工具耗时

```text
/timeline        → 最近 15 条
/timeline 40     → 最近 40 条
```

输出示例：

```text
工具调用 3 次，累计 474ms

read       ███████·······················  83ms
bash       ██████████████████████████████  350ms  ★
read       ████··························  41ms

按工具汇总（★ = 最慢的调用，8 条以上标 3 条）
bash       1 次（成功 1，错误 0）   平均 350ms  合计 350ms
read       2 次（成功 2，错误 0）   平均 62ms   合计 124ms
Enter / Esc 关闭
```

最慢的条目标注 `★`：8 条及以上标 3 条，2–7 条标 1 条，只有 1 条时不标。只保留最近 200 条。

### 6.4 `/undo`：按轮次回滚

```text
/undo      → 已撤销最近 1 轮：恢复 2 个文件
/undo 2    → 已撤销最近 2 轮：恢复 2 个文件
```

- “一轮”= 一条用户消息触发的全部改动；一次 `/undo n` 回滚最近 n 轮。
- 该轮里新建的文件会被删除，提示里追加 `删除 Y 个新增文件`。
- 文件在本轮之后被外部改过，弹三选一：`跳过` / `强制恢复` / `取消`；`Esc` 等同取消，整体不动。
- 空会话：`没有可撤销的记录（本会话还没有写入历史）`。
- 上限：最多保留最近 15 轮记录、单文件 1 MB；二进制文件不快照，提示 `未快照：X（二进制文件），该文件不能用 /undo 回滚`。

### 6.5 `/dry-run`：先看后批

```text
/dry-run on       → Dry-run 已开启：bash、write、edit 需批准。
（让 Pi 写文件）  → 调用被拦，提示“已记录，等待批准，不要重试”
/dry-run review   → 打开展示面板，Enter 批准全部，Esc 返回
/dry-run list     → 只读查看，不批准
/dry-run clear    → 清空待批准与批准记录
/dry-run off      → Dry-run 已关闭，待批准清单已清空。
```

批准只放行一次，参数完全一致才放行。当前正忙时用命令会提示 `请等当前操作结束后再使用 /dry-run。`

### 6.6 `/replay`：只读回放

```text
/replay                       → 回放当前分支
/replay .pi/sessions/xxx.jsonl → 回放指定会话文件
```

分页展示（每页 20 条），只读、不改任何文件；非交互环境下提示 `/replay 需要交互式终端。`

## 7. 演示脚本

一套通用脚本覆盖六个场景：

```powershell
node scripts/demo.mjs           # 全跑
node scripts/demo.mjs stale     # 单跑；其余场景名：redact / timeline / undo / dry-run / replay
```

脚本直接 `import` `.pi/extensions/*.ts`，喂事件序列并断言输出，**不需要模型和 API key**；每个场景在自己的临时目录里跑，结束自动清理。各命令的实际输出见第 6 节。

退出码 0 表示断言全过；1 表示有断言失败，`✗` 那行会写期望值与实际值，按对应的 `.ts` 查即可。

## 8. 交付范围

- 六个扩展命令：`/stale`、`/redact`、`/timeline`、`/undo`、`/dry-run`、`/replay`
- 本手册与演示脚本

不在范围内：修改 Pi 内核行为、打包发布到 npm、Windows 之外的安装脚本适配。

## 9. 已知限制

1. **不拦 bash 重定向**：`/stale`、`/undo` 只跟踪 `write` / `edit` 工具。`echo x > a.txt`、`sed -i` 这类通过 bash 改文件的路径既不会被记快照，也拦不住。
2. **记录不跨会话**：`/stale`、`/undo`、`/dry-run` 的状态都是进程内内存态，`/new` 或重启 Pi 后清空；`/undo` 撤不到上一会话的改动。
3. **二进制与超大文件**：`/undo` 对二进制文件和 &gt;1 MB 的文件不快照，只能提示不可回滚。
4. `/undo` **不还原删除**：本轮里被删除的文件不会恢复（删除动作不在快照范围内）。
5. **换行与 BOM**：`/undo` 按字节还原，会连同原文件的 BOM / CRLF 一起恢复；这是预期行为，不是乱码。
6. `/dry-run` **只在空闲时可用**：模型运行中调用会被拒绝，等一轮结束再操作。
7. `/replay` **只读**：不回写任何状态，也不能从中恢复会话。

## 10. 排错

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `/stale` 等命令不存在 | 项目未被信任，扩展未加载 | 启动时加 `-a`，或首次启动选信任；再 `/reload` |
| `--version` 不是 1.5.2 | 拉的不是预期分支 | `git switch main && git pull` |
| 启动报 `ERR_MODULE_NOT_FOUND ... pi-tui\dist\index.js` | 没构建 workspace 包 | `npm run build` |
| 启动报 `ERR_MODULE_NOT_FOUND ... .manifest.json` | 模型目录没拉到 | `npm run build`（联网），或 `npm run hydrate:model-data` |
| 构建卡在 `generate-models` 后 `ECONNRESET` | 拉模型目录时网络不通 | 设 `HTTPS_PROXY` 后重跑 `npm run build` |
| 改了扩展没生效 | 没重载 | Pi 里 `/reload` |
| `/timeline` 提示“还没有工具调用记录” | 本会话还没调用过工具 | 先让 Pi 读个文件再看 |
| 演示脚本报断言失败（`✗`） | 对应扩展被改动，或事件名对不上 | 按提示的场景名查对应 `.ts`，如 `git diff .pi/extensions/stale.ts` |
