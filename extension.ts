/**
 * Top-level extension entry point.
 * pi loads this file directly via the path in settings.json.
 * Re-exports the default export from src/extension.ts so the package
 * source lives in src/ but the entry stays at the root.
 */
export { default } from "./src/extension.ts";