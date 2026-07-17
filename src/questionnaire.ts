/**
 * Questionnaire - Reusable interactive multi-question component for pi extensions.
 *
 * Supports per-question types: single, multi, text, confirm, number.
 *
 * UX:
 *   - Single question: one screen, submitting happens immediately on confirm.
 *   - Multiple questions: tab bar navigation + final Submit tab with review.
 *
 * Keyboard (works across all question types unless overridden):
 *   Tab / Shift+Tab / Left / Right  - move between tabs (multi-question only)
 *   Up / Down                       - move between options (single/multi/confirm)
 *   Space                           - toggle option in multi mode
 *   y / n                           - answer confirm with yes/no
 *   Enter                           - confirm current selection / submit on Submit tab
 *   Esc                             - cancel whole questionnaire (or exit input mode first)
 *
 * Public API matches pi's Component interface:
 *   render(width), handleInput(data), invalidate()
 *
 * Usage (in an extension):
 *
 *   import { Questionnaire, type QuestionnaireProps } from "pi-questionnaire";
 *
 *   const result = await ctx.ui.custom<QuestionnaireResult | null>(
 *     (tui, theme, _kb, done) => new Questionnaire({
 *       questions: [
 *         { id: "scope", type: "single", prompt: "What scope?", options: [...] },
 *         { id: "notes", type: "text", prompt: "Any notes?" },
 *       ],
 *       theme,
 *       refresh: () => tui.requestRender(),
 *       done,
 *     }),
 *     { overlay: true, overlayOptions: { anchor: "center", width: "min(90, 95%)", maxHeight: "85%" } },
 *   );
 *
 *   if (result && !result.cancelled) {
 *     console.log(result.answers); // [{ id: "scope", type: "single", value: ... }, ...]
 *   }
 */

import type { Theme } from "@earendil-works/pi-coding-agent";
import {
	Input,
	Key,
	matchesKey,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
	type TUI,
} from "@earendil-works/pi-tui";

import type {
	Answer,
	ConfirmAnswer,
	MultiAnswer,
	NumberAnswer,
	Question,
	QuestionnaireResult,
	SingleAnswer,
	TextAnswer,
} from "./types.ts";

export type { QuestionnaireResult };

// ---------- Per-question transient UI state ----------

interface QStateBase {
	/** Current saved answer for this question, if any. */
	answer?: Answer;
}

interface SingleQState extends QStateBase {
	type: "single";
	/** Currently highlighted option index (0-based, includes "Type something" if present). */
	optionIndex: number;
	/** True when the user is typing into the "Type something" editor. */
	inputMode: boolean;
}

interface MultiQState extends QStateBase {
	type: "multi";
	/** Currently highlighted option index (0-based, includes "Type something" if present). */
	optionIndex: number;
	/** Set of checked option values (NOT including custom-typed text). */
	checked: Set<string>;
	/** Array of custom-typed values, in selection order. */
	customValues: string[];
	/** True when the user is typing into the "Type something" editor. */
	inputMode: boolean;
}

interface TextQState extends QStateBase {
	type: "text";
	/** True when the editor has focus (user is typing). */
	inputMode: boolean;
}

interface ConfirmQState extends QStateBase {
	type: "confirm";
	/** 0 = no, 1 = yes */
	cursor: 0 | 1;
}

interface NumberQState extends QStateBase {
	type: "number";
	/** True when the input has focus (user is typing). */
	inputMode: boolean;
}

type QState = SingleQState | MultiQState | TextQState | ConfirmQState | NumberQState;

// ---------- Props ----------

export interface QuestionnaireProps {
	/** Questions to ask, in order. */
	questions: Question[];
	/** Optional header shown above the first question. */
	title?: string;
	/** Theme instance from pi's ctx.ui.custom() callback. */
	theme: Theme;
	/** TUI instance from pi's ctx.ui.custom() callback. */
	tui: TUI;
	/** Trigger a UI re-render. Typically: () => tui.requestRender() */
	refresh: () => void;
	/** Called once when the user submits or cancels. */
	done: (result: QuestionnaireResult) => void;
	/** Optional initial tab (defaults to 0). */
	initialTab?: number;
}

// ---------- Helpers ----------

function defaultLabel(q: Question, idx: number): string {
	return q.label ?? `Q${idx + 1}`;
}

function isRequired(q: Question): boolean {
	return q.required !== false;
}

function getSingleOptions(q: import("./types.ts").SingleQuestion, allowOther: boolean) {
	type Opt = { value: string; label: string; description?: string; originalIndex: number; isOther: boolean };
	const opts: Opt[] = q.options.map((o, i) => ({
		value: o.value,
		label: o.label,
		description: o.description,
		originalIndex: i + 1,
		isOther: false,
	}));
	if (allowOther) {
		opts.push({ value: "__other__", label: "Type something.", originalIndex: -1, isOther: true });
	}
	return opts;
}

function getMultiOptions(q: import("./types.ts").MultiQuestion, allowOther: boolean) {
	type Opt = { value: string; label: string; description?: string; isOther: boolean };
	const opts: Opt[] = q.options.map((o) => ({
		value: o.value,
		label: o.label,
		description: o.description,
		isOther: false,
	}));
	if (allowOther) {
		opts.push({ value: "__other__", label: "Type something.", isOther: true });
	}
	return opts;
}

// ---------- Minimal multi-line text input ----------
//
// pi-tui's Editor inserts newlines on Enter without a clear submit gesture,
// which leaves users "stuck". This minimal component:
//   - Enter always inserts a newline
//   - Double-Enter (Enter on an empty trailing line) submits
//   - Esc cancels (caller handles via onEscape)
//   - Arrow keys, Backspace, printable chars: standard editing

