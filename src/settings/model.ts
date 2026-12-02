export type MarginPreset = "small" | "normal" | "big" | "custom";
export type Align = "left" | "center" | "right";
export type CoverStyle = "classic" | "modern" | "banner" | "minimal";
export type CoverTitleSize = "small" | "medium" | "large" | "custom";
export type CoverLogoAlign = "auto" | Align;

/** One piece of text of the header or footer, at one position. */
export interface Zone {
	align: Align;
	text: string;
}

export interface PdfSetupSettings {
	/** Header: up to three texts, one per position (left, center, right) */
	header: Zone[];
	/** Footer: up to three texts, one per position */
	footer: Zone[];
	/** Nothing on the first content page */
	skipFirstPage: boolean;
	/** Font size, in PDF points */
	fontSize: number;
	color: string;
	/** Distance from the top / bottom edge, in PDF points */
	marginVertical: number;
	/** Distance from the left / right edge, in PDF points */
	marginHorizontal: number;
	dateFormat: string;

	// Cover page (note export only)
	coverEnabled: boolean;
	coverTitle: string;
	coverSubtitle: string;
	coverAuthor: string;
	coverDate: string;
	/** Vault path of a PNG or JPEG image */
	coverLogo: string;
	coverLogoAlign: CoverLogoAlign;
	coverStyle: CoverStyle;
	/** Accent color: title, rule, side band or banner */
	coverColor: string;
	coverTitleSize: CoverTitleSize;
	/** Title size in points, when coverTitleSize is "custom" */
	coverTitleSizeCustom: number;
	/** The cover page is page 1 and content starts at 2 */
	coverCounts: boolean;

	// Note export
	/** "Export to PDF" opens this plugin's dialog instead of Obsidian's */
	replaceExportDialog: boolean;
	/** A4, A5, A3, Letter, Legal, or Custom (then customWidth × customHeight) */
	pageSize: string;
	/** Custom paper size, in millimetres */
	customWidth: number;
	customHeight: number;
	landscape: boolean;
	marginPreset: MarginPreset;
	/** Custom page margins, in millimetres */
	customMarginTop: number;
	customMarginBottom: number;
	customMarginLeft: number;
	customMarginRight: number;
	scalePercent: number;
	includeName: boolean;
	openAfterExport: boolean;
	/** Last folder used to save an export (outside the vault) */
	lastExportDir: string;

	// PDF viewer
	/** Open .pdf files with this plugin's viewer */
	replaceDefaultViewer: boolean;
	/** Show header and footer in the viewer */
	showInViewer: boolean;
	/** 0 = fit width, otherwise zoom factor (1 = 100 %) */
	defaultZoom: number;

	/** Per-file settings, keyed by vault path */
	fileOverrides: Record<string, FileOverride>;
}

/** Fields a single file can override; page layout and header text style stay global. */
export const OVERRIDE_KEYS = [
	"header",
	"footer",
	"skipFirstPage",
	"coverEnabled",
	"coverTitle",
	"coverSubtitle",
	"coverAuthor",
	"coverDate",
	"coverLogo",
	"coverLogoAlign",
	"coverStyle",
	"coverColor",
	"coverTitleSize",
	"coverTitleSizeCustom",
] as const;
export type OverrideKey = (typeof OVERRIDE_KEYS)[number];
export type FileOverride = Partial<Pick<PdfSetupSettings, OverrideKey>>;

export const PAGE_SIZES = ["A4", "A5", "A3", "Letter", "Legal", "Custom"];
export const ALIGNS: Align[] = ["left", "center", "right"];
/** Limits of a custom paper size, in millimetres */
export const CUSTOM_MIN_MM = 50;
export const CUSTOM_MAX_MM = 1000;
export const MARGIN_PRESETS: MarginPreset[] = ["small", "normal", "big", "custom"];
/** Page margins of the presets, in millimetres */
export const MARGIN_PRESET_MM: Record<Exclude<MarginPreset, "custom">, number> = { small: 12.7, normal: 25.4, big: 38.1 };
export const MARGIN_MAX_MM = 100;
export const CUSTOM_MARGIN_KEYS = ["customMarginTop", "customMarginBottom", "customMarginLeft", "customMarginRight"] as const;
export const ZOOM_LEVELS = [0, 0.5, 0.75, 1, 1.25, 1.5, 2];
export const COVER_STYLES: CoverStyle[] = ["classic", "modern", "banner", "minimal"];
export const COVER_TITLE_SIZES: CoverTitleSize[] = ["small", "medium", "large", "custom"];
/** Limits of a custom cover title size, in points */
export const TITLE_SIZE_MIN = 10;
export const TITLE_SIZE_MAX = 96;
export const COVER_LOGO_ALIGNS: CoverLogoAlign[] = ["auto", "left", "center", "right"];

