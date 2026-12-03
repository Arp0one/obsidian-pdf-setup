import { loadPdfJs } from "obsidian";

/**
 * Minimal typings for the pdf.js build bundled with Obsidian (loaded with `loadPdfJs()`).
 * Only the members used by this plugin are declared.
 */

export interface PdfViewport {
	width: number;
	height: number;
}

export interface PdfRenderTask {
	promise: Promise<void>;
	cancel(): void;
}

export interface PdfPage {
	getViewport(params: { scale: number }): PdfViewport;
	render(params: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport; transform?: number[] }): PdfRenderTask;
}

export interface PdfDocument {
	numPages: number;
	getPage(pageNumber: number): Promise<PdfPage>;
	destroy(): Promise<void>;
}

interface PdfJs {
	getDocument(source: { data: Uint8Array; isEvalSupported?: boolean }): { promise: Promise<PdfDocument> };
}

/**
 * Opens a PDF. pdf.js may transfer the buffer to its worker, so it receives a copy.
 * Fonts are drawn without generated code (isEvalSupported: false), as in Obsidian's own
 * viewer: a PDF from the vault can never run code, even through a future pdf.js flaw.
 */
export async function openPdf(bytes: Uint8Array): Promise<PdfDocument> {
	const pdfjs = (await loadPdfJs()) as PdfJs;
	return pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
}

export function isCancelled(e: unknown): boolean {
	return e instanceof Error && e.name === "RenderingCancelledException";
}

/** Largest canvas drawn, in pixels (about 48 MB of memory). */
const MAX_CANVAS_PIXELS = 12_000_000;

/**
 * Canvas pixels per CSS pixel. Pages are drawn at least twice as fine as the screen, then
 * scaled down by the browser: small text stays sharp, even on a standard-density screen.
 */
export function renderRatio(cssWidth: number, cssHeight: number): number {
	const wanted = Math.min(Math.max(window.devicePixelRatio || 1, 2), 4);
	const limit = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, cssWidth * cssHeight));
	return Math.max(1, Math.min(wanted, limit));
}

/** Renders one page into a new canvas of the given CSS width (null if interrupted). */
export async function renderPageToCanvas(doc: PdfDocument, pageNumber: number, cssWidth: number): Promise<HTMLCanvasElement | null> {
	try {
		const page = await doc.getPage(pageNumber);
		const scale = cssWidth / page.getViewport({ scale: 1 }).width;
		const viewport = page.getViewport({ scale });
		const ratio = renderRatio(viewport.width, viewport.height);
		const canvas = createEl("canvas", { cls: "pdfs-canvas" });
		canvas.width = Math.floor(viewport.width * ratio);
		canvas.height = Math.floor(viewport.height * ratio);
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		await page.render({ canvasContext: ctx, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined }).promise;
		return canvas;
	} catch {
		// The document was replaced or destroyed while rendering (preview updated or dialog
		// closed): this is expected, there is nothing to show or report.
		return null;
	}
}
