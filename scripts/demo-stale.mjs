/**
 * 实践 07 演示脚本：/stale 主路径（读取 → 外部修改 → 写前拦截）
 *
 * 为什么不用交互式 Pi 跑：
 * 演示要可复现、不需要模型和 API key、也不会卡在登录上，所以这里直接给扩展喂
 * 事件序列（turn_start → tool_result(read) → 外部修改 → tool_call(write) → /stale），
 * 输出与真实 TUI 里的提示文案完全一致。
 *
 * 运行：node scripts/demo-stale.mjs
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const extensionPath = pathToFileURL(join(repoRoot, ".pi", "extensions", "stale.ts")).href;

const { default: staleExtension } = await import(extensionPath);

const handlers = new Map();
const commands = new Map();
staleExtension({
	on: (name, handler) => handlers.set(name, handler),
	registerCommand: (name, command) => commands.set(name, command),
});

// 非交互会话：扩展没有 UI 可弹框，会直接给出可执行的拦截理由。
const notices = [];
const ctx = {
	cwd: "",
	hasUI: false,
	ui: {
		notify: (message, level) => notices.push(`[${level}] ${message}`),
		select: async () => undefined,
	},
};

const root = mkdtempSync(join(tmpdir(), "pi-stale-demo-"));
ctx.cwd = root;
const demoFile = join(root, "demo.txt");

const line = (text = "") => console.log(text);
const step = (text) => {
	line();
	line(`── ${text}`);
};

try {
	writeFileSync(demoFile, "第一版", "utf8");

	line("实践 07 演示：/stale 读取后外部修改，写前拦截");
	line(`临时目录：${root}`);

	step("第 1 步：Pi 读取 demo.txt");
	handlers.get("turn_start")?.({ turnIndex: 1 });
	await handlers.get("tool_result")(
		{ toolName: "read", input: { path: "demo.txt" }, isError: false },
		ctx,
	);
	const original = readFileSync(demoFile, "utf8");
	line(`  读取内容：${original}`);
	line(`  已记录该文件的内容哈希（${Buffer.byteLength(original, "utf8")} B）`);

	step("第 2 步：外部进程修改 demo.txt（模拟别人在你读完之后改了文件）");
	const external = `${original}外部改动`;
	writeFileSync(demoFile, external, "utf8");
	line(`  磁盘内容：${external}`);
	line(`  大小变化：${Buffer.byteLength(original, "utf8")} B → ${Buffer.byteLength(external, "utf8")} B`);

	step("第 3 步：Pi 想用 write 覆盖 demo.txt");
	const blocked = await handlers.get("tool_call")(
		{ toolName: "write", input: { path: "demo.txt", content: "第二版" } },
		ctx,
	);
	if (!blocked?.block) {
		line("  没有拦截 —— 与预期不符，请检查 stale.ts。");
		process.exitCode = 1;
	} else {
		line(`  已拦截：${blocked.reason}`);
		line(`  文件未被修改，仍是：${readFileSync(demoFile, "utf8")}`);
	}

	step("第 4 步：执行 /stale 查看过期引用");
	notices.length = 0;
	await commands.get("stale").handler("", ctx);
	for (const entry of notices) line(`  ${entry.replace(/^\[\w+\] /, "")}`);

	line();
	if (process.exitCode === 1) {
		line("演示结论：未按预期拦截，请检查 .pi/extensions/stale.ts。");
	} else {
		line("演示结论：基于过期内容的写入被拦住，/stale 能列出这条过期引用。");
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}