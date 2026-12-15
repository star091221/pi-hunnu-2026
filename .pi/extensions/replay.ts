import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	KeybindingsManager,
	truncateToWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

interface ReplayBlock {
	type: string;
	text?: string;
	name?: string;
	arguments?: unknown;
}

interface ReplayMessage {
	role: string;
	content: string | ReplayBlock[];
	toolName?: string;
}

const PAGE_SIZE = 20;

// Keep terminal control sequences from session files out of the viewer.
function safeText(text: string): string {
	return Array.from(stripVTControlCharacters(text), (character) => {
		const code = character.codePointAt(0) ?? 0;
		if (character === "\n") return character;
		if (character === "\t") return "    ";
		if (code < 32 || (code >= 127 && code <= 159)) return "";
		return character;
	}).join("");
}

function messageLines(message: ReplayMessage): string[] {
	const blocks =
		typeof message.content === "string"
			? [{ type: "text", text: message.content }]
			: message.content;

	const text = blocks
		.filter((block) => block.type === "text")
		.map((block) => block.text ?? "")
		.join("\n");

	switch (message.role) {
		case "user":
			return ["[user]", safeText(text), ""];

		case "assistant": {
			const lines = ["[assistant]"];
			for (const block of blocks) {
				if (block.type === "text") {
					lines.push(safeText(block.text ?? ""));
				} else if (block.type === "toolCall") {
					const args = JSON.stringify(block.arguments ?? {});
					lines.push(
						safeText(`${block.name ?? "unknown"}(${args})`),
					);
				}
			}
			return [...lines, ""];
		}

		case "toolResult": {
			const characters = Array.from(text);
			const preview = characters.slice(0, 600).join("");
			return [
				safeText(`[toolResult: ${message.toolName ?? "unknown"}]`),
				safeText(preview),
				...(characters.length > 600 ? ["…（结果已截取前 600 字）"] : []),
				"",
			];
		}

		default:
			return [];
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

// JSONL is external input: validate before using its message fields.
function isReplayMessage(value: unknown): value is ReplayMessage {
	if (!isRecord(value) || typeof value.role !== "string") return false;

	if (
		value.toolName !== undefined &&
		typeof value.toolName !== "string"
	) {
		return false;
	}

	if (typeof value.content === "string") return true;
	if (!Array.isArray(value.content)) return false;

	return value.content.every((block: unknown) => {
		if (!isRecord(block) || typeof block.type !== "string") return false;
		if (block.text !== undefined && typeof block.text !== "string") {
			return false;
		}
		if (block.name !== undefined && typeof block.name !== "string") {
			return false;
		}
		if (block.type === "text" && typeof block.text !== "string") {
			return false;
		}
		if (block.type === "toolCall" && typeof block.name !== "string") {
			return false;
		}
		return true;
	});
}

async function loadFile(
	path: string,
): Promise<{ lines: string[]; badLines: number }> {
	const contents = await readFile(path, "utf8");
	const lines: string[] = [];
	let badLines = 0;

	for (const rawLine of contents.replace(/^\uFEFF/, "").split(/\r?\n/)) {
		if (!rawLine.trim()) continue;

		try {
			const entry: unknown = JSON.parse(rawLine);
			if (!isRecord(entry) || typeof entry.type !== "string") {
				badLines++;
				continue;
			}

			// Session headers and other metadata are not chat messages.
			if (entry.type !== "message") continue;

			if (!isReplayMessage(entry.message)) {
				badLines++;
				continue;
			}

			lines.push(...messageLines(entry.message));
		} catch {
			badLines++;
		}
	}

	return { lines, badLines };
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("replay", {
		description: "只读回放当前分支，或 /replay <会话.jsonl>",
		handler: async (args, ctx) => {
			if (!ctx.hasUI) {
				ctx.ui.notify("/replay 需要交互式终端。", "info");
				return;
			}

			const argument = args.trim();
			let source = "当前分支";
			let lines: string[] = [];
			let badLines = 0;

			try {
				if (argument) {
					const quoted =
						(argument.startsWith('"') && argument.endsWith('"')) ||
						(argument.startsWith("'") && argument.endsWith("'"));
					const file = quoted ? argument.slice(1, -1) : argument;

					if (!file.toLowerCase().endsWith(".jsonl")) {
						ctx.ui.notify("请指定 .jsonl 会话文件。", "warning");
						return;
					}

					const loaded = await loadFile(resolve(ctx.cwd, file));
					lines = loaded.lines;
					badLines = loaded.badLines;
					source = safeText(file);
				} else {
					for (const entry of ctx.sessionManager.getBranch()) {
						if (entry.type !== "message") continue;
						const message = entry.message;

						switch (message.role) {
							case "user":
							case "assistant":
							case "toolResult":
								lines.push(...messageLines(message));
								break;
						}
					}
				}
			} catch (error) {
				const detail =
					error instanceof Error ? error.message : String(error);
				ctx.ui.notify(
					`回放文件读取失败：${safeText(detail)}`,
					"error",
				);
				return;
			}

			if (badLines > 0) {
				ctx.ui.notify(`已跳过 ${badLines} 条损坏行。`, "warning");
			}

			if (lines.length === 0) {
				ctx.ui.notify("没有可回放的消息。", "info");
				return;
			}

			await ctx.ui.custom<void>((tui, theme, keybindings, done) => {
				let page = 0;
				let pageCount = 1;

				// Local defaults reuse configurable selection actions.
				const keys = new KeybindingsManager(
					{
						"tui.select.up": { defaultKeys: ["up", "k"] },
						"tui.select.down": { defaultKeys: ["down", "j"] },
						"tui.select.cancel": {
							defaultKeys: ["escape", "q"],
						},
					},
					keybindings.getUserBindings(),
				);

				return {
					render(width: number): string[] {
						const contentWidth = Math.max(1, width);
						const wrapped = lines.flatMap((line) =>
							line
								.split("\n")
								.flatMap((part) =>
									wrapTextWithAnsi(part, contentWidth),
								),
						);

						pageCount = Math.max(
							1,
							Math.ceil(wrapped.length / PAGE_SIZE),
						);
						page = Math.min(page, pageCount - 1);

						const title =
							`Replay | 第 ${page + 1}/${pageCount} 页` +
							` | 跳过坏行 ${badLines} | ${source}`;

						return [
							theme.fg(
								"accent",
								truncateToWidth(title, contentWidth),
							),
							...wrapped.slice(
								page * PAGE_SIZE,
								(page + 1) * PAGE_SIZE,
							),
							theme.fg(
								"dim",
								truncateToWidth(
									"↑/k 上一页 · ↓/j 下一页 · q/Esc 退出",
									contentWidth,
								),
							),
						];
					},

					invalidate() {},

					handleInput(data: string) {
						if (keys.matches(data, "tui.select.cancel")) {
							done();
							return;
						}

						if (
							keys.matches(data, "tui.select.up") ||
							keybindings.matches(data, "tui.select.pageUp")
						) {
							page = Math.max(0, page - 1);
						} else if (
							keys.matches(data, "tui.select.down") ||
							keybindings.matches(data, "tui.select.pageDown")
						) {
							page = Math.min(pageCount - 1, page + 1);
						} else {
							return;
						}

						tui.requestRender();
					},
				};
			});
		},
	});
}