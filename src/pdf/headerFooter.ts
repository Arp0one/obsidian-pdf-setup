import { moment } from "obsidian";
import type { PdfSetupSettings, Zone } from "../settings/model";

export interface TemplateContext {
	page: number;
	pages: number;
	title: string;
	date: string;
}

/** Texts of a header or footer with placeholders replaced, one per position. */
export type Line = Zone[];

/**
 * Baseline position from the top of a `line-height: 1` text box (Helvetica / Arial).
 * Keeps the viewer overlay aligned with what is written into the PDF.
 */
export const BASELINE_RATIO = 0.846;

export function formatDate(s: PdfSetupSettings): string {
	return moment().format(s.dateFormat || "L");
}

/** Replaces {page}, {pages}, {title} and {date}. */
export function formatTemplate(template: string, ctx: TemplateContext): string {
	return (template ?? "").replace(/\{(page|pages|title|date)\}/gi, (_match, key: string) => {
		switch (key.toLowerCase()) {
			case "page":
				return String(ctx.page);
			case "pages":
				return String(ctx.pages);
			case "title":
				return ctx.title;
			default:
				return ctx.date;
		}
	});
}

export function headerLine(s: PdfSetupSettings, ctx: TemplateContext): Line {
	return s.header.map((z) => ({ align: z.align, text: formatTemplate(z.text, ctx) }));
}

export function footerLine(s: PdfSetupSettings, ctx: TemplateContext): Line {
	return s.footer.map((z) => ({ align: z.align, text: formatTemplate(z.text, ctx) }));
}

/** `index` starts at 0 and counts content pages only (the cover page excluded). */
export function appliesToPage(s: PdfSetupSettings, index: number): boolean {
	return !(s.skipFirstPage && index === 0);
}

/**
 * Number shown on content page `index` (0 = first page after the cover).
 * When the cover page counts, content starts at page 2, as in word processors.
 */
export function pageNumbering(s: PdfSetupSettings, index: number, contentPages: number, withCover: boolean) {
	const offset = withCover && s.coverEnabled && s.coverCounts ? 1 : 0;
	return { page: index + 1 + offset, pages: contentPages + offset };
}
