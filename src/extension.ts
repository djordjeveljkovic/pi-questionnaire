/**
 * pi-questionnaire - pi extension entry.
 *
 * Registers:
 *   - `questionnaire` tool: lets any LLM agent ask the user multi-question forms
 *     and get a structured {id -> answer} result.
 *
 * Slash commands (for demo / manual testing):
 *   /q:full      5-question form using every question type
 *   /q:review    Code review checklist
 *   /q:deploy    Deployment config
 *
 * This file is meant to be loaded by pi as an extension (root extension.ts
 * re-exports it). Other extensions can also import the Questionnaire
 * component directly from the public entry: import { Questionnaire } from "pi-questionnaire".
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

import { Questionnaire, type QuestionnaireProps, type QuestionnaireResult } from "./questionnaire.ts";
import { QuestionnaireParamsSchema } from "./schema.ts";
import type { Answer } from "./types.ts";

// ---------- Helpers ----------

/** Format answers as a compact, LLM-friendly text block. */
export function formatAnswersForLLM(result: QuestionnaireResult): string {
	if (result.cancelled) {
		return "User cancelled the questionnaire.";
	}
	if (result.answers.length === 0) {
		return "User submitted with no answers.";
	}
	const lines: string[] = [];
	for (const a of result.answers) {
		lines.push(`- ${a.id} (${a.type}): ${formatAnswer(a)}`);
	}
	return `User answered ${result.answers.length} question(s):\n${lines.join("\n")}`;
}

export function formatAnswer(a: Answer): string {
	switch (a.type) {
		case "single":
			return a.wasCustom ? `user wrote "${a.value}"` : `"${a.label}" (option ${a.index})`;
		case "multi":
			if (a.values.length === 0) return "(none)";
			return `[${a.values.map((v, i) => a.labels[i] || v).join(", ")}]`;
		case "text":
			return `"${a.value}"`;
		case "confirm":
			return a.value ? "yes" : "no";
		case "number":
			return String(a.value);
	}
}

function cancelledResult(): {
	content: { type: "text"; text: string }[];
	details: QuestionnaireResult;
} {
	return {
		content: [{ type: "text", text: "User cancelled the questionnaire." }],
		details: { questions: [], answers: [], cancelled: true },
	};
}

function emptyQuestionsError(): {
	content: { type: "text"; text: string }[];
	isError: true;
	details: QuestionnaireResult;
} {
	return {
		content: [{ type: "text", text: "Error: questionnaire requires at least one question." }],
		isError: true,
		details: { questions: [], answers: [], cancelled: true },
	};
}

function tuiModeError(mode: string): {
	content: { type: "text"; text: string }[];
	isError: true;
	details: QuestionnaireResult;
} {
	return {
		content: [
			{
				type: "text",
				text: `Error: questionnaire requires TUI mode (currently: ${mode})`,
			},
		],
		isError: true,
		details: { questions: [], answers: [], cancelled: true },
	};
}

// ---------- Slash command helpers ----------

async function runQuestionnaireCommand(
	ctx: import("@earendil-works/pi-coding-agent").ExtensionCommandContext,
	buildProps: () => Omit<QuestionnaireProps, "theme" | "tui" | "refresh" | "done">,
) {
	if (ctx.mode !== "tui") {
		ctx.ui.notify("This command requires interactive mode", "error");
		return;
	}
	const result = await ctx.ui.custom<QuestionnaireResult | null>(
		(tui, theme, _kb, done) =>
			new Questionnaire({
				...buildProps(),
				theme,
				tui,
				refresh: () => tui.requestRender(),
				done,
			}),
		{
			overlay: true,
			overlayOptions: { anchor: "center", width: 100 as never, maxHeight: "90%" },
		},
	);
	if (!result || result.cancelled) {
		ctx.ui.notify("Cancelled", "info");
		return;
	}
	ctx.ui.notify(formatAnswersForLLM(result), "info");
}

