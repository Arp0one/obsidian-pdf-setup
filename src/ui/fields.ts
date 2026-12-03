import { App, ColorComponent, ExtraButtonComponent, Menu, Notice, Platform, Setting, SliderComponent, TextComponent, TFile, normalizePath } from "obsidian";
import { logError } from "../export/errors";
import { ALIGNS, Align, COVER_LOGO2_ALIGNS, COVER_LOGO_ALIGNS, COVER_STYLES, COVER_TITLE_SIZES, TITLE_SIZE_MAX, TITLE_SIZE_MIN, COVER_LOGO_MAX, COVER_LOGO_MIN, WATERMARK_OPACITY_MAX, WATERMARK_OPACITY_MIN, OverrideKey, ZONE_IMAGE_DEFAULT, ZONE_IMAGE_MAX, ZONE_IMAGE_MIN, Zone, cleanZones, parseHexColor } from "../settings/model";
import { ImageSuggestModal, importImageFromComputer, isLogoImage } from "./imagePicker";
import { noteProps } from "../pdf/headerFooter";
import { t } from "../i18n";

/** Fields edited both in the settings tab and in the per-note export dialog. */
export interface FieldDef {
	key: OverrideKey;
	name: () => string;
	desc?: () => string;
	type: "text" | "toggle" | "image" | "zones" | "dropdown" | "color" | "number" | "slider";
	placeholder?: string;
	/** For "number" fields */
	min?: number;
	max?: number;
	/** For "dropdown" fields: value -> label */
	options?: () => Record<string, string>;
	/** Shown only when this returns true (given the current values) */
	visibleWhen?: (get: (key: OverrideKey) => unknown) => boolean;
	/** For "text" fields: a button inserts {variables} (without page numbers on one-off texts) */
	variables?: "all" | "note";
}

const labels = <T extends string>(values: readonly T[], names: Record<T, string>) => Object.fromEntries(values.map((v) => [v, names[v]]));

export const HEADER_FOOTER_FIELDS: FieldDef[] = [
	{ key: "header", name: () => t.fields.header, type: "zones" },
	{ key: "footer", name: () => t.fields.footer, type: "zones" },
	{ key: "skipFirstPage", name: () => t.fields.skipFirstPage, type: "toggle" },
];

const hasFill = (get: (key: OverrideKey) => unknown) => ["modern", "banner", "bold"].includes(String(get("coverStyle")));
const hasLogo = (get: (key: OverrideKey) => unknown, key: OverrideKey = "coverLogo") => {
	const value = get(key);
	return typeof value === "string" && value.trim() !== "";
};

export const COVER_FIELDS: FieldDef[] = [
	{ key: "coverEnabled", name: () => t.fields.coverEnabled, type: "toggle" },
	{ key: "coverStyle", name: () => t.fields.coverStyle, type: "dropdown", options: () => labels(COVER_STYLES, t.coverStyles) },
	{ key: "coverColor", name: () => t.fields.coverColor, desc: () => t.fields.coverColorDesc, type: "color" },
	// Gradients only show on filled shapes: side band, banner, colored page
	{ key: "coverGradient", name: () => t.fields.coverGradient, desc: () => t.fields.coverGradientDesc, type: "toggle", visibleWhen: (get) => hasFill(get) },
	{ key: "coverColor2", name: () => t.fields.coverColor2, type: "color", visibleWhen: (get) => hasFill(get) && get("coverGradient") === true },
	{ key: "coverTitleSize", name: () => t.fields.coverTitleSize, type: "dropdown", options: () => labels(COVER_TITLE_SIZES, t.titleSizes) },
	{
		key: "coverTitleSizeCustom",
		name: () => t.fields.coverTitleSizeCustom,
		type: "number",
		min: TITLE_SIZE_MIN,
		max: TITLE_SIZE_MAX,
		visibleWhen: (get) => get("coverTitleSize") === "custom",
	},
	{ key: "coverTitle", name: () => t.fields.coverTitle, type: "text", placeholder: "{title}", variables: "note" },
	{ key: "coverSubtitle", name: () => t.fields.coverSubtitle, type: "text", variables: "note" },
	{ key: "coverAuthor", name: () => t.fields.coverAuthor, type: "text", placeholder: "{author}", variables: "note" },
	{ key: "coverDate", name: () => t.fields.coverDate, type: "text", placeholder: "{date}", variables: "note" },
	{ key: "coverLogo", name: () => t.fields.coverLogo, type: "image" },
	{ key: "coverLogoSize", name: () => t.fields.coverLogoSize, type: "slider", min: COVER_LOGO_MIN, max: COVER_LOGO_MAX, visibleWhen: (get) => hasLogo(get) },
	{ key: "coverLogoAlign", name: () => t.fields.coverLogoAlign, type: "dropdown", options: () => labels(COVER_LOGO_ALIGNS, t.logoAligns), visibleWhen: (get) => hasLogo(get) },
	{ key: "coverLogoX", name: () => t.fields.coverLogoX, type: "slider", min: 0, max: 100, visibleWhen: (get) => hasLogo(get) && get("coverLogoAlign") === "custom" },
	{ key: "coverLogoY", name: () => t.fields.coverLogoY, type: "slider", min: 0, max: 100, visibleWhen: (get) => hasLogo(get) && get("coverLogoAlign") === "custom" },
	{ key: "coverLogo2", name: () => t.fields.coverLogo2, type: "image" },
	{ key: "coverLogo2Size", name: () => t.fields.coverLogo2Size, type: "slider", min: COVER_LOGO_MIN, max: COVER_LOGO_MAX, visibleWhen: (get) => hasLogo(get, "coverLogo2") },
	{ key: "coverLogo2Align", name: () => t.fields.coverLogo2Align, type: "dropdown", options: () => labels(COVER_LOGO2_ALIGNS, t.logoAligns), visibleWhen: (get) => hasLogo(get, "coverLogo2") },
	{ key: "coverLogo2X", name: () => t.fields.coverLogo2X, type: "slider", min: 0, max: 100, visibleWhen: (get) => hasLogo(get, "coverLogo2") && get("coverLogo2Align") === "custom" },
	{ key: "coverLogo2Y", name: () => t.fields.coverLogo2Y, type: "slider", min: 0, max: 100, visibleWhen: (get) => hasLogo(get, "coverLogo2") && get("coverLogo2Align") === "custom" },
	{ key: "coverCounts", name: () => t.fields.coverCounts, desc: () => t.fields.coverCountsDesc, type: "toggle" },
];

