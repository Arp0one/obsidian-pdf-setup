import { moment } from "obsidian";
import type { PdfSetupSettings, Zone } from "../settings/model";

export interface TemplateContext {
	page: number;
	pages: number;
	title: string;
	date: string;
	/** Note properties (frontmatter), by lower-case name, already turned into text */
	props?: NoteProps;
}

/** Note properties usable as {name} in the header, footer and cover page */
export type NoteProps = ReadonlyMap<string, string>;

/**
 * Turns a note's properties (frontmatter) into text, by lower-case name. Lists are joined with
 * commas, links show their text ([[Jordan Lee]] gives Jordan Lee), other values are skipped.
 */
export function noteProps(frontmatter: unknown): NoteProps {
	const props = new Map<string, string>();
	if (!frontmatter || typeof frontmatter !== "object") return props;
	for (const [key, value] of Object.entries(frontmatter as Record<string, unknown>)) {
		const text = propText(value);
		if (text !== null) props.set(key.toLowerCase(), text);
	}
	return props;
}

function propText(value: unknown): string | null {
	if (typeof value === "string") return stripLinks(value);
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	if (Array.isArray(value)) {
		const items = value.map(propText).filter((v): v is string => v !== null && v !== "");
		return items.join(", ");
	}
	return null;
}

/** [[Note]] gives Note, [[Note|Shown text]] gives Shown text. */
function stripLinks(text: string): string {
	return text.replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_m, target: string, alias?: string) => alias ?? target).trim();
}

/** Positions of a header or footer, with placeholders replaced in their text. */
export type Line = Zone[];

/**
 * Baseline position from the top of a `line-height: 1` text box (Helvetica / Arial).
 * Keeps the viewer overlay aligned with what is written into the PDF.
 */
export const BASELINE_RATIO = 0.846;

export function formatDate(s: PdfSetupSettings): string {
	return moment().format(s.dateFormat || "L");
}

/**
 * Replaces {page}, {pages}, {title} and {date}, then any note property by its name, for
 * example {author}. A name the note does not have gives an empty text, so a template made for
 * several notes never prints the braces.
 */
export function formatTemplate(template: string, ctx: TemplateContext): string {
	return (template ?? "").replace(/\{([^{}\n]{1,60})\}/g, (_match, name: string) => {
		const key = name.trim().toLowerCase();
		switch (key) {
			case "page":
				return String(ctx.page);
			case "pages":
				return String(ctx.pages);
			case "title":
				return ctx.title;
			case "date":
				return ctx.date;
			default:
				return ctx.props?.get(key) ?? "";
		}
	});
}

/**
 * File name made from a template such as "{title} - {date}": characters not allowed in file
 * names become "-", length is limited. Falls back to the note name.
 */
export function fileNameFrom(template: string, ctx: TemplateContext): string {
	const name = Array.from(formatTemplate(template, ctx))
		// Control characters (tabs, line breaks...) are not allowed either
		.map((c) => (c.charCodeAt(0) < 32 ? " " : c))
		.join("")
		.replace(/[\\/:*?"<>|]/g, "-")
		.replace(/\s+/g, " ")
		.replace(/^[\s.]+|[\s.]+$/g, "");
	return Array.from(name).slice(0, 150).join("").trim() || ctx.title || "export";
}

export function headerLine(s: PdfSetupSettings, ctx: TemplateContext): Line {
	return s.header.map((z) => ({ ...z, text: formatTemplate(z.text, ctx) }));
}

export function footerLine(s: PdfSetupSettings, ctx: TemplateContext): Line {
	return s.footer.map((z) => ({ ...z, text: formatTemplate(z.text, ctx) }));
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
