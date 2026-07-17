/**
 * pi-questionnaire - Type definitions.
 *
 * A Question is the input shape (what the LLM or extension author provides).
 * An Answer is the output shape (what the user gave back).
 * A QuestionnaireResult is what the component hands to the done() callback.
 */

// ---------- Input: a single option shared by single/multi questions ----------

export interface QuestionOption {
	/** Stable value returned when picked (e.g. "auth", "rest"). */
	value: string;
	/** Display label shown in the list (e.g. "Authentication"). */
	label: string;
	/** Optional secondary text shown below the label. */
	description?: string;
}

// ---------- Input: question shapes per type ----------

interface QuestionBase {
	/** Stable id, used as the key in the answers map. Required and unique. */
	id: string;
	/** Short label for the tab bar (e.g. "Scope"). Defaults to "Q{n}". */
	label?: string;
	/** Full question text shown above the input/options. */
	prompt: string;
	/** If false, the question can be skipped. Default: true. */
	required?: boolean;
}

export interface SingleQuestion extends QuestionBase {
	type: "single";
	/** Options the user can pick from. */
	options: QuestionOption[];
	/** Allow "Type something" as a final option. Default: true. */
	allowOther?: boolean;
}

export interface MultiQuestion extends QuestionBase {
	type: "multi";
	/** Options the user can pick from (checkbox). */
	options: QuestionOption[];
	/** Minimum number of selections required (default 1 if required, else 0). */
	min?: number;
	/** Maximum number of selections allowed (default: no limit). */
	max?: number;
	/** Allow "Type something" as a final option. Default: false. */
	allowOther?: boolean;
}

export interface TextQuestion extends QuestionBase {
	type: "text";
	/** Placeholder text shown when the editor is empty. */
	placeholder?: string;
	/** Allow multi-line input. Default: false (single line via Input). */
	multiline?: boolean;
	/** Minimum character length (default 1 if required, else 0). */
	minLength?: number;
	/** Maximum character length (default: no limit). */
	maxLength?: number;
}

export interface ConfirmQuestion extends QuestionBase {
	type: "confirm";
	/** Default value if user just presses Enter. Default: false. */
	default?: boolean;
	/** Label for the positive option. Default: "Yes". */
	yesLabel?: string;
	/** Label for the negative option. Default: "No". */
	noLabel?: string;
}

export interface NumberQuestion extends QuestionBase {
	type: "number";
	/** Minimum allowed value (inclusive). */
	min?: number;
	/** Maximum allowed value (inclusive). */
	max?: number;
	/** Step increment. Default: 1 for integer, 0.01 for float. */
	step?: number;
	/** Require integer input. Default: false. */
	integer?: boolean;
	/** Default value if user just presses Enter. */
	default?: number;
	/** Placeholder text shown when input is empty. */
	placeholder?: string;
}

export type Question =
	| SingleQuestion
	| MultiQuestion
	| TextQuestion
	| ConfirmQuestion
	| NumberQuestion;

// ---------- Output: answer shapes per type ----------

export interface SingleAnswer {
	id: string;
	type: "single";
	/** The option's value, or the custom string the user typed. */
	value: string;
	/** Display label of the selected option, or the typed string. */
	label: string;
	/** True if the user picked "Type something" and typed their own. */
	wasCustom: boolean;
	/** 1-based option index (undefined if wasCustom). */
	index?: number;
}

export interface MultiAnswer {
	id: string;
	type: "multi";
	/** Selected option values (or typed strings). */
	values: string[];
	/** Matching labels in the same order as values. */
	labels: string[];
	/** Indices parallel to values; undefined entries were custom-typed. */
	indices: (number | undefined)[];
}

export interface TextAnswer {
	id: string;
	type: "text";
	value: string;
}

export interface ConfirmAnswer {
	id: string;
	type: "confirm";
	value: boolean;
}

export interface NumberAnswer {
	id: string;
	type: "number";
	value: number;
}

export type Answer =
	| SingleAnswer
	| MultiAnswer
	| TextAnswer
	| ConfirmAnswer
	| NumberAnswer;

// ---------- Result: what the component hands to done() ----------

export interface QuestionnaireResult {
	/** All questions that were shown, in order. */
	questions: Question[];
	/** Saved answers keyed by question id. Missing ids = skipped (not required). */
	answers: Answer[];
	/** True if the user pressed Esc and aborted. */
	cancelled: boolean;
}

/** Helper: lookup answer by id. */
export function findAnswer<T extends Answer = Answer>(
	result: QuestionnaireResult,
	id: string,
): T | undefined {
	return result.answers.find((a) => a.id === id) as T | undefined;
}

/** Helper: convert answers to a plain {id: value} record (lossy for multi). */
export function answersToRecord(
	result: QuestionnaireResult,
): Record<string, string | number | boolean | string[]> {
	const out: Record<string, string | number | boolean | string[]> = {};
	for (const a of result.answers) {
		switch (a.type) {
			case "single":
				out[a.id] = a.value;
				break;
			case "multi":
				out[a.id] = a.values;
				break;
			case "text":
				out[a.id] = a.value;
				break;
			case "confirm":
				out[a.id] = a.value;
				break;
			case "number":
				out[a.id] = a.value;
				break;
		}
	}
	return out;
}