import { PDFDocument, PDFFont, PDFImage, PDFName, PDFNull, PDFPage, StandardFonts, degrees, rgb } from "pdf-lib";
import type { PdfSetupSettings } from "../settings/model";
import { WATERMARK_OPACITY_MAX, WATERMARK_OPACITY_MIN, ZONE_IMAGE_DEFAULT, ZONE_IMAGE_MAX } from "../settings/model";
import { BASELINE_RATIO, Line, NoteProps, TemplateContext, appliesToPage, footerLine, formatDate, formatTemplate, headerLine, pageNumbering } from "./headerFooter";
import { CoverVars, layoutCover } from "./cover";

export interface LogoData {
	bytes: ArrayBuffer | Uint8Array;
	/** file extension: png, jpg or jpeg */
	ext: string;
}

export interface StampOptions {
	/** Insert the cover page (when enabled in the settings) */
	cover?: boolean;
	logo?: LogoData | null;
	/** Second cover logo */
	logo2?: LogoData | null;
	/**
	 * Distance of the header and footer from the left and right edges, in points. For notes it
	 * is the page margin, so they line up with the text, as in a word processor. Defaults to
	 * a fixed distance from the edges (PDF files, whose margins are unknown).
	 */
	insets?: { left: number; right: number };
	/** Header and footer logos, by vault path (missing or unreadable ones are skipped) */
	images?: Map<string, LogoData>;
	/** Tallest logo allowed in the header and footer, in points (the margins' free space) */
	logoMax?: { header: number; footer: number };
	/** Note properties, for {name} in the header, footer and cover page */
	props?: NoteProps;
	/** Writes the watermark (note export only) */
	watermark?: boolean;
}

/** Space between a logo and its text, in points */
const IMAGE_GAP = 6;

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

	// Each logo is embedded once and reused on every page
	const embedded = new Map<string, PDFImage>();
	for (const [path, data] of opts.images ?? []) {
		const image = await embedImage(doc, data);
		if (image) embedded.set(path, image);
	}

	pages.forEach((page, i) => {
		if (!appliesToPage(s, i)) return;
		const { vw, vh, rot, toPage } = visualFrame(page);

		const left = Math.max(MIN_INSET, opts.insets?.left ?? s.marginHorizontal);
		const right = Math.max(MIN_INSET, opts.insets?.right ?? s.marginHorizontal);
		const available = Math.max(0, vw - left - right);

		/** A position: optional logo, then optional text. */
		interface Item {
			text: string;
			image: PDFImage | null;
			imgW: number;
			imgH: number;
		}
		const textWidth = (text: string) => (text ? font.widthOfTextAtSize(text, size) : 0);
		const itemWidth = (it: Item) => it.imgW + (it.image && it.text ? IMAGE_GAP : 0) + textWidth(it.text);
		/** Shortens the text of an item (never the logo) so that it fits in `max` points. */
		const fitItem = (it: Item, max: number): Item => {
			const forText = max - it.imgW - (it.image ? IMAGE_GAP : 0);
			return { ...it, text: it.text ? fit(font, size, it.text, forText) : "" };
		};

		/**
		 * @param top true for the header (aligned on its top edge), false for the footer
		 * (aligned on its bottom edge). Positions are in displayed coordinates, origin bottom left.
		 */
		const drawLine = (line: Line, top: boolean) => {
			const items = new Map<string, Item>();
			for (const zone of line) {
				const text = sanitize(font, zone.text);
				const image = zone.image ? (embedded.get(zone.image) ?? null) : null;
				// Never taller than the margin allows, even if the margins were reduced afterwards
				const limit = (top ? opts.logoMax?.header : opts.logoMax?.footer) ?? ZONE_IMAGE_MAX;
				const imgH = image ? Math.min(zone.imageHeight ?? ZONE_IMAGE_DEFAULT, limit) : 0;
				const imgW = image ? (image.width * imgH) / image.height : 0;
				const shown = image && imgH > 0 ? image : null;
				if (text || shown) items.set(zone.align, { text, image: shown, imgW: shown ? imgW : 0, imgH: shown ? imgH : 0 });
			}
			// Height of the line: the text, or the tallest logo; everything is centered on it
			const lineH = Math.max(size, ...[...items.values()].map((it) => it.imgH));
			const lineBottom = top ? vh - s.marginVertical - lineH : s.marginVertical;
			const middle = lineBottom + lineH / 2;

			// The center keeps the middle; left and right share what remains, so nothing overlaps
			const centerRaw = items.get("center");
			const center = centerRaw ? fitItem(centerRaw, available) : null;
			const centerW = center ? itemWidth(center) : 0;
			const both = items.has("left") && items.has("right");
			let sideMax = available;
			if (center) sideMax = (available - centerW) / 2 - ZONE_GAP;
			else if (both) sideMax = (available - ZONE_GAP) / 2;

			const placed: [Item, number][] = [];
			if (center) placed.push([center, left + (available - centerW) / 2]);
			const l = items.get("left");
			if (l) placed.push([fitItem(l, sideMax), left]);
			const r = items.get("right");
			if (r) {
				const fitted = fitItem(r, sideMax);
				placed.push([fitted, vw - right - itemWidth(fitted)]);
			}

			for (const [it, vx] of placed) {
				let x = vx;
				if (it.image) {
					const [px, py] = toPage(x, middle - it.imgH / 2);
					page.drawImage(it.image, { x: px, y: py, width: it.imgW, height: it.imgH, rotate: degrees(rot) });
					x += it.imgW + IMAGE_GAP;
				}
				if (it.text) {
					// Centered on the line (without any logo, this is exactly the usual text position)
					const baseline = middle - size * (BASELINE_RATIO - 0.5);
					const [px, py] = toPage(x, baseline);
					page.drawText(it.text, { x: px, y: py, size, font, color, rotate: degrees(rot) });
				}
			}
		};

		const num = pageNumbering(s, i, pages.length, withCover);
		const ctx = { page: num.page, pages: num.pages, title, date, props: opts.props };
		drawLine(headerLine(s, ctx), true);
		drawLine(footerLine(s, ctx), false);
	});

	// The watermark goes on the content pages only: it is written before the cover page is added
	if (opts.watermark) await drawWatermark(doc, s, { page: 1, pages: 1, title, date, props: opts.props });
	if (withCover) await insertCover(doc, s, { title, date, props: opts.props }, opts.logo ?? null, opts.logo2 ?? null);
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

