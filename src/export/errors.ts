import { EngineUnavailableError } from "./obsidianPrint";
import { EncryptedPdfError } from "../pdf/stamp";
import { t } from "../i18n";

/**
 * An error caused by the user's file or choice (a file that is not a PDF, a protected PDF, an
 * image that is too large...). It is shown in a notice; it is not a bug, so it is not logged.
 */
export class UserError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UserError";
	}
}

/** pdf.js errors that describe the file itself, not a problem in the plugin */
const PDFJS_FILE_ERRORS = new Set(["InvalidPDFException", "PasswordException", "MissingPDFException"]);

/** True for errors caused by the user's file or choice (see UserError). */
export function isUserError(e: unknown): boolean {
	return e instanceof UserError || e instanceof EncryptedPdfError || (e instanceof Error && PDFJS_FILE_ERRORS.has(e.name));
}

/**
 * Writes an unexpected error to the developer console. Errors caused by the user's file or
 * choice are left out: the notice already explains them, and the console stays clean.
 */
export function logError(e: unknown, ...context: unknown[]): void {
	if (!isUserError(e)) console.error("[pdf-setup]", ...context, e);
}

/** User-facing message for an error. */
export function describeError(e: unknown): string {
	if (e instanceof EngineUnavailableError) return t.errors.engine;
	if (e instanceof EncryptedPdfError) return t.errors.encrypted;
	if (e instanceof Error) {
		if (e.name === "PasswordException") return t.errors.encrypted;
		if (e.name === "InvalidPDFException") return t.errors.invalidPdf;
		if (e.message === "generation-failed") return t.errors.generation;
		if (e.message === "desktop-only") return t.errors.desktopOnly;
		return e.message;
	}
	return String(e);
}
