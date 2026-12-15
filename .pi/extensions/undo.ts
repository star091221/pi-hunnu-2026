/**
 * Undo Extension (T7)
 *
 * Snapshots every file right before Pi writes it, keeps the last 15 turns, and
 * rolls whole turns back with `/undo [n]`.
 *
 * A turn is a group of writes; undo merges the files touched by the last n
 * turns, restores each file to its state before the oldest of those turns,
 * deletes files that did not exist back then, and drops those turns from
 * history so the same work is not undone twice.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Snapshot cap per file. Larger files are skipped instead of copied. */
const MAX_SNAPSHOT_BYTES = 1024 * 1024;

/** How many turns stay undoable. Older turns are evicted. */
const MAX_TURNS = 15;

/** Conflict dialog options. */
const CHOICE_SKIP = "跳过";
const CHOICE_FORCE = "强制恢复";
const CHOICE_CANCEL = "取消";

interface FileChange {
	/** Absolute path on disk. */
	path: string;
	/** Path as the model wrote it, for messages. */
	displayPath: string;
	/** Content before this turn's first write; null means the file did not exist. */
	before: Buffer | null;
	/** Hash after the write succeeded; undefined when the write failed. */
	afterHash?: string;
}

/** A file to restore, merged across the turns being undone. */
interface UndoPlan {
	path: string;
	displayPath: string;
	/** Snapshot taken before the oldest undone turn. */
	before: Buffer | null;
	/** Hash after the newest undone turn, used to detect external edits. */
	expectedHash: string | undefined;
}
/** One entry per turn that changed at least one file. */
const turns = new Map<number, Map<string, FileChange>>();
/**
 * Our own counter, one step per user message.
 * `event.turnIndex` is unusable here: Pi resets it to 0 on every message, so
 * separate messages would share a bucket and `/undo 2` would see only one.
 */
let turnSeq = 0;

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

function sha256(buffer: Buffer): string {
	return createHash("sha256").update(buffer).digest("hex");
}

/** Hash of the current on-disk content, or undefined when missing/unreadable. */
async function currentHash(absPath: string): Promise<string | undefined> {
	try {
		return sha256(await readFile(absPath));
	} catch {
		return undefined;
	}
}

type Snapshot =
	| { kind: "content"; before: Buffer }
	| { kind: "absent" }
	| { kind: "skip"; reason: string };

/** Read the pre-write content, refusing binaries and oversized files. */
async function takeSnapshot(absPath: string): Promise<Snapshot> {
	let size: number;
	try {
		const info = await stat(absPath);
		if (!info.isFile()) return { kind: "skip", reason: "不是普通文件" };
		size = info.size;
	} catch {
		return { kind: "absent" }; // new file
	}

	if (size > MAX_SNAPSHOT_BYTES) {
		return { kind: "skip", reason: `超过 ${formatSize(MAX_SNAPSHOT_BYTES)}` };
	}

	const buffer = await readFile(absPath);
	if (buffer.includes(0)) return { kind: "skip", reason: "二进制文件" };
	return { kind: "content", before: buffer };
}

/** Turn bucket for the current turn, created on first write. */
function turnBucket(turn: number): Map<string, FileChange> {
	let bucket = turns.get(turn);
	if (!bucket) {
		bucket = new Map<string, FileChange>();
		turns.set(turn, bucket);
		// Keep the map ordered by turn, oldest first, so eviction is trivial.
		while (turns.size > MAX_TURNS) {
			const oldest = turns.keys().next();
			if (oldest.done || oldest.value === turn) break;
			turns.delete(oldest.value);
		}
	}
	return bucket;
}

