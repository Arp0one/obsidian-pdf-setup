import { App, Modal, Setting, TFile } from "obsidian";
import type PdfSetupPlugin from "../main";
import { FileOverride, OVERRIDE_KEYS } from "../settings/model";
import { HEADER_FOOTER_FIELDS, renderField } from "./fields";
import { t } from "../i18n";

/**
 * Header and footer for one PDF file of the vault. The viewer itself is the preview:
 * it updates as soon as the values are saved. (Notes are set up in the export dialog.)
 */
export class PdfOverrideModal extends Modal {
	private values: FileOverride = {};

	constructor(
		app: App,
		private plugin: PdfSetupPlugin,
		private file: TFile
	) {
		super(app);
		const eff = plugin.getEffectiveSettings(file);
		const values = this.values as Record<string, unknown>;
		for (const k of OVERRIDE_KEYS) values[k] = eff[k];
	}

	onOpen() {
		const { contentEl } = this;
		const has = this.plugin.hasFileOverride(this.file);
		this.setTitle(t.override.title(this.file.basename));
		contentEl.createEl("p", { cls: "setting-item-description", text: has ? t.override.hasOwn : t.override.usesDefaults });

		const values = this.values as Record<string, unknown>;
		for (const def of HEADER_FOOTER_FIELDS) {
			renderField(contentEl, def, { get: (k) => values[k], set: (k, v) => (values[k] = v) }, { app: this.app });
		}

		const buttons = new Setting(contentEl).setClass("pdfs-modal-buttons");
		if (has) {
			buttons.addButton((b) =>
				b
					.setButtonText(t.override.reset)
					.setDestructive()
					.onClick(async () => {
						await this.plugin.setFileOverride(this.file.path, null);
						this.close();
					})
			);
		}
		buttons
			.addButton((b) => b.setButtonText(t.common.cancel).onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText(t.common.save)
					.setCta()
					.onClick(async () => {
						await this.plugin.rememberFileSettings(this.file.path, this.values);
						this.close();
					})
			);
	}

	onClose() {
		this.contentEl.empty();
	}
}
