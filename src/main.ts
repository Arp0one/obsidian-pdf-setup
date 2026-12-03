import { MarkdownView, Menu, Notice, Platform, Plugin, TAbstractFile, TFile, TFolder, normalizePath } from "obsidian";
import { around } from "monkey-around";
import { FileOverride, OVERRIDE_KEYS, PdfSetupSettings, Profile, ProfileValues, cleanOverride, cleanProfileName, normalizeSettings, sameProfileName } from "./settings/model";
import { PdfSetupSettingTab } from "./settings/settingTab";
import { ExportModal } from "./export/exportModal";
import { ViewPrint, rememberOriginalViewPrint, resetExportEngine } from "./export/obsidianPrint";
import { describeError, logError } from "./export/errors";
import { PdfSetupView, VIEW_TYPE_PDF } from "./viewer/pdfView";
import { PdfOverrideModal } from "./ui/overrideModal";
import { MAX_IMAGE_BYTES, isLogoImage } from "./ui/imagePicker";
import { LogoData, stampPdf } from "./pdf/stamp";
import { marginsMm, maxLogoHeight } from "./pdf/pageOptions";
import { FolderExportModal } from "./export/folderExport";
import { t } from "./i18n";

/** Largest PDF that can be copied with header and footer (read whole by pdf-lib) */
const MAX_PDF_COPY_BYTES = 100 * 1024 * 1024;

/** Undocumented part of Obsidian's API, used only to open .pdf files with this plugin's viewer. */
interface ViewRegistry {
	unregisterExtensions(exts: string[]): void;
	registerExtensions(exts: string[], viewType: string): void;
}

interface PrintableView {
	printToPdf: ViewPrint;
}

export default class PdfSetupPlugin extends Plugin {
	settings!: PdfSetupSettings;
	private ownsPdfExtension = false;
	private settingTab: PdfSetupSettingTab | null = null;