/**
 * Writes the watermark across every content page (not the cover page): one line along the page
 * diagonal, sized to about 60 % of it, see-through so the content stays readable.
 */
async function drawWatermark(doc: PDFDocument, s: PdfSetupSettings, ctx: TemplateContext) {
	const font = await doc.embedFont(StandardFonts.HelveticaBold);
	const text = sanitize(font, formatTemplate(s.watermarkText, ctx).replace(/\s+/g, " ").trim());
	if (!text) return;
	const color = hexToRgb(s.watermarkColor);
	const opacity = Math.min(WATERMARK_OPACITY_MAX, Math.max(WATERMARK_OPACITY_MIN, s.watermarkOpacity)) / 100;
	const widthAt1 = font.widthOfTextAtSize(text, 1);
	if (widthAt1 <= 0) return;
	for (const page of doc.getPages()) {
		const { vw, vh, rot, toPage } = visualFrame(page);
		const angle = Math.atan2(vh, vw);
		const size = Math.min(160, Math.max(12, (0.6 * Math.hypot(vw, vh)) / widthAt1));
		const w = widthAt1 * size;
		const h = font.heightAtSize(size, { descender: false });
		// Text origin such that the middle of the text is the middle of the page
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		const vx = vw / 2 - (w / 2) * cos + (h / 2) * sin;
		const vy = vh / 2 - (w / 2) * sin - (h / 2) * cos;
		const [x, y] = toPage(vx, vy);
		page.drawText(text, { x, y, size, font, color, opacity, rotate: degrees(rot + (angle * 180) / Math.PI) });
	}
}

