/**
 * 实践 07 演示脚本（通用入口）
 *
 * 直接 import `.pi/extensions/*.ts` 并喂事件序列，不需要模型和 API key，
 * 输出与真实 TUI 里的提示文案一致。
 *
 * 运行：
 *   node scripts/demo.mjs           # 六个场景全跑
 *   node scripts/demo.mjs stale     # 只跑一个场景
 *   node scripts/demo.mjs undo      # dry-run / replay 同理
 *
 * 退出码 0 表示所有断言通过；1 表示有断言失败，输出里会标出是哪一条。
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let failures = 0;

const line = (text = "") => console.log(text);

function header(text) {
	line();
	line("=".repeat(56));
	line(text);
	line("=".repeat(56));
}

function step(text) {
	line();
	line(`── ${text}`);
}

function check(label, actual, expected) {
	const ok = actual === expected;
	if (!ok) failures++;
	line(`   ${ok ? "✓" : "✗"} ${label}${ok ? "" : `（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`}`);
}

function checkIncludes(label, actual, expectedPart) {
	const ok = typeof actual === "string" && actual.includes(expectedPart);
	if (!ok) failures++;
	line(`   ${ok ? "✓" : "✗"} ${label}${ok ? "" : `（期望包含 ${JSON.stringify(expectedPart)}，实际 ${JSON.stringify(actual)}）`}`);
}

function checkMatch(label, actual, pattern) {
	const ok = typeof actual === "string" && pattern.test(actual);
	if (!ok) failures++;
	line(`   ${ok ? "✓" : "✗"} ${label}${ok ? "" : `（期望匹配 ${pattern}）`}`);
}

function printNotices(notices) {
	for (const notice of notices) line(`   ${notice.message.replace(/\n/g, "\n   ")}`);
}

/** 加载扩展，收集它注册的事件处理器与命令。 */
async function loadExtension(name) {
	const mod = await import(pathToFileURL(join(repoRoot, ".pi", "extensions", `${name}.ts`)).href);
	const handlers = new Map();
	const commands = new Map();
	const messages = [];
	mod.default({
		on: (eventName, handler) => handlers.set(eventName, handler),
		registerCommand: (commandName, command) => commands.set(commandName, command),
		sendMessage: (message, options) => messages.push({ message, options }),
	});
	return { handlers, commands, messages };
}

/** 非交互上下文：没有可弹的面板，扩展会退化成通知文案。 */
function makeCtx(cwd, options = {}) {
	const notices = [];
	const statuses = [];
	const ctx = {
		cwd,
		mode: options.mode ?? "json",
		hasUI: options.hasUI ?? false,
		isIdle: () => true,
		abort: () => {},
		hasPendingMessages: () => false,
		sessionManager: { getBranch: () => options.branch ?? [] },
		ui: {
			notify: (message, level = "info") => notices.push({ message, level }),
			setStatus: (key, value) => statuses.push({ key, value }),
			select: options.select ?? (async () => undefined),
			custom: options.custom ?? (async () => undefined),
		},
	};
	return { ctx, notices, statuses };
}

