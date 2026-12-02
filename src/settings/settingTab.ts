import { App, PluginSettingTab, SettingDefinition, SettingDefinitionItem } from "obsidian";
import type PdfSetupPlugin from "../main";
import { CUSTOM_MARGIN_KEYS, CUSTOM_MAX_MM, CUSTOM_MIN_MM, MARGIN_MAX_MM, MARGIN_PRESETS, PdfSetupSettings, ZOOM_LEVELS, sanitizeSetting } from "./model";
import { COVER_FIELDS, FieldDef, HEADER_FOOTER_FIELDS, addFieldControl } from "../ui/fields";
import { t } from "../i18n";

type SettingKey = keyof PdfSetupSettings;

/** Declarative settings tab (searchable from Obsidian's settings). */
export class PdfSetupSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: PdfSetupPlugin
	) {
		super(app, plugin);
	}

	getControlValue(key: string): unknown {
		const value = (this.plugin.settings as unknown as Record<string, unknown>)[key];
		// Dropdowns work with strings
		return key === "defaultZoom" ? String(value) : value;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		// Out-of-range numbers are brought back within limits; unreadable ones are ignored
		const clean = sanitizeSetting(key, key === "defaultZoom" ? Number(value) : value);
		if (clean === undefined) return;
		settings[key] = clean;
		await this.plugin.saveSettings();
		if (key === "replaceDefaultViewer") this.plugin.applyDefaultViewer();
		// Cover page details only show when the cover page is on
		if (["coverEnabled", "coverTitleSize", "pageSize", "marginPreset"].includes(key)) this.update();
	}

	getSettingDefinitions(): SettingDefinitionItem<SettingKey>[] {
		const s = this.plugin.settings;
		const overridePaths = Object.keys(s.fileOverrides).sort();
		const coverOn = () => this.plugin.settings.coverEnabled;

		return [
			{
				type: "group",
				heading: t.settings.exportHeading,
				items: [
					{ name: t.settings.replaceExportDialog, desc: t.settings.replaceExportDialogDesc, control: { type: "toggle", key: "replaceExportDialog" } },
					{
						name: t.settings.pageSize,
						control: { type: "dropdown", key: "pageSize", options: t.paperSizes },
					},
					{
						name: t.exportModal.width,
						desc: t.exportModal.customSizeDesc(CUSTOM_MIN_MM, CUSTOM_MAX_MM),
						visible: () => this.plugin.settings.pageSize === "Custom",
						control: { type: "number", key: "customWidth", min: CUSTOM_MIN_MM, max: CUSTOM_MAX_MM, step: 1 },
					},
					{
						name: t.exportModal.height,
						visible: () => this.plugin.settings.pageSize === "Custom",
						control: { type: "number", key: "customHeight", min: CUSTOM_MIN_MM, max: CUSTOM_MAX_MM, step: 1 },
					},
					{
						name: t.settings.margins,
						control: { type: "dropdown", key: "marginPreset", options: Object.fromEntries(MARGIN_PRESETS.map((m) => [m, t.margins[m]])) },
					},
					...CUSTOM_MARGIN_KEYS.map((key, i) => ({
						name: t.settings.customMarginNames[i] ?? key,
						visible: () => this.plugin.settings.marginPreset === "custom",
						control: { type: "number" as const, key, min: 0, max: MARGIN_MAX_MM, step: 0.1 },
					})),
					{ name: t.exportModal.scale, control: { type: "slider", key: "scalePercent", min: 50, max: 150, step: 5 } },
					{ name: t.exportModal.includeName, desc: t.exportModal.includeNameDesc, control: { type: "toggle", key: "includeName" } },
					{ name: t.exportModal.openAfter, control: { type: "toggle", key: "openAfterExport" } },
				],
			},
			{
				type: "group",
				heading: t.settings.headerFooterHeading,
				items: [{ name: t.settings.placeholders, desc: t.settings.placeholdersHelp }, ...HEADER_FOOTER_FIELDS.map((def) => this.field(def))],
			},
			{
				// Separate page: the cover page is optional and has many settings
				type: "page",
				name: t.settings.coverHeading,
				desc: t.settings.coverPageDesc,
				displayValue: () => (this.plugin.settings.coverEnabled ? t.settings.on : t.settings.off),
				items: [
					{ name: t.settings.coverAbout, desc: t.settings.coverAboutDesc },
					...COVER_FIELDS.map((def) => this.field(def, def.key !== "coverEnabled")),
					{ name: t.settings.coverCounts, desc: t.settings.coverCountsDesc, visible: coverOn, control: { type: "toggle", key: "coverCounts" } },
				],
			},
			{
				type: "group",
				heading: t.settings.textHeading,
				items: [
					{ name: t.settings.fontSize, control: { type: "slider", key: "fontSize", min: 6, max: 24, step: 1 } },
					{ name: t.settings.textColor, control: { type: "color", key: "color" } },
					{
						name: t.settings.marginVertical,
						desc: t.settings.marginVerticalDesc,
						control: { type: "number", key: "marginVertical", min: 0, max: 300, step: 1 },
					},
					{ name: t.settings.marginHorizontal, desc: t.settings.marginHorizontalDesc, control: { type: "number", key: "marginHorizontal", min: 0, max: 300, step: 1 } },
					{
						name: t.settings.dateFormat,
						desc: t.settings.dateFormatDesc,
						control: { type: "text", key: "dateFormat", placeholder: "L", validate: (v) => (v.trim() ? undefined : t.settings.dateFormatRequired) },
					},
				],
			},
			{
				type: "group",
				heading: t.settings.viewerHeading,
				items: [
					{ name: t.settings.replaceViewer, desc: t.settings.replaceViewerDesc, control: { type: "toggle", key: "replaceDefaultViewer" } },
					{ name: t.settings.showInViewer, control: { type: "toggle", key: "showInViewer" } },
					{
						name: t.settings.defaultZoom,
						control: {
							type: "dropdown",
							key: "defaultZoom",
							options: Object.fromEntries(ZOOM_LEVELS.map((z) => [String(z), z === 0 ? t.settings.fitWidth : `${Math.round(z * 100)} %`])),
						},
					},
				],
			},
			{
				type: "list",
				heading: t.settings.customizedHeading,
				emptyState: t.settings.customizedEmpty,
				items: overridePaths.map((path) => ({ name: path, desc: t.settings.customizedItemDesc })),
				onDelete: (index: number) => void this.forgetFile(overridePaths[index]),
			},
		];
	}

	/** Removes a file's own settings, then refreshes the list. */
	private async forgetFile(path: string | undefined) {
		if (path === undefined) return;
		await this.plugin.setFileOverride(path, null);
		this.update();
	}

	/**
	 * Header, footer and cover fields: native controls, or a custom row for the header and footer
	 * editors (texts and positions) and the logo picker.
	 * @param coverDetail shown only when the cover page is on
	 */
	private field(def: FieldDef, coverDetail = false): SettingDefinition<SettingKey> {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		const when = def.visibleWhen;
		const visible =
			coverDetail || when
				? () => (!coverDetail || this.plugin.settings.coverEnabled) && (!when || when((k) => settings[k]))
				: undefined;
		const base = { name: def.name(), desc: def.desc?.(), visible };
		switch (def.type) {
			case "toggle":
				return { ...base, control: { type: "toggle", key: def.key } };
			case "dropdown":
				return { ...base, control: { type: "dropdown", key: def.key, options: def.options?.() ?? {} } };
			case "color":
				return { ...base, control: { type: "color", key: def.key } };
			case "number":
				return { ...base, control: { type: "number", key: def.key, min: def.min, max: def.max, step: 1 } };
			case "text":
				return { ...base, control: { type: "text", key: def.key, placeholder: def.placeholder } };
			case "zones":
			case "image":
				return {
					...base,
					render: (setting) =>
						addFieldControl(
							setting,
							def,
							{ get: (key) => this.getControlValue(key), set: (key, value) => void this.setControlValue(key, value) },
							{ app: this.app }
						),
				};
		}
	}
}