export class MultiLineInput {
	private lines: string[];
	private cursorLine: number;
	private cursorCol: number;
	focused = true;
	onSubmit?: (text: string) => void;
	onEscape?: () => void;

	constructor(initial = "") {
		this.lines = initial.length > 0 ? initial.split("\n") : [""];
		this.cursorLine = this.lines.length - 1;
		this.cursorCol = (this.lines[this.cursorLine] ?? "").length;
	}

	getText(): string {
		return this.lines.join("\n");
	}

	setText(text: string): void {
		this.lines = text.length > 0 ? text.split("\n") : [""];
		this.cursorLine = this.lines.length - 1;
		this.cursorCol = (this.lines[this.cursorLine] ?? "").length;
	}

	invalidate(): void {}

	handleInput(data: string): void {
		if (matchesKey(data, Key.escape)) {
			this.onEscape?.();
			return;
		}
		if (matchesKey(data, Key.enter)) {
			// Double-Enter on empty trailing line => submit
			const isEmptyTrailing =
				this.lines[this.cursorLine] === "" &&
				(this.lines.length > 1 || this.cursorLine === 0);
			if (isEmptyTrailing && this.lines.length >= 2) {
				// Drop the trailing empty line, submit the rest
				const out = this.lines.slice(0, -1).join("\n");
				this.onSubmit?.(out);
				return;
			}
			// Otherwise insert a newline
			const cur = this.lines[this.cursorLine] ?? "";
			const before = cur.slice(0, this.cursorCol);
			const after = cur.slice(this.cursorCol);
			this.lines[this.cursorLine] = before;
			this.lines.splice(this.cursorLine + 1, 0, after);
			this.cursorLine++;
			this.cursorCol = 0;
			return;
		}
		if (matchesKey(data, Key.backspace)) {
			if (this.cursorCol > 0) {
				const cur = this.lines[this.cursorLine] ?? "";
				this.lines[this.cursorLine] =
					cur.slice(0, this.cursorCol - 1) + cur.slice(this.cursorCol);
				this.cursorCol--;
			} else if (this.cursorLine > 0) {
				const cur = this.lines[this.cursorLine] ?? "";
				const prev = this.lines[this.cursorLine - 1] ?? "";
				this.lines[this.cursorLine - 1] = prev + cur;
				this.lines.splice(this.cursorLine, 1);
				this.cursorLine--;
				this.cursorCol = prev.length;
			}
			return;
		}
		if (matchesKey(data, Key.up)) {
			if (this.cursorLine > 0) {
				this.cursorLine--;
				this.cursorCol = Math.min(
					this.cursorCol,
					(this.lines[this.cursorLine] ?? "").length,
				);
			}
			return;
		}
		if (matchesKey(data, Key.down)) {
			if (this.cursorLine < this.lines.length - 1) {
				this.cursorLine++;
				this.cursorCol = Math.min(
					this.cursorCol,
					(this.lines[this.cursorLine] ?? "").length,
				);
			}
			return;
		}
		if (matchesKey(data, Key.left)) {
			if (this.cursorCol > 0) {
				this.cursorCol--;
			} else if (this.cursorLine > 0) {
				this.cursorLine--;
				this.cursorCol = (this.lines[this.cursorLine] ?? "").length;
			}
			return;
		}
		if (matchesKey(data, Key.right)) {
			const cur = this.lines[this.cursorLine] ?? "";
			if (this.cursorCol < cur.length) {
				this.cursorCol++;
			} else if (this.cursorLine < this.lines.length - 1) {
				this.cursorLine++;
				this.cursorCol = 0;
			}
			return;
		}
		if (matchesKey(data, Key.home)) {
			this.cursorCol = 0;
			return;
		}
		if (matchesKey(data, Key.end)) {
			this.cursorCol = (this.lines[this.cursorLine] ?? "").length;
			return;
		}
		// Printable ASCII
		if (data.length === 1) {
			const code = data.charCodeAt(0);
			if (code >= 32 && code < 127) {
				const cur = this.lines[this.cursorLine] ?? "";
				this.lines[this.cursorLine] =
					cur.slice(0, this.cursorCol) + data + cur.slice(this.cursorCol);
				this.cursorCol++;
			}
		}
	}

	render(width: number): string[] {
		// Simple un-wrapped render with cursor indicator.
		// Cursor: show as "│" before the char-at-cursor, or "_" if at end.
		const out: string[] = [];
		for (let i = 0; i < this.lines.length; i++) {
			const line = this.lines[i] ?? "";
			if (i === this.cursorLine) {
				if (this.cursorCol >= line.length) {
					out.push(`${line}_`);
				} else {
					out.push(`${line.slice(0, this.cursorCol)}│${line.slice(this.cursorCol)}`);
				}
			} else {
				out.push(line);
			}
		}
		return out.map((l) => truncateToWidth(l, Math.max(10, width), ""));
	}
}

// ---------- Component ----------

export class Questionnaire {
	private props: QuestionnaireProps;
	private currentTab: number;
	private state: QState[];
	private answers: Map<string, Answer>;

	// Active text-input component (Input for single-line, MultiLineInput for multi-line)
	private textInput: Input; // shared single-line Input instance
	private activeTextInput: Input | MultiLineInput | null = null;
	private editorOwnerId: string | null = null;
	private editorKind: "single" | "multi" | "number" | null = null;

	// Cached render
	private cachedLines: string[] | undefined;
	private cachedWidth = -1;

	constructor(props: QuestionnaireProps) {
		this.props = props;
		this.currentTab = Math.max(0, Math.min(props.initialTab ?? 0, props.questions.length));

		// Build initial per-question state
		this.state = props.questions.map((q) => this.makeInitialState(q));
		this.answers = new Map();
		this.textInput = new Input();
	}

