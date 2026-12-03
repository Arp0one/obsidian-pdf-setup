import { App, FuzzyMatch, FuzzySuggestModal, Notice, Platform, TFile } from "obsidian";
import { desktop } from "../platform/desktop";
import { UserError } from "../export/errors";
import { t } from "../i18n";

const IMAGE_EXT = /^(png|jpe?g)$/i;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function isLogoImage(f: unknown): f is TFile {
	return f instanceof TFile && IMAGE_EXT.test(f.extension);
}

/** PNG / JPEG images of the vault, with search and thumbnails. */
export class ImageSuggestModal extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private onPick: (file: TFile) => void
	) {
		super(app);
		this.setPlaceholder(t.image.placeholder);
		this.emptyStateText = t.image.empty;
	}

	getItems(): TFile[] {
		return this.app.vault
			.getFiles()
			.filter((f) => isLogoImage(f))
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	renderSuggestion(match: FuzzyMatch<TFile>, el: HTMLElement): void {
		el.addClass("pdfs-image-item");
		el.createEl("img", {
			cls: "pdfs-image-thumb",
			attr: { src: this.app.vault.getResourcePath(match.item), alt: "", loading: "lazy" },
		});
		const text = el.createDiv();
		text.createDiv({ text: match.item.name });
		if (match.item.parent && !match.item.parent.isRoot()) {
			text.createDiv({ cls: "pdfs-image-folder", text: match.item.parent.path });
		}
	}

	onChooseItem(file: TFile): void {
		this.onPick(file);
	}
}

/**
 * Lets the user pick an image on the computer and copies it into the vault (attachment folder
 * from Obsidian's settings). Returns the new file, or null if cancelled.
 */
export async function importImageFromComputer(app: App, sourceNotePath?: string): Promise<TFile | null> {
	if (!Platform.isDesktopApp) {
		new Notice(t.image.desktopOnly);
		return null;
	}
	const { fs, path, dialog } = desktop();
	if (!dialog) throw new Error(t.errors.noDialog);

	const res = await dialog.showOpenDialog({
		title: t.image.dialogTitle,
		filters: [{ name: t.image.filterName, extensions: ["png", "jpg", "jpeg"] }],
		properties: ["openFile"],
	});
	const src = res.filePaths?.[0];
	if (res.canceled || !src) return null;

	const stat = await fs.promises.stat(src);
	if (stat.size > MAX_IMAGE_BYTES) throw new UserError(t.image.tooLarge);
	const bytes = await fs.promises.readFile(src);
	if (!looksLikePngOrJpeg(bytes)) throw new UserError(t.image.invalid);

	const target = await app.fileManager.getAvailablePathForAttachment(path.basename(src), sourceNotePath);
	const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
	return app.vault.createBinary(target, buffer);
}

/** Checks the file signature, not only the extension. */
function looksLikePngOrJpeg(b: Uint8Array): boolean {
	const png = b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
	const jpg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
	return png || jpg;
}
