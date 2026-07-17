/**
 * pi-questionnaire - TypeBox schemas for tool parameters.
 *
 * These mirror src/types.ts but as TypeBox schemas so they can be passed
 * directly to pi's `registerTool({ parameters: ... })`.
 */

import { Type, type Static } from "typebox";

// ---------- Shared ----------

export const OptionSchema = Type.Object({
	value: Type.String({ description: "Stable value returned when this option is picked" }),
	label: Type.String({ description: "Display text shown in the option list" }),
	description: Type.Optional(
		Type.String({ description: "Optional secondary text shown below the label" }),
	),
});

export type OptionInput = Static<typeof OptionSchema>;

const QuestionBase = {
	id: Type.String({
		description: "Unique identifier for this question. Used as the key in the answers map.",
	}),
	label: Type.Optional(
		Type.String({
			description: "Short label for the tab bar (e.g. 'Scope'). Defaults to 'Q1', 'Q2', ...",
		}),
	),
	prompt: Type.String({ description: "Full question text shown above the input" }),
	required: Type.Optional(
		Type.Boolean({ description: "Whether this question must be answered. Default: true." }),
	),
};

// ---------- Per-type question schemas ----------

export const SingleQuestionSchema = Type.Object({
	type: Type.Literal("single", { description: "Pick exactly one option" }),
	options: Type.Array(OptionSchema, { description: "Options the user can pick from" }),
	allowOther: Type.Optional(
		Type.Boolean({
			description: "Add a 'Type something' option for custom input. Default: true.",
		}),
	),
	...QuestionBase,
});

export const MultiQuestionSchema = Type.Object({
	type: Type.Literal("multi", { description: "Pick zero or more options (checkbox)" }),
	options: Type.Array(OptionSchema, { description: "Options the user can pick from" }),
	min: Type.Optional(
		Type.Number({ description: "Minimum number of selections required" }),
	),
	max: Type.Optional(
		Type.Number({ description: "Maximum number of selections allowed" }),
	),
	allowOther: Type.Optional(
		Type.Boolean({
			description: "Add a 'Type something' option for custom input. Default: false.",
		}),
	),
	...QuestionBase,
});

export const TextQuestionSchema = Type.Object({
	type: Type.Literal("text", { description: "Free-text input (single or multi-line)" }),
	placeholder: Type.Optional(
		Type.String({ description: "Placeholder text shown when input is empty" }),
	),
	multiline: Type.Optional(
		Type.Boolean({ description: "Allow multi-line input. Default: false." }),
	),
	minLength: Type.Optional(
		Type.Number({ description: "Minimum character length (default 1 if required)" }),
	),
	maxLength: Type.Optional(
		Type.Number({ description: "Maximum character length (default: no limit)" }),
	),
	...QuestionBase,
});

export const ConfirmQuestionSchema = Type.Object({
	type: Type.Literal("confirm", { description: "Yes/no confirmation" }),
	default: Type.Optional(
		Type.Boolean({ description: "Default value if user just presses Enter. Default: false." }),
	),
	yesLabel: Type.Optional(Type.String({ description: "Label for the yes option. Default: 'Yes'." })),
	noLabel: Type.Optional(Type.String({ description: "Label for the no option. Default: 'No'." })),
	...QuestionBase,
});

export const NumberQuestionSchema = Type.Object({
	type: Type.Literal("number", { description: "Numeric input with optional min/max/step" }),
	min: Type.Optional(Type.Number({ description: "Minimum allowed value (inclusive)" })),
	max: Type.Optional(Type.Number({ description: "Maximum allowed value (inclusive)" })),
	step: Type.Optional(Type.Number({ description: "Step increment. Default: 1 if integer, 0.01 if float." })),
	integer: Type.Optional(
		Type.Boolean({ description: "Require integer input. Default: false." }),
	),
	default: Type.Optional(Type.Number({ description: "Default value if user just presses Enter" })),
	placeholder: Type.Optional(
		Type.String({ description: "Placeholder text shown when input is empty" }),
	),
	...QuestionBase,
});

// ---------- Discriminated union of all question types ----------

export const QuestionSchema = Type.Union(
	[
		SingleQuestionSchema,
		MultiQuestionSchema,
		TextQuestionSchema,
		ConfirmQuestionSchema,
		NumberQuestionSchema,
	],
	{ description: "A single question. Type determines which fields are required." },
);

export type QuestionInput = Static<typeof QuestionSchema>;

// ---------- Top-level tool parameters ----------

export const QuestionnaireParamsSchema = Type.Object(
	{
		questions: Type.Array(QuestionSchema, {
			description:
				"One or more questions to ask. Single-question forms show one screen; multi-question forms show a tab bar.",
			minItems: 1,
		}),
		title: Type.Optional(
			Type.String({ description: "Optional header shown above the first question" }),
		),
	},
	{ description: "Interactive questionnaire: ask the user one or more questions." },
);

export type QuestionnaireParams = Static<typeof QuestionnaireParamsSchema>;