// ---------- Extension ----------

export default function questionnaireExtension(pi: ExtensionAPI) {
	// --- Tool: questionnaire ---
	pi.registerTool({
		name: "questionnaire",
		label: "Questionnaire",
		description:
			"Ask the user one or more questions interactively. Returns a structured {id -> answer} map so you always know exactly which answer belongs to which question. " +
			"Use this instead of free-text questions when you want the user to make selections from options, give multiple-choice answers, confirm yes/no, or input a number. " +
			"Single question: simple screen. Multiple questions: tab bar with Submit at the end.",
		promptSnippet:
			"Ask the user one or more questions with structured answers (single/multi/confirm/number/text).",
		promptGuidelines: [
			"Use the questionnaire tool when you need structured user input — choices from options, multiple selections, yes/no, or numeric input.",
			"Prefer questionnaire over plain text questions when you know the shape of the answer you want; the user gets a fast picker and you get reliable, typed results.",
			"Each question has an `id` and the result maps answers by id, so make ids descriptive (e.g. 'database', 'priority', 'team_size').",
		],
		parameters: QuestionnaireParamsSchema,

		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (ctx.mode !== "tui") {
				return tuiModeError(ctx.mode);
			}
			if (!params.questions || params.questions.length === 0) {
				return emptyQuestionsError();
			}

			const result = await ctx.ui.custom<QuestionnaireResult | null>(
				(tui, theme, _kb, done) =>
					new Questionnaire({
						questions: params.questions,
						title: params.title,
						theme,
						tui,
						refresh: () => tui.requestRender(),
						done,
					}),
				{
					overlay: true,
					overlayOptions: {
						anchor: "center",
						width: 100 as never,
						maxHeight: "90%",
					},
				},
			);

			if (!result || result.cancelled) {
				return cancelledResult();
			}
			return {
				content: [{ type: "text", text: formatAnswersForLLM(result) }],
				details: result,
			};
		},

		renderCall(args, theme) {
			const qs = (args.questions as Array<{ id: string; type: string; label?: string }>) || [];
			const count = qs.length;
			const summary = qs.map((q) => q.label || q.id).join(", ");
			let text = theme.fg("toolTitle", theme.bold("questionnaire "));
			text += theme.fg("muted", `${count} question${count !== 1 ? "s" : ""}`);
			if (summary) text += theme.fg("dim", ` (${summary})`);
			if (args.title) text += `\n${theme.fg("dim", `  ${args.title}`)}`;
			return new Text(text, 0, 0);
		},

		renderResult(result, _options, theme) {
			const details = result.details as QuestionnaireResult | undefined;
			if (!details) {
				const first = result.content[0];
				return new Text(first?.type === "text" ? first.text : "", 0, 0);
			}
			if (details.cancelled) {
				return new Text(theme.fg("warning", "Cancelled"), 0, 0);
			}
			const lines = details.answers.map((a: Answer) => {
				const display = formatAnswer(a);
				return `${theme.fg("success", "✓ ")}${theme.fg("accent", a.id)}: ${display}`;
			});
			return new Text(lines.join("\n") || theme.fg("muted", "(no answers)"), 0, 0);
		},
	});

	// --- Slash command: /q:full (5-question demo using every type) ---
	pi.registerCommand("q:full", {
		description: "Demo: 5-question form using every question type",
		handler: async (_args, ctx) => {
			await runQuestionnaireCommand(ctx, () => ({
				title: "Demo Questionnaire",
				questions: [
					{
						id: "scope",
						type: "single",
						label: "Scope",
						prompt: "What are you building?",
						options: [
							{ value: "web", label: "Web app", description: "Browser-based application" },
							{ value: "cli", label: "CLI tool", description: "Terminal command-line tool" },
							{ value: "api", label: "API/Backend", description: "Server-side service" },
							{ value: "lib", label: "Library", description: "Reusable code module" },
						],
						allowOther: true,
					},
					{
						id: "features",
						type: "multi",
						label: "Features",
						prompt: "Which features do you need?",
						options: [
							{ value: "auth", label: "Authentication" },
							{ value: "db", label: "Database" },
							{ value: "ui", label: "User interface" },
							{ value: "tests", label: "Automated tests" },
							{ value: "docs", label: "Documentation" },
							{ value: "ci", label: "CI/CD" },
						],
						min: 1,
					},
					{
						id: "team_size",
						type: "number",
						label: "Team",
						prompt: "How many people on the team?",
						min: 1,
						max: 100,
						integer: true,
					},
					{
						id: "agreed",
						type: "confirm",
						label: "License",
						prompt: "Do you agree to the MIT license?",
						default: true,
						yesLabel: "I agree",
						noLabel: "No",
					},
					{
						id: "notes",
						type: "text",
						label: "Notes",
						prompt: "Anything else?",
						placeholder: "Optional notes...",
						required: false,
					},
				],
			}));
		},
	});

	// --- Slash command: /q:review (code review checklist) ---
	pi.registerCommand("q:review", {
		description: "Demo: code review checklist (multi-question)",
		handler: async (_args, ctx) => {
			await runQuestionnaireCommand(ctx, () => ({
				title: "Code Review",
				questions: [
					{
						id: "verdict",
						type: "single",
						label: "Verdict",
						prompt: "Overall verdict?",
						options: [
							{ value: "approve", label: "Approve", description: "LGTM, ready to merge" },
							{ value: "comment", label: "Comment only", description: "Non-blocking suggestions" },
							{ value: "request_changes", label: "Request changes", description: "Must address before merging" },
						],
					},
					{
						id: "issues",
						type: "multi",
						label: "Issues",
						prompt: "What needs attention?",
						options: [
							{ value: "tests", label: "Missing tests" },
							{ value: "types", label: "Type safety" },
							{ value: "perf", label: "Performance" },
							{ value: "docs", label: "Documentation" },
							{ value: "style", label: "Code style" },
							{ value: "security", label: "Security" },
						],
						required: false,
					},
					{
						id: "risk",
						type: "number",
						label: "Risk",
						prompt: "Risk level (1-5)?",
						min: 1,
						max: 5,
						integer: true,
						default: 3,
					},
					{
						id: "summary",
						type: "text",
						label: "Summary",
						prompt: "Brief summary for the PR author",
						multiline: true,
						required: false,
					},
				],
			}));
		},
	});

	// --- Slash command: /q:deploy (deployment config) ---
	pi.registerCommand("q:deploy", {
		description: "Demo: deployment config (number + confirm + multi)",
		handler: async (_args, ctx) => {
			await runQuestionnaireCommand(ctx, () => ({
				title: "Deploy Configuration",
				questions: [
					{
						id: "environment",
						type: "single",
						label: "Env",
						prompt: "Target environment?",
						options: [
							{ value: "staging", label: "Staging" },
							{ value: "production", label: "Production" },
							{ value: "preview", label: "Preview" },
						],
					},
					{
						id: "replicas",
						type: "number",
						label: "Replicas",
						prompt: "Number of replicas?",
						min: 1,
						max: 50,
						integer: true,
						default: 3,
					},
					{
						id: "auto_rollback",
						type: "confirm",
						label: "Rollback",
						prompt: "Enable automatic rollback on errors?",
						default: true,
					},
					{
						id: "regions",
						type: "multi",
						label: "Regions",
						prompt: "Deploy to which regions?",
						options: [
							{ value: "us-east", label: "US East" },
							{ value: "us-west", label: "US West" },
							{ value: "eu", label: "Europe" },
							{ value: "asia", label: "Asia-Pacific" },
						],
						min: 1,
					},
				],
			}));
		},
	});

	// silence unused-import warning
	void Type;
}