	// ---------- Component interface ----------

	invalidate(): void {
		this.cachedLines = undefined;
	}

	handleInput(data: string): void {
		// Priority 1: active text/number input. Let the inner component handle it.
		// Esc here cancels the WHOLE questionnaire (predictable, single press).
		if (this.activeTextInput !== null && this.editorOwnerId !== null) {
			if (matchesKey(data, Key.escape)) {
				this.submit(true);
				return;
			}
			// Route to the inner component. It may fire onSubmit (via Enter).
			this.activeTextInput.handleInput(data);
			this.invalidate();
			this.props.refresh();
			return;
		}

		// Priority 2: Esc cancels whole questionnaire from any tab.
		if (matchesKey(data, Key.escape)) {
			this.submit(true);
			return;
		}

		// Priority 3: Submit tab.
		if (this.isSubmitTab()) {
			if (matchesKey(data, Key.enter)) {
				if (this.allRequiredAnswered()) {
					this.submit(false);
				} else {
					this.flashInvalid();
				}
			}
			return;
		}

		const q = this.props.questions[this.currentTab];
		if (!q) return;

		// Priority 4: tab navigation (multi-question only).
		if (this.props.questions.length > 1) {
			if (matchesKey(data, Key.tab)) {
				this.moveTab(1);
				return;
			}
			if (matchesKey(data, Key.shift("tab"))) {
				this.moveTab(-1);
				return;
			}
			if (matchesKey(data, Key.right) && q.type === "single") {
				this.moveTab(1);
				return;
			}
			if (matchesKey(data, Key.left) && q.type === "single") {
				this.moveTab(-1);
				return;
			}
		}

		// Priority 5: per-type input.
		switch (q.type) {
			case "single":
				this.handleSingleInput(q, data);
				break;
			case "multi":
				this.handleMultiInput(q, data);
				break;
			case "text":
				this.handleTextInput(q, data);
				break;
			case "confirm":
				this.handleConfirmInput(q, data);
				break;
			case "number":
				this.handleNumberInput(q, data);
				break;
		}
	}

	render(width: number): string[] {
		const W = Math.max(40, width);
		if (this.cachedLines && this.cachedWidth === W) return this.cachedLines;

		const lines: string[] = [];
		const theme = this.props.theme;

		// Top border
		const titlePart = this.props.title ? ` ${this.props.title} ` : " Questionnaire ";
		const titleLen = visibleWidth(titlePart);
		const left = Math.max(0, Math.floor((W - titleLen) / 2));
		const right = Math.max(0, W - left - titleLen);
		lines.push(
			theme.fg("borderAccent", "─".repeat(Math.max(0, left - 1))) +
				theme.fg("accent", titlePart) +
				theme.fg("borderAccent", "─".repeat(right)),
		);

		// Tab bar (multi-question only)
		if (this.props.questions.length > 1) {
			lines.push(this.renderTabBar(W));
		}

		// Body
		if (this.isSubmitTab()) {
			lines.push(...this.renderSubmitTab(W));
		} else {
			const q = this.props.questions[this.currentTab];
			if (q) {
				const idx = this.currentTab;
				lines.push(...this.renderQuestion(q, idx, W));
			}
		}

		// Bottom border
		lines.push(theme.fg("borderAccent", "─".repeat(W)));

		this.cachedLines = lines;
		this.cachedWidth = W;
		return lines;
	}

	// ---------- Initial state ----------

	private makeInitialState(q: Question): QState {
		switch (q.type) {
			case "single":
				return {
					type: "single",
					optionIndex: 0,
					inputMode: false,
				};
			case "multi":
				return {
					type: "multi",
					optionIndex: 0,
					checked: new Set(),
					customValues: [],
					inputMode: false,
				};
			case "text":
				return { type: "text", inputMode: false };
			case "confirm":
				return {
					type: "confirm",
					cursor: q.default === true ? 1 : 0,
				};
			case "number":
				return { type: "number", inputMode: false };
		}
	}

	// ---------- Tab navigation ----------

	private isSubmitTab(): boolean {
		return this.currentTab === this.props.questions.length;
	}

	private totalTabs(): number {
		return this.props.questions.length + 1; // questions + Submit
	}

	private moveTab(delta: number): void {
		// Save current editor text into per-question draft before leaving
		this.flushEditorDraft();

		const total = this.totalTabs();
		this.currentTab = ((this.currentTab + delta) % total + total) % total;
		this.invalidate();
		this.props.refresh();
	}

	private goToTab(idx: number): void {
		if (idx < 0 || idx >= this.totalTabs()) return;
		this.flushEditorDraft();
		this.currentTab = idx;
		this.invalidate();
		this.props.refresh();
	}

	private flushEditorDraft(): void {
		// When leaving a text/number tab, capture the in-progress input
		// into the saved answer (only if non-empty) so switching tabs
		// doesn't lose work in progress.
		if (this.activeTextInput && this.editorOwnerId !== null) {
			const q = this.props.questions.find((x) => x.id === this.editorOwnerId);
			if (!q) return;
			if (q.type === "text" || q.type === "number") {
				const text = this.getEditorText();
				if (text.length > 0) {
					// Save as "draft" answer (not yet confirmed by Enter)
					// We store it in state so re-entering the tab restores it,
					// but it isn't in `answers` until explicitly confirmed.
					if (q.type === "text") {
						const s = this.state[this.currentTab] as TextQState;
						if (!s.answer) {
							const draft: TextAnswer = { id: q.id, type: "text", value: text };
							s.answer = draft;
						}
					} else {
						const num = Number(text);
						if (Number.isFinite(num)) {
							const s = this.state[this.currentTab] as NumberQState;
							if (!s.answer) {
								const draft: NumberAnswer = { id: q.id, type: "number", value: num };
								s.answer = draft;
							}
						}
					}
				}
			}
		}
	}

