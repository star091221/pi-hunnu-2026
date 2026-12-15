<p align="center">
  <a href="https://pi.dev">
    <img alt="pi logo" src="https://pi.dev/logo-auto.svg" width="128">
  </a>
</p>
<p align="center">
  <a href="https://discord.com/invite/3cU7Bz4UPx"><img alt="Discord" src="https://img.shields.io/badge/discord-community-5865F2?style=flat-square&logo=discord&logoColor=white" /></a>
  <a href="https://www.npmjs.com/package/@earendil-works/pi-coding-agent"><img alt="npm" src="https://img.shields.io/npm/v/@earendil-works/pi-coding-agent?style=flat-square" /></a>
</p>

> New issues and PRs from new contributors are auto-closed by default. Maintainers review auto-closed issues daily. See [CONTRIBUTING.md](CONTRIBUTING.md).

# Pi

Pi is a minimal, extensible agent harness that you can make your own.

Adapt Pi to your workflows, not the other way around. Customize Pi with [extensions](packages/coding-agent/docs/extensions.md), [skills](packages/coding-agent/docs/skills.md), [prompt templates](packages/coding-agent/docs/prompt-templates.md), and [themes](packages/coding-agent/docs/themes.md). Bundle them as [Pi packages](packages/coding-agent/docs/packages.md) and share via npm or git.

Pi ships with powerful defaults but skips features like sub-agents and plan mode. Ask Pi to build what you want, or install a package that does it your way.

