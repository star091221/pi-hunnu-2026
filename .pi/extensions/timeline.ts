/**
 * Tool Timeline - 工具调用耗时统计。
 *
 * 用法：
 *   /timeline       最近 15 条
 *   /timeline 40    最近 40 条
 *
 * 监听 tool_execution_start / tool_execution_end，按 toolCallId 配对，
 * 保留最近 200 条，用 30 格 ASCII 条展示，并附按工具汇总。
 */

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";

const MAX_SPANS = 200;
const DEFAULT_LIMIT = 15;
const BAR_WIDTH = 30;

interface Span {
	tool: string;
	ms: number;
	ok: boolean;
}

const starts = new Map<string, number>();
const spans: Span[] = [];

function formatMs(ms: number): string {
	return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/** 最近 limit 条的条形图行，最大值缩放到 BAR_WIDTH 格。 */
export function buildRows(recent: Span[]): string[] {
	const max = Math.max(1, ...recent.map((span) => span.ms));

	// 8 条及以上标最慢 3 条，其余标最慢 1 条；只有 1 条时不标
	const starCount = recent.length >= 8 ? 3 : recent.length >= 2 ? 1 : 0;
	const slowest = new Set(
		recent
			.map((span, index) => ({ index, ms: span.ms }))
			.sort((a, b) => b.ms - a.ms)
			.slice(0, starCount)
			.filter((item) => item.ms > 0)
			.map((item) => item.index),
	);

	return recent.map((span, index) => {
		const width = span.ms <= 0 ? 0 : Math.max(1, Math.round((span.ms / max) * BAR_WIDTH));
		const bar = "█".repeat(width).padEnd(BAR_WIDTH, "·");
		const name = span.tool.padEnd(10).slice(0, 10);
		const mark = slowest.has(index) ? " ★" : "";
		const error = span.ok ? "" : " (error)";
		return `${name} ${bar} ${formatMs(span.ms)}${error}${mark}`;
	});
}

/** 按工具汇总：次数、成功/错误、平均、合计。 */
export function buildTotals(recent: Span[]): string[] {
	const totals = new Map<string, { count: number; ms: number; errors: number }>();
	for (const span of recent) {
		const item = totals.get(span.tool) ?? { count: 0, ms: 0, errors: 0 };
		item.count += 1;
		item.ms += span.ms;
		if (!span.ok) item.errors += 1;
		totals.set(span.tool, item);
	}

	return [...totals.entries()]
		.sort((a, b) => b[1].ms - a[1].ms)
		.map(([tool, item]) => {
			const success = item.count - item.errors;
			const name = tool.padEnd(10).slice(0, 10);
			return `${name} ${item.count} 次（成功 ${success}，错误 ${item.errors}）  平均 ${formatMs(item.ms / item.count)}  合计 ${formatMs(item.ms)}`;
		});
}

async function show(ctx: ExtensionCommandContext, lines: string[]): Promise<void> {
	if (ctx.mode !== "tui") {
		ctx.ui.notify(lines.join("\n"), "info");
		return;
	}

	await ctx.ui.custom<void>((_tui, theme, keybindings, done) => ({
		render(width: number): string[] {
			const border = theme.fg("accent", "─".repeat(Math.max(20, Math.min(width, 48))));
			return [
				border,
				...lines.map((line) => truncateToWidth(line, width)),
				theme.fg("dim", truncateToWidth("Enter / Esc 关闭", width)),
				border,
			];
		},
		handleInput(data: string): void {
			if (keybindings.matches(data, "tui.select.confirm") || keybindings.matches(data, "tui.select.cancel")) {
				done();
			}
		},
		invalidate(): void {},
	}));
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_execution_start", (event) => {
		starts.set(event.toolCallId, Date.now());
	});

	pi.on("tool_execution_end", (event) => {
		const start = starts.get(event.toolCallId);
		starts.delete(event.toolCallId);

		const ms = typeof event.durationMs === "number" ? event.durationMs : start ? Date.now() - start : 0;
		spans.push({ tool: event.toolName, ms: Math.max(0, ms), ok: !event.isError });

		while (spans.length > MAX_SPANS) spans.shift();
	});

	pi.registerCommand("timeline", {
		description: "查看最近工具调用耗时（用法：/timeline [n]）",
		handler: async (args, ctx) => {
			if (spans.length === 0) {
				ctx.ui.notify("还没有工具调用记录", "info");
				return;
			}

			const requested = Number.parseInt(args.trim(), 10);
			const limit =
				Number.isFinite(requested) && requested > 0
					? Math.min(requested, spans.length)
					: Math.min(DEFAULT_LIMIT, spans.length);

			const recent = spans.slice(-limit);
			const totalMs = recent.reduce((sum, span) => sum + span.ms, 0);
			const errorCount = recent.filter((span) => !span.ok).length;

			const lines = [
				`工具调用 ${recent.length} 次，累计 ${formatMs(totalMs)}${errorCount ? `，错误 ${errorCount} 次` : ""}`,
				"",
				...buildRows(recent),
				"",
				"按工具汇总（★ = 最慢的调用，8 条以上标 3 条）",
				...buildTotals(recent),
			];

			await show(ctx, lines);
		},
	});
}