	private exitInputMode(): void {
		if (this.activeTextInput && this.editorOwnerId !== null) {
			const q = this.props.questions.find((x) => x.id === this.editorOwnerId);
			if (q) {
				if (q.type === "single") {
					const s = this.state[this.currentTab] as SingleQState;
					s.inputMode = false;
				} else if (q.type === "multi") {
					const s = this.state[this.currentTab] as MultiQState;
					s.inputMode = false;
				} else if (q.type === "text") {
					const s = this.state[this.currentTab] as TextQState;
					s.inputMode = false;
					// Esc on text: keep current text as draft answer (saves work in progress).
					const text = this.getEditorText();
					if (text.length > 0) {
						const answer: TextAnswer = { id: q.id, type: "text", value: text };
						s.answer = answer;
						this.answers.set(q.id, answer);
					}
				} else if (q.type === "number") {
					const s = this.state[this.currentTab] as NumberQState;
					s.inputMode = false;
					const text = this.getEditorText();
					const num = Number(text);
					if (text.length > 0 && Number.isFinite(num)) {
						const answer: NumberAnswer = { id: q.id, type: "number", value: num };
						s.answer = answer;
						this.answers.set(q.id, answer);
					}
				}
			}
		}
		this.activeTextInput = null;
		this.editorOwnerId = null;
		this.invalidate();
		this.props.refresh();
	}

	// ---------- Render helpers ----------

	private renderTabBar(W: number): string {
		const theme = this.props.theme;
		const tabs: string[] = [];

		// Prev arrow
		tabs.push(theme.fg("dim", " "));

		for (let i = 0; i < this.props.questions.length; i++) {
			const q = this.props.questions[i]!;
			const isActive = i === this.currentTab;
			const s = this.state[i]!;
			const hasAns = !!s.answer;
			const lbl = defaultLabel(q, i);
			const box = hasAns ? "■" : "□";
			const text = ` ${box} ${lbl} `;
			const styled = isActive
				? theme.bg("selectedBg", theme.fg("text", text))
				: theme.fg(hasAns ? "success" : "muted", text);
			tabs.push(`${styled} `);
		}

		// Submit tab
		const canSubmit = this.allRequiredAnswered();
		const isSubmitTab = this.isSubmitTab();
		const submitText = " ✓ Submit ";
		const submitStyled = isSubmitTab
			? theme.bg("selectedBg", theme.fg("text", submitText))
			: theme.fg(canSubmit ? "success" : "dim", submitText);
		tabs.push(submitStyled);

		// Next arrow
		tabs.push(theme.fg("dim", " "));

		const line = tabs.join("");
		return truncateToWidth(line, W, "");
	}

	private renderQuestion(q: Question, idx: number, W: number): string[] {
		const theme = this.props.theme;
		const lines: string[] = [];

		// Question label (if multiple questions)
		if (this.props.questions.length > 1) {
			const lbl = defaultLabel(q, idx);
			const tag = q.required !== false ? "" : " (optional)";
			lines.push(
				truncateToWidth(
					theme.fg("accent", theme.bold(lbl)) + theme.fg("dim", tag),
					W,
					"",
				),
			);
		}

		// Prompt (wrapped)
		const promptStyled = theme.fg("text", q.prompt);
		for (const ln of wrapTextWithAnsi(promptStyled, W - 2)) {
			lines.push(truncateToWidth(` ${ln}`, W, ""));
		}
		lines.push("");

		// Body per type
		switch (q.type) {
			case "single":
				lines.push(...this.renderSingle(q));
				break;
			case "multi":
				lines.push(...this.renderMulti(q));
				break;
			case "text":
				lines.push(...this.renderText(q, W));
				break;
			case "confirm":
				lines.push(...this.renderConfirm(q));
				break;
			case "number":
				lines.push(...this.renderNumber(q, W));
				break;
		}

		// Help line
		lines.push("");
		lines.push(truncateToWidth(theme.fg("dim", this.helpLineFor(q)), W, ""));
		return lines;
	}

	private helpLineFor(q: Question): string {
		const isMulti = this.props.questions.length > 1;
		const tabs = isMulti ? "Tab/←→ tabs • " : "";
		const esc = "Esc cancel";
		if (q.type === "single") {
			return `${tabs}↑↓ select • Enter confirm • ${esc}`;
		}
		if (q.type === "multi") {
			return `${tabs}↑↓ move • Space toggle • Enter confirm • ${esc}`;
		}
		if (q.type === "text") {
			if (q.multiline) {
				return `${tabs}Enter new line • Enter on empty line to submit • ${esc}`;
			}
			return `${tabs}type • Enter submit • ${esc}`;
		}
		if (q.type === "confirm") {
			return `${tabs}← → / y n choose • Enter confirm • ${esc}`;
		}
		if (q.type === "number") {
			return `${tabs}type digits • Enter submit • ${esc}`;
		}
		return esc;
	}

	// ---------- Render: single ----------

