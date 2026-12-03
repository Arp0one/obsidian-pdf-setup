import { App, PluginSettingTab, SettingDefinitionItem } from "obsidian";
import type PdfSetupPlugin from "../main";
import { PdfSetupSettings, sanitizeSetting } from "./model";
import { exportProfiles, importProfiles } from "./profileTransfer";
import { t } from "../i18n";

type SettingKey = keyof PdfSetupSettings;

/**
 * Declarative settings tab (searchable from Obsidian's settings). It only holds what is not
 * set in the export dialog: page, header, footer and cover page are set there, and saved in
 * profiles.
 */
export class PdfSetupSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: PdfSetupPlugin
	) {
		super(app, plugin);
	}

	getControlValue(key: string): unknown {
		return (this.plugin.settings as unknown as Record<string, unknown>)[key];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		// Out-of-range numbers are brought back within limits; unreadable ones are ignored
		const clean = sanitizeSetting(key, value);
		if (clean === undefined) return;
		settings[key] = clean;
		await this.plugin.saveSettings();
		if (key === "replaceDefaultViewer") this.plugin.applyDefaultViewer();
	}

	getSettingDefinitions(): SettingDefinitionItem<SettingKey>[] {
		const profiles = this.plugin.settings.profiles;

		return [
			{
				type: "group",
				heading: t.settings.exportHeading,
				items: [
					{ name: t.settings.replaceExportDialog, desc: t.settings.replaceExportDialogDesc, control: { type: "toggle", key: "replaceExportDialog" } },
					{
						name: t.settings.defaultProfile,
						desc: t.settings.defaultProfileDesc,
						control: {
							type: "dropdown",
							key: "defaultProfile",
							options: { "": t.settings.noDefaultProfile, ...Object.fromEntries(profiles.map((p) => [p.name, p.name])) },
						},
					},
					{ name: t.settings.fileName, desc: t.settings.fileNameDesc, control: { type: "text", key: "fileName", placeholder: "{title}" } },
					{ name: t.exportModal.openAfter, control: { type: "toggle", key: "openAfterExport" } },
				],
			},
			{
				type: "list",
				heading: t.profiles.heading,
				emptyState: t.profiles.empty,
				items: profiles.map((p) => ({ name: p.name, desc: t.profiles.itemDesc })),
				onDelete: (index: number) => void this.forgetProfile(profiles[index]?.name),
			},
			{
				type: "group",
				items: [
					{ name: t.profiles.export, desc: t.profiles.exportDesc, action: () => void exportProfiles(this.plugin) },
					{ name: t.profiles.import, desc: t.profiles.importDesc, action: () => void importProfiles(this.plugin) },
				],
			},
			{
				type: "group",
				heading: t.settings.viewerHeading,
				items: [
					{ name: t.settings.replaceViewer, desc: t.settings.replaceViewerDesc, control: { type: "toggle", key: "replaceDefaultViewer" } },
				],
			},
		];
	}

	/** Deletes a profile, then refreshes the list. */
	private async forgetProfile(name: string | undefined) {
		if (name === undefined) return;
		await this.plugin.deleteProfile(name);
		this.update();
	}
}