Use Pi [interactively](packages/coding-agent/docs/usage.md), automate it in [print or JSON mode](packages/coding-agent/docs/cli.md), control it over [RPC](packages/coding-agent/docs/rpc.md), or build apps with the [Pi TypeScript SDK](packages/coding-agent/docs/sdk.md). See [OpenClaw](https://github.com/OpenClaw/OpenClaw) for a real-world integration.

## 小组扩展（实践 07 交付）

本仓库是湖南师范大学《软件开发实践》第 19 组的课程仓库，在 Pi 之上补了 6 个扩展命令，源码都在 `.pi/extensions/`。逐条说明与排错见 **[docs/runbook.md](docs/runbook.md)**；改版对比与验收证据见 **[docs/demo.md](docs/demo.md)**。

**环境**：Node.js ≥ 22.19（本次用 22.23.2 验证）；需要真终端，TUI 命令依赖上下键与 Esc。

**安装**：

```powershell
git clone https://github.com/star091221/pi-hunnu-2026.git
cd pi-hunnu-2026
npm install --ignore-scripts
```

`--ignore-scripts` 必须带：只装依赖，不跑生命周期脚本。

模型目录快照 `packages/ai/src/providers/data/` 已随仓库提交，干净检出不需要联网生成；需要刷新时再跑 `npm run hydrate:model-data`（要能访问 pi.dev 的模型目录）。

**启动**：

```powershell
./pi-test.ps1              # Windows
./pi-test.ps1 --version    # 期望输出 1.5.2
./pi-test.sh               # macOS / Linux
```

`pi-test` 用源码直接启动（`node --import ... packages/coding-agent/src/cli.ts`），不依赖全局安装的 `pi`。

**扩展加载**，两种方式：

- 自动发现：项目被信任后，`.pi/extensions/*.ts` 全部自动加载。首次启动选“信任”，或直接 `./pi-test.ps1 -a`；改完扩展在 Pi 里输 `/reload`，不用退出。
- 单加载：`./pi-test.ps1 --extension .pi/extensions/stale.ts`（简写 `-e`，可重复传多个），只加载指定扩展，便于单独验证。

项目未被信任时扩展不加载，下面六个命令都不存在。

**六个命令的示例与预期**：

| 命令 | 示例输入 | 预期结果 |
|------|----------|----------|
| `/stale` | 让 Pi 读 `demo.txt`；在终端改这个文件；再让 Pi 写。然后输入 `/stale` | 写前被拦：`文件已被外部修改：demo.txt（9 B → 21 B），第 1 轮读取。请重新 read 该文件后再写入。`；`/stale` 列出 `demo.txt  9 B → 21 B  第 1 轮读取` |
| `/redact` | 输入含 `sk-` 的文本；`/redact off`、`/redact on` | 发送前提示 `已脱敏 N 处敏感内容`，值变成 `[REDACTED:openai_key]`；关闭后原文直通 |
| `/timeline` | `/timeline`、`/timeline 40` | 面板逐条列出工具耗时条，最慢的标 `★`，底部按工具汇总次数与平均值 |
| `/undo` | 连续改两个文件后 `/undo`；或 `/undo 2` | `已撤销最近 1 轮：恢复 2 个文件`；该轮新建文件被删时追加 `删除 Y 个新增文件`；空会话提示 `没有可撤销的记录（本会话还没有写入历史）` |
| `/dry-run` | `/dry-run on` 后让 Pi 写文件，再 `/dry-run review` | 首次调用被拦并记入清单；批准后同参数只执行一次；`/dry-run off` 后直接执行，与原版一致 |
| `/replay` | `/replay`、`/replay <会话.jsonl>` | 只读分页回放，Enter / Esc 关闭，会话文件字节数不变 |

每个命令的完整边界与文案见 [docs/runbook.md](docs/runbook.md) 第 6 节。

**08 验收命令**（复验人照抄即可）：

```powershell
# 准备：干净检出到交付版本
git clone https://github.com/star091221/pi-hunnu-2026.git verify-pi
cd verify-pi
git checkout practice06-08-delivery   # 若 tag 未推送，改用 git checkout main
npm install --ignore-scripts
./pi-test.ps1 --version               # 期望 1.5.2

# 正常：不依赖模型的自检，跑完应看到写前拦截
node scripts/demo-stale.mjs

# 正常：启动后扩展是否都在（输入 / 看补全：stale redact timeline undo dry-run replay）
./pi-test.ps1 -a

# 边界：以下三条在空会话里执行，应给出空态提示而不是报错
/undo            # 没有可撤销的记录（本会话还没有写入历史）
/timeline        # 还没有工具调用记录
/stale           # 没有过期引用（已跟踪 0 个文件）

# 回归：关闭功能后应与原版一致
/redact off      # 原文直通；/redact on 恢复打码
/replay          # 只读回放，退出后会话 .jsonl 不变
```

**已知限制**：不拦 bash 重定向（`echo >`、`sed -i` 不走 `write`/`edit`）；`/stale`、`/undo`、`/dry-run` 的记录不跨会话；`/undo` 不对二进制和 >1 MB 文件快照。完整列表见 [docs/runbook.md](docs/runbook.md) 第 9 节。

## Getting started

Install the command-line interface:

```bash
curl -fsSL https://pi.dev/install.sh | sh
```

On Windows:

```shell
powershell -c "irm https://pi.dev/install.ps1 | iex"
```

The installer pins all dependencies and updates Pi with `pi update`. Alternatively, install directly with npm, which does not pin transitive dependencies:

```bash
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
```

Pi requires Node.js 22.19 or newer. The macOS, Linux, and Windows installers can install it if needed. Pi does not require dependency lifecycle scripts for a normal npm installation.

Start Pi in the directory where you want it to work:

```bash
cd /path/to/project
pi
```

For a built-in AI provider, run `/login` inside Pi to connect a subscription or API key. Then give Pi a task.

See the [documentation](https://pi.dev/docs/latest) for full setup and usage instructions, or [visit pi.dev](https://pi.dev) for demos.

## Run with Nix

```bash
nix run github:earendil-works/pi/stable
```

`stable` points at the latest release. Install it with `nix profile add github:earendil-works/pi/stable` and update with `nix profile upgrade pi`. Use a release tag such as `github:earendil-works/pi/v1.0.0` to pin a version, or `github:earendil-works/pi` for unreleased changes on `main`. Nix builds Pi from source.

Supports ARM64 and x86-64 on Linux and macOS. Use `nix build .` or `nix run .` to build or run your checkout.

Nix builds are offline, so the bundled model data comes from a pi.dev model catalog revision pinned in `nix/model-catalog.json`. At runtime, Pi still overlays newer catalog data from pi.dev as usual. The Nix workflow replaces the pin on `main` when it no longer matches the checkout, for example after a provider is added or gains a new model type. To refresh it by hand:

```bash
npm run update:model-catalog-pin
```

## Packages

This monorepo contains the Pi CLI and its supporting libraries.

| Package | Description |
|---------|-------------|
| **[@earendil-works/chord](packages/chord)** | Object runtime for apps across processes: contracts, documents, a store, links, plugins with hot reload, HTTP, workers, web and terminal clients |
| **[@earendil-works/pi-telemetry](packages/telemetry)** | Vendor-neutral telemetry contracts, reference adapter, conformance tests, and typed schemas |
| **[@earendil-works/pi-ai](packages/ai)** | Unified multi-provider LLM API (OpenAI, Anthropic, Google, etc.) |
| **[@earendil-works/pi-durable](packages/durable)** | Durable conversation, task, and document runtime |
| **[@earendil-works/pi-agent-core](packages/agent)** | Agent runtime with tool calling and state management |
| **[@earendil-works/pi-coding-agent](packages/coding-agent)** | Interactive coding agent CLI |
| **[@earendil-works/pi-tui](packages/tui)** | Terminal UI library with differential rendering |

For Slack/chat automation and workflows see [earendil-works/pi-chat](https://github.com/earendil-works/pi-chat).

## Permissions & Containerization

Pi does not include a built-in permission system for restricting filesystem, process, network, or credential access. By default, it runs with the permissions of the user and process that launched it.

If you need stronger boundaries, containerize or sandbox Pi. See [packages/coding-agent/docs/containerization.md](packages/coding-agent/docs/containerization.md) for three patterns:

- **Gondolin extension**: keep `pi` and provider auth on the host while routing built-in tools and `!` commands into a local Linux micro-VM.
- **Plain Docker**: run the whole `pi` process in a local container for simple isolation.
- **OpenShell**: run the whole `pi` process in a policy-controlled sandbox.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines and [AGENTS.md](AGENTS.md) for project-specific rules (for both humans and agents).  Longer term plans for Pi can also be found in [RFCs](https://rfc.earendil.com/keyword/pi).

## Development

```bash
npm install --ignore-scripts  # Install all dependencies without running lifecycle scripts
npm run build         # Refresh model data, then build all packages
npm run build:offline # Rebuild using existing model data without network access
npm run check         # Lint, format, and type check
./test.sh            # Run tests (skips LLM-dependent tests without API keys)
./pi-test.sh         # Run pi from sources (can be run from any directory)
```

### Using local packages outside the monorepo

Build every public package into one coherent local artifact set:

```bash
npm run pack:packages -- --out .artifacts/pi-packages
```

This refreshes model data before building `pi-ai`. To avoid network access when
model data is already hydrated, pass `--offline-model-data`.

Then configure an external project to consume one package and resolve all of
its Pi dependencies from the same artifact set. npm is the default:

```bash
node scripts/use-local-packages.mjs \
  --manifest .artifacts/pi-packages/manifest.json \
  --consumer ../my-project \
  --package @earendil-works/pi-durable \
  --package @earendil-works/pi-agent-core
cd ../my-project
npm install --ignore-scripts
```

For a pnpm project, point `--consumer` at the workspace root:

```bash
node scripts/use-local-packages.mjs \
  --manifest .artifacts/pi-packages/manifest.json \
  --consumer ../my-project \
  --package @earendil-works/pi-agent-core \
  --package-manager pnpm
cd ../my-project
pnpm install --ignore-scripts
```

Repeat `--package` for each direct dependency. The command updates the
consumer's `package.json` with content-addressed local `file:` references. It
writes transitive overrides to `package.json` for npm or `pnpm-workspace.yaml`
for pnpm. Keep the artifact directory available while installing or updating
the consumer. Re-run both commands after changing Pi source.

## Building standalone binaries from release source

GitHub releases include a versioned source archive covered by the release's `SHA256SUMS` file. Extract it and run the same build script used for the official standalone binaries:

```bash
VERSION="<release-version>"
tar -xzf "pi-${VERSION}-source.tar.gz"
cd "pi-${VERSION}"
./scripts/build-binaries.sh --offline-model-data --platform linux-x64 --out "$PWD/out"
```

The archive includes release model data and native prebuilds. `--offline-model-data` uses that model data without refreshing provider catalogs. The script installs dependencies and builds the executable with its runtime assets; pass `--skip-install` if dependencies are already provided.

## Supply-chain hardening

We treat npm dependency changes as reviewed code changes.

- Direct external dependencies are pinned to exact versions. Internal workspace packages remain version-ranged.
- `.npmrc` sets `save-exact=true` and `min-release-age=2` to avoid same-day dependency releases during npm resolution.
- `package-lock.json` is the dependency ground truth. Pre-commit blocks accidental lockfile commits unless `PI_ALLOW_LOCKFILE_CHANGE=1` is set.
- `npm run check` verifies pinned direct deps, native TypeScript import compatibility, and the generated coding-agent install lock.
- The pi.dev installer installs from `packages/coding-agent/install-lock/`, generated from the root lockfile, to pin transitive deps. The npm package does not pin transitive deps.
- Local release smoke tests and npm publication use the same tarball packer; npm publishes the validated tarballs rather than repacking workspace directories.
- Local release installs, documented npm installs, and `pi update --self` use `--ignore-scripts` where supported.
- CI installs with `npm ci --ignore-scripts`, and a scheduled GitHub workflow runs `npm audit --omit=dev` plus `npm audit signatures --omit=dev`.
- Install lock generation has an explicit allowlist for dependency lifecycle scripts; new lifecycle-script deps fail checks until reviewed.

## Share your OSS coding agent sessions

If you use Pi or other coding agents for open source work, please share your sessions.

Public OSS session data helps improve coding agents with real-world tasks, tool use, failures, and fixes instead of toy benchmarks.

For the full explanation, see [this post on X](https://x.com/badlogicgames/status/2037811643774652911).

To publish sessions, use [`badlogic/pi-share-hf`](https://github.com/badlogic/pi-share-hf). Read its README.md for setup instructions. All you need is a Hugging Face account, the Hugging Face CLI, and `pi-share-hf`.

You can also watch [this video](https://x.com/badlogicgames/status/2041151967695634619), where I show how I publish my `pi-mono` sessions.

I regularly publish my own `pi-mono` work sessions here:

- [badlogicgames/pi-mono on Hugging Face](https://huggingface.co/datasets/badlogicgames/pi-mono)

## License

MIT

<p align="center">
  <a href="https://pi.dev">pi.dev</a> domain graciously donated by
  <br /><br />
  <a href="https://exe.dev"><img src="packages/coding-agent/docs/images/exy.png" alt="Exy mascot" width="48" /><br />exe.dev</a>
</p>