export default function undoExtension(pi: ExtensionAPI) {
	// A new user message starts a new undoable turn, whatever the model does
	// inside it (one write or several tool rounds).
	pi.on("input", () => {
		turnSeq++;
	});

	// `/new` starts a clean session; undo history must not leak across it.
	pi.on("session_start", () => {
		turns.clear();
		turnSeq = 0;
	});

	// Snapshot before the tool runs, otherwise the original bytes are gone.
	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== "write" && event.toolName !== "edit") return;

		const inputPath = getInputPath(event.input);
		if (!inputPath) return;

		const absPath = resolve(ctx.cwd, inputPath);
		const key = recordKey(absPath);
		const bucket = turnBucket(turnSeq);

		// Only the first write of a turn matters: that is the turn's baseline.
		if (bucket.has(key)) return;

		const snapshot = await takeSnapshot(absPath);
		if (snapshot.kind === "skip") {
			ctx.ui.notify(`未快照：${inputPath}（${snapshot.reason}），该文件不能用 /undo 回滚`, "warning");
			return;
		}

		bucket.set(key, {
			path: absPath,
			displayPath: inputPath,
			before: snapshot.kind === "content" ? snapshot.before : null,
		});
	});

	// Record the post-write hash so undo can tell an external edit from our own.
	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "write" && event.toolName !== "edit") return;
		if (event.isError) return;

		const inputPath = getInputPath(event.input);
		if (!inputPath) return;

		const absPath = resolve(ctx.cwd, inputPath);
		const bucket = turns.get(turnSeq);
		const change = bucket?.get(recordKey(absPath));
		if (!change) return;

		change.afterHash = await currentHash(absPath);
	});

	pi.registerCommand("undo", {
		description: "回滚最近 n 轮的文件改动；/undo [n]，默认 1 轮",
		handler: async (args, ctx) => {
			const raw = args.trim();
			let count = 1;

			if (raw.length > 0) {
				const parsed = Number(raw);
				if (!Number.isInteger(parsed) || parsed < 1) {
					ctx.ui.notify("用法：/undo [n]，n 为正整数，默认 1", "warning");
					return;
				}
				count = parsed;
			}

			// Only turns whose writes actually landed are undoable.
			const finished = [...turns.entries()]
				.filter(([, bucket]) => [...bucket.values()].some((c) => c.afterHash !== undefined))
				.map(([turn]) => turn)
				.sort((a, b) => b - a);

			if (finished.length === 0) {
				ctx.ui.notify("没有可撤销的记录（本会话还没有写入历史）", "info");
				return;
			}

			const targets = finished.slice(0, count);

			// Esc (undefined) must cancel the whole undo, not silently skip.
			const askConflict = async (change: UndoPlan): Promise<"restore" | "skip" | "cancel"> => {
				if (!ctx.hasUI) return "skip";

				const choice = await ctx.ui.select(`文件已被外部修改：${change.displayPath}`, [
					CHOICE_SKIP,
					CHOICE_FORCE,
					CHOICE_CANCEL,
				]);

				if (choice === CHOICE_FORCE) return "restore";
				if (choice === CHOICE_SKIP) return "skip";
				return "cancel";
			};

			// Newest turn first. A file touched in several turns is compared
			// against the newest post-write hash, but restored to the snapshot
			// taken before the oldest of those turns.
			const plan = new Map<string, UndoPlan>();
			for (const turn of targets) {
				for (const [key, change] of turns.get(turn) ?? []) {
					if (change.afterHash === undefined) continue;
					const existing = plan.get(key);
					if (existing) {
						existing.before = change.before;
						continue;
					}
					plan.set(key, {
						path: change.path,
						displayPath: change.displayPath,
						before: change.before,
						expectedHash: change.afterHash,
					});
				}
			}

			const pending: UndoPlan[] = [];
			let skipped = 0;

			for (const change of plan.values()) {
				const now = await currentHash(change.path);
				if (now === change.expectedHash) {
					pending.push(change);
					continue;
				}

				const decision = await askConflict(change);
				if (decision === "cancel") {
					ctx.ui.notify("已取消撤销，未做任何修改", "info");
					return;
				}
				if (decision === "restore") {
					change.expectedHash = now;
					pending.push(change);
				} else skipped++;
			}

			// A dialog can stay open for a while; verify again right before the
			// disk changes, so edits made during the dialogs are not overwritten.
			const ready: UndoPlan[] = [];
			for (const change of pending) {
				const now = await currentHash(change.path);
				if (now === change.expectedHash) {
					ready.push(change);
					continue;
				}

				const decision = await askConflict(change);
				if (decision === "cancel") {
					ctx.ui.notify("已取消撤销，未做任何修改", "info");
					return;
				}
				if (decision === "restore") {
					change.expectedHash = now;
					ready.push(change);
				} else skipped++;
			}

			let restored = 0;
			let deleted = 0;

			for (const change of ready) {
				try {
					if (change.before === null) {
						await unlink(change.path);
						deleted++;
					} else {
						await mkdir(dirname(change.path), { recursive: true });
						await writeFile(change.path, change.before);
						restored++;
					}
				} catch (error) {
					ctx.ui.notify(`回滚失败：${change.displayPath}（${String(error)}）`, "error");
				}
			}

			for (const turn of targets) turns.delete(turn);

			const parts = [`已撤销最近 ${targets.length} 轮：恢复 ${restored} 个文件`];
			if (deleted > 0) parts.push(`删除 ${deleted} 个新增文件`);
			if (skipped > 0) parts.push(`跳过 ${skipped} 个（已被外部修改）`);
			ctx.ui.notify(parts.join("，"), "info");
		},
	});
}