/** Inserts the cover page first, with the size of the first page. */
async function insertCover(doc: PDFDocument, s: PdfSetupSettings, vars: CoverVars, logoData: LogoData | null, logo2Data: LogoData | null) {
	const regular = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const first = doc.getPages()[0];
	const { vw: width, vh: height } = first ? visualFrame(first) : { vw: 595.28, vh: 841.89 };

	const image = logoData ? await embedImage(doc, logoData) : null;
	const image2 = logo2Data ? await embedImage(doc, logo2Data) : null;

	const fontOf = (b: boolean) => (b ? bold : regular);
	const layout = layoutCover(
		s,
		vars,
		width,
		height,
		(t, sz, b) => fontOf(b).widthOfTextAtSize(sanitize(fontOf(b), t), sz),
		image ? { w: image.width, h: image.height } : null,
		image2 ? { w: image2.width, h: image2.height } : null
	);

	const page = doc.insertPage(0, [width, height]);
	for (const r of layout.rects) {
		if (r.color2) drawGradient(page, r.x, height - r.y - r.h, r.w, r.h, r.color, r.color2);
		else page.drawRectangle({ x: r.x, y: height - r.y - r.h, width: r.w, height: r.h, color: hexToRgb(r.color) });
	}
	for (const [img, l] of [[image, layout.logo], [image2, layout.logo2]] as const) {
		if (img && l) page.drawImage(img, { x: l.x, y: height - l.y - l.h, width: l.w, height: l.h });
	}
	for (const t of layout.texts) {
		const f = fontOf(t.bold);
		const text = sanitize(f, t.text);
		if (text) page.drawText(text, { x: t.x, y: height - t.baseline, size: t.size, font: f, color: hexToRgb(t.color) });
	}
}

/**
 * Fills a rectangle with a gradient from color `from` to color `to`, along its longer side
 * (top to bottom for a tall shape, left to right for a wide one). Drawn as thin overlapping
 * stripes, which every PDF reader shows the same way.
 */
function drawGradient(page: PDFPage, x: number, y: number, w: number, h: number, from: string, to: string) {
	const a = hexToRgb(from);
	const b = hexToRgb(to);
	for (const stripe of gradientStripes(x, y, w, h)) {
		const k = stripe.k;
		const color = rgb(a.red + (b.red - a.red) * k, a.green + (b.green - a.green) * k, a.blue + (b.blue - a.blue) * k);
		page.drawRectangle({ x: stripe.x, y: stripe.y, width: stripe.w, height: stripe.h, color });
	}
}

/** Overlap between two stripes, in points: hides the hairline some PDF readers show at a seam */
const STRIPE_OVERLAP = 0.6;

/**
 * Stripes of a gradient, in PDF coordinates (y up), in drawing order from the start color
 * (k = 0, top or left) to the end color (k = 1). Every stripe after the first also covers the
 * edge of the one before it, so no two stripes ever meet edge to edge, and none goes outside
 * the rectangle.
 */
export function gradientStripes(x: number, y: number, w: number, h: number) {
	const tall = h >= w;
	const length = tall ? h : w;
	const steps = Math.max(2, Math.min(200, Math.ceil(length / 3)));
	const band = length / steps;
	const stripes: { x: number; y: number; w: number; h: number; k: number }[] = [];
	for (let i = 0; i < steps; i++) {
		const k = i / (steps - 1);
		const back = i > 0 ? STRIPE_OVERLAP : 0;
		if (tall) {
			// From the top down: each stripe reaches up into the one above
			stripes.push({ x, y: y + h - (i + 1) * band, w, h: band + back, k });
		} else {
			// From left to right: each stripe reaches left into the one before
			stripes.push({ x: x + i * band - back, y, w: band + back, h, k });
		}
	}
	return stripes;
}

/** Embeds a PNG or JPEG image; null if it cannot be read. */
async function embedImage(doc: PDFDocument, data: LogoData): Promise<PDFImage | null> {
	try {
		// Format read from the content: a PNG named ".jpg" (or the reverse) still works
		const head = data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes);
		const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
		return isPng ? await doc.embedPng(data.bytes) : await doc.embedJpg(data.bytes);
	} catch (e) {
		console.error("[pdf-setup] Unreadable image (PNG or JPEG expected)", e);
		return null;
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
