import { PDFDocument, PDFFont, PDFImage, PDFName, PDFNull, PDFPage, StandardFonts, degrees, rgb } from "pdf-lib";
import type { PdfSetupSettings } from "../settings/model";
import { BASELINE_RATIO, Line, appliesToPage, footerLine, formatDate, headerLine, pageNumbering } from "./headerFooter";
import { layoutCover } from "./cover";

export interface LogoData {
	bytes: ArrayBuffer | Uint8Array;
	/** file extension: png, jpg or jpeg */
	ext: string;
}

export interface StampOptions {
	/** Insert the cover page (when enabled in the settings) */
	cover?: boolean;
	logo?: LogoData | null;
	/**
	 * Distance of the header and footer from the left and right edges, in points. For notes it
	 * is the page margin, so they line up with the text, as in a word processor. Defaults to
	 * the "distance from left and right edges" setting (PDF files, whose margins are unknown).
	 */
	insets?: { left: number; right: number };
}

/** Header and footer never touch the page edge, even with zero margins (points). */
export const MIN_INSET = 12;
const ZONE_GAP = 12;

export class EncryptedPdfError extends Error {
	constructor() {
		super("encrypted");
		this.name = "EncryptedPdfError";
	}
}

/** Writes the header, footer and (optionally) the cover page, and returns the new PDF. */
export async function stampPdf(bytes: ArrayBuffer | Uint8Array, s: PdfSetupSettings, title: string, opts: StampOptions = {}): Promise<Uint8Array> {
	const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
	// pdf-lib cannot rewrite an encrypted PDF: the result would be unreadable.
	if (doc.isEncrypted) throw new EncryptedPdfError();

	const font = await doc.embedFont(StandardFonts.Helvetica);
	const color = hexToRgb(s.color);
	const date = formatDate(s);
	const pages = doc.getPages();
	const size = s.fontSize;
	const withCover = !!opts.cover && s.coverEnabled;

	pages.forEach((page, i) => {
		if (!appliesToPage(s, i)) return;
		const { vw, vh, rot, toPage } = visualFrame(page);

		const left = Math.max(MIN_INSET, opts.insets?.left ?? s.marginHorizontal);
		const right = Math.max(MIN_INSET, opts.insets?.right ?? s.marginHorizontal);
		const available = Math.max(0, vw - left - right);

		const drawLine = (line: Line, baselineY: number) => {
			const texts = new Map(line.map((z) => [z.align, sanitize(font, z.text)]));
			const width = (text: string) => font.widthOfTextAtSize(text, size);
			// The center text keeps the middle; left and right share what remains, so nothing overlaps
			const center = fit(font, size, texts.get("center") ?? "", available);
			const centerW = center ? width(center) : 0;
			const both = !!texts.get("left") && !!texts.get("right");
			let sideMax = available;
			if (center) sideMax = (available - centerW) / 2 - ZONE_GAP;
			else if (both) sideMax = (available - ZONE_GAP) / 2;
			const placed: [string, number][] = [];
			if (center) placed.push([center, left + (available - centerW) / 2]);
			const l = fit(font, size, texts.get("left") ?? "", sideMax);
			if (l) placed.push([l, left]);
			const r = fit(font, size, texts.get("right") ?? "", sideMax);
			if (r) placed.push([r, vw - right - width(r)]);
			for (const [text, vx] of placed) {
				const [x, y] = toPage(vx, baselineY);
				page.drawText(text, { x, y, size, font, color, rotate: degrees(rot) });
			}
		};

		const num = pageNumbering(s, i, pages.length, withCover);
		const ctx = { page: num.page, pages: num.pages, title, date };
		drawLine(headerLine(s, ctx), vh - s.marginVertical - size * BASELINE_RATIO);
		drawLine(footerLine(s, ctx), s.marginVertical + size * (1 - BASELINE_RATIO));
	});

	if (withCover) await insertCover(doc, s, title, date, opts.logo ?? null);
	setOpenView(doc);
	return doc.save();
}