const scenarios = {
	async stale(dir) {
		const { handlers, commands } = await loadExtension("stale");
		const { ctx, notices } = makeCtx(dir);
		const file = join(dir, "demo.txt");
		writeFileSync(file, "第一版", "utf8");

		step("第 1 步：Pi 读取 demo.txt");
		handlers.get("turn_start")?.({ turnIndex: 1 });
		await handlers.get("tool_result")(
			{ toolName: "read", input: { path: "demo.txt" }, isError: false },
			ctx,
		);
		const original = readFileSync(file, "utf8");
		line(`   读取内容：${original}`);
		line(`   已记录内容哈希（${Buffer.byteLength(original, "utf8")} B）`);

		step("第 2 步：外部进程改 demo.txt（模拟别人在你读完之后改了文件）");
		const external = `${original}外部改动`;
		writeFileSync(file, external, "utf8");
		line(`   大小变化：${Buffer.byteLength(original, "utf8")} B → ${Buffer.byteLength(external, "utf8")} B`);

		step("第 3 步：Pi 想用 write 覆盖 demo.txt");
		const blocked = await handlers.get("tool_call")(
			{ toolName: "write", input: { path: "demo.txt", content: "第二版" } },
			ctx,
		);
		check("写前被拦", Boolean(blocked?.block), true);
		checkIncludes("提示指出文件已被外部修改", blocked?.reason, "文件已被外部修改");
		line(`   已拦截：${blocked?.reason}`);
		check("文件未被改动", readFileSync(file, "utf8"), external);

		step("第 4 步：/stale 列出过期引用");
		notices.length = 0;
		await commands.get("stale").handler("", ctx);
		printNotices(notices);
		checkIncludes("清单列出 demo.txt", notices.map((n) => n.message).join("\n"), "demo.txt");

		step("第 5 步：/stale clear 清空记录");
		notices.length = 0;
		await commands.get("stale").handler("clear", ctx);
		printNotices(notices);
		checkIncludes("报告已清空", notices[0]?.message, "已清空");

		step("第 6 步：清空后 /stale 回到空态");
		notices.length = 0;
		await commands.get("stale").handler("", ctx);
		printNotices(notices);
		check("空态文案", notices[0]?.message, "没有过期引用（已跟踪 0 个文件）");

		step("第 7 步：参数写错只给用法");
		notices.length = 0;
		await commands.get("stale").handler("foo", ctx);
		printNotices(notices);
		check("用法提示", notices[0]?.message, "用法：/stale 列出记录，/stale clear 清空记录");
	},

	async redact(dir) {
		const { handlers, commands } = await loadExtension("redact");
		const { ctx, notices } = makeCtx(dir);
		const input = (text) => ({ text, source: "user", images: [] });

		step("第 1 步：输入里带 sk- 开头的高熵 key");
		const keyText = `sk-${"a".repeat(30)}`;
		line(`   原文：${keyText}`);
		notices.length = 0;
		const withKey = await handlers.get("input")(input(keyText), ctx);
		check("被改写成 transform", withKey?.action, "transform");
		line(`   脱敏后：${withKey?.text}`);
		check("密钥被替换", withKey?.text, "[REDACTED:openai_key]");
		printNotices(notices);

		step("第 2 步：输入里带环境变量赋值");
		notices.length = 0;
		const withEnv = await handlers.get("input")(input("DB_PASSWORD=hunter2"), ctx);
		line(`   脱敏后：${withEnv?.text}`);
		check("键名保留、值被替换", withEnv?.text, "DB_PASSWORD=[REDACTED:env_value]");
		printNotices(notices);

		step("第 3 步：/redact off 后原文直通");
		notices.length = 0;
		await commands.get("redact").handler("off", ctx);
		printNotices(notices);
		const afterOff = await handlers.get("input")(input(keyText), ctx);
		check("不再改写", afterOff?.action, "continue");

		step("第 4 步：/redact on 恢复");
		notices.length = 0;
		await commands.get("redact").handler("on", ctx);
		printNotices(notices);
		check("重新开启", notices[0]?.message, "发送前脱敏已开启");
	},

	async timeline(dir) {
		const { handlers, commands } = await loadExtension("timeline");
		const { ctx, notices } = makeCtx(dir);
		const calls = [
			["read", 83],
			["bash", 350],
			["read", 41],
		];

		step("第 1 步：喂三次工具调用耗时");
		for (const [index, [tool, ms]] of calls.entries()) {
			handlers.get("tool_execution_start")?.({ toolCallId: `call-${index}`, toolName: tool });
			handlers.get("tool_execution_end")?.({
				toolCallId: `call-${index}`,
				toolName: tool,
				durationMs: ms,
				isError: false,
			});
			line(`   ${tool} ${ms}ms`);
		}

		step("第 2 步：/timeline");
		notices.length = 0;
		await commands.get("timeline").handler("", ctx);
		const panel = notices[0]?.message ?? "";
		printNotices(notices);
		const starred = panel.split("\n").filter((row) => row.includes("★") && !row.includes("★ ="));
		check("只有最慢的一条带 ★", starred.length, 1);
		checkIncludes("★ 落在 bash 那行", starred[0], "bash");
		checkMatch("按工具汇总 read 两次", panel, /read\s+2 次（成功 2，错误 0）/);
	},

	async undo(dir) {
		const { handlers, commands } = await loadExtension("undo");
		const { ctx, notices } = makeCtx(dir);
		const files = { "a.txt": ["A1", "A2"], "b.txt": ["B1", "B2"] };

		step("第 1 步：一轮里改两个文件");
		for (const [name, [before]] of Object.entries(files)) writeFileSync(join(dir, name), before, "utf8");
		handlers.get("input")({ text: "把两个文件都改一下" }, ctx);
		for (const [name, [, after]] of Object.entries(files)) {
			await handlers.get("tool_call")({ toolName: "write", input: { path: name } }, ctx);
			writeFileSync(join(dir, name), after, "utf8");
			await handlers.get("tool_result")({ toolName: "write", input: { path: name }, isError: false }, ctx);
			line(`   ${name}：${files[name][0]} → ${after}`);
		}

		step("第 2 步：/undo 回滚这一轮");
		notices.length = 0;
		await commands.get("undo").handler("", ctx);
		printNotices(notices);
		check("撤销一轮", notices[0]?.message, "已撤销最近 1 轮：恢复 2 个文件");
		check("a.txt 回到 A1", readFileSync(join(dir, "a.txt"), "utf8"), "A1");
		check("b.txt 回到 B1", readFileSync(join(dir, "b.txt"), "utf8"), "B1");

		step("第 3 步：再 /undo 应无记录");
		notices.length = 0;
		await commands.get("undo").handler("", ctx);
		printNotices(notices);
		check("空态文案", notices[0]?.message, "没有可撤销的记录（本会话还没有写入历史）");
	},

	async "dry-run"(dir) {
		const { handlers, commands } = await loadExtension("dry-run");
		const { ctx, notices } = makeCtx(dir);

		step("第 1 步：/dry-run on");
		notices.length = 0;
		await commands.get("dry-run").handler("on", ctx);
		printNotices(notices);
		check("已开启", notices[0]?.message, "Dry-run 已开启：bash、write、edit 需批准。");

		step("第 2 步：让 Pi 写文件，调用被拦");
		const blocked = handlers.get("tool_call")(
			{ toolName: "write", toolCallId: "call-1", input: { path: "x.txt", content: "x" } },
			ctx,
		);
		check("拦截并终止", blocked?.block === true && blocked?.terminate === true, true);
		check("拦截理由", blocked?.reason, "已记录，等待批准，不要重试");

		step("第 3 步：/dry-run list 查看清单");
		notices.length = 0;
		await commands.get("dry-run").handler("list", ctx);
		printNotices(notices);
		checkIncludes("清单里有一项", notices[0]?.message, "1 项待批准");

		step("第 4 步：/dry-run off 关闭");
		notices.length = 0;
		await commands.get("dry-run").handler("off", ctx);
		printNotices(notices);
		check("已关闭并清空", notices[0]?.message, "Dry-run 已关闭，待批准清单已清空。");
	},

	async replay(dir) {
		const { commands } = await loadExtension("replay");

		step("第 1 步：非交互环境执行 /replay");
		const headless = makeCtx(dir, { hasUI: false });
		await commands.get("replay").handler("", headless.ctx);
		printNotices(headless.notices);
		check("需要交互式终端", headless.notices[0]?.message, "/replay 需要交互式终端。");

		step("第 2 步：当前分支没有消息");
		const interactive = makeCtx(dir, { hasUI: true, branch: [] });
		await commands.get("replay").handler("", interactive.ctx);
		printNotices(interactive.notices);
		check("空分支提示", interactive.notices[0]?.message, "没有可回放的消息。");

		step("第 3 步：参数不是 .jsonl");
		const wrongFile = makeCtx(dir, { hasUI: true, branch: [] });
		await commands.get("replay").handler("notes.txt", wrongFile.ctx);
		printNotices(wrongFile.notices);
		check("要求 .jsonl", wrongFile.notices[0]?.message, "请指定 .jsonl 会话文件。");
	},
};

const only = process.argv[2];

if (only && !scenarios[only]) {
	console.error(`未知场景：${only}`);
	console.error(`可用场景：${Object.keys(scenarios).join(" / ")}`);
	process.exit(2);
}

const entries = only ? [[only, scenarios[only]]] : Object.entries(scenarios);

for (const [name, run] of entries) {
	const dir = mkdtempSync(join(tmpdir(), `pi-demo-${name.replace(/\W/g, "")}-`));
	header(`场景：/${name}　　临时目录：${dir}`);
	try {
		await run(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

line();
line(failures === 0 ? "演示结论：全部场景通过。" : `演示结论：${failures} 条断言未通过，请检查 .pi/extensions/。`);
process.exitCode = failures === 0 ? 0 : 1;