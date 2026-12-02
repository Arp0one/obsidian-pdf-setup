import type { PdfSetupSettings } from "../settings/model";
import { CUSTOM_MAX_MM, CUSTOM_MIN_MM, MARGIN_PRESET_MM, PAGE_SIZES } from "../settings/model";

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
	const room = (s.marginVertical + s.fontSize + 8) / 72;
	const round = (n: number) => Math.round(n * 1000) / 1000;
	const scale = Math.min(2, Math.max(0.1, s.scalePercent / 100));
	// Obsidian pads the printed note by --file-margins (32 px = 24 pt at 100 %) on each side.
	// It is taken off the left and right page margins so the text starts exactly at the chosen
	// margin, in line with the header and footer.
	const padding = (OBSIDIAN_PRINT_PADDING_PT * scale) / 72;
	return {
		includeName: s.includeName,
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