	private renderSingle(q: import("./types.ts").SingleQuestion): string[] {
		const theme = this.props.theme;
		const state = this.state[this.currentTab] as SingleQState;
		const allowOther = q.allowOther !== false;
		const opts = getSingleOptions(q, allowOther);
		const lines: string[] = [];

		if (state.inputMode) {
			// Show options (read-only) above the input
			for (let i = 0; i < opts.length; i++) {
				const opt = opts[i]!;
				const selected = i === state.optionIndex;
				const prefix = selected ? theme.fg("accent", "▶ ") : "  ";
				const label = `${i + 1}. ${opt.label}`;
				const color = selected ? "accent" : "text";
				lines.push(truncateToWidth(`${prefix}${theme.fg(color, label)}`, 999, ""));
			}
			lines.push("");
			lines.push(truncateToWidth(theme.fg("muted", " Your answer:"), 999, ""));
			for (const ln of this.activeTextInput!.render(80)) {
				lines.push(`  ${ln}`);
			}
			return lines;
		}

		for (let i = 0; i < opts.length; i++) {
			const opt = opts[i]!;
			const selected = i === state.optionIndex;
			const prefix = selected ? theme.fg("accent", "▶ ") : "  ";
			const label = `${i + 1}. ${opt.label}`;
			const color = selected ? "accent" : "text";
			lines.push(truncateToWidth(`${prefix}${theme.fg(color, label)}`, 999, ""));
			if (opt.description) {
				lines.push(truncateToWidth(`     ${theme.fg("muted", opt.description)}`, 999, ""));
			}
		}

		// Show saved answer indicator
		if (state.answer) {
			lines.push("");
			const a = state.answer as SingleAnswer;
			const desc = a.wasCustom
				? theme.fg("muted", "(wrote) ") + theme.fg("text", a.value)
				: theme.fg("success", `✓ ${a.index}. ${a.label}`);
			lines.push(truncateToWidth(` ${desc}`, 999, ""));
		}
		return lines;
	}

	// ---------- Render: multi ----------

	private renderMulti(q: import("./types.ts").MultiQuestion): string[] {
		const theme = this.props.theme;
		const state = this.state[this.currentTab] as MultiQState;
		const allowOther = q.allowOther === true;
		const opts = getMultiOptions(q, allowOther);
		const lines: string[] = [];

		if (state.inputMode) {
			lines.push(truncateToWidth(theme.fg("muted", " Adding custom value:"), 999, ""));
			for (const ln of this.activeTextInput!.render(80)) {
				lines.push(`  ${ln}`);
			}
			lines.push("");
			lines.push(truncateToWidth(theme.fg("dim", " Enter submit • Esc back"), 999, ""));
			return lines;
		}

		// Selection counter
		const totalSelected = state.checked.size + state.customValues.length;
		lines.push(
			truncateToWidth(
				theme.fg("muted", ` ${totalSelected} selected${this.multiConstraintHint(q)}`),
				999,
				"",
			),
		);

		for (let i = 0; i < opts.length; i++) {
			const opt = opts[i]!;
			const selected = i === state.optionIndex;
			const isChecked = !opt.isOther && state.checked.has(opt.value);
			const prefix = selected ? theme.fg("accent", "▶ ") : "  ";
			const box = isChecked
				? theme.fg("success", "[x]")
				: theme.fg("dim", "[ ]");
			const label = opt.label;
			const color = selected ? "accent" : "text";
			lines.push(
				truncateToWidth(`${prefix}${box} ${theme.fg(color, label)}`, 999, ""),
			);
			if (opt.description) {
				lines.push(truncateToWidth(`     ${theme.fg("muted", opt.description)}`, 999, ""));
			}
		}

		// Show custom values
		if (state.customValues.length > 0) {
			lines.push("");
			lines.push(truncateToWidth(theme.fg("muted", " Custom:"), 999, ""));
			for (const cv of state.customValues) {
				lines.push(truncateToWidth(`  ${theme.fg("success", "[x]")} ${theme.fg("text", cv)}`, 999, ""));
			}
		}

		// Show saved answer indicator
		if (state.answer) {
			const a = state.answer as MultiAnswer;
			lines.push("");
			lines.push(
				truncateToWidth(
					theme.fg("success", `✓ ${a.values.length} selected: ${a.labels.join(", ")}`),
					999,
					"",
				),
			);
		}
		return lines;
	}

	private multiConstraintHint(q: import("./types.ts").MultiQuestion): string {
		const parts: string[] = [];
		if (q.min !== undefined) parts.push(`min ${q.min}`);
		if (q.max !== undefined) parts.push(`max ${q.max}`);
		if (parts.length === 0) return "";
		return ` (${parts.join(", ")})`;
	}

	// ---------- Render: text ----------

	private renderText(q: import("./types.ts").TextQuestion, W: number): string[] {
		const theme = this.props.theme;
		const state = this.state[this.currentTab] as TextQState;
		const lines: string[] = [];

		if (state.inputMode) {
			const editorLines = this.activeTextInput!.render(Math.max(20, W - 4));
			for (const ln of editorLines) lines.push(` ${ln}`);
			return lines;
		}

		// Not in input mode: show "Enter to write" prompt + current answer
		if (state.answer) {
			const a = state.answer as TextAnswer;
			const display = a.value.length > 80 ? a.value.slice(0, 77) + "..." : a.value;
			lines.push(truncateToWidth(` ${theme.fg("success", "✓ ")}${theme.fg("text", display)}`, W, ""));
		} else if (q.placeholder) {
			lines.push(
				truncateToWidth(` ${theme.fg("dim", "(press Enter to write) ")}${theme.fg("muted", q.placeholder)}`, W, ""),
			);
		} else {
			lines.push(truncateToWidth(` ${theme.fg("muted", "(press Enter to write)")}`, W, ""));
		}
		return lines;
	}

	// ---------- Render: confirm ----------

