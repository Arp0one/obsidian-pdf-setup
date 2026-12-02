import { TITLE_SIZE_MAX, TITLE_SIZE_MIN } from "../settings/model";
import type { CoverStyle, PdfSetupSettings } from "../settings/model";
import { formatTemplate } from "./headerFooter";

/**
 * Cover page layout, in PDF points, origin at the TOP left.
 * Kept separate from drawing (pdf-lib) so it stays readable and testable.
 */

export interface CoverText {
	text: string;
	/** left edge */
	x: number;
	/** baseline, from the top of the page */
	baseline: number;
	size: number;
	bold: boolean;
	color: string;
}

export interface CoverBox {
	x: number;
	/** top edge, from the top of the page */
	y: number;
	w: number;
	h: number;
}

export interface CoverLayout {
	/** Filled shapes (bands, rules), drawn first */
	rects: (CoverBox & { color: string })[];
	texts: CoverText[];
	logo: CoverBox | null;
}

/** Width of a text, in points, for a given size */
export type Measure = (text: string, size: number, bold: boolean) => number;

const SIDE = 72;
const ASCENT = 0.72; // cap height of Helvetica, to place the first baseline
const LOGO_MAX_W = 180;
const LOGO_MAX_H = 90;
/** Minimum space between two blocks (logo, title, author), in points */
const GAP = 36;
const TITLE_SIZES = { small: 22, medium: 28, large: 36 };
const DARK = "#222222";
const MUTED = "#555555";

/** Where each style puts things, as fractions of the page height. */
const STYLES: Record<CoverStyle, { align: "left" | "center"; titleTop: number; detailsTop: number; logoAlign: "left" | "center" }> = {
	classic: { align: "center", titleTop: 0.36, detailsTop: 0.72, logoAlign: "center" },
	modern: { align: "left", titleTop: 0.3, detailsTop: 0.75, logoAlign: "left" },
	banner: { align: "left", titleTop: 0.2, detailsTop: 0.48, logoAlign: "left" },
	minimal: { align: "left", titleTop: 0.62, detailsTop: 0.85, logoAlign: "left" },
};

/** Bottom margin the cover page content must stay above, in points */
const BOTTOM_LIMIT = 54;
const MIN_TITLE_SIZE = 14;

/**
 * Lays out the cover page. If the content would run past the bottom of the page (very long or
 * very large title), the title is made smaller step by step until everything fits.
 */
export function layoutCover(
	s: PdfSetupSettings,
	vars: { title: string; date: string },
	width: number,
	height: number,
	measure: Measure,
	logoSize: { w: number; h: number } | null
): CoverLayout {
	let titleSize =
		s.coverTitleSize === "custom"
			? Math.min(TITLE_SIZE_MAX, Math.max(TITLE_SIZE_MIN, s.coverTitleSizeCustom))
			: (TITLE_SIZES[s.coverTitleSize] ?? TITLE_SIZES.medium);
	let result = buildCover(s, vars, width, height, measure, logoSize, titleSize);
	while (result.bottom > height - BOTTOM_LIMIT && titleSize > MIN_TITLE_SIZE) {
		titleSize = Math.max(MIN_TITLE_SIZE, Math.floor(titleSize * 0.88));
		result = buildCover(s, vars, width, height, measure, logoSize, titleSize);
	}
	return result.layout;
}

