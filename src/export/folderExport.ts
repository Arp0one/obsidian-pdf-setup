import { App, ButtonComponent, Modal, Notice, Setting, TFile, TFolder } from "obsidian";
import { PDFDocument } from "pdf-lib";
import type PdfSetupPlugin from "../main";
import { DEFAULT_SETTINGS, PdfSetupSettings, profileValues } from "../settings/model";
import { pageOptions } from "../pdf/pageOptions";
import { fileNameFrom, formatDate, noteProps } from "../pdf/headerFooter";
import { stampPdf } from "../pdf/stamp";
import { StaleRequestError, generateNotePdf } from "./obsidianPrint";
import { ElectronDialog, desktop, openWithSystem } from "../platform/desktop";
import { describeError, logError } from "./errors";
import { t } from "../i18n";

type Mode = "each" | "merge";
/** "own" = each note's own settings, "" = default settings, otherwise a profile name */
type Choice = string;
const OWN = "\u0000own";

/**
 * Exports the notes of a folder: one PDF per note (in a folder chosen on the computer), or one
 * PDF with all the notes one after the other (a single cover page, continuous page numbers).
 */
export class FolderExportModal extends Modal {
	private mode: Mode = "each";
	private choice: Choice = OWN;
	private subfolders = false;
	private running = false;
	private stopped = false;
	private countEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private exportBtn!: ButtonComponent;
	private cancelBtn!: ButtonComponent;
	private choiceSetting!: Setting;

	constructor(
		app: App,
		private plugin: PdfSetupPlugin,
		private folder: TFolder
	) {
		super(app);
	}

	onOpen() {
		this.setTitle(t.folderExport.title(this.folder.isRoot() ? this.app.vault.getName() : this.folder.name));
		const { contentEl } = this;

		new Setting(contentEl).setName(t.folderExport.mode).addDropdown((d) =>
			d
				.addOptions({ each: t.folderExport.each, merge: t.folderExport.merge })
				.setValue(this.mode)
				.onChange((v) => {
					this.mode = v as Mode;
					// "Each note's own settings" only makes sense with one PDF per note
					if (this.mode === "merge" && this.choice === OWN) this.choice = this.plugin.settings.defaultProfile;
					this.fillChoices();
				})
		);
		this.choiceSetting = new Setting(contentEl).setName(t.folderExport.settings);
		this.fillChoices();
		new Setting(contentEl).setName(t.folderExport.subfolders).addToggle((tg) =>
			tg.setValue(this.subfolders).onChange((v) => {
				this.subfolders = v;
				this.updateCount();
			})
		);
		this.countEl = contentEl.createDiv({ cls: "pdfs-folder-count" });
		this.statusEl = contentEl.createDiv({ cls: "pdfs-folder-status" });
		this.updateCount();

		const footer = contentEl.createDiv({ cls: "pdfs-modal-footer" });
		this.exportBtn = new ButtonComponent(footer)
			.setButtonText(t.exportModal.export)
			.setCta()
			.onClick(() => void this.run());
		this.cancelBtn = new ButtonComponent(footer).setButtonText(t.common.cancel).onClick(() => {
			if (this.running) this.stopped = true;
			else this.close();
		});
	}

	onClose() {
		this.stopped = true;
		this.contentEl.empty();
	}

	/** Settings menu: each note's own (one PDF per note only), default settings, profiles. */
	private fillChoices() {
		const control = this.choiceSetting.controlEl;
		control.empty();
		this.choiceSetting.addDropdown((d) => {
			if (this.mode === "each") d.addOption(OWN, t.folderExport.ownSettings);
			d.addOption("", t.profiles.none);
			for (const p of this.plugin.settings.profiles) d.addOption(p.name, p.name);
			if (!Array.from(d.selectEl.options).some((o) => o.value === this.choice)) this.choice = "";
			d.setValue(this.choice).onChange((v) => (this.choice = v));
		});
	}

	private notes(): TFile[] {
		const prefix = this.folder.isRoot() ? "" : `${this.folder.path}/`;
		return this.app.vault
			.getMarkdownFiles()
			.filter((f) => (this.subfolders ? f.path.startsWith(prefix) : f.parent === this.folder))
			.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
	}

	private updateCount() {
		this.countEl.setText(t.folderExport.count(this.notes().length));
	}

	/** Settings used for a note, from the choice in the menu. */
	private settingsFor(note: TFile | null): PdfSetupSettings {
		if (this.choice === OWN && note) return this.plugin.getEffectiveSettings(note);
		const profile = this.plugin.settings.profiles.find((p) => p.name === this.choice);
		const values = profile ? profile.values : profileValues(DEFAULT_SETTINGS);
		return { ...this.plugin.settings, ...structuredClone(values) };
	}

	private setRunning(running: boolean) {
		this.running = running;
		this.exportBtn.setDisabled(running);
		this.cancelBtn.setButtonText(running ? t.folderExport.stop : t.common.cancel);
	}

