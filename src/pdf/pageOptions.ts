import type { PdfSetupSettings } from "../settings/model";
import { CUSTOM_MAX_MM, CUSTOM_MIN_MM, MARGIN_PRESET_MM, PAGE_SIZES, ZONE_IMAGE_MAX } from "../settings/model";

/** Options passed to Obsidian's PDF engine (Electron `printToPDF`). */
export interface PageOptions {
	includeName: boolean;
	/** Named size, or custom size in inches */
	pageSize: string | { width: number; height: number };
	landscape: boolean;
	/** inches */
	margins: { top: number; bottom: number; left: number; right: number };
	scale: number;
}

/** Horizontal padding Obsidian adds around a printed note (`.print { --file-margins: 32px }`), in points. */
const OBSIDIAN_PRINT_PADDING_PT = 24;

/** Space kept between the header / footer line and the note, in points */
const LINE_GAP = 8;

/**
 * Tallest logo the header ("header") or footer ("footer") can hold, in points: the space
 * between the page edge distance and the note, given the page margin. A logo can never be
 * taller than its margin allows, so it never pushes or overlaps the note.
 */
export function maxLogoHeight(s: PdfSetupSettings, part: "header" | "footer"): number {
	const mm = marginsMm(s);
	const marginPt = ((part === "header" ? mm.top : mm.bottom) * 72) / 25.4;
	const free = Math.max(marginPt, s.marginVertical + s.fontSize + LINE_GAP) - s.marginVertical - LINE_GAP;
	return Math.max(0, Math.min(ZONE_IMAGE_MAX, Math.floor(free)));
}

/** A custom paper side always within the allowed range, whatever was stored. */
const sizeMm = (v: number) => (Number.isFinite(v) ? Math.min(CUSTOM_MAX_MM, Math.max(CUSTOM_MIN_MM, v)) : 210);

/** Page margins in millimetres: the preset, or the four custom values. */
export function marginsMm(s: PdfSetupSettings) {
	if (s.marginPreset === "custom") {
		return { top: s.customMarginTop, bottom: s.customMarginBottom, left: s.customMarginLeft, right: s.customMarginRight };
	}
	const m = MARGIN_PRESET_MM[s.marginPreset] ?? MARGIN_PRESET_MM.normal;
	return { top: m, bottom: m, left: m, right: m };
}

/**
 * The top and bottom margins always leave room for the header and footer, so they never
 * overlap the note. The room is reserved even when a zone is empty (as word processors do):
 * editing the header then never requires laying out the note again.
 */
export function pageOptions(s: PdfSetupSettings): PageOptions {
	const mm = marginsMm(s);
	const inch = (v: number) => v / 25.4;
	// Room for the header / footer text. Logos never need more: their height is limited to the
	// space the margin leaves (see maxLogoHeight), so a logo never changes the page margins.
	const room = (s.marginVertical + s.fontSize + LINE_GAP) / 72;
	const round = (n: number) => Math.round(n * 1000) / 1000;
	// Content at its normal size; the note name is not added (the cover page can show it)
	const scale = 1;
	// Obsidian pads the printed note by --file-margins (32 px = 24 pt at 100 %) on each side.
	// It is taken off the left and right page margins so the text starts exactly at the chosen
	// margin, in line with the header and footer.
	const padding = (OBSIDIAN_PRINT_PADDING_PT * scale) / 72;
	return {
		includeName: false,
		pageSize:
			s.pageSize === "Custom"
				? { width: round(sizeMm(s.customWidth) / 25.4), height: round(sizeMm(s.customHeight) / 25.4) }
				: PAGE_SIZES.includes(s.pageSize)
					? s.pageSize
					: "A4",
		landscape: s.landscape,
		margins: {
			top: round(Math.max(inch(mm.top), room)),
			bottom: round(Math.max(inch(mm.bottom), room)),
			left: round(Math.max(0, inch(mm.left) - padding)),
			right: round(Math.max(0, inch(mm.right) - padding)),
		},
		scale,
	};
}
