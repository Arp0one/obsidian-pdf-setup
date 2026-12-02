import { EngineUnavailableError } from "./obsidianPrint";
import { EncryptedPdfError } from "../pdf/stamp";
import { t } from "../i18n";

/** User-facing message for an error. */
export function describeError(e: unknown): string {
	if (e instanceof EngineUnavailableError) return t.errors.engine;
	if (e instanceof EncryptedPdfError) return t.errors.encrypted;
	if (e instanceof Error) {
		if (e.message === "generation-failed") return t.errors.generation;
		if (e.message === "desktop-only") return t.errors.desktopOnly;
		return e.message;
	}
	return String(e);
}