	private async run() {
		const notes = this.notes();
		if (!notes.length) {
			new Notice(t.folderExport.noNotes);
			return;
		}
		const { dialog } = desktop();
		if (!dialog) {
			new Notice(t.errors.noDialog);
			return;
		}
		this.stopped = false;
		try {
			if (this.mode === "merge") await this.exportMerged(notes, dialog);
			else await this.exportEach(notes, dialog);
		} catch (e) {
			if (!(e instanceof StaleRequestError)) {
				logError(e);
				new Notice(t.exportModal.failed(describeError(e)));
			}
		} finally {
			if (this.stopped && this.running) new Notice(t.folderExport.stopped);
			this.setRunning(false);
			this.statusEl.setText("");
		}
	}

	private progress(i: number, total: number, note: TFile) {
		this.statusEl.setText(t.folderExport.progress(i + 1, total, note.basename));
	}

	/** One PDF per note, in a folder chosen on the computer. Notes that fail are skipped. */
	private async exportEach(notes: TFile[], dialog: ElectronDialog) {
		const { fs, path } = desktop();
		const res = await dialog.showOpenDialog({
			title: t.folderExport.chooseFolder,
			defaultPath: this.plugin.settings.lastExportDir || undefined,
			properties: ["openDirectory", "createDirectory"],
		});
		const dir = res.filePaths?.[0];
		if (res.canceled || !dir) return;
		this.setRunning(true);

		let done = 0;
		const failed: string[] = [];
		for (const [i, note] of notes.entries()) {
			if (this.stopped) break;
			this.progress(i, notes.length, note);
			try {
				const s = this.settingsFor(note);
				const raw = await generateNotePdf(this.app, note, pageOptions(s), () => this.stopped);
				const props = noteProps(this.app.metadataCache.getFileCache(note)?.frontmatter);
				const extras = await this.plugin.stampExtras(s);
				const bytes = await stampPdf(raw, s, note.basename, { ...extras, cover: true, props, watermark: true });
				const base = fileNameFrom(s.fileName, { page: 1, pages: 1, title: note.basename, date: formatDate(s), props });
				// Stopped while this note was being prepared: nothing more is written
				if (this.stopped) break;
				let target = path.join(dir, `${base}.pdf`);
				// Never overwrite: a second "Report" becomes "Report (2)"
				for (let n = 2; fs.existsSync(target); n++) target = path.join(dir, `${base} (${n}).pdf`);
				await fs.promises.writeFile(target, bytes);
				done++;
			} catch (e) {
				if (e instanceof StaleRequestError) break;
				logError(e, note.path);
				failed.push(note.basename);
			}
		}
		this.plugin.settings.lastExportDir = dir;
		await this.plugin.saveSettings();
		this.finish(done, failed, dir);
	}

	/** All the notes in one PDF: continuous page numbers, one cover page titled with the folder name. */
	private async exportMerged(notes: TFile[], dialog: ElectronDialog) {
		const { fs, path } = desktop();
		const s = this.settingsFor(null);
		const title = this.folder.isRoot() ? this.app.vault.getName() : this.folder.name;
		const name = `${fileNameFrom(s.fileName, { page: 1, pages: 1, title, date: formatDate(s) })}.pdf`;
		const res = await dialog.showSaveDialog({
			defaultPath: s.lastExportDir ? path.join(s.lastExportDir, name) : name,
			filters: [{ name: "PDF", extensions: ["pdf"] }],
			properties: ["showOverwriteConfirmation", "createDirectory"],
		});
		if (res.canceled || !res.filePath) return;
		const target = /\.pdf$/i.test(res.filePath) ? res.filePath : `${res.filePath}.pdf`;
		this.setRunning(true);

		const merged = await PDFDocument.create();
		const failed: string[] = [];
		let done = 0;
		for (const [i, note] of notes.entries()) {
			if (this.stopped) return;
			this.progress(i, notes.length, note);
			try {
				const raw = await generateNotePdf(this.app, note, pageOptions(s), () => this.stopped);
				const part = await PDFDocument.load(raw);
				for (const page of await merged.copyPages(part, part.getPageIndices())) merged.addPage(page);
				done++;
			} catch (e) {
				if (e instanceof StaleRequestError) return;
				logError(e, note.path);
				failed.push(note.basename);
			}
		}
		if (this.stopped || !done) {
			this.finish(0, failed, null);
			return;
		}
		this.statusEl.setText(t.preview.stamping);
		const extras = await this.plugin.stampExtras(s);
		const bytes = await stampPdf(await merged.save(), s, title, { ...extras, cover: true, watermark: true });
		if (this.stopped) return;
		await fs.promises.writeFile(target, bytes);
		this.plugin.settings.lastExportDir = path.dirname(target);
		await this.plugin.saveSettings();
		this.finish(done, failed, target);
	}

	private finish(done: number, failed: string[], target: string | null) {
		if (failed.length) new Notice(t.folderExport.failed(failed.join(", ")), 10000);
		if (!done) return;
		new Notice(t.folderExport.done(done));
		if (target && this.plugin.settings.openAfterExport) void openWithSystem(target);
		if (!this.stopped) this.close();
	}
}
