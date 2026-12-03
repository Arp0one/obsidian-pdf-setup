import { COVER_LOGO_MAX, COVER_LOGO_MIN, TITLE_SIZE_MAX, TITLE_SIZE_MIN } from "../settings/model";
import type { CoverStyle, PdfSetupSettings } from "../settings/model";
import { NoteProps, formatTemplate } from "./headerFooter";

/** Values for the {placeholders} of the cover page */
export interface CoverVars {
	title: string;
	date: string;
	props?: NoteProps;
}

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
	/** Filled shapes (bands, rules, background), drawn first; color2 = gradient end */
	rects: (CoverBox & { color: string; color2?: string })[];
	texts: CoverText[];
	logo: CoverBox | null;
	/** Second logo, if any */
	logo2: CoverBox | null;
}

/** Natural size of a logo image, in its own units */
export type LogoSize = { w: number; h: number };

/** Width of a text, in points, for a given size */
export type Measure = (text: string, size: number, bold: boolean) => number;

const SIDE = 72;
const ASCENT = 0.72; // cap height of Helvetica, to place the first baseline
/** A logo is at most this many times wider than its height setting */
const LOGO_WIDTH_RATIO = 2;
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
	bold: { align: "left", titleTop: 0.4, detailsTop: 0.8, logoAlign: "left" },
};

/** The Bold style shows its title larger (preset sizes only, not a custom size) */
const BOLD_TITLE_SCALE = 1.5;

/** Bottom margin the cover page content must stay above, in points */
const BOTTOM_LIMIT = 54;
const MIN_TITLE_SIZE = 14;

/**
 * Lays out the cover page. If the content would run past the bottom of the page (very long or
 * very large title), the title is made smaller step by step until everything fits.
 */
export function layoutCover(
	s: PdfSetupSettings,
	vars: CoverVars,
	width: number,
	height: number,
	measure: Measure,
	logoSize: LogoSize | null,
	logo2Size: LogoSize | null = null
): CoverLayout {
	let titleSize =
		s.coverTitleSize === "custom"
			? Math.min(TITLE_SIZE_MAX, Math.max(TITLE_SIZE_MIN, s.coverTitleSizeCustom))
			: (TITLE_SIZES[s.coverTitleSize] ?? TITLE_SIZES.medium) * (s.coverStyle === "bold" ? BOLD_TITLE_SCALE : 1);
	let result = buildCover(s, vars, width, height, measure, logoSize, logo2Size, titleSize);
	while (result.bottom > height - BOTTOM_LIMIT && titleSize > MIN_TITLE_SIZE) {
		titleSize = Math.max(MIN_TITLE_SIZE, Math.floor(titleSize * 0.88));
		result = buildCover(s, vars, width, height, measure, logoSize, logo2Size, titleSize);
	}
	return result.layout;
}

