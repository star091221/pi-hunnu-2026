# 实践 08｜小组功能集成验收记录

第 19 组｜组长：周怡君（Yijun-Zhou6568）｜组员：陈柄竹（cbz0211）、秦钰欣（3478415652）

## 一、固定版本

| 项目 | 值 |
| --- | --- |
| 小组仓库 | https://github.com/star091221/pi-hunnu-2026 |
| 课程版基线提交 | `c3cc91632d0a1950fb122605b190233f2aa0006e` |
| 小组交付提交 | `f3b6b1946d4982d4923a1947ef5270ba104d7f1e` |
| 交付 tag | `practice08-final` → `f3b6b19` |
| 需求 Issue | https://github.com/star091221/pi-hunnu-2026/issues/2 |
| 协作看板 | https://github.com/orgs/star091221/projects/1 |

复验人从 tag 重新检出，不沿用开发目录，确保测的是交付版本本身：

```
git clone https://github.com/star091221/pi-hunnu-2026.git
cd pi-hunnu-2026
git fetch --depth 1 origin tag practice08-final
git checkout practice08-final
```

检出后 `git log -1` 显示 `f3b6b19`，命令行提示符进入 detached 状态，说明测的是 tag 指向的提交，而非 main 的最新状态。

## 二、环境、安装与启动

- 系统：Windows 11；Node `v24.14.1`；npm 随 Node 附带；PowerShell 5.1 / 7.6
- 安装依赖：

```
npm install --ignore-scripts
```

- 构建工作区包（必须执行）：

```
npm run build
```

`npm install --ignore-scripts` 不会构建 workspace 包，而 `/timeline` 直接依赖 `@earendil-works/pi-tui`，跳过构建会在启动后报 `ERR_MODULE_NOT_FOUND ... pi-tui\dist\index.js`。构建阶段需要访问模型数据源，网络受限时先设置代理：

```
$env:NODE_USE_ENV_PROXY="1"
$env:HTTPS_PROXY="http://127.0.0.1:7890"
npm run build
```

- 启动：

```
./pi-test.ps1 -a
```

- 扩展加载方式：仓库内 `.pi/extensions/` 下的 TypeScript 文件由启动脚本自动加载，启动后 `[Extensions]` 段落应列出六个小组扩展：`stale.ts`、`replay.ts`、`dry-run.ts`、`redact.ts`、`timeline.ts`、`undo.ts`。六个都在即为加载成功。

- 示例输入与预期：

| 命令 | 示例输入 | 预期结果 |
| --- | --- | --- |
| `/stale` | 读一个文件后从外部改它，再执行 | 列出该文件，标注大小变化 |
| `/replay` | 有任何会话记录时执行 | 分页回放用户消息、工具调用与结果 |
| `/dry-run` | `/dry-run on` 后让模型写文件 | 写入被拦，进入待批准清单 |
| `/redact` | 输入含 `API_KEY=...` 的文本 | 提示已脱敏，模型收到打码后的文本 |
| `/timeline` | 执行过若干工具调用后执行 | 条形图 + 按工具汇总 |
| `/undo` | 有写入记录时执行 | 回滚最近一轮文件改动 |

## 三、三类用例结果

### /stale（T1、T2｜复验人 cbz0211）

| 用例 | 输入 / 操作 | 实际结果 | 结论 |
| --- | --- | --- | --- |
| 正常 | 先读 `demo.txt` 第一行 `first`，从 Pi 外改成 `external-change`，再让 Pi 把第一行改成 `hello`，选「重新读取后再写（推荐）」 | 同一输入下关闭扩展时直接报旧文本找不到；启用后先弹出「文件已被外部修改：demo.txt（6 B → 16 B）」，第一次编辑被拦、文件仍是 `external-change`，重读后再次编辑成功，最终为 `hello` | 通过 |
| 边界：文件已删除 | 读取 `gone.txt` 后删除，执行 `/stale` 再尝试编辑 | 列表标「✗ 已删除」；编辑时未弹选择框，返回 `ENOENT`，没有新建空文件 | 通过 |
| 边界：大文件 | 读取 6 MiB 的 `large.txt` 第一行，外部改动后执行 `/stale` | 输出「没有过期引用（已跟踪 0 个文件）」，进程正常 | 通过 |
| 回归 | 未从外部修改文件，分别在开关扩展时连续 5 次「读 → 改 → 再改」，再检查会话统计与导出 | 两组各 10 次编辑均成功、均无弹窗，最终内容都是 `round-5`；`/session` 统计返回 5 条用户消息，`/export` 生成的 HTML 导出文件正常 | 通过 |

### /replay（T3｜复验人 Yijun-Zhou6568）

