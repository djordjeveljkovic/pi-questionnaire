# pi-questionnaire

Reusable interactive questionnaire component for [pi](https://github.com/badlogic/pi) (the coding agent) extensions.

A structured form UI that asks the user **one or more questions** of mixed types and returns a typed `{id → answer}` map. Built for AI tools — every answer is keyed by the question `id` so the LLM always knows exactly which answer belongs to which question.

## Question types

| Type | Behavior | Returns |
|------|----------|---------|
| `single` | Pick one option (or "Type something") | `{kind: "single", value, label, wasCustom, index?}` |
| `multi` | Pick N options (Space toggles, Enter confirms) | `{kind: "multi", values[], labels[], indices[]}` |
| `text` | Free-text input (single-line or multi-line) | `{kind: "text", value}` |
| `confirm` | Yes/no buttons | `{kind: "confirm", value: boolean}` |
| `number` | Numeric input with min/max/step/integer validation | `{kind: "number", value: number}` |

## Install

### As a pi extension (loads the `questionnaire` tool)

Copy or symlink this directory into `~/.pi/agent/extensions/questionnaire/`, then add to `~/.pi/agent/settings.json`:

```json
{
  "extensions": ["extensions/questionnaire"]
}
```

Run `/reload` to load it. The LLM now has a `questionnaire` tool it can call.

### As a dependency in your own extension

```bash
cd ~/.pi/agent/extensions/my-extension
npm install file:../questionnaire
```

Then in your extension code:

```ts
import {
  Questionnaire,
  type Question,
  type QuestionnaireResult,
} from "pi-questionnaire";
```

## Usage

### 1. Use the `questionnaire` tool from any LLM agent

The tool is registered automatically when the extension loads. The LLM calls it like:

```ts
questionnaire({
  title: "Project setup",
  questions: [
    {
      id: "runtime",
      type: "single",
      prompt: "Which runtime?",
      options: [
        { value: "node", label: "Node.js" },
        { value: "bun",  label: "Bun" },
        { value: "deno", label: "Deno" },
      ],
      allowOther: true,
    },
    {
      id: "features",
      type: "multi",
      prompt: "Which features?",
      options: [
        { value: "ts",    label: "TypeScript" },
        { value: "lint",  label: "Linter" },
        { value: "test",  label: "Tests" },
      ],
      min: 1,
    },
    {
      id: "team_size",
      type: "number",
      prompt: "Team size?",
      min: 1, max: 100, integer: true,
    },
    {
      id: "agreed",
      type: "confirm",
      prompt: "Use MIT license?",
      default: true,
    },
    {
      id: "notes",
      type: "text",
      prompt: "Anything else?",
      required: false,
    },
  ],
})
```

The tool returns a structured response like:

```
User answered 4 question(s):
- runtime (single): "node"
- features (multi): ["ts","lint","test"]
- team_size (number): 5
- agreed (confirm): yes
```

### 2. Use the `Questionnaire` component directly in your extension

```ts
import { Questionnaire } from "pi-questionnaire";

const result = await ctx.ui.custom<QuestionnaireResult | null>(
  (tui, theme, _kb, done) =>
    new Questionnaire({
      title: "Code review",
      questions: [...],
      theme,
      tui,
      refresh: () => tui.requestRender(),
      done,
    }),
  { overlay: true, overlayOptions: { anchor: "center", width: "min(90, 95%)" } },
);

if (result && !result.cancelled) {
  for (const a of result.answers) {
    console.log(a.id, "=>", a);
  }
}
```

## Question schema reference

### Common (all types)

| Field | Type | Description |
|-------|------|-------------|
| `id` | `string` | **Required.** Stable id; used as key in the answer map. |
| `label` | `string` | Short label for the tab bar (defaults to `Q1`, `Q2`, ...). |
| `prompt` | `string` | **Required.** Full question text. |
| `required` | `boolean` | Default `true`. If `false`, question can be skipped. |

### `single`

```ts
{
  type: "single",
  options: [{ value, label, description? }, ...],
  allowOther?: boolean,  // default true: add "Type something" option
}
```

Returns `{ id, type: "single", value, label, wasCustom, index? }`.

### `multi`

```ts
{
  type: "multi",
  options: [{ value, label, description? }, ...],
  min?: number,          // min selections required
  max?: number,          // max selections allowed
  allowOther?: boolean,  // default false: add "Type something"
}
```

Returns `{ id, type: "multi", values, labels, indices }`.

### `text`

```ts
{
  type: "text",
  placeholder?: string,
  multiline?: boolean,    // default false (uses single-line Input)
  minLength?: number,
  maxLength?: number,
}
```

Returns `{ id, type: "text", value }`.

### `confirm`

```ts
{
  type: "confirm",
  default?: boolean,     // default false
  yesLabel?: string,     // default "Yes"
  noLabel?: string,      // default "No"
}
```

Returns `{ id, type: "confirm", value }`.

### `number`

```ts
{
  type: "number",
  min?: number,
  max?: number,
  step?: number,         // default 1 if integer, 0.01 if float
  integer?: boolean,     // default false
  default?: number,
  placeholder?: string,
}
```

Returns `{ id, type: "number", value }`.

## Keyboard

| Key | Action |
|-----|--------|
| `Tab` / `Shift+Tab` / `←` / `→` | Move between tabs (multi-question only) |
| `↑` / `↓` | Move between options (single / multi / confirm) |
| `Space` | Toggle option in multi mode |
| `y` / `n` | Answer confirm with yes/no |
| `Enter` | Confirm current selection / submit on Submit tab / submit text or number |
| `Enter` (multi-line text) | Insert a newline; press Enter on an empty line to submit |
| `Esc` | Cancel the whole questionnaire (from anywhere, single press) |

## UX flow

- **Single question:** one screen. Submitting happens immediately on confirm.
- **Multiple questions:** tab bar at top (`□` = unanswered, `■` = answered) plus a `✓ Submit` tab at the end.
- The Submit tab shows a review of all answers and lists any missing required questions.
- `Esc` always cancels the whole questionnaire from any tab, including input mode — one press.
- Multi-line text uses a clean double-Enter submit pattern: type freely (Enter inserts newline); press Enter on an empty trailing line to submit.

## Helpers

```ts
import { findAnswer, answersToRecord } from "pi-questionnaire";

// Get one answer by id
const features = findAnswer(result, "features");

// Convert all answers to a flat {id: value} record
const record = answersToRecord(result);
// { runtime: "node", features: ["ts", "lint"], team_size: 5, agreed: true }
```

## Demo slash commands (when loaded as pi extension)

- `/q:full` — 5-question demo using every type
- `/q:review` — Code review checklist
- `/q:deploy` — Deployment config (single + number + confirm + multi)

## License

MIT