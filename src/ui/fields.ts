import { App, ButtonComponent, DropdownComponent, ExtraButtonComponent, Notice, Platform, Setting, TextComponent, normalizePath } from "obsidian";
import { ALIGNS, Align, COVER_LOGO_ALIGNS, COVER_STYLES, COVER_TITLE_SIZES, TITLE_SIZE_MAX, TITLE_SIZE_MIN, OverrideKey, Zone, cleanZones } from "../settings/model";
import { ImageSuggestModal, importImageFromComputer, isLogoImage } from "./imagePicker";
import { t } from "../i18n";

/** Fields edited both in the settings tab and in the per-note export dialog. */
export interface FieldDef {
	key: OverrideKey;
	name: () => string;
	desc?: () => string;
	type: "text" | "toggle" | "image" | "zones" | "dropdown" | "color" | "number";
	placeholder?: string;
	/** For "number" fields */
	min?: number;
	max?: number;
	/** For "dropdown" fields: value -> label */
	options?: () => Record<string, string>;
	/** Shown only when this returns true (given the current values) */
	visibleWhen?: (get: (key: OverrideKey) => unknown) => boolean;
}

const labels = <T extends string>(values: readonly T[], names: Record<T, string>) => Object.fromEntries(values.map((v) => [v, names[v]]));

export const HEADER_FOOTER_FIELDS: FieldDef[] = [
	{ key: "header", name: () => t.fields.header, type: "zones", placeholder: "{title}" },
	{ key: "footer", name: () => t.fields.footer, type: "zones", placeholder: "{page} / {pages}" },
	{ key: "skipFirstPage", name: () => t.fields.skipFirstPage, type: "toggle" },
];

export const COVER_FIELDS: FieldDef[] = [
	{ key: "coverEnabled", name: () => t.fields.coverEnabled, type: "toggle" },
	{ key: "coverStyle", name: () => t.fields.coverStyle, type: "dropdown", options: () => labels(COVER_STYLES, t.coverStyles) },
	{ key: "coverColor", name: () => t.fields.coverColor, desc: () => t.fields.coverColorDesc, type: "color" },
	{ key: "coverTitleSize", name: () => t.fields.coverTitleSize, type: "dropdown", options: () => labels(COVER_TITLE_SIZES, t.titleSizes) },
	{
		key: "coverTitleSizeCustom",
		name: () => t.fields.coverTitleSizeCustom,
		type: "number",
		min: TITLE_SIZE_MIN,
		max: TITLE_SIZE_MAX,
		visibleWhen: (get) => get("coverTitleSize") === "custom",
	},
	{ key: "coverTitle", name: () => t.fields.coverTitle, type: "text", placeholder: "{title}" },
	{ key: "coverSubtitle", name: () => t.fields.coverSubtitle, type: "text" },
	{ key: "coverAuthor", name: () => t.fields.coverAuthor, type: "text" },
	{ key: "coverDate", name: () => t.fields.coverDate, type: "text", placeholder: "{date}" },
	{ key: "coverLogo", name: () => t.fields.coverLogo, desc: () => t.fields.coverLogoDesc, type: "image" },
	{ key: "coverLogoAlign", name: () => t.fields.coverLogoAlign, type: "dropdown", options: () => labels(COVER_LOGO_ALIGNS, t.logoAligns) },
];

export interface FieldContext {
	app: App;
	/** Note the image belongs to: imported images go to its attachment folder */
	sourcePath?: string;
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
			addZonesControl(setting, () => cleanZones(get()) ?? [], (zones) => set(zones), def.placeholder);
			break;
		case "toggle":
			setting.addToggle((c) => c.setValue(!!get()).onChange((v) => set(v)));
			break;
		case "dropdown":
			setting.addDropdown((d) => d.addOptions(def.options?.() ?? {}).setValue(asString(get())).onChange((v) => set(v)));
			break;
		case "color":
			setting.addColorPicker((c) => c.setValue(asString(get())).onChange((v) => set(v)));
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
 * Header or footer editor: one row per text (text + position + remove), and a button to add
 * a text at a free position. Up to three texts, one per position. Choosing a position already
 * used swaps the two texts, so nothing is lost.
 */
function addZonesControl(setting: Setting, get: () => Zone[], setRaw: (zones: Zone[]) => void, placeholder?: string) {
	// Always stored in left, center, right order
	const set = (zones: Zone[]) => setRaw(cleanZones(zones) ?? []);
	setting.settingEl.addClass("pdfs-zones-setting");
	const list = setting.controlEl.createDiv({ cls: "pdfs-zones" });

	const render = () => {
		list.empty();
		const zones = get();
		for (const zone of zones) {
			const row = list.createDiv({ cls: "pdfs-zone" });
			new TextComponent(row)
				.setPlaceholder(placeholder ?? "")
				.setValue(zone.text)
				.onChange((text) => set(get().map((z) => (z.align === zone.align ? { ...z, text } : z))));
			new DropdownComponent(row)
				.addOptions(Object.fromEntries(ALIGNS.map((a) => [a, t.align[a]])))
				.setValue(zone.align)
				.onChange((value) => {
					const target = value as Align;
					// Swap with the text already at that position, if any
					set(get().map((z) => (z.align === zone.align ? { ...z, align: target } : z.align === target ? { ...z, align: zone.align } : z)));
					render();
				});
			new ExtraButtonComponent(row)
				.setIcon("x")
				.setTooltip(t.zones.remove)
				.onClick(() => {
					set(get().filter((z) => z.align !== zone.align));
					render();
				});
		}

		const free = ALIGNS.filter((a) => !zones.some((z) => z.align === a));
		if (!zones.length) list.createDiv({ cls: "pdfs-zones-empty", text: t.zones.none });
		if (free.length) {
			const first = free[0];
			new ButtonComponent(list.createDiv({ cls: "pdfs-zone-add" }))
				.setButtonText(t.zones.add)
				.setTooltip(t.zones.addTooltip)
				.onClick(() => {
					if (!first) return;
					set([...get(), { align: first, text: "" }]);
					render();
					// Focus the new, empty text
					const inputs = list.querySelectorAll("input");
					const index = (cleanZones(get()) ?? []).findIndex((z) => z.align === first);
					inputs.item(index)?.focus();
				});
		}
	};
	render();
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
						console.error("[pdf-setup]", e);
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