export const WATERMARK_FIELDS: FieldDef[] = [
	{ key: "watermarkText", name: () => t.fields.watermarkText, desc: () => t.fields.watermarkTextDesc, type: "text", placeholder: "DRAFT", variables: "note" },
	{ key: "watermarkOpacity", name: () => t.fields.watermarkOpacity, type: "slider", min: WATERMARK_OPACITY_MIN, max: WATERMARK_OPACITY_MAX },
	{ key: "watermarkColor", name: () => t.fields.watermarkColor, type: "color" },
];

export interface FieldContext {
	app: App;
	/** Note the image belongs to: imported images go to its attachment folder */
	sourcePath?: string;
	/** Tallest logo the header or footer can hold with the current margins, in points */
	logoMax?: (part: "header" | "footer") => number;
	/** Registers a function to call when the margins change (to refresh the logo limits) */
	onMarginsChange?: (refresh: () => void) => void;
}

/** Field values are read and written through this, by key. */
export interface FieldAccess {
	get: (key: OverrideKey) => unknown;
	set: (key: OverrideKey, value: string | boolean | number | Zone[]) => void;
}

/** Adds the field's controls to an existing Setting row. */
export function addFieldControl(setting: Setting, def: FieldDef, access: FieldAccess, ctx: FieldContext): void {
	const get = () => access.get(def.key);
	const set = (value: string | boolean | number | Zone[]) => access.set(def.key, value);
	switch (def.type) {
		case "zones":
			addZonesControl(setting, () => cleanZones(get()) ?? [], (zones) => set(zones), ctx, def.key === "footer" ? "footer" : "header");
			break;
		case "toggle":
			setting.addToggle((c) => c.setValue(!!get()).onChange((v) => set(v)));
			break;
		case "dropdown":
			setting.addDropdown((d) => d.addOptions(def.options?.() ?? {}).setValue(asString(get())).onChange((v) => set(v)));
			break;
		case "color":
			addColorControl(setting, asString(get()), (v) => set(v));
			break;
		case "slider":
			setting.addSlider((c) => {
				const value = get();
				c.setLimits(def.min ?? 0, def.max ?? 100, 1).setValue(typeof value === "number" ? value : (def.min ?? 0));
				sliderInput(c, setting.controlEl, def.min ?? 0, def.max ?? 100, (v) => set(v));
			});
			break;
		case "number":
			setting.addText((c) => {
				c.inputEl.type = "number";
				if (def.min !== undefined) c.inputEl.min = String(def.min);
				if (def.max !== undefined) c.inputEl.max = String(def.max);
				c.inputEl.addClass("pdfs-number");
				const value = get();
				c.setValue(typeof value === "number" ? String(value) : "").onChange((v) => {
					const n = Number(v);
					if (v.trim() === "" || !Number.isFinite(n) || (def.min !== undefined && n < def.min) || (def.max !== undefined && n > def.max)) return;
					set(n);
				});
			});
			break;
		case "image":
			addImageControl(setting, ctx, () => asString(get()), (v) => set(v));
			break;
		default:
			setting.addText((c) => {
				c.setValue(asString(get())).onChange((v) => set(v));
				if (def.placeholder) c.setPlaceholder(def.placeholder);
				const kind = def.variables;
				if (kind) setting.addExtraButton((b) => variableButton(b, c.inputEl, (v) => set(v), ctx, kind));
			});
	}
}