/** Settings limited to a fixed list of values. */
const CHOICES: Partial<Record<keyof PdfSetupSettings, readonly string[]>> = {
	coverStyle: COVER_STYLES,
	coverTitleSize: COVER_TITLE_SIZES,
	coverLogoAlign: COVER_LOGO_ALIGNS,
};

/**
 * Defaults follow a word processor's "Normal" layout: 2.54 cm (1 in) page margins,
 * header and footer 1.27 cm (0.5 in) from the edge, aligned with the side margins.
 */
export const DEFAULT_SETTINGS: PdfSetupSettings = {
	header: [
		{ align: "left", text: "{title}" },
		{ align: "right", text: "{date}" },
	],
	footer: [{ align: "center", text: "{page} / {pages}" }],
	skipFirstPage: false,
	fontSize: 9,
	color: "#444444",
	marginVertical: 36,
	marginHorizontal: 72,
	dateFormat: "L",

	coverEnabled: false,
	coverTitle: "{title}",
	coverSubtitle: "",
	coverAuthor: "",
	coverDate: "{date}",
	coverLogo: "",
	coverLogoAlign: "auto",
	coverStyle: "classic",
	coverColor: "#1f3864",
	coverTitleSize: "medium",
	coverTitleSizeCustom: 28,
	coverCounts: true,

	replaceExportDialog: false,
	pageSize: "A4",
	customWidth: 210,
	customHeight: 297,
	landscape: false,
	marginPreset: "normal",
	customMarginTop: 25.4,
	customMarginBottom: 25.4,
	customMarginLeft: 25.4,
	customMarginRight: 25.4,
	scalePercent: 100,
	includeName: false,
	openAfterExport: true,
	lastExportDir: "",

	replaceDefaultViewer: false,
	showInViewer: true,
	defaultZoom: 0,

	fileOverrides: {},
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Allowed range of every numeric setting: [min, max]. */
const NUMBER_LIMITS: Partial<Record<keyof PdfSetupSettings, [number, number]>> = {
	fontSize: [4, 72],
	marginVertical: [0, 300],
	marginHorizontal: [0, 300],
	scalePercent: [10, 200],
	coverTitleSizeCustom: [TITLE_SIZE_MIN, TITLE_SIZE_MAX],
	customWidth: [CUSTOM_MIN_MM, CUSTOM_MAX_MM],
	customHeight: [CUSTOM_MIN_MM, CUSTOM_MAX_MM],
	customMarginTop: [0, MARGIN_MAX_MM],
	customMarginBottom: [0, MARGIN_MAX_MM],
	customMarginLeft: [0, MARGIN_MAX_MM],
	customMarginRight: [0, MARGIN_MAX_MM],
};

/**
 * Checks one setting before it is saved: numbers are brought within their range, and values of
 * the wrong type are rejected (undefined is returned, the setting is then left unchanged).
 */
export function sanitizeSetting(key: string, value: unknown): unknown {
	const limits = NUMBER_LIMITS[key as keyof PdfSetupSettings];
	if (limits) {
		const n = typeof value === "number" ? value : Number(value);
		return Number.isFinite(n) ? Math.min(limits[1], Math.max(limits[0], n)) : undefined;
	}
	return value;
}
const COLOR_KEYS = ["coverColor"] as const;

/** Builds valid settings from stored data (missing, invalid or outdated values fall back to defaults). */
export function normalizeSettings(raw: unknown): PdfSetupSettings {
	const data = migrate(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {});
	const s: PdfSetupSettings = { ...DEFAULT_SETTINGS, fileOverrides: {} };
	const out = s as unknown as Record<string, unknown>;

	for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof PdfSetupSettings)[]) {
		if (key === "fileOverrides" || key === "header" || key === "footer") continue;
		const value = data[key];
		if (value !== undefined && typeof value === typeof DEFAULT_SETTINGS[key]) out[key] = value;
	}
	s.header = cleanZones(data.header) ?? cloneZones(DEFAULT_SETTINGS.header);
	s.footer = cleanZones(data.footer) ?? cloneZones(DEFAULT_SETTINGS.footer);

	for (const key of Object.keys(NUMBER_LIMITS)) {
		out[key] = sanitizeSetting(key, out[key]) ?? DEFAULT_SETTINGS[key as keyof PdfSetupSettings];
	}
	if (!ZOOM_LEVELS.includes(s.defaultZoom)) s.defaultZoom = DEFAULT_SETTINGS.defaultZoom;
	if (!PAGE_SIZES.includes(s.pageSize)) s.pageSize = DEFAULT_SETTINGS.pageSize;
	if (!MARGIN_PRESETS.includes(s.marginPreset)) s.marginPreset = DEFAULT_SETTINGS.marginPreset;
	if (!HEX_COLOR.test(s.color)) s.color = DEFAULT_SETTINGS.color;
	for (const key of COLOR_KEYS) if (!HEX_COLOR.test(s[key])) s[key] = DEFAULT_SETTINGS[key];
	for (const [key, allowed] of Object.entries(CHOICES)) {
		if (!allowed.includes(out[key] as string)) out[key] = DEFAULT_SETTINGS[key as keyof PdfSetupSettings];
	}
	if (!s.dateFormat.trim()) s.dateFormat = DEFAULT_SETTINGS.dateFormat;

	const overrides = data.fileOverrides;
	if (overrides && typeof overrides === "object") {
		for (const [path, value] of Object.entries(overrides as Record<string, unknown>)) {
			const clean = cleanOverride(value);
			if (clean) s.fileOverrides[path] = clean;
		}
	}
	return s;
}