/**
 * Asks PDF readers to open the file on the first page, fitted to the window width, one page
 * below the other, instead of a whole page (or several) shrunk on screen. Readers that ignore
 * these hints simply use their own defaults.
 */
function setOpenView(doc: PDFDocument) {
	const first = doc.getPages()[0];
	if (!first) return;
	doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj([first.ref, PDFName.of("FitH"), PDFNull]));
	doc.catalog.set(PDFName.of("PageLayout"), PDFName.of("OneColumn"));
}

/**
 * Size of the page as displayed (rotation included), and a function converting
 * displayed coordinates (origin bottom left) into page coordinates.
 */
function visualFrame(page: PDFPage) {
	const box = page.getCropBox();
	const rot = (((page.getRotation().angle || 0) % 360) + 360) % 360;
	const vw = rot % 180 === 0 ? box.width : box.height;
	const vh = rot % 180 === 0 ? box.height : box.width;
	const toPage = (vx: number, vy: number): [number, number] => {
		switch (rot) {
			case 90:
				return [box.x + box.width - vy, box.y + vx];
			case 180:
				return [box.x + box.width - vx, box.y + box.height - vy];
			case 270:
				return [box.x + vy, box.y + box.height - vx];
			default:
				return [box.x + vx, box.y + vy];
		}
	};
	return { vw, vh, rot, toPage };
}

/** Inserts the cover page first, with the size of the first page. */
async function insertCover(doc: PDFDocument, s: PdfSetupSettings, title: string, date: string, logoData: LogoData | null) {
	const regular = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const first = doc.getPages()[0];
	const { vw: width, vh: height } = first ? visualFrame(first) : { vw: 595.28, vh: 841.89 };

	let image: PDFImage | null = null;
	if (logoData) {
		try {
			// Format read from the content: a PNG named ".jpg" (or the reverse) still works
			const head = logoData.bytes instanceof Uint8Array ? logoData.bytes : new Uint8Array(logoData.bytes);
			const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
			image = isPng ? await doc.embedPng(logoData.bytes) : await doc.embedJpg(logoData.bytes);
		} catch (e) {
			console.error("[pdf-setup] Unreadable logo (PNG or JPEG expected)", e);
		}
	}

	const fontOf = (b: boolean) => (b ? bold : regular);
	const layout = layoutCover(
		s,
		{ title, date },
		width,
		height,
		(t, sz, b) => fontOf(b).widthOfTextAtSize(sanitize(fontOf(b), t), sz),
		image ? { w: image.width, h: image.height } : null
	);

	const page = doc.insertPage(0, [width, height]);
	for (const r of layout.rects) {
		page.drawRectangle({ x: r.x, y: height - r.y - r.h, width: r.w, height: r.h, color: hexToRgb(r.color) });
	}
	if (image && layout.logo) {
		const l = layout.logo;
		page.drawImage(image, { x: l.x, y: height - l.y - l.h, width: l.w, height: l.h });
	}
	for (const t of layout.texts) {
		const f = fontOf(t.bold);
		const text = sanitize(f, t.text);
		if (text) page.drawText(text, { x: t.x, y: height - t.baseline, size: t.size, font: f, color: hexToRgb(t.color) });
	}
}

/** Shortens a text with "…" so that it is at most `max` points wide. */
function fit(font: PDFFont, size: number, text: string, max: number): string {
	if (!text || max <= 0) return max <= 0 ? "" : text;
	if (font.widthOfTextAtSize(text, size) <= max) return text;
	let cut = text;
	while (cut.length > 1 && font.widthOfTextAtSize(`${cut}…`, size) > max) cut = cut.slice(0, -1);
	return cut.length > 1 ? `${cut.trimEnd()}…` : "";
}

/** The standard Helvetica font only covers WinAnsi (Latin-1): other characters become "?". */
function sanitize(font: PDFFont, text: string): string {
	let out = "";
	for (const ch of text) {
		try {
			font.encodeText(ch);
			out += ch;
		} catch {
			out += "?";
		}
	}
	return out.trim() ? out : "";
}

function hexToRgb(hex: string) {
	const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? "").trim());
	const n = m ? parseInt(m[1], 16) : 0x444444;
	return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