/** Creates a Setting row for a field. */
export function renderField(container: HTMLElement, def: FieldDef, access: FieldAccess, ctx: FieldContext): Setting {
	const setting = new Setting(container).setName(def.name());
	if (def.desc) setting.setDesc(def.desc());
	addFieldControl(setting, def, access, ctx);
	return setting;
}

function asString(v: unknown): string {
	return typeof v === "string" ? v : "";
}

/**
 * Header or footer editor: always three rows, Left, Center and Right, each with its text and a
 * logo button. An empty row prints nothing. When a position has a logo, a second row shows its
 * thumbnail, its height (slider) and a button to remove it.
 */
function addZonesControl(
	setting: Setting,
	get: () => Zone[],
	setRaw: (zones: Zone[]) => void,
	ctx: FieldContext,
	part: "header" | "footer"
) {
	const logoMax = () => ctx.logoMax?.(part) ?? ZONE_IMAGE_MAX;
	// Stored in left, center, right order, without empty positions
	const set = (zones: Zone[]) => setRaw(cleanZones(zones) ?? []);
	setting.settingEl.addClass("pdfs-zones-setting");
	const list = setting.controlEl.createDiv({ cls: "pdfs-zones" });
	// Hint of the usual content, on one row only
	const hint: Record<"header" | "footer", Partial<Record<Align, string>>> = {
		header: { left: "{title}" },
		footer: { right: "{page} / {pages}" },
	};

	const render = () => {
		list.empty();
		for (const align of ALIGNS) {
			const zone = get().find((z) => z.align === align) ?? { align, text: "" };
			const update = (change: Partial<Zone>) => {
				const others = get().filter((z) => z.align !== align);
				const current = get().find((z) => z.align === align) ?? { align, text: "" };
				set([...others, { ...current, ...change }]);
			};
			const row = list.createDiv({ cls: "pdfs-zone" });
			row.createSpan({ cls: "pdfs-zone-label", text: t.align[align] });
			const text = new TextComponent(row)
				.setPlaceholder(hint[part][align] ?? "")
				.setValue(zone.text)
				.onChange((value) => update({ text: value }));
			variableButton(new ExtraButtonComponent(row), text.inputEl, (value) => update({ text: value }), ctx, "all");
			new ExtraButtonComponent(row)
				.setIcon("image-plus")
				.setTooltip(zone.image ? t.zones.changeLogo : t.zones.addLogo)
				.onClick(() => {
					const max = logoMax();
					if (max < ZONE_IMAGE_MIN) {
						new Notice(t.zones.logoNoRoom);
						return;
					}
					const choose = (path: string) => {
						// Default height, unless the margins leave less room
						update({ image: path, imageHeight: Math.min(zone.imageHeight ?? ZONE_IMAGE_DEFAULT, max) });
						render();
					};
					const menu = new Menu();
					menu.addItem((item) =>
						item
							.setTitle(t.image.chooseTooltip)
							.setIcon("folder-open")
							.onClick(() => new ImageSuggestModal(ctx.app, (f) => choose(f.path)).open())
					);
					if (Platform.isDesktopApp) {
						menu.addItem((item) =>
							item
								.setTitle(t.image.importTooltip)
								.setIcon("upload")
								.onClick(async () => {
									try {
										const f = await importImageFromComputer(ctx.app, ctx.sourcePath);
										if (f) choose(f.path);
									} catch (e) {
										logError(e);
										new Notice(t.image.importFailed(errorMessage(e)));
									}
								})
						);
					}
					const rect = row.getBoundingClientRect();
					menu.showAtPosition({ x: rect.right - 120, y: rect.bottom });
				});
			if (zone.image) addZoneImageRow(list, ctx, zone, update, render, logoMax);
		}
	};
	render();
}

/**
 * "{ }" button: a menu of the variables (page number, title, date, the note's properties)
 * inserts the chosen one at the cursor. Saves typing them, and shows what exists.
 */
