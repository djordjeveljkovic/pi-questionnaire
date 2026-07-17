/**
 * pi-questionnaire - Public API entry point.
 *
 * Other pi extensions install this package and import from it:
 *
 *   import {
 *     Questionnaire,
 *     type Question,
 *     type Answer,
 *     type QuestionnaireResult,
 *     findAnswer,
 *     answersToRecord,
 *   } from "pi-questionnaire";
 *
 * Re-exports the reusable TUI component, types, and helper functions.
 */

export {
	Questionnaire,
	type QuestionnaireProps,
} from "./questionnaire.ts";

export type {
	Question,
	QuestionOption,
	SingleQuestion,
	MultiQuestion,
	TextQuestion,
	ConfirmQuestion,
	NumberQuestion,
	Answer,
	SingleAnswer,
	MultiAnswer,
	TextAnswer,
	ConfirmAnswer,
	NumberAnswer,
	QuestionnaireResult,
} from "./types.ts";

export { findAnswer, answersToRecord } from "./types.ts";