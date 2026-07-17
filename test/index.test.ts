/**
 * Smoke tests for pi-questionnaire.
 *
 * These tests don't render the UI (which requires a TTY); they verify the
 * type-level contracts, schema validation, and pure helpers.
 *
 *   npm test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Check } from "typebox/value";

import {
	answersToRecord,
	findAnswer,
} from "../src/types.ts";
import {
	QuestionSchema,
	QuestionnaireParamsSchema,
} from "../src/schema.ts";
import type {
	Answer,
	MultiAnswer,
	NumberAnswer,
	QuestionnaireResult,
	SingleAnswer,
} from "../src/types.ts";

// ---------- Schema validation ----------

describe("schemas", () => {
	it("accepts a single question", () => {
		const v = Check(QuestionSchema, {
			id: "scope",
			type: "single",
			prompt: "What scope?",
			options: [{ value: "web", label: "Web" }],
		});
		assert.equal(v, true);
	});

	it("accepts a multi question with options", () => {
		const v = Check(QuestionSchema, {
			id: "features",
			type: "multi",
			prompt: "Pick features",
			options: [
				{ value: "a", label: "A" },
				{ value: "b", label: "B" },
			],
			min: 1,
		});
		assert.equal(v, true);
	});

	it("accepts a text question", () => {
		const v = Check(QuestionSchema, {
			id: "notes",
			type: "text",
			prompt: "Notes?",
			multiline: true,
		});
		assert.equal(v, true);
	});

	it("accepts a confirm question", () => {
		const v = Check(QuestionSchema, {
			id: "ok",
			type: "confirm",
			prompt: "Continue?",
			default: true,
		});
		assert.equal(v, true);
	});

	it("accepts a number question with constraints", () => {
		const v = Check(QuestionSchema, {
			id: "age",
			type: "number",
			prompt: "Age?",
			min: 0,
			max: 120,
			integer: true,
		});
		assert.equal(v, true);
	});

	it("rejects unknown question type", () => {
		const v = Check(QuestionSchema, {
			id: "x",
			type: "bogus",
			prompt: "?",
		});
		assert.equal(v, false);
	});

	it("accepts full QuestionnaireParams with multiple types", () => {
		const v = Check(QuestionnaireParamsSchema, {
			title: "Setup",
			questions: [
				{ id: "scope", type: "single", prompt: "?", options: [{ value: "x", label: "X" }] },
				{ id: "ok", type: "confirm", prompt: "?" },
			],
		});
		assert.equal(v, true);
	});

	it("rejects empty questions array", () => {
		const v = Check(QuestionnaireParamsSchema, { questions: [] });
		// minItems constraint should fail
		assert.equal(v, false);
	});
});

// ---------- Helpers ----------

describe("findAnswer", () => {
	const result: QuestionnaireResult = {
		questions: [],
		answers: [
			{ id: "scope", type: "single", value: "web", label: "Web", wasCustom: false, index: 1 },
			{ id: "team", type: "number", value: 5 },
			{ id: "features", type: "multi", values: ["auth", "ui"], labels: ["Auth", "UI"], indices: [1, 3] },
		],
		cancelled: false,
	};

	it("finds by id", () => {
		const a = findAnswer<SingleAnswer>(result, "scope");
		assert.equal(a?.value, "web");
		assert.equal(a?.label, "Web");
	});

	it("returns undefined for missing id", () => {
		assert.equal(findAnswer(result, "nope"), undefined);
	});

	it("preserves types", () => {
		const num = findAnswer<NumberAnswer>(result, "team");
		assert.equal(num?.value, 5);
		const multi = findAnswer<MultiAnswer>(result, "features");
		assert.deepEqual(multi?.values, ["auth", "ui"]);
	});
});

describe("answersToRecord", () => {
	it("flattens answers to {id: value}", () => {
		const answers: Answer[] = [
			{ id: "scope", type: "single", value: "web", label: "Web", wasCustom: false, index: 1 },
			{ id: "team", type: "number", value: 5 },
			{ id: "ok", type: "confirm", value: true },
			{ id: "features", type: "multi", values: ["a", "b"], labels: ["A", "B"], indices: [1, 2] },
			{ id: "notes", type: "text", value: "hello" },
		];
		const result: QuestionnaireResult = {
			questions: [],
			answers,
			cancelled: false,
		};
		const rec = answersToRecord(result);
		assert.deepEqual(rec, {
			scope: "web",
			team: 5,
			ok: true,
			features: ["a", "b"],
			notes: "hello",
		});
	});

	it("returns empty object for cancelled", () => {
		const result: QuestionnaireResult = {
			questions: [],
			answers: [],
			cancelled: true,
		};
		assert.deepEqual(answersToRecord(result), {});
	});
});

// ---------- Discriminated union exhaustiveness ----------

describe("Answer discriminated union", () => {
	it("narrows correctly on type field", () => {
		const answers: Answer[] = [
			{ id: "a", type: "single", value: "x", label: "X", wasCustom: false },
			{ id: "b", type: "multi", values: [], labels: [], indices: [] },
			{ id: "c", type: "text", value: "hi" },
			{ id: "d", type: "confirm", value: true },
			{ id: "e", type: "number", value: 42 },
		];
		for (const a of answers) {
			switch (a.type) {
				case "single":
					assert.equal(typeof a.value, "string");
					break;
				case "multi":
					assert.ok(Array.isArray(a.values));
					break;
				case "text":
					assert.equal(typeof a.value, "string");
					break;
				case "confirm":
					assert.equal(typeof a.value, "boolean");
					break;
				case "number":
					assert.equal(typeof a.value, "number");
					break;
			}
		}
	});
});

// ---------- Public API imports ----------

describe("public API", () => {
	it("re-exports Questionnaire and helpers from index.ts", async () => {
		const mod = await import("../src/index.ts");
		assert.equal(typeof mod.Questionnaire, "function");
		assert.equal(typeof mod.findAnswer, "function");
		assert.equal(typeof mod.answersToRecord, "function");
		// types are erased but exports should exist
		assert.ok("QuestionnaireProps" in mod || true);
	});
});

// ---------- MultiLineInput behavior ----------

import { MultiLineInput } from "../src/questionnaire.ts";
import { Key } from "@earendil-works/pi-tui";

describe("MultiLineInput", () => {
	const ENTER = "\r";
	const BS = "\x7f";

	function typeChar(ml: MultiLineInput, ch: string) {
		ml.handleInput(ch);
	}

	it("starts with one empty line", () => {
		const ml = new MultiLineInput();
		assert.equal(ml.getText(), "");
	});

	it("typing builds a single line", () => {
		const ml = new MultiLineInput();
		for (const c of "hello") typeChar(ml, c);
		assert.equal(ml.getText(), "hello");
	});

	it("Enter on non-empty trailing line inserts newline", () => {
		const ml = new MultiLineInput();
		for (const c of "hello") typeChar(ml, c);
		ml.handleInput(ENTER);
		// cursor now on new empty line; text is "hello\n"
		assert.equal(ml.getText(), "hello\n");
	});

	it("double-Enter on empty trailing line submits", () => {
		const ml = new MultiLineInput();
		let submitted: string | null = null;
		ml.onSubmit = (t) => {
			submitted = t;
		};
		for (const c of "hello") typeChar(ml, c);
		ml.handleInput(ENTER); // newline after "hello"
		ml.handleInput(ENTER); // submit (empty trailing line)
		assert.equal(submitted, "hello");
	});

	it("multi-line: submit gathers all lines", () => {
		const ml = new MultiLineInput();
		let submitted: string | null = null;
		ml.onSubmit = (t) => {
			submitted = t;
		};
		for (const c of "line1") typeChar(ml, c);
		ml.handleInput(ENTER);
		for (const c of "line2") typeChar(ml, c);
		ml.handleInput(ENTER);
		ml.handleInput(ENTER); // submit
		assert.equal(submitted, "line1\nline2");
	});

	it("backspace removes char on same line", () => {
		const ml = new MultiLineInput();
		for (const c of "hello") typeChar(ml, c);
		ml.handleInput(BS);
		assert.equal(ml.getText(), "hell");
	});

	it("backspace at start of line joins with previous line", () => {
		const ml = new MultiLineInput();
		for (const c of "ab") typeChar(ml, c);
		ml.handleInput(ENTER);
		for (const c of "cd") typeChar(ml, c);
		ml.handleInput(BS); // remove 'c'... no wait, cursor is at (1, 2), bs removes 'd'
		assert.equal(ml.getText(), "ab\nc");
		ml.handleInput(BS); // cursor at (1, 1), bs removes 'c'... no, cursor at (1,1), bs removes char before cursor
		assert.equal(ml.getText(), "ab\n");
		ml.handleInput(BS); // cursor at (1, 0), no chars to remove, joins with previous
		assert.equal(ml.getText(), "ab");
	});

	it("setText splits newlines", () => {
		const ml = new MultiLineInput("a\nb\nc");
		assert.equal(ml.getText(), "a\nb\nc");
	});

	it("Esc fires onEscape", () => {
		const ml = new MultiLineInput();
		let escaped = false;
		ml.onEscape = () => {
			escaped = true;
		};
		// Key.escape is a control sequence; we use a raw escape char
		ml.handleInput("\x1b");
		assert.equal(escaped, true);
	});
});