function variableButton(button: ExtraButtonComponent, input: HTMLInputElement, onInsert: (value: string) => void, ctx: FieldContext, kind: "all" | "note") {
	button
		.setIcon("braces")
		.setTooltip(t.variables.insert)
		.onClick(() => {
			const insert = (name: string) => {
				const token = `{${name}}`;
				const start = input.selectionStart ?? input.value.length;
				const end = input.selectionEnd ?? start;
				input.value = input.value.slice(0, start) + token + input.value.slice(end);
				input.focus();
				input.setSelectionRange(start + token.length, start + token.length);
				onInsert(input.value);
			};
			const menu = new Menu();
			const builtIn: [string, string][] = [
				["page", t.variables.page],
				["pages", t.variables.pages],
				["title", t.variables.title],
				["date", t.variables.date],
			];
			for (const [name, label] of builtIn) {
				if (kind === "note" && (name === "page" || name === "pages")) continue;
				menu.addItem((item) => item.setTitle(`${label}  {${name}}`).onClick(() => insert(name)));
			}
			// Properties of the note being exported
			const frontmatter = ctx.sourcePath ? ctx.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter : undefined;
			const props = [...noteProps(frontmatter).keys()].filter((k) => !["page", "pages", "title", "date"].includes(k));
			if (props.length) {
				menu.addSeparator();
				menu.addItem((item) => item.setTitle(t.variables.properties).setIsLabel(true));
				for (const name of props) menu.addItem((item) => item.setTitle(`{${name}}`).onClick(() => insert(name)));
			}
			const rect = button.extraSettingsEl.getBoundingClientRect();
			menu.showAtPosition({ x: rect.left, y: rect.bottom });
		});
}

/**
 * Color picker plus a box for the color code (#1f3864), kept in step: picking a color writes
 * its code, typing a valid code moves the picker. The preview follows while picking.
 */
function addColorControl(setting: Setting, value: string, set: (value: string) => void) {
	let code: TextComponent | null = null;
	let picker: ColorComponent | null = null;
	setting.addText((c) => {
		code = c;
		c.inputEl.addClass("pdfs-color-code");
		c.inputEl.maxLength = 7;
		c.setPlaceholder("#1f3864").setValue(value);
		const commit = () => {
			const hex = parseHexColor(c.getValue());
			if (!hex) {
				// Not a color code: show the current color again
				c.setValue(picker?.getValue() ?? value);
				return;
			}
			c.setValue(hex);
			picker?.setValue(hex);
			set(hex);
		};
		c.inputEl.addEventListener("change", commit);
		c.inputEl.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				commit();
			}
		});
	});
	setting.addColorPicker((c) => {
		picker = c;
		c.setValue(value).onChange((v) => {
			code?.setValue(v);
			set(v);
		});
	});
	// While the color is being picked, not only once the picker closes
	setting.controlEl.querySelector<HTMLInputElement>('input[type="color"]')?.addEventListener("input", (e) => {
		const hex = parseHexColor((e.target as HTMLInputElement).value);
		if (!hex) return;
		code?.setValue(hex);
		set(hex);
	});
}

/**
 * Number box next to a slider: shows the value and lets the user type it for more precision.
 * A typed value is brought back within the limits. Replaces the value Obsidian shows inline.
 */
export function sliderInput(slider: SliderComponent, parent: HTMLElement, min: number, max: number, onChange: (value: number) => void, unit?: string) {
	slider.setDisplayFormat(() => "");
	const box = parent.createDiv({ cls: "pdfs-slider-value" });
	const input = box.createEl("input", { cls: "pdfs-slider-input", attr: { type: "number", step: "1" } });
	if (unit) box.createSpan({ text: unit });
	const limits = { min, max };
	const show = (v: number) => {
		input.value = String(v);
	};
	show(slider.getValue());
	slider.onChange((v) => {
		show(v);
		onChange(v);
	});
	const commit = () => {
		const n = Number(input.value);
		if (input.value.trim() === "" || !Number.isFinite(n)) {
			show(slider.getValue());
			return;
		}
		const v = Math.min(limits.max, Math.max(limits.min, Math.round(n)));
		show(v);
		if (v === slider.getValue()) return;
		slider.setValue(v);
		onChange(v);
	};
	input.addEventListener("change", commit);
	input.addEventListener("keydown", (e) => {
		if (e.key === "Enter") {
			e.preventDefault();
			commit();
		}
	});
	return {
		/** New limits (and value shown), for example when the margins change */
		setLimits(newMin: number, newMax: number, value: number) {
			limits.min = newMin;
			limits.max = newMax;
			input.min = String(newMin);
			input.max = String(newMax);
			slider.setLimits(newMin, newMax, 1);
			slider.setValue(value);
			show(value);
		},
		input,
	};
}