	async onload() {
		await this.loadSettings();

		this.registerView(VIEW_TYPE_PDF, (leaf) => new PdfSetupView(leaf, this));
		this.settingTab = new PdfSetupSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		// Forget the settings of notes that no longer exist (or were outside the vault)
		this.app.workspace.onLayoutReady(() => void this.pruneFileSettings());
		this.applyDefaultViewer();
		if (Platform.isDesktopApp) this.wrapExportCommand();

		this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => this.addFileMenuItems(menu, file)));

		this.addCommand({
			id: "export-note",
			name: t.commands.exportNote,
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!Platform.isDesktopApp || file?.extension !== "md") return false;
				if (!checking) this.openExportModal(file);
				return true;
			},
		});
		this.addCommand({
			id: "open-pdf",
			name: t.commands.openPdf,
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (file?.extension !== "pdf") return false;
				if (!checking) void this.openPdf(file);
				return true;
			},
		});
		this.addCommand({
			id: "export-pdf-copy",
			name: t.commands.exportPdfCopy,
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (file?.extension !== "pdf") return false;
				if (!checking) void this.exportPdfCopy(file);
				return true;
			},
		});
		this.addCommand({
			id: "edit-pdf-header-footer",
			name: t.commands.editPdfHeaderFooter,
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (file?.extension !== "pdf") return false;
				if (!checking) new PdfOverrideModal(this.app, this, file).open();
				return true;
			},
		});
		this.addCommand({
			id: "toggle-header-footer",
			name: t.commands.toggleHeaderFooter,
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(PdfSetupView);
				if (!view) return false;
				if (!checking) view.toggleHeaderFooter();
				return true;
			},
		});
		this.addCommand({
			id: "fit-width",
			name: t.commands.fitWidth,
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(PdfSetupView);
				if (!view) return false;
				if (!checking) view.fitToWidth();
				return true;
			},
		});

		// Per-file settings follow renames, moves and deletions (files and folders)
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => void this.moveOverrides(file, oldPath, file.path)));
		this.registerEvent(this.app.vault.on("delete", (file) => void this.moveOverrides(file, file.path, null)));
	}

	onunload() {
		this.restoreBuiltinViewer();
		resetExportEngine();
	}

	private addFileMenuItems(menu: Menu, file: TAbstractFile) {
		if (file instanceof TFolder && Platform.isDesktopApp) {
			menu.addItem((item) =>
				item
					.setTitle(t.menu.exportFolder)
					.setIcon("folder-down")
					.onClick(() => new FolderExportModal(this.app, this, file).open())
			);
			return;
		}
		if (!(file instanceof TFile)) return;
		if (file.extension === "md" && Platform.isDesktopApp) {
			menu.addItem((item) =>
				item
					.setTitle(t.menu.exportNote)
					.setIcon("file-down")
					.onClick(() => this.openExportModal(file))
			);
			return;
		}
		if (file.extension !== "pdf") return;
		menu.addItem((item) =>
			item
				.setTitle(t.menu.openPdf)
				.setIcon("file-text")
				.onClick(() => void this.openPdf(file))
		);
		menu.addItem((item) =>
			item
				.setTitle(t.menu.editPdfHeaderFooter)
				.setIcon("pencil")
				.onClick(() => new PdfOverrideModal(this.app, this, file).open())
		);
		menu.addItem((item) =>
			item
				.setTitle(t.menu.exportPdfCopy)
				.setIcon("file-down")
				.onClick(() => void this.exportPdfCopy(file))
		);
	}

	// ---------- Note export ----------

	openExportModal(file: TFile) {
		new ExportModal(this.app, this, file).open();
	}

	/**
	 * Obsidian's "Export to PDF" (command and note menu) calls `MarkdownView.printToPdf()`.
	 * When enabled, it opens this plugin's dialog instead. The original method is kept: it gives
	 * access to Obsidian's PDF engine. The wrapper is removed when the plugin unloads.
	 */
	private wrapExportCommand() {
		const proto = MarkdownView.prototype as unknown as PrintableView;
		if (typeof proto.printToPdf !== "function") return;
		const openExportModal = (file: TFile) => this.openExportModal(file);
		const isEnabled = () => this.settings.replaceExportDialog;
		this.register(
			around(proto, {
				printToPdf(next) {
					rememberOriginalViewPrint(next);
					return function (this: { app: MarkdownView["app"]; file: TFile | null }) {
						if (isEnabled() && this.file) openExportModal(this.file);
						else next.call(this);
					};
				},
			})
		);
	}

	// ---------- PDF viewer ----------

	/** Opens .pdf files with this plugin's viewer, or with Obsidian's, depending on the setting. */
	applyDefaultViewer() {
		const registry = (this.app as unknown as { viewRegistry?: ViewRegistry }).viewRegistry;
		if (!registry) return;
		try {
			if (this.settings.replaceDefaultViewer && !this.ownsPdfExtension) {
				registry.unregisterExtensions(["pdf"]);
				registry.registerExtensions(["pdf"], VIEW_TYPE_PDF);
				this.ownsPdfExtension = true;
			} else if (!this.settings.replaceDefaultViewer) {
				this.restoreBuiltinViewer();
			}
		} catch (e) {
			console.error("[pdf-setup] Cannot change the default PDF viewer", e);
		}
	}

	private restoreBuiltinViewer() {
		if (!this.ownsPdfExtension) return;
		const registry = (this.app as unknown as { viewRegistry?: ViewRegistry }).viewRegistry;
		try {
			registry?.unregisterExtensions(["pdf"]);
			registry?.registerExtensions(["pdf"], "pdf");
		} catch (e) {
			logError(e);
		}
		this.ownsPdfExtension = false;
	}

	async openPdf(file: TFile) {
		await this.app.workspace.getLeaf(false).setViewState({ type: VIEW_TYPE_PDF, state: { file: file.path }, active: true });
	}

	/**
	 * Writes a copy of a vault PDF with header and footer, next to the original. pdf-lib reads
	 * the whole file at once, on the main thread: very large files are refused so they cannot
	 * freeze Obsidian.
	 */
	async exportPdfCopy(file: TFile): Promise<TFile | null> {
		if (file.stat.size > MAX_PDF_COPY_BYTES) {
			new Notice(t.viewer.exportFailed(t.viewer.tooLarge(MAX_PDF_COPY_BYTES / (1024 * 1024))));
			return null;
		}
		const notice = new Notice(t.viewer.exporting, 0);
		try {
			const bytes = await this.app.vault.readBinary(file);
			const s = this.getEffectiveSettings(file);
			const out = await stampPdf(bytes, s, file.basename, { images: await this.readLineImages(s) });
			const buffer = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
			const created = await this.app.vault.createBinary(this.copyPath(file), buffer);
			notice.hide();
			new Notice(t.viewer.exported(created.path));
			return created;
		} catch (e) {
			notice.hide();
			logError(e);
			new Notice(t.viewer.exportFailed(describeError(e)));
			return null;
		}
	}

	private copyPath(file: TFile): string {
		const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : "";
		const base = `${file.basename} ${t.viewer.copySuffix}`;
		let path = normalizePath(`${folder}${base}.pdf`);
		for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${folder}${base} ${n}.pdf`);
		return path;
	}

	// ---------- Settings ----------

	async loadSettings() {
		this.settings = normalizeSettings(await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_PDF)) {
			if (leaf.view instanceof PdfSetupView) leaf.view.refreshOverlays();
		}
	}

	/** The default profile, if one is chosen in the settings. */
	defaultProfile(): Profile | undefined {
		return this.settings.profiles.find((p) => p.name === this.settings.defaultProfile);
	}

	/**
	 * Starting point of a file without settings of its own: the plugin settings, with the
	 * header, footer, cover page and text style of the default profile, if any.
	 */
	baseSettings(): PdfSetupSettings {
		const profile = this.defaultProfile();
		if (!profile) return this.settings;
		const base = { ...this.settings } as unknown as Record<string, unknown>;
		for (const key of OVERRIDE_KEYS) base[key] = structuredClone(profile.values[key]);
		return base as unknown as PdfSetupSettings;
	}

	/** Starting point, completed by the file's own settings if it has any. */
	getEffectiveSettings(file: TFile | null): PdfSetupSettings {
		const own = file ? this.settings.fileOverrides[file.path] : undefined;
		return own ? { ...this.baseSettings(), ...own } : this.baseSettings();
	}

	hasFileOverride(file: TFile): boolean {
		return !!this.settings.fileOverrides[file.path];
	}

	/**
	 * Remembers a file's own settings, like a word processor document: only the fields that
	 * differ from the defaults are stored, so the others keep following the plugin settings.
	 * Nothing is stored when everything matches the defaults.
	 */
	async rememberFileSettings(path: string, values: FileOverride) {
		// Only files of the vault (not a file opened from outside it)
		if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) return;
		const defaults = this.baseSettings() as unknown as Record<string, unknown>;
		const own: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(values)) {
			if (value !== undefined && JSON.stringify(value) !== JSON.stringify(defaults[key])) own[key] = value;
		}
		await this.setFileOverride(path, Object.keys(own).length ? own : null);
	}

	/** Removes the settings of files that are no longer in the vault. */
	private async pruneFileSettings() {
		const map = this.settings.fileOverrides;
		const gone = Object.keys(map).filter((path) => !(this.app.vault.getAbstractFileByPath(path) instanceof TFile));
		if (!gone.length) return;
		for (const path of gone) delete map[path];
		await this.saveSettings();
	}

	/** null = back to the defaults */
	async setFileOverride(path: string, values: FileOverride | null) {
		const clean = values ? cleanOverride(values) : null;
		if (clean) this.settings.fileOverrides[path] = clean;
		else delete this.settings.fileOverrides[path];
		await this.saveSettings();
	}

	/** Moves (newPath) or deletes (null) the settings of a file, or of a whole folder. */
	private async moveOverrides(file: TAbstractFile, oldPath: string, newPath: string | null) {
		const map = this.settings.fileOverrides;
		const isFolder = file instanceof TFolder;
		let changed = false;
		for (const key of Object.keys(map)) {
			let target: string | null;
			if (key === oldPath) target = newPath;
			else if (isFolder && key.startsWith(`${oldPath}/`)) target = newPath === null ? null : newPath + key.slice(oldPath.length);
			else continue;
			const own = map[key];
			delete map[key];
			if (target && own) map[target] = own;
			changed = true;
		}
		if (changed) await this.saveSettings();
	}

	// ---------- Cover logo ----------

	// ---------- Profiles ----------

	/** Saves a profile; replaces the one with the same name if `replace` is true. */
	async saveProfile(rawName: string, values: ProfileValues, replace = false): Promise<boolean> {
		const name = cleanProfileName(rawName);
		if (!name) return false;
		// A new name must differ from the others whatever the letter case
		const existing = this.settings.profiles.findIndex((p) => (replace ? p.name === name : sameProfileName(p.name, name)));
		if (existing >= 0 && !replace) return false;
		const profile = { name, values: structuredClone(values) };
		if (existing >= 0) this.settings.profiles[existing] = profile;
		else this.settings.profiles.push(profile);
		await this.saveSettings();
		// Obsidian keeps the settings page built in memory: rebuild it so the list is current
		this.settingTab?.update();
		return true;
	}

	async deleteProfile(name: string) {
		this.settings.profiles = this.settings.profiles.filter((p) => p.name !== name);
		if (this.settings.defaultProfile === name) this.settings.defaultProfile = "";
		await this.saveSettings();
		this.settingTab?.update();
	}

	/** Header and footer logos of these settings, by vault path (unreadable ones are left out). */
	async readLineImages(s: PdfSetupSettings): Promise<Map<string, LogoData>> {
		const images = new Map<string, LogoData>();
		for (const zone of [...s.header, ...s.footer]) {
			if (!zone.image || images.has(zone.image)) continue;
			const data = await this.readLogo(zone.image);
			if (data) images.set(zone.image, data);
		}
		return images;
	}

	/** Logo content for the export, or null when missing, too large or not PNG / JPEG. */
	/**
	 * Everything stampPdf needs besides the settings: cover logo, header and footer logos, and
	 * the page margins (header and footer line up with them, like in a word processor).
	 */
	async stampExtras(s: PdfSetupSettings) {
		const mm = marginsMm(s);
		return {
			logo: s.coverEnabled ? await this.readLogo(s.coverLogo) : null,
			logo2: s.coverEnabled ? await this.readLogo(s.coverLogo2) : null,
			insets: { left: (mm.left * 72) / 25.4, right: (mm.right * 72) / 25.4 },
			images: await this.readLineImages(s),
			logoMax: { header: maxLogoHeight(s, "header"), footer: maxLogoHeight(s, "footer") },
		};
	}

	async readLogo(path: string): Promise<LogoData | null> {
		const clean = path.trim();
		if (!clean) return null;
		const file = this.app.vault.getAbstractFileByPath(normalizePath(clean));
		if (!isLogoImage(file) || file.stat.size > MAX_IMAGE_BYTES) return null;
		return { bytes: await this.app.vault.readBinary(file), ext: file.extension };
	}
}
