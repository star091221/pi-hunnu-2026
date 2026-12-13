/**
 * Stale Extension (T1 + T2)
 *
 * Records the content hash of every text file Pi reads in this session, and
 * blocks write/edit when the on-disk content changed after that read.
 *
 * T1: judgement logic only (hash on read, compare before write).
 * T2: user-facing layer -- the /stale and /stale clear commands, plus a
 *     three-way dialog before a stale write instead of a silent block.
 */

import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Hard cap on tracked files. Oldest entries are evicted first. */
const MAX_RECORDS = 200;

/** Files above this size are not tracked (too expensive to hash per write). */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Dialog options. Wording is fixed by the T2 acceptance criteria. */
const CHOICE_REREAD = "重新读取后再写（推荐）";
const CHOICE_OVERWRITE = "仍然按当前内容覆盖";
const CHOICE_CANCEL = "取消这次写入";

const REREAD_REASON = "文件在你读过之后变了，请重新 read 后再改。";
const CANCEL_REASON = "已取消本次写入，文件未被修改。";

interface Fingerprint {
	hash: string;
	size: number;
	mtimeMs: number;
}

interface FileRecord extends Fingerprint {
	/** Absolute path on disk. */
	path: string;
	/** The path as the model wrote it, for messages. */
	displayPath: string;
	/** Turn index in which the file was read. */
	turn: number;
}

const records = new Map<string, FileRecord>();
let currentTurn = 0;

/**
 * Windows paths are case-insensitive, so one file must map to one key even if
 * the model spells it differently.
 */
function recordKey(absPath: string): string {
	return absPath.toLowerCase();
}

function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getInputPath(input: unknown): string | undefined {
	if (!input || typeof input !== "object") return undefined;
	const value = (input as { path?: unknown }).path;
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Hash the current on-disk content. Returns undefined for missing files,
 * directories, binary reads that fail, and files above the size cap.
 */
async function fingerprint(absPath: string): Promise<Fingerprint | undefined> {
	try {
		const info = await stat(absPath);
		if (!info.isFile() || info.size > MAX_FILE_BYTES) return undefined;
		const buffer = await readFile(absPath);
		return {
			hash: createHash("sha256").update(buffer).digest("hex"),
			size: buffer.length,
			mtimeMs: info.mtimeMs,
		};
	} catch {
		return undefined;
	}
}

/** Current byte size, or undefined when the file is gone or not a file. */
async function currentSize(absPath: string): Promise<number | undefined> {
	try {
		const info = await stat(absPath);
		return info.isFile() ? info.size : undefined;
	} catch {
		return undefined;
	}
}

function remember(absPath: string, displayPath: string, fp: Fingerprint): void {
	const key = recordKey(absPath);
	// Re-insert so eviction follows most recent use, not first insert.
	records.delete(key);
	records.set(key, { ...fp, path: absPath, displayPath, turn: currentTurn });

	while (records.size > MAX_RECORDS) {
		const oldest = records.keys().next();
		if (oldest.done) break;
		records.delete(oldest.value);
	}
}

export default function staleExtension(pi: ExtensionAPI) {
	pi.on("turn_start", (event) => {
		currentTurn = event.turnIndex;
	});

	pi.on("tool_result", async (event, ctx) => {
		const inputPath = getInputPath(event.input);
		if (!inputPath) return;
		const absPath = resolve(ctx.cwd, inputPath);

		if (event.toolName === "read") {
			if (event.isError) return;
			const fp = await fingerprint(absPath);
			if (!fp) return; // image, binary, over the cap, or unreadable: skip
			remember(absPath, inputPath, fp);
			return;
		}

		if (event.toolName === "write" || event.toolName === "edit") {
			if (event.isError) return;
			const existing = records.get(recordKey(absPath));
			if (!existing) return; // never read in this session: nothing to track
			const fp = await fingerprint(absPath);
			if (!fp) return;
			// Refresh, otherwise the model's own write looks like an external change.
			remember(absPath, existing.displayPath, fp);
		}
	});

	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== "write" && event.toolName !== "edit") return;

		const inputPath = getInputPath(event.input);
		if (!inputPath) return;

		const absPath = resolve(ctx.cwd, inputPath);
		const record = records.get(recordKey(absPath));
		if (!record) return; // never read: do not block

		const fp = await fingerprint(absPath);
		if (!fp) return; // deleted or over the cap: let the tool report it

		if (fp.hash === record.hash) return; // unchanged

		const sizes = `${formatSize(record.size)} → ${formatSize(fp.size)}`;

		// No dialog outside an interactive session: block with an actionable reason.
		if (!ctx.hasUI) {
			return {
				block: true,
				reason:
					`文件已被外部修改：${record.displayPath}（${sizes}），第 ${record.turn} 轮读取。` +
					"请重新 read 该文件后再写入。",
			};
		}

		const choice = await ctx.ui.select(`文件已被外部修改：${record.displayPath}（${sizes}）`, [
			CHOICE_REREAD,
			CHOICE_OVERWRITE,
			CHOICE_CANCEL,
		]);

		if (choice === CHOICE_OVERWRITE) {
			// Accept the on-disk content as the new baseline, then let the tool run.
			remember(absPath, record.displayPath, fp);
			return;
		}

		if (choice === CHOICE_REREAD) {
			return { block: true, reason: REREAD_REASON };
		}

		// Cancel, or the dialog was dismissed without a choice.
		return { block: true, reason: CANCEL_REASON };
	});

	pi.registerCommand("stale", {
		description: "列出本会话已读文件，查看是否被外部修改；/stale clear 清空记录",
		handler: async (args, ctx) => {
			const sub = args.trim().toLowerCase();

			if (sub === "clear") {
				const cleared = records.size;
				records.clear();
				ctx.ui.notify(`已清空 ${cleared} 条记录`, "info");
				return;
			}

			if (sub.length > 0) {
				ctx.ui.notify("用法：/stale 列出记录，/stale clear 清空记录", "warning");
				return;
			}

			if (records.size === 0) {
				ctx.ui.notify("没有过期引用（已跟踪 0 个文件）", "info");
				return;
			}

			// Only stale entries are listed: unchanged files are not "过期引用".
			const lines: string[] = [];
			for (const record of records.values()) {
				const fp = await fingerprint(record.path);
				if (!fp) {
					if ((await currentSize(record.path)) === undefined) {
						lines.push(`${record.displayPath}  ${formatSize(record.size)} → ✗ 已删除  第 ${record.turn} 轮读取`);
					}
					continue; // unreadable or over the cap: tracked but not judged
				}
				if (fp.hash === record.hash) continue; // unchanged: not stale
				lines.push(`${record.displayPath}  ${formatSize(record.size)} → ${formatSize(fp.size)}  第 ${record.turn} 轮读取`);
			}

			if (lines.length === 0) {
				ctx.ui.notify(`没有过期引用（已跟踪 ${records.size} 个文件）`, "info");
				return;
			}

			if (ctx.hasUI) {
				await ctx.ui.select(`过期引用（已跟踪 ${records.size} 个文件）`, lines);
			} else {
				ctx.ui.notify(lines.join("\n"), "info");
			}
		},
	});
}