/** Second row of a header / footer position with a logo: thumbnail, name, height, remove. */
function addZoneImageRow(
	list: HTMLElement,
	ctx: FieldContext,
	zone: Zone,
	update: (change: Partial<Zone>) => void,
	render: () => void,
	logoMax: () => number
) {
	const { app } = ctx;
	const row = list.createDiv({ cls: "pdfs-zone-image" });
	const path = zone.image ?? "";
	const file = app.vault.getAbstractFileByPath(normalizePath(path));
	if (file instanceof TFile && isLogoImage(file)) {
		row.createEl("img", { cls: "pdfs-image-thumb", attr: { src: app.vault.getResourcePath(file), alt: file.name } });
		row.createSpan({ cls: "pdfs-image-name", text: file.name, attr: { "aria-label": file.path } });
	} else {
		row.createSpan({ cls: "pdfs-image-missing", text: t.image.missing(path) });
	}
	// Slider from the minimum to the tallest logo the margins allow: an invalid height cannot
	// be chosen. The preview follows while the slider moves (after a short pause).
	const height = row.createDiv({ cls: "pdfs-zone-image-height", attr: { "aria-label": t.zones.logoHeight } });
	// The chosen height is kept even when the margins are reduced: the slider then shows the
	// limit, and the chosen height comes back when the margins allow it again.
	let chosen = zone.imageHeight ?? ZONE_IMAGE_DEFAULT;
	const slider = new SliderComponent(height);
	const control = sliderInput(
		slider,
		height,
		ZONE_IMAGE_MIN,
		Math.max(ZONE_IMAGE_MIN, logoMax()),
		(n) => {
			if (n === chosen) return;
			chosen = n;
			update({ imageHeight: n });
		},
		"pt"
	);
	/** Applies the current margin limit to the slider. */
	const applyLimit = () => {
		const max = Math.max(ZONE_IMAGE_MIN, logoMax());
		control.setLimits(ZONE_IMAGE_MIN, max, Math.min(chosen, max));
	};
	applyLimit();
	// Refreshed as soon as the margins change; skipped once this row is no longer shown
	ctx.onMarginsChange?.(() => {
		if (row.isConnected) applyLimit();
	});
	new ExtraButtonComponent(row)
		.setIcon("x")
		.setTooltip(t.zones.removeLogo)
		.onClick(() => {
			update({ image: undefined, imageHeight: undefined });
			render();
		});
}

/** Thumbnail and name of the logo, "Choose" (vault), import from computer, and remove (only when a logo is set). */
function addImageControl(setting: Setting, ctx: FieldContext, get: () => string, set: (value: string) => void) {
	const { app } = ctx;
	const current = setting.controlEl.createDiv({ cls: "pdfs-image-current" });

	let removeButton: HTMLElement | null = null;
	const refresh = () => {
		current.empty();
		const path = get().trim();
		removeButton?.toggleClass("pdfs-hidden", !path);
		if (!path) return;
		const file = app.vault.getAbstractFileByPath(normalizePath(path));
		if (!isLogoImage(file)) {
			current.createSpan({ cls: "pdfs-image-missing", text: t.image.missing(path) });
			return;
		}
		current.createEl("img", { cls: "pdfs-image-thumb", attr: { src: app.vault.getResourcePath(file), alt: file.name } });
		current.createSpan({ cls: "pdfs-image-name", text: file.name });
		current.setAttr("aria-label", file.path);
	};
	const choose = (path: string) => {
		set(path);
		refresh();
	};

	setting.addButton((b) =>
		b
			.setButtonText(t.image.choose)
			.setTooltip(t.image.chooseTooltip)
			.onClick(() => new ImageSuggestModal(app, (f) => choose(f.path)).open())
	);
	if (Platform.isDesktopApp) {
		setting.addExtraButton((b) =>
			b
				.setIcon("upload")
				.setTooltip(t.image.importTooltip)
				.onClick(async () => {
					try {
						const f = await importImageFromComputer(app, ctx.sourcePath);
						if (!f) return;
						choose(f.path);
						new Notice(t.image.imported(f.path));
					} catch (e) {
						logError(e);
						new Notice(t.image.importFailed(errorMessage(e)));
					}
				})
		);
	}
	setting.addExtraButton((b) => {
		b.setIcon("x")
			.setTooltip(t.image.remove)
			.onClick(() => choose(""));
		removeButton = b.extraSettingsEl;
	});
	refresh();
}

export function errorMessage(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
