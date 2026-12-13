/**
 * Stale Extension (T1)
 *
 * Records the content hash of every text file Pi reads in this session, and
 * blocks write/edit when the on-disk content changed after that read.
 *
 * T1 delivers the judgement logic only: no /stale command and no selection
 * dialog. Those arrive in T2 (branch feat/stale-command).
 */

import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Hard cap on tracked files. Oldest entries are evicted first. */
const MAX_RECORDS = 200;

/** Files above this size are not tracked (too expensive to hash per write). */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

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

		const reason =
			`文件已被外部修改：${record.displayPath}（${formatSize(record.size)} → ${formatSize(fp.size)}），` +
			`第 ${record.turn} 轮读取。请重新 read 该文件后再写入。`;
		return { block: true, reason };
	});
}