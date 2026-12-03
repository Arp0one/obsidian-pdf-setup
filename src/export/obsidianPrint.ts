import { App, MarkdownView, Modal, TFile } from "obsidian";
import { around } from "monkey-around";
import { desktop } from "../platform/desktop";
import type { PageOptions } from "../pdf/pageOptions";

/**
 * Generates a note's PDF with Obsidian's own export engine, so the result is exactly what
 * "Export to PDF" produces (theme, CSS, images, math…).
 *
 * Obsidian has no public API for this. `MarkdownView.printToPdf()` creates an internal dialog
 * (class not exported) whose `printToPdf(options)` method renders the note in a hidden window
 * and writes the PDF. The class is captured once, by briefly wrapping `Modal.open` during that
 * call so that nothing is shown. If a future Obsidian version changes this, a clear error is
 * raised and the user can fall back to Obsidian's own dialog.
 */

interface PrintDialog {
	printToPdf(options: PageOptions & { filepath: string; open: boolean }): Promise<void>;
}
type PrintDialogClass = new (app: App, file: TFile) => PrintDialog;
export type ViewPrint = (this: { app: App; file: TFile | null }) => void;

export class EngineUnavailableError extends Error {
	constructor() {
		super("engine-unavailable");
		this.name = "EngineUnavailableError";
	}
}

export class StaleRequestError extends Error {
	constructor() {
		super("stale");
		this.name = "StaleRequestError";
	}
}

let dialogClass: PrintDialogClass | null = null;
let originalViewPrint: ViewPrint | null = null;

/** Stores Obsidian's original `MarkdownView.printToPdf` before the plugin wraps it. */
export function rememberOriginalViewPrint(fn: ViewPrint) {
	originalViewPrint = fn;
}

function getDialogClass(app: App, file: TFile): PrintDialogClass {
	if (dialogClass) return dialogClass;
	const viewPrint = originalViewPrint ?? (MarkdownView.prototype as unknown as { printToPdf?: ViewPrint }).printToPdf;
	if (typeof viewPrint !== "function") throw new EngineUnavailableError();

	let captured: unknown = null;
	const restore = around(Modal.prototype, {
		open() {
			return function (this: Modal) {
				captured = this.constructor;
			};
		},
	});
	try {
		viewPrint.call({ app, file });
	} finally {
		restore();
	}
	const candidate = captured as { prototype?: { printToPdf?: unknown } } | null;
	if (!candidate || typeof candidate.prototype?.printToPdf !== "function") throw new EngineUnavailableError();
	dialogClass = candidate as unknown as PrintDialogClass;
	return dialogClass;
}

/** One generation at a time: Obsidian opens a hidden window for each. */
let queue: Promise<unknown> = Promise.resolve();

/** Recently generated PDFs (same note content and page options): reopening is instant. */
const CACHE_MAX = 8;
const cache = new Map<string, Uint8Array>();

/**
 * @param isStale checked right before a queued generation starts: if the result is no
 *                longer needed, nothing is generated.
 */
export function generateNotePdf(app: App, file: TFile, options: PageOptions, isStale?: () => boolean): Promise<Uint8Array> {
	const key = `${file.path}|${file.stat.mtime}|${file.stat.size}|${JSON.stringify(options)}`;
	const hit = cache.get(key);
	if (hit) {
		cache.delete(key);
		cache.set(key, hit); // most recently used last
		return Promise.resolve(hit);
	}
	const run = queue.then(async () => {
		const again = cache.get(key);
		if (again) return again;
		if (isStale?.()) throw new StaleRequestError();
		const bytes = await generate(app, file, options);
		cache.set(key, bytes);
		while (cache.size > CACHE_MAX) {
			const oldest = cache.keys().next();
			if (oldest.done) break;
			cache.delete(oldest.value);
		}
		return bytes;
	});
	queue = run.catch(() => undefined);
	return run;
}

/** Forgets everything kept between exports (called when the plugin unloads). */
export function resetExportEngine() {
	cache.clear();
	dialogClass = null;
	originalViewPrint = null;
	queue = Promise.resolve();
}

async function generate(app: App, file: TFile, options: PageOptions): Promise<Uint8Array> {
	const { fs, os, path } = desktop();
	const Dialog = getDialogClass(app, file);
	const tmp = path.join(os.tmpdir(), `obsidian-pdf-setup-${crypto.randomUUID()}.pdf`);

	// Obsidian shows a full-window "Preparing PDF" screen that blocks the interface while the
	// hidden window works; it is hidden with CSS, the preview shows its own progress.
	activeDocument.body.addClass("pdfs-generating");
	try {
		await new Dialog(app, file).printToPdf({ ...options, filepath: tmp, open: false });
		removeNoticesMentioning(tmp);
		if (!fs.existsSync(tmp)) throw new Error("generation-failed");
		return await fs.promises.readFile(tmp);
	} finally {
		activeDocument.body.removeClass("pdfs-generating");
		// The temporary file is always deleted (it may not exist if the export failed)
		try {
			await fs.promises.unlink(tmp);
		} catch {
			// Nothing to delete
		}
	}
}

/** Obsidian shows "PDF saved to <temporary file>", which is meaningless for a preview. */
function removeNoticesMentioning(text: string) {
	activeDocument.querySelectorAll(".notice").forEach((n) => {
		if (n.textContent?.includes(text)) n.remove();
	});
}