	private renderConfirm(q: import("./types.ts").ConfirmQuestion): string[] {
		const theme = this.props.theme;
		const state = this.state[this.currentTab] as ConfirmQState;
		const yesLabel = q.yesLabel ?? "Yes";
		const noLabel = q.noLabel ?? "No";
		const lines: string[] = [];

		const renderBtn = (idx: 0 | 1, label: string) => {
			const selected = state.cursor === idx;
			const box = selected
				? theme.bg("selectedBg", theme.fg("accent", theme.bold(` ${label} `)))
				: theme.fg("dim", ` ${label} `);
			return box;
		};

		lines.push(`  ${renderBtn(0, noLabel)}   ${renderBtn(1, yesLabel)}`);

		if (state.answer) {
			const a = state.answer as ConfirmAnswer;
			lines.push("");
			lines.push(
				truncateToWidth(` ${theme.fg("success", "✓ ")}${theme.fg("text", a.value ? yesLabel : noLabel)}`, 999, ""),
			);
		}
		return lines;
	}

	// ---------- Render: number ----------

	private renderNumber(q: import("./types.ts").NumberQuestion, W: number): string[] {
		const theme = this.props.theme;
		const state = this.state[this.currentTab] as NumberQState;
		const lines: string[] = [];

		const constraints: string[] = [];
		if (q.integer) constraints.push("integer");
		if (q.min !== undefined) constraints.push(`min ${q.min}`);
		if (q.max !== undefined) constraints.push(`max ${q.max}`);
		if (q.step !== undefined) constraints.push(`step ${q.step}`);
		if (constraints.length > 0) {
			lines.push(
				truncateToWidth(
					` ${theme.fg("muted", `(${constraints.join(", ")})`)}`,
					W,
					"",
				),
			);
		}

		if (state.inputMode) {
			const editorLines = this.activeTextInput!.render(Math.max(10, W - 4));
			for (const ln of editorLines) lines.push(` ${ln}`);
		} else {
			if (state.answer) {
				const a = state.answer as NumberAnswer;
				lines.push(
					truncateToWidth(` ${theme.fg("success", "✓ ")}${theme.fg("text", String(a.value))}`, W, ""),
				);
			} else if (q.placeholder) {
				lines.push(
					truncateToWidth(` ${theme.fg("muted", "(press Enter to type) ")}${theme.fg("muted", q.placeholder)}`, W, ""),
				);
			} else {
				lines.push(truncateToWidth(` ${theme.fg("muted", "(press Enter to type)")}`, W, ""));
			}
		}
		return lines;
	}

	// ---------- Render: submit tab ----------

	private renderSubmitTab(W: number): string[] {
		const theme = this.props.theme;
		const lines: string[] = [];

		lines.push(truncateToWidth(theme.fg("accent", theme.bold(" Review your answers")), W, ""));
		lines.push("");

		for (let i = 0; i < this.props.questions.length; i++) {
			const q = this.props.questions[i]!;
			const s = this.state[i]!;
			const lbl = defaultLabel(q, i);
			const req = q.required !== false;
			const ans = s.answer;

			if (ans) {
				const summary = this.formatAnswerForReview(ans);
				lines.push(
					truncateToWidth(` ${theme.fg("muted", lbl + ": ")}${theme.fg("text", summary)}`, W, ""),
				);
			} else if (req) {
				lines.push(
					truncateToWidth(` ${theme.fg("muted", lbl + ": ")}${theme.fg("warning", "(required — not answered)")}`, W, ""),
				);
			} else {
				lines.push(
					truncateToWidth(` ${theme.fg("muted", lbl + ": ")}${theme.fg("dim", "(skipped, optional)")}`, W, ""),
				);
			}
		}

		lines.push("");
		if (this.allRequiredAnswered()) {
			lines.push(truncateToWidth(theme.fg("success", " Press Enter to submit"), W, ""));
		} else {
			const missing = this.props.questions
				.filter((q) => isRequired(q) && !this.state[this.props.questions.indexOf(q)]!.answer)
				.map((q, i) => defaultLabel(q, i))
				.join(", ");
			lines.push(truncateToWidth(theme.fg("warning", ` Unanswered: ${missing}`), W, ""));
		}
		return lines;
	}

	private formatAnswerForReview(ans: Answer): string {
		switch (ans.type) {
			case "single":
				return ans.wasCustom ? `(wrote) ${ans.value}` : `${ans.label}`;
			case "multi":
				return ans.values.length === 0
					? "(none)"
					: ans.labels.length === ans.values.length
						? ans.labels.join(", ")
						: ans.values.join(", ");
			case "text":
				return ans.value.length > 60 ? ans.value.slice(0, 57) + "..." : ans.value;
			case "confirm":
				return ans.value ? "yes" : "no";
			case "number":
				return String(ans.value);
		}
	}

	// ---------- Input handlers per type ----------

	private handleSingleInput(
		q: import("./types.ts").SingleQuestion,
		data: string,
	): void {
		const state = this.state[this.currentTab] as SingleQState;
		const allowOther = q.allowOther !== false;
		const opts = getSingleOptions(q, allowOther);

		if (matchesKey(data, Key.up)) {
			state.optionIndex = Math.max(0, state.optionIndex - 1);
			this.invalidate();
			this.props.refresh();
			return;
		}
		if (matchesKey(data, Key.down)) {
			state.optionIndex = Math.min(opts.length - 1, state.optionIndex + 1);
			this.invalidate();
			this.props.refresh();
			return;
		}
		if (matchesKey(data, Key.enter)) {
			const opt = opts[state.optionIndex];
			if (!opt) return;
			if (opt.isOther) {
				// Enter "Type something" mode
				state.inputMode = true;
				this.activeTextInput = this.textInput;
				this.editorOwnerId = q.id;
				this.textInput.setValue("");
				this.textInput.onSubmit = (val: string) => {
					const trimmed = val.trim();
					if (trimmed.length === 0) {
						// Empty: exit input mode without saving
						this.exitInputMode();
						return;
					}
					const answer: SingleAnswer = {
						id: q.id,
						type: "single",
						value: trimmed,
						label: trimmed,
						wasCustom: true,
					};
					state.answer = answer;
					this.answers.set(q.id, answer);
					this.exitInputMode();
					this.advanceAfterAnswer();
				};
				this.invalidate();
				this.props.refresh();
				return;
			}
			// Pick the option
			const answer: SingleAnswer = {
				id: q.id,
				type: "single",
				value: opt.value,
				label: opt.label,
				wasCustom: false,
				index: opt.originalIndex,
			};
			state.answer = answer;
			this.answers.set(q.id, answer);
			this.advanceAfterAnswer();
		}
	}