/** Keeps only known override keys with valid values. */
export function cleanOverride(value: unknown): FileOverride | null {
	if (!value || typeof value !== "object") return null;
	const src = migrate(value as Record<string, unknown>);
	const clean: Record<string, unknown> = {};
	for (const key of OVERRIDE_KEYS) {
		if (key === "header" || key === "footer") {
			const zones = cleanZones(src[key]);
			if (zones) clean[key] = zones;
		} else if (src[key] !== undefined && typeof src[key] === typeof DEFAULT_SETTINGS[key]) {
			clean[key] = src[key];
		}
	}
	for (const [key, allowed] of Object.entries(CHOICES)) {
		if (clean[key] !== undefined && !allowed.includes(clean[key] as string)) delete clean[key];
	}
	for (const key of COLOR_KEYS) if (typeof clean[key] === "string" && !HEX_COLOR.test(clean[key])) delete clean[key];
	for (const key of Object.keys(NUMBER_LIMITS)) {
		if (clean[key] === undefined) continue;
		const value = sanitizeSetting(key, clean[key]);
		if (value === undefined) delete clean[key];
		else clean[key] = value;
	}
	return clean;
}

/** Valid zones: known positions, text as string, one zone per position, in left-center-right order. */
export function cleanZones(value: unknown): Zone[] | null {
	if (!Array.isArray(value)) return null;
	const byAlign = new Map<Align, Zone>();
	for (const item of value) {
		if (!item || typeof item !== "object") continue;
		const { align, text } = item as Record<string, unknown>;
		if (ALIGNS.includes(align as Align) && typeof text === "string" && !byAlign.has(align as Align)) {
			byAlign.set(align as Align, { align: align as Align, text });
		}
	}
	return ALIGNS.flatMap((a) => {
		const zone = byAlign.get(a);
		return zone ? [zone] : [];
	});
}

export function cloneZones(zones: Zone[]): Zone[] {
	return zones.map((z) => ({ ...z }));
}

/**
 * Converts settings saved by development versions:
 * - headerLeft / headerCenter / headerRight (three fixed zones),
 * - headerText + headerAlign (a single line),
 * and the same for the footer.
 */
function migrate(src: Record<string, unknown>): Record<string, unknown> {
	const data = { ...src };
	if (typeof data.enabled === "boolean" && data.showInViewer === undefined) data.showInViewer = data.enabled;
	// Old margin presets
	if (data.marginPreset === "narrow" || data.marginPreset === "obsidian") data.marginPreset = "small";
	if (data.marginPreset === "none") {
		data.marginPreset = "custom";
		for (const key of CUSTOM_MARGIN_KEYS) data[key] = 0;
	}
	for (const part of ["header", "footer"]) {
		if (data[part] !== undefined) continue;
		const fixed = ALIGNS.map((align) => ({ align, text: data[`${part}${align[0].toUpperCase()}${align.slice(1)}`] }));
		if (fixed.some((z) => typeof z.text === "string")) {
			data[part] = fixed.filter((z) => typeof z.text === "string" && z.text.trim() !== "");
			continue;
		}
		const text = data[`${part}Text`];
		const align = data[`${part}Align`];
		if (typeof text === "string") data[part] = text.trim() ? [{ align: ALIGNS.includes(align as Align) ? align : "center", text }] : [];
	}
	return data;
}