function buildCover(
	s: PdfSetupSettings,
	vars: { title: string; date: string },
	width: number,
	height: number,
	measure: Measure,
	logoSize: { w: number; h: number } | null,
	titleSize: number
): { layout: CoverLayout; bottom: number } {
	const ctx = { page: 1, pages: 1, title: vars.title, date: vars.date };
	const fmt = (t: string) => formatTemplate(t, ctx).trim();
	const style = STYLES[s.coverStyle] ?? STYLES.classic;
	const accent = s.coverColor;
	const maxW = width - 2 * SIDE;
	const rects: CoverLayout["rects"] = [];
	const texts: CoverText[] = [];

	/** Adds a wrapped block and returns the position below it. */
	const block = (raw: string, top: number, size: number, bold: boolean, color: string, lineHeight: number): number => {
		let y = top;
		for (const para of raw.split(/\r?\n/)) {
			const lines = para.trim() ? wrap(para.trim(), size, bold, maxW, measure) : [""];
			for (const line of lines) {
				if (line) {
					const x = style.align === "center" ? (width - measure(line, size, bold)) / 2 : SIDE;
					texts.push({ text: line, x, baseline: y + size * ASCENT, size, bold, color });
				}
				y += size * lineHeight;
			}
		}
		return y;
	};

	// Bands and rules drawn behind the text
	let bannerHeight = height * 0.4;
	if (s.coverStyle === "modern") rects.push({ x: 0, y: 0, w: 18, h: height, color: accent });
	const banner = s.coverStyle === "banner" ? { x: 0, y: 0, w: width, h: bannerHeight, color: accent } : null;
	if (banner) rects.push(banner);

	// Text on the banner must stay readable whatever the accent color
	const onBanner = s.coverStyle === "banner";
	const titleColor = onBanner ? contrastText(accent) : accent;
	const subtitleColor = onBanner ? contrastText(accent, true) : MUTED;

	// Logo
	let logo: CoverBox | null = null;
	if (logoSize && logoSize.w > 0 && logoSize.h > 0) {
		const k = Math.min(LOGO_MAX_W / logoSize.w, LOGO_MAX_H / logoSize.h, 1);
		const w = logoSize.w * k;
		const h = logoSize.h * k;
		const align = s.coverLogoAlign === "auto" ? style.logoAlign : s.coverLogoAlign;
		const x = align === "left" ? SIDE : align === "right" ? width - SIDE - w : (width - w) / 2;
		logo = { x, y: onBanner ? 48 : 72, w, h };
	}

	// Title, subtitle and accent rule; never under the logo, even on a short (landscape) page
	let y = Math.max(height * style.titleTop, logo ? logo.y + logo.h + GAP : 0);
	if (s.coverStyle === "minimal") rects.push({ x: SIDE, y: y - 24, w: maxW, h: 0.75, color: accent });
	const title = fmt(s.coverTitle);
	if (title) y = block(title, y, titleSize, true, titleColor, 1.15);
	const subtitle = fmt(s.coverSubtitle);
	if (subtitle) y = block(subtitle, y + 8, Math.max(12, Math.round(titleSize * 0.55)), false, subtitleColor, 1.3);
	if ((title || subtitle) && (s.coverStyle === "classic" || s.coverStyle === "modern")) {
		const w = s.coverStyle === "classic" ? 90 : 60;
		rects.push({ x: style.align === "center" ? (width - w) / 2 : SIDE, y: y + 12, w, h: s.coverStyle === "classic" ? 2 : 3, color: accent });
		y += 14;
	}

	// A long or large title makes the banner taller instead of running out of it
	if (banner && y + GAP > banner.h) {
		banner.h = y + GAP;
		bannerHeight = banner.h;
	}

	// Author and date: at their usual place, or below a long title, never over it
	y = Math.max(height * style.detailsTop, onBanner ? bannerHeight + GAP : y + GAP);
	const author = fmt(s.coverAuthor);
	if (author) y = block(author, y, 13, true, DARK, 1.4);
	const date = fmt(s.coverDate);
	if (date) y = block(date, y + 2, 11, false, MUTED, 1.4);

	return { layout: { rects, texts, logo }, bottom: y };
}

function wrap(text: string, size: number, bold: boolean, maxW: number, measure: Measure): string[] {
	const lines: string[] = [];
	let current = "";
	for (const word of text.split(/\s+/)) {
		const candidate = current ? `${current} ${word}` : word;
		if (current && measure(candidate, size, bold) > maxW) {
			lines.push(current);
			current = word;
		} else {
			current = candidate;
		}
	}
	if (current) lines.push(current);
	return lines;
}

/** White or near-black text, whichever reads better on the given background. */
export function contrastText(background: string, muted = false): string {
	const light = isDark(background);
	if (muted) return light ? "#e6e6e6" : "#333333";
	return light ? "#ffffff" : "#111111";
}

function isDark(hex: string): boolean {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	const n = m?.[1] ? parseInt(m[1], 16) : 0;
	const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
		const v = c / 255;
		return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0) < 0.4;
}