| 用例 | 输入 / 操作 | 实际结果 | 结论 |
| --- | --- | --- | --- |
| 正常 | 跑一轮多步会话（读 `package.json` → 写 `r1.txt` → 改为 `world` → 再读）后执行 `/replay` | 分页显示用户原文、助手文本、`read`/`write`/`edit` 的参数与 toolResult 摘要，页码 1/3 起，`j`/`k` 翻页、`q` 退出均生效 | 通过 |
| 边界：坏行 | 复制会话为 `replay-bad.jsonl` 并插入一行截断 JSON，`/replay replay-bad.jsonl` | 顶部显示「跳过坏行 1」与「Warning: 已跳过 1 条损坏行」，其余内容正常回放 | 通过 |
| 回归：只读 | 对 `replay-bad.jsonl` 回放前后比对 SHA256 | 均为 `980F2BB1B46489434ABAB937CC8749679A6A39029AB6DFB247E61AB87497D203`，`-eq` 输出 `True`，会话文件未被改写 | 通过 |

### /dry-run（T4｜复验人 Yijun-Zhou6568）

| 用例 | 输入 / 操作 | 实际结果 | 结论 |
| --- | --- | --- | --- |
| 正常 | `/dry-run on` 后让模型创建 `t11-demo.txt`（内容 `first`），再 `/dry-run list`、`/dry-run review` 批准 | 写入被拦并提示「已记录，等待批准，不要重试」，另一窗口 `Test-Path` 为 `False`；清单显示 1 项待批准及完整参数 JSON；批准后提示「已批准 1 项，每项仅放行一次」，重放写入成功，内容为 `first` | 通过 |
| 边界：参数变化 | 把内容改成 `second`，模型改用 `edit`（`oldText=first` / `newText=second`） | 因签名与已批准的 `write` 不同被重新拦截，界面只显示 diff 预览，文件内容仍为 `first` | 通过 |
| 回归：关闭直放 | `/dry-run off` 后重发同一修改请求 | 提示「已关闭，待批准清单已清空」，不再进审批直接写入，内容变为 `second` | 通过 |

### /redact（T5｜复验人 cbz0211）

| 用例 | 输入 / 操作 | 实际结果 | 结论 |
| --- | --- | --- | --- |
| 正常 | 同一条消息里放入假 `sk-` 密钥与 `token=demo-placeholder` | 两处都被替换为 `[REDACTED:规则名]`，`token=` 键名保留，提示命中数量 | 通过 |
| 边界 | 短前缀 `sk-short`；伪造的 PEM 私钥块 | `sk-short` 未被误遮；PEM 私钥块整段被遮 | 通过 |
| 回归 | `/redact off` 后输入同一段文本 | 原文原样保留，不再改写 | 通过 |

### /timeline（T6｜复验人 cbz0211）

| 用例 | 输入 / 操作 | 实际结果 | 结论 |
| --- | --- | --- | --- |
| 正常 | 执行一次 `bash` 与一次 `read` 后运行 `/timeline` | 两条耗时记录，按工具汇总 | 通过 |
| 边界 | 读取不存在的文件制造失败调用；`/new` 后空会话执行 `/timeline` | 失败项标 `(error)`、不计入成功数；空会话提示没有工具调用记录，不抛异常 | 通过 |
| 回归 | 不执行 `/timeline`，正常跑工具 | 工具调用与输出与原版一致 | 通过 |

### /undo（T7｜复验人 cbz0211）

| 用例 | 输入 / 操作 | 实际结果 | 结论 |
| --- | --- | --- | --- |
| 正常 | 同一轮内让模型改两个文件后执行 `/undo` | 两个文件都恢复为修改前内容 | 通过 |
| 边界 | 让模型改一个文件后手动改同一文件，执行 `/undo` 并选「跳过」 | 提示冲突；该文件保持手动改动，同轮其他文件正常恢复 | 通过 |
| 回归 | 没有任何写操作的会话里执行 `/undo` | 提示没有可撤销的记录，不报错 | 通过 |

## 四、已知问题

- `/stale` 列表首轮显示「第 0 轮读取」，是内部读取计数的起始值，第一次使用容易误读为没读过。属于显示层措辞，不影响过期判定与三选一拦截的正确性，本次不作为阻断项；后续可将展示轮次改为从 1 起。
- 运行手册可补一个 `/undo` 的示例，说明选「跳过」只跳过有冲突的文件，同一轮其余文件仍会恢复。属于文档完善，不影响功能。

以上两项均已在复验记录中提出，不影响最终验收结论。

## 五、结论

六个功能均已在 `practice08-final` 上完成正常、边界、回归三类复验，与需求 Issue #2 的验收条款一致，未发现阻断性问题，验收通过。