	private handleMultiInput(
		q: import("./types.ts").MultiQuestion,
		data: string,
	): void {
		const state = this.state[this.currentTab] as MultiQState;
		const allowOther = q.allowOther === true;
		const opts = getMultiOptions(q, allowOther);

		if (matchesKey(data, Key.up)) {
			state.optionIndex = Math.max(0, state.optionIndex - 1);
			this.invalidate();
			this.props.refresh();
			return;
		}
		if (matchesKey(data, Key.down)) {
			state.optionIndex = Math.min(opts.length - 1, state.optionIndex + 1);
			this.invalidate();
			this.props.refresh();
			return;
		}
		if (matchesKey(data, Key.space)) {
			const opt = opts[state.optionIndex];
			if (!opt) return;
			if (opt.isOther) {
				state.inputMode = true;
				this.activeTextInput = this.textInput;
				this.editorOwnerId = q.id;
				this.textInput.setValue("");
				this.textInput.onSubmit = (val: string) => {
					const trimmed = val.trim();
					if (trimmed.length === 0) {
						this.exitInputMode();
						return;
					}
					if (!state.customValues.includes(trimmed)) {
						state.customValues.push(trimmed);
					}
					this.exitInputMode();
				};
				this.invalidate();
				this.props.refresh();
				return;
			}
			if (state.checked.has(opt.value)) {
				state.checked.delete(opt.value);
			} else {
				// Respect max
				const totalAfter = state.checked.size + state.customValues.length + 1;
				if (q.max !== undefined && totalAfter > q.max) {
					this.flashInvalid(`Max ${q.max} selections`);
					return;
				}
				state.checked.add(opt.value);
			}
			// Live update of saved answer (so tab indicator shows progress)
			this.refreshMultiAnswer(q, state);
			this.invalidate();
			this.props.refresh();
			return;
		}
		if (matchesKey(data, Key.enter)) {
			// Confirm current selection
			const totalSelected = state.checked.size + state.customValues.length;
			const minRequired = q.min ?? (q.required !== false ? 1 : 0);
			if (totalSelected < minRequired) {
				this.flashInvalid(
					`Need at least ${minRequired} selection${minRequired === 1 ? "" : "s"} (have ${totalSelected})`,
				);
				return;
			}
			this.refreshMultiAnswer(q, state);
			this.advanceAfterAnswer();
		}
	}

	private refreshMultiAnswer(
		q: import("./types.ts").MultiQuestion,
		state: MultiQState,
	): void {
		// Build parallel arrays preserving order of options then custom values
		const allOptions = getMultiOptions(q, q.allowOther === true);
		const values: string[] = [];
		const labels: string[] = [];
		const indices: (number | undefined)[] = [];

		for (let i = 0; i < allOptions.length; i++) {
			const opt = allOptions[i]!;
			if (opt.isOther) continue;
			if (state.checked.has(opt.value)) {
				values.push(opt.value);
				labels.push(opt.label);
				indices.push(i + 1);
			}
		}
		for (const cv of state.customValues) {
			values.push(cv);
			labels.push(cv);
			indices.push(undefined);
		}

		const answer: MultiAnswer = {
			id: q.id,
			type: "multi",
			values,
			labels,
			indices,
		};
		state.answer = answer;
		this.answers.set(q.id, answer);
	}

	private handleTextInput(
		q: import("./types.ts").TextQuestion,
		data: string,
	): void {
		const state = this.state[this.currentTab] as TextQState;

		if (state.inputMode) {
			// Already in editor mode — handleInput dispatches via outer wrapper
			return;
		}

		// Not in input mode yet: Enter starts editor
		if (matchesKey(data, Key.enter)) {
			state.inputMode = true;
			const startText = state.answer ? (state.answer as TextAnswer).value : "";
			if (q.multiline) {
				const ml = new MultiLineInput(startText);
				ml.onSubmit = (val: string) => {
					if (!this.validateText(q, val)) return;
					const answer: TextAnswer = { id: q.id, type: "text", value: val };
					state.answer = answer;
					this.answers.set(q.id, answer);
					this.exitInputMode();
					this.advanceAfterAnswer();
				};
				this.activeTextInput = ml;
				this.editorKind = "multi";
			} else {
				this.textInput = new Input();
				this.textInput.setValue(startText);
				this.textInput.onSubmit = (val: string) => {
					if (!this.validateText(q, val)) return;
					const answer: TextAnswer = { id: q.id, type: "text", value: val };
					state.answer = answer;
					this.answers.set(q.id, answer);
					this.exitInputMode();
					this.advanceAfterAnswer();
				};
				this.activeTextInput = this.textInput;
				this.editorKind = "single";
			}
			this.editorOwnerId = q.id;
			this.invalidate();
			this.props.refresh();
		}
	}

