/**
 * Redact - 发送前对敏感内容打码。
 *
 * 用法：
 *   /redact        查看当前状态
 *   /redact on     开启（默认）
 *   /redact off    关闭，原文直通
 *
 * 命中后替换为 [REDACTED:规则名]，并在输入框上方提示命中数量。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "redact";

type Counter = { count: number };

function replacePattern(text: string, pattern: RegExp, label: string, counter: Counter): string {
	return text.replace(pattern, () => {
		counter.count++;
		return `[REDACTED:${label}]`;
	});
}

function maskAssignmentLines(text: string, counter: Counter): string {
	// api_key: xxx / api-key=xxx / API_KEY=xxx
	const apiKeyLine =
		/^([ \t]*(?:export[ \t]+)?["']?api[_-]?key["']?[ \t]*[:=][ \t]*)(["']?)([^"'\s#]+)\2[ \t]*$/gim;
	let out = text.replace(apiKeyLine, (line, prefix: string, quote: string, value: string) => {
		if (value.includes("[REDACTED:")) return line;
		counter.count++;
		return `${prefix}${quote}[REDACTED:api_key]${quote}`;
	});

	// KEY=value / TOKEN=value / DB_PASSWORD=value，保留键名只遮值
	const envLine =
		/^([ \t]*(?:export[ \t]+)?(?:[A-Za-z0-9]+_)*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)(?:_[A-Za-z0-9]+)*[ \t]*=[ \t]*)(.*)$/gm;
	out = out.replace(envLine, (line, prefix: string, rest: string) => {
		if (!rest || rest.includes("[REDACTED:")) return line;
		const quote = rest[0];
		if ((quote === '"' || quote === "'") && rest.length >= 2 && rest.endsWith(quote)) {
			counter.count++;
			return `${prefix}${quote}[REDACTED:env_value]${quote}`;
		}
		counter.count++;
		return `${prefix}[REDACTED:env_value]`;
	});

	return out;
}

export function redactText(text: string): { text: string; hits: number } {
	const counter: Counter = { count: 0 };
	let out = text;

	// 赋值类先处理，避免值里的 token 被重复替换成更泛的规则名
	out = maskAssignmentLines(out, counter);

	// OpenAI / Anthropic 风格的 sk- key，长度不足的前缀不误伤
	out = replacePattern(out, /\bsk-[A-Za-z0-9_-]{20,}\b/g, "openai_key", counter);

	// GitHub token
	out = replacePattern(out, /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "github_token", counter);
	out = replacePattern(out, /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "github_pat", counter);

	// AWS access key
	out = replacePattern(out, /\bAKIA[0-9A-Z]{16}\b/g, "aws_access_key", counter);

	// Slack token
	out = replacePattern(out, /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "slack_token", counter);

	// Google API key
	out = replacePattern(out, /\bAIza[0-9A-Za-z_-]{35}\b/g, "google_api_key", counter);

	// JWT
	out = replacePattern(
		out,
		/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
		"jwt",
		counter,
	);

	// PEM 私钥块，跨行整块替换
	out = replacePattern(
		out,
		/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
		"private_key",
		counter,
	);

	return { text: out, hits: counter.count };
}

export default function (pi: ExtensionAPI) {
	let enabled = true;

	pi.on("input", async (event, ctx) => {
		if (!enabled || event.source === "extension") {
			return { action: "continue" };
		}

		const result = redactText(event.text);
		if (result.hits === 0) {
			return { action: "continue" };
		}

		ctx.ui.notify(`已脱敏 ${result.hits} 处敏感内容`, "info");
		ctx.ui.setStatus(STATUS_KEY, `已脱敏 ${result.hits} 处`);
		return { action: "transform", text: result.text, images: event.images };
	});

	pi.registerCommand("redact", {
		description: "发送前脱敏开关（用法：/redact on|off）",
		handler: async (args, ctx) => {
			const action = args.trim().toLowerCase();

			if (action === "on") {
				enabled = true;
				ctx.ui.notify("发送前脱敏已开启", "info");
				ctx.ui.setStatus(STATUS_KEY, "脱敏已开启");
				return;
			}

			if (action === "off") {
				enabled = false;
				ctx.ui.notify("发送前脱敏已关闭，原文将直通", "warning");
				ctx.ui.setStatus(STATUS_KEY, undefined);
				return;
			}

			if (action === "") {
				ctx.ui.notify(`发送前脱敏当前${enabled ? "已开启" : "已关闭"}`, "info");
				return;
			}

			ctx.ui.notify("用法：/redact on|off", "warning");
		},
	});
}