/**
 * Example: how to use Questionnaire from another pi extension.
 *
 * Copy this file to `~/.pi/agent/extensions/my-questionnaire/`, then in
 * that directory:
 *
 *   npm init -y
 *   npm install file:../../questionnaire  # depends on pi-questionnaire
 *
 * Then add `"my-questionnaire"` to your settings.json `extensions` array.
 *
 * This example shows:
 *   1. A slash command that opens a custom questionnaire inline.
 *   2. A tool the LLM can call that uses the Questionnaire component.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	Questionnaire,
	type Question,
	type QuestionnaireResult,
} from "pi-questionnaire";

export default function (pi: ExtensionAPI) {
	// -------------------------------------------------------------------------
	// Slash command: ask the user a few project-setup questions inline
	// -------------------------------------------------------------------------
	pi.registerCommand("setup", {
		description: "Project setup questionnaire (example)",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") {
				ctx.ui.notify("Run /setup in interactive mode", "info");
				return;
			}

			const result = await ctx.ui.custom<QuestionnaireResult | null>(
				(tui, theme, _kb, done) =>
					new Questionnaire({
						title: "Project Setup",
						questions: [
							{
								id: "name",
								type: "text",
								label: "Name",
								prompt: "Project name?",
								placeholder: "my-cool-app",
							},
							{
								id: "runtime",
								type: "single",
								label: "Runtime",
								prompt: "Which runtime?",
								options: [
									{ value: "node", label: "Node.js" },
									{ value: "bun", label: "Bun" },
									{ value: "deno", label: "Deno" },
								],
								allowOther: true,
							},
							{
								id: "features",
								type: "multi",
								label: "Features",
								prompt: "Which starter features?",
								options: [
									{ value: "ts", label: "TypeScript" },
									{ value: "lint", label: "Linter" },
									{ value: "test", label: "Tests" },
									{ value: "ci", label: "GitHub Actions" },
									{ value: "docker", label: "Dockerfile" },
								],
								min: 1,
							},
							{
								id: "license_accepted",
								type: "confirm",
								label: "License",
								prompt: "Use MIT license?",
								default: true,
							},
						] satisfies Question[],
						theme,
						tui,
						refresh: () => tui.requestRender(),
						done,
					}),
				{
					overlay: true,
					overlayOptions: { anchor: "center", width: 90 as never, maxHeight: "85%" },
				},
			);

			if (!result || result.cancelled) {
				ctx.ui.notify("Cancelled", "info");
				return;
			}

			// Convert answers to a plain {id: value} record for easy use
			const map: Record<string, string | number | boolean | string[]> = {};
			for (const a of result.answers) {
				if (a.type === "single") map[a.id] = a.value;
				else if (a.type === "multi") map[a.id] = a.values;
				else if (a.type === "text") map[a.id] = a.value;
				else if (a.type === "confirm") map[a.id] = a.value;
				else if (a.type === "number") map[a.id] = a.value;
			}

			ctx.ui.notify(`Setup: ${JSON.stringify(map, null, 2)}`, "info");
			// ... do actual setup work with the answers ...
		},
	});

	// -------------------------------------------------------------------------
	// Tool: lets the LLM ask the user for clarification in a structured way
	// -------------------------------------------------------------------------
	pi.registerTool({
		name: "ask_user",
		label: "Ask User",
		description:
			"Ask the user one or more structured questions and get typed answers back. " +
			"Use when you need clarification to proceed.",
		parameters: Type.Object({
			questions: Type.Array(
				Type.Object({
					id: Type.String({ description: "Unique id for this question" }),
					type: Type.Union(
						[
							Type.Literal("single"),
							Type.Literal("multi"),
							Type.Literal("text"),
							Type.Literal("confirm"),
							Type.Literal("number"),
						],
						{ description: "Question type" },
					),
					prompt: Type.String({ description: "Question text" }),
					options: Type.Optional(
						Type.Array(
							Type.Object({
								value: Type.String(),
								label: Type.String(),
							}),
							{ description: "Options for single/multi questions" },
						),
					),
				}),
				{ description: "Questions to ask" },
			),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			if (ctx.mode !== "tui") {
				return {
					content: [{ type: "text", text: "Error: requires TUI mode" }],
					isError: true,
					details: {},
				};
			}

			// Coerce the looser tool schema into the strict Question union
			const questions: Question[] = params.questions.map((q) => {
				const base = { id: q.id, prompt: q.prompt };
				switch (q.type) {
					case "single":
					case "multi":
						return {
							...base,
							type: q.type,
							options: (q.options ?? []).map((o) => ({ value: o.value, label: o.label })),
						} as Question;
					case "text":
						return { ...base, type: "text" };
					case "confirm":
						return { ...base, type: "confirm" };
					case "number":
						return { ...base, type: "number" };
				}
			});

			const result = await ctx.ui.custom<QuestionnaireResult | null>(
				(tui, theme, _kb, done) =>
					new Questionnaire({
						questions,
						theme,
						tui,
						refresh: () => tui.requestRender(),
						done,
					}),
				{ overlay: true, overlayOptions: { anchor: "center", width: 90 as never } },
			);

			if (!result || result.cancelled) {
				return {
					content: [{ type: "text", text: "User cancelled." }],
					details: { cancelled: true, questions, answers: [] } satisfies QuestionnaireResult,
				};
			}

			const summary = result.answers
				.map((a) => {
					let v: unknown;
					if (a.type === "single") v = a.value;
					else if (a.type === "multi") v = a.values;
					else if (a.type === "text") v = a.value;
					else if (a.type === "confirm") v = a.value;
					else if (a.type === "number") v = a.value;
					return `${a.id}=${JSON.stringify(v)}`;
				})
				.join(", ");

			return {
				content: [{ type: "text", text: `User answered: ${summary}` }],
				details: result,
			};
		},
	});
}