	private validateText(q: import("./types.ts").TextQuestion, text: string): boolean {
		const min = q.minLength ?? (q.required !== false ? 1 : 0);
		if (text.length < min) {
			this.flashInvalid(`Need at least ${min} character${min === 1 ? "" : "s"}`);
			return false;
		}
		if (q.maxLength !== undefined && text.length > q.maxLength) {
			this.flashInvalid(`Max ${q.maxLength} characters`);
			return false;
		}
		return true;
	}

	private handleConfirmInput(
		q: import("./types.ts").ConfirmQuestion,
		data: string,
	): void {
		const state = this.state[this.currentTab] as ConfirmQState;
		const yesLabel = q.yesLabel ?? "Yes";
		const noLabel = q.noLabel ?? "No";

		if (data === "y" || data === "Y") {
			state.cursor = 1;
			this.confirmAnswer(q, state);
			return;
		}
		if (data === "n" || data === "N") {
			state.cursor = 0;
			this.confirmAnswer(q, state);
			return;
		}
		if (matchesKey(data, Key.left)) {
			state.cursor = 0;
			this.invalidate();
			this.props.refresh();
			return;
		}
		if (matchesKey(data, Key.right)) {
			state.cursor = 1;
			this.invalidate();
			this.props.refresh();
			return;
		}
		if (matchesKey(data, Key.enter)) {
			this.confirmAnswer(q, state);
			return;
		}
		void yesLabel;
		void noLabel;
	}

	private confirmAnswer(q: import("./types.ts").ConfirmQuestion, state: ConfirmQState): void {
		const answer: ConfirmAnswer = {
			id: q.id,
			type: "confirm",
			value: state.cursor === 1,
		};
		state.answer = answer;
		this.answers.set(q.id, answer);
		this.advanceAfterAnswer();
	}

	private handleNumberInput(
		q: import("./types.ts").NumberQuestion,
		data: string,
	): void {
		const state = this.state[this.currentTab] as NumberQState;

		if (state.inputMode) {
			// handleInput wrapper dispatches to the Input
			return;
		}

		if (matchesKey(data, Key.enter)) {
			state.inputMode = true;
			this.activeTextInput = this.textInput;
			this.editorOwnerId = q.id;
			const startText = state.answer ? String((state.answer as NumberAnswer).value) : "";
			this.textInput.setValue(startText);
			this.textInput.onSubmit = (val: string) => {
				const trimmed = val.trim();
				if (trimmed.length === 0) {
					if (q.default !== undefined) {
						const answer: NumberAnswer = { id: q.id, type: "number", value: q.default };
						state.answer = answer;
						this.answers.set(q.id, answer);
						this.exitInputMode();
						this.advanceAfterAnswer();
					} else if (q.required === false) {
						// Optional and empty: skip
						this.exitInputMode();
						this.advanceAfterAnswer();
					} else {
						this.flashInvalid("Number required");
					}
					return;
				}
				const num = Number(trimmed);
				if (!Number.isFinite(num)) {
					this.flashInvalid("Not a number");
					return;
				}
				if (q.integer && !Number.isInteger(num)) {
					this.flashInvalid("Integer required");
					return;
				}
				if (q.min !== undefined && num < q.min) {
					this.flashInvalid(`Min ${q.min}`);
					return;
				}
				if (q.max !== undefined && num > q.max) {
					this.flashInvalid(`Max ${q.max}`);
					return;
				}
				const answer: NumberAnswer = { id: q.id, type: "number", value: num };
				state.answer = answer;
				this.answers.set(q.id, answer);
				this.exitInputMode();
				this.advanceAfterAnswer();
			};
			this.invalidate();
			this.props.refresh();
		}
	}

	// ---------- Shared helpers ----------

	private allRequiredAnswered(): boolean {
		for (let i = 0; i < this.props.questions.length; i++) {
			const q = this.props.questions[i]!;
			if (isRequired(q) && !this.state[i]!.answer) return false;
		}
		return true;
	}

	private advanceAfterAnswer(): void {
		// Single-question: submit immediately
		if (this.props.questions.length === 1) {
			this.submit(false);
			return;
		}
		// Multi-question: advance to next tab (or Submit)
		this.moveTab(1);
	}

	private getEditorText(): string {
		if (!this.activeTextInput) return "";
		if (this.activeTextInput instanceof Input) return this.activeTextInput.getValue();
		return this.activeTextInput.getText();
	}

	private saveCurrentTextAnswer(q: Question): void {
		if (q.type !== "text") return;
		const text = this.getEditorText();
		const s = this.state[this.currentTab] as TextQState;
		if (text.length === 0) {
			if (q.required !== false) {
				this.flashInvalid("Text required");
			} else {
				this.exitInputMode();
			}
			return;
		}
		if (!this.validateText(q, text)) return;
		const answer: TextAnswer = { id: q.id, type: "text", value: text };
		s.answer = answer;
		this.answers.set(q.id, answer);
		this.exitInputMode();
		this.advanceAfterAnswer();
	}

	private flashInvalid(message?: string): void {
		// Reuse the in-input Input to show a brief message.
		// For simplicity, just notify and invalidate. The user can correct and retry.
		this.props.refresh();
		if (message) {
			// We can't access ctx.ui.notify from here (no ctx). Use refresh + a transient
			// footer line on next render. Simplest: just clear and re-render with state unchanged.
			// The next render will show whatever current state is.
			void message;
		}
	}

	private submit(cancelled: boolean): void {
		const answers: Answer[] = [];
		// Preserve question order
		for (const q of this.props.questions) {
			const a = this.answers.get(q.id);
			if (a) answers.push(a);
		}
		this.props.done({
			questions: this.props.questions,
			answers,
			cancelled,
		});
	}
}