function buildCover(
	s: PdfSetupSettings,
	vars: CoverVars,
	width: number,
	height: number,
	measure: Measure,
	logoSize: LogoSize | null,
	logo2Size: LogoSize | null,
	titleSize: number
): { layout: CoverLayout; bottom: number } {
	const ctx = { page: 1, pages: 1, title: vars.title, date: vars.date, props: vars.props };
	const fmt = (t: string) => formatTemplate(t, ctx).trim();
	const style = STYLES[s.coverStyle] ?? STYLES.classic;
	const accent = s.coverColor;
	// Gradient end of the filled shapes (bands, banner, background), if any
	const accent2 = s.coverGradient && /^#[0-9a-f]{6}$/i.test(s.coverColor2) ? s.coverColor2 : undefined;
	// Text on a gradient is checked against its middle color
	const fill = accent2 ? mix(accent, accent2) : accent;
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

	// Bands, background and rules drawn behind the text
	let bannerHeight = height * 0.4;
	const bold = s.coverStyle === "bold";
	if (bold) rects.push({ x: 0, y: 0, w: width, h: height, color: accent, color2: accent2 });
	if (s.coverStyle === "modern") rects.push({ x: 0, y: 0, w: 18, h: height, color: accent, color2: accent2 });
	const banner = s.coverStyle === "banner" ? { x: 0, y: 0, w: width, h: bannerHeight, color: accent, color2: accent2 } : null;
	if (banner) rects.push(banner);

	// Text on the banner or the colored page must stay readable whatever the color
	const onBanner = s.coverStyle === "banner" || bold;
	const titleColor = onBanner ? contrastText(fill) : accent;
	const subtitleColor = onBanner ? contrastText(fill, true) : MUTED;
	const authorColor = bold ? contrastText(fill) : DARK;
	const dateColor = bold ? contrastText(fill, true) : MUTED;

	// Logos: their height setting, their width following the image (at most twice as wide),
	// never larger than the page. "Free position" places a logo anywhere, outside the text
	// flow; the others sit at the top, and the title starts below them.
	const inFlowTop = onBanner && !bold ? 48 : 72;
	const place = (natural: LogoSize | null, sizeSetting: number, align: string, px: number, py: number): { box: CoverBox; inFlow: boolean } | null => {
		if (!natural || natural.w <= 0 || natural.h <= 0) return null;
		const size = Math.min(COVER_LOGO_MAX, Math.max(COVER_LOGO_MIN, sizeSetting || 90));
		const k = Math.min(size / natural.h, (size * LOGO_WIDTH_RATIO) / natural.w, (width - 48) / natural.w, (height - 48) / natural.h);
		const w = natural.w * k;
		const h = natural.h * k;
		if (align === "custom") {
			const pct = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 50)) / 100;
			return { box: { x: pct(px) * (width - w), y: pct(py) * (height - h), w, h }, inFlow: false };
		}
		const x = align === "left" ? SIDE : align === "right" ? width - SIDE - w : (width - w) / 2;
		return { box: { x, y: inFlowTop, w, h }, inFlow: true };
	};
	// "Automatic" first logo: the style's place, or the side opposite the second logo when
	// both are at the top (our logo on the left, the partner's on the right)
	const secondAtTop = !!logo2Size && s.coverLogo2Align !== "custom";
	const firstAlign =
		s.coverLogoAlign !== "auto" ? s.coverLogoAlign : secondAtTop ? (s.coverLogo2Align === "left" ? "right" : "left") : style.logoAlign;
	const first = place(logoSize, s.coverLogoSize, firstAlign, s.coverLogoX, s.coverLogoY);
	const second = place(logo2Size, s.coverLogo2Size, s.coverLogo2Align, s.coverLogo2X, s.coverLogo2Y);
	// Two logos at the top that would overlap: the second goes just below the first
	if (first?.inFlow && second?.inFlow && second.box.x < first.box.x + first.box.w && first.box.x < second.box.x + second.box.w) {
		second.box.y = first.box.y + first.box.h + 12;
	}
	const logo = first?.box ?? null;
	const logo2 = second?.box ?? null;
	const flowBottom = Math.max(0, ...[first, second].filter((l) => l?.inFlow).map((l) => (l ? l.box.y + l.box.h + GAP : 0)));

	// Title, subtitle and accent rule; never under the logo, even on a short (landscape) page
	let y = Math.max(height * style.titleTop, flowBottom);
	if (s.coverStyle === "minimal") rects.push({ x: SIDE, y: y - 24, w: maxW, h: 0.75, color: accent });
	const title = fmt(s.coverTitle);
	if (title) y = block(title, y, titleSize, true, titleColor, 1.15);
	const subtitle = fmt(s.coverSubtitle);
	if (subtitle) y = block(subtitle, y + 8, Math.max(12, Math.round(titleSize * 0.55)), false, subtitleColor, 1.3);
	if ((title || subtitle) && (s.coverStyle === "classic" || s.coverStyle === "modern" || bold)) {
		const w = s.coverStyle === "classic" ? 90 : bold ? 80 : 60;
		const h = s.coverStyle === "classic" ? 2 : bold ? 4 : 3;
		rects.push({ x: style.align === "center" ? (width - w) / 2 : SIDE, y: y + 12, w, h, color: bold ? contrastText(fill) : accent });
		y += 14;
	}

	// A long or large title makes the banner taller instead of running out of it
	if (banner && y + GAP > banner.h) {
		banner.h = y + GAP;
		bannerHeight = banner.h;
	}

	// Author and date: at their usual place, or below a long title, never over it
	y = Math.max(height * style.detailsTop, s.coverStyle === "banner" ? bannerHeight + GAP : y + GAP);
	const author = fmt(s.coverAuthor);
	if (author) y = block(author, y, 13, true, authorColor, 1.4);
	const date = fmt(s.coverDate);
	if (date) y = block(date, y + 2, 11, false, dateColor, 1.4);

	return { layout: { rects, texts, logo, logo2 }, bottom: y };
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

/** Color halfway between two hex colors. */
export function mix(a: string, b: string): string {
	const rgb = (hex: string) => {
		const n = parseInt(hex.replace("#", ""), 16) || 0;
		return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	};
	const [x, y] = [rgb(a), rgb(b)];
	return `#${x.map((c, i) => Math.round((c + (y[i] ?? c)) / 2).toString(16).padStart(2, "0")).join("")}`;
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
