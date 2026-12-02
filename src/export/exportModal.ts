import { App, ButtonComponent, Modal, Notice, Setting, TFile, debounce, setIcon } from "obsidian";
import type PdfSetupPlugin from "../main";
import { CUSTOM_MARGIN_KEYS, CUSTOM_MAX_MM, CUSTOM_MIN_MM, FileOverride, MARGIN_MAX_MM, MARGIN_PRESETS, MarginPreset, OVERRIDE_KEYS, OverrideKey, PdfSetupSettings, Zone } from "../settings/model";
import { COVER_FIELDS, FieldAccess, FieldDef, HEADER_FOOTER_FIELDS, renderField } from "../ui/fields";
import { marginsMm, pageOptions } from "../pdf/pageOptions";
import { stampPdf } from "../pdf/stamp";
import { StaleRequestError, generateNotePdf } from "./obsidianPrint";
import { PdfDocument, openPdf, renderPageToCanvas } from "../platform/pdfjs";
import { desktop } from "../platform/desktop";
import { describeError } from "./errors";
import { t } from "../i18n";

/** Open or folded sections of the export dialog, remembered while Obsidian runs. */
const sectionState = new Map<string, boolean>();

interface PreviewPage {
	el: HTMLElement;
	/** width / height */
	ratio: number;
	rendered: boolean;
}

/**
 * Export dialog for notes: page options, header and footer, cover page, and a REAL preview.
 * The note is laid out by Obsidian's own engine, then header, footer and cover are added.
 * The saved file is exactly the one displayed.
 */
export class ExportModal extends Modal {
	/** Working copy of the header, footer and cover fields */
	private values: FileOverride = {};

	private base: { key: string; bytes: Uint8Array } | null = null;
	private stamped: Uint8Array | null = null;
	/** Change counter taken into account by `stamped` */
	private stampedVersion = -1;
	private version = 0;
	private token = 0;
	private refreshing: Promise<void> | null = null;
	private pdf: PdfDocument | null = null;
	private pages: PreviewPage[] = [];
	private observer: IntersectionObserver | null = null;
	private current = 0;
	private closed = false;
	private warnedLogo = "";
	private scrollFrame = 0;

	private statusEl!: HTMLElement;
	private scrollEl!: HTMLElement;
	private labelEl!: HTMLElement;
	private coverFieldsEl!: HTMLElement;
	/** Refreshes the summaries shown next to the section titles */
	private summaries: (() => void)[] = [];
	/** Shows or hides fields that depend on another field (custom title size…) */
	private conditional: (() => void)[] = [];
	private exportBtn!: ButtonComponent;

	private scheduleRefresh = debounce(() => void this.refresh(), 300, true);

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

	/** Global settings + working copy */
	private effective(): PdfSetupSettings {
		return { ...this.plugin.settings, ...this.values };
	}

	onOpen() {
		this.modalEl.addClass("pdfs-modal");
		this.setTitle(t.exportModal.title(this.file.basename));

		const wrap = this.contentEl.createDiv({ cls: "pdfs-layout" });
		const side = wrap.createDiv({ cls: "pdfs-layout-preview" });
		const form = wrap.createDiv({ cls: "pdfs-layout-form" });
		this.buildPreview(side);
		this.buildForm(form);
		this.buildFooter(this.contentEl.createDiv({ cls: "pdfs-modal-footer" }));
		// Focus the preview rather than the first button (no focus ring on open);
		// the arrow and page keys then scroll through the pages.
		window.setTimeout(() => this.scrollEl.focus({ preventScroll: true }), 0);
		void this.refresh();
	}

	onClose() {
		this.closed = true;
		this.token++;
		this.scheduleRefresh.cancel();
		if (this.scrollFrame) window.cancelAnimationFrame(this.scrollFrame);
		this.observer?.disconnect();
		void this.pdf?.destroy();
		this.pdf = null;
		this.contentEl.empty();
	}

	// ---------- Form ----------

	/**
	 * Sections are folded by default and show a short summary of their values, so the dialog
	 * stays readable. Options rarely changed per export live in the plugin settings instead.
	 */
	private buildForm(form: HTMLElement) {
		const s = this.plugin.settings;
		const pageChanged = () => {
			void this.plugin.saveSettings();
			this.changed(true);
		};

		const page = this.section(form, "page", t.exportModal.page, () => {
			const orientation = s.landscape ? t.exportModal.landscape : t.exportModal.portrait;
			const size = s.pageSize === "Custom" ? `${s.customWidth} × ${s.customHeight} mm` : s.pageSize;
			const margins =
				s.marginPreset === "custom"
					? `${s.customMarginTop}/${s.customMarginBottom}/${s.customMarginLeft}/${s.customMarginRight} mm`
					: t.marginsShort[s.marginPreset];
			return `${size} · ${orientation} · ${margins}`;
		});
		let customRow: Setting | null = null;
		new Setting(page).setName(t.exportModal.size).addDropdown((d) => {
			d.addOptions(t.paperSizes);
			d.setValue(s.pageSize).onChange((v) => {
				s.pageSize = v;
				customRow?.settingEl.toggleClass("pdfs-hidden", v !== "Custom");
				pageChanged();
			});
		});
		customRow = this.customSizeRow(page, pageChanged);
		customRow.settingEl.toggleClass("pdfs-hidden", s.pageSize !== "Custom");
		new Setting(page).setName(t.exportModal.orientation).addDropdown((d) =>
			d
				.addOptions({ portrait: t.exportModal.portrait, landscape: t.exportModal.landscape })
				.setValue(s.landscape ? "landscape" : "portrait")
				.onChange((v) => {
					s.landscape = v === "landscape";
					pageChanged();
				})
		);
		new Setting(page)
			.setName(t.settings.margins)
			.addDropdown((d) => {
				for (const m of MARGIN_PRESETS) d.addOption(m, t.margins[m]);
				d.setValue(s.marginPreset).onChange((v) => {
					s.marginPreset = v as MarginPreset;
					marginRow.settingEl.toggleClass("pdfs-hidden", v !== "custom");
					pageChanged();
				});
			});
		const marginRow = this.customMarginRow(page, pageChanged);
		marginRow.settingEl.toggleClass("pdfs-hidden", s.marginPreset !== "custom");

		const headerFooter = this.section(form, "headerFooter", t.settings.headerFooterHeading, () => {
			const texts = (zones: Zone[] | undefined) => (zones ?? []).map((z) => z.text.trim()).filter(Boolean).join(" · ") || t.exportModal.none;
			return `${texts(this.values.header)}  /  ${texts(this.values.footer)}`;
		});
		this.fields(headerFooter, HEADER_FOOTER_FIELDS);

		const cover = this.section(form, "cover", t.settings.coverHeading, () =>
			this.values.coverEnabled ? t.coverStyles[this.values.coverStyle ?? "classic"] : t.settings.off
		);
		const pick = (keys: OverrideKey[]) => COVER_FIELDS.filter((f) => keys.includes(f.key));
		this.fields(cover, pick(["coverEnabled"]));
		// Details only show when the cover page is on; less common ones are folded once more
		this.coverFieldsEl = cover.createDiv({ cls: "pdfs-cover-fields" });
		this.fields(this.coverFieldsEl, pick(["coverStyle", "coverTitle", "coverSubtitle", "coverAuthor", "coverDate"]));
		const more = this.coverFieldsEl.createEl("details", { cls: "pdfs-subsection" });
		more.open = sectionState.get("coverMore") ?? false;
		more.createEl("summary", { cls: "pdfs-subsection-title", text: t.exportModal.moreOptions });
		more.addEventListener("toggle", () => sectionState.set("coverMore", more.open));
		this.fields(more, pick(["coverColor", "coverTitleSize", "coverTitleSizeCustom", "coverLogo", "coverLogoAlign"]));
		this.updateCoverVisibility();

	}

	/** Top, bottom, left and right margins in millimetres, shown when the margins are Custom. */
	private customMarginRow(container: HTMLElement, onChange: () => void): Setting {
		const s = this.plugin.settings;
		const row = new Setting(container).setName(t.exportModal.customMargins).setDesc(t.exportModal.customMarginsDesc(MARGIN_MAX_MM));
		row.settingEl.addClass("pdfs-custom-margins");
		const grid = row.controlEl.createDiv({ cls: "pdfs-margin-grid" });
		const labels = [t.exportModal.top, t.exportModal.bottom, t.exportModal.left, t.exportModal.right];
		CUSTOM_MARGIN_KEYS.forEach((key, i) => {
			const cell = grid.createEl("label", { cls: "pdfs-margin-cell" });
			cell.createSpan({ cls: "pdfs-unit", text: labels[i] ?? "" });
			const input = cell.createEl("input", { attr: { type: "number", min: "0", max: String(MARGIN_MAX_MM), step: "0.1" } });
			input.value = String(s[key]);
			input.addEventListener("change", () => {
				const n = Number(input.value);
				if (!Number.isFinite(n) || n < 0 || n > MARGIN_MAX_MM) {
					input.value = String(s[key]);
					return;
				}
				s[key] = Math.round(n * 10) / 10;
				onChange();
			});
		});
		return row;
	}

	/** Width × height in millimetres, shown when the size is Custom. */
	private customSizeRow(container: HTMLElement, onChange: () => void): Setting {
		const s = this.plugin.settings;
		const row = new Setting(container).setName(t.exportModal.customSize).setDesc(t.exportModal.customSizeDesc(CUSTOM_MIN_MM, CUSTOM_MAX_MM));
		row.settingEl.addClass("pdfs-custom-size");
		// Applied when leaving the field or pressing Enter: no new layout for each digit typed
		const input = (key: "customWidth" | "customHeight", label: string) =>
			row.addText((c) => {
				const el = c.inputEl;
				el.type = "number";
				el.min = String(CUSTOM_MIN_MM);
				el.max = String(CUSTOM_MAX_MM);
				el.setAttr("aria-label", label);
				c.setValue(String(s[key]));
				el.addEventListener("change", () => {
					const n = Number(el.value);
					if (!Number.isFinite(n) || n < CUSTOM_MIN_MM || n > CUSTOM_MAX_MM) {
						el.value = String(s[key]);
						return;
					}
					s[key] = Math.round(n);
					el.value = String(s[key]);
					onChange();
				});
			});
		input("customWidth", t.exportModal.width);
		row.controlEl.createSpan({ cls: "pdfs-times", text: "×" });
		input("customHeight", t.exportModal.height);
		row.controlEl.createSpan({ cls: "pdfs-unit", text: "mm" });
		return row;
	}

	/**
	 * Foldable section; returns its body. Folded by default; whether it is open is remembered
	 * while Obsidian runs. The summary next to the title is refreshed after each change.
	 */
	private section(form: HTMLElement, id: string, title: string, summary: () => string): HTMLElement {
		const details = form.createEl("details", { cls: "pdfs-section" });
		details.open = sectionState.get(id) ?? false;
		const head = details.createEl("summary", { cls: "pdfs-section-title" });
		head.createSpan({ text: title });
		const value = head.createSpan({ cls: "pdfs-section-summary" });
		const update = () => value.setText(summary());
		this.summaries.push(update);
		update();
		details.addEventListener("toggle", () => sectionState.set(id, details.open));
		return details.createDiv({ cls: "pdfs-section-body" });
	}

	/** The buttons stay visible at the bottom of the dialog; only the settings column scrolls. */
	private buildFooter(footer: HTMLElement) {
		this.exportBtn = new ButtonComponent(footer)
			.setButtonText(t.exportModal.export)
			.setCta()
			.onClick(() => void this.doExport());
		// Same order as Obsidian's own export dialog: main action, then Cancel
		new ButtonComponent(footer).setButtonText(t.common.cancel).onClick(() => this.close());
	}

	private fields(container: HTMLElement, defs: FieldDef[]) {
		const values = this.values as Record<string, unknown>;
		const access: FieldAccess = {
			get: (key: OverrideKey) => values[key],
			set: (key: OverrideKey, value: string | boolean | number | Zone[]) => {
				values[key] = value;
				if (key === "coverEnabled") this.updateCoverVisibility();
				// Typing waits for a pause; choices refresh at once
				const def = defs.find((d) => d.key === key);
				this.changed(!def || !["text", "zones", "number"].includes(def.type));
			},
		};
		for (const def of defs) {
			const setting = renderField(container, def, access, { app: this.app, sourcePath: this.file.path });
			const when = def.visibleWhen;
			if (when) this.conditional.push(() => setting.settingEl.toggleClass("pdfs-hidden", !when((k) => values[k])));
		}
		for (const update of this.conditional) update();
	}

	private updateCoverVisibility() {
		this.coverFieldsEl.toggleClass("pdfs-hidden", !this.values.coverEnabled);
	}

	private changed(immediate: boolean) {
		this.version++;
		for (const update of this.summaries) update();
		for (const update of this.conditional) update();
		if (immediate) {
			this.scheduleRefresh.cancel();
			void this.refresh();
		} else {
			this.scheduleRefresh();
		}
	}

	// ---------- Preview ----------

	private buildPreview(side: HTMLElement) {
		// Page number on the left; previous, next and enlarge grouped on the right
		const nav = side.createDiv({ cls: "pdfs-pv-nav" });
		this.labelEl = nav.createDiv({ cls: "pdfs-pv-label", text: t.preview.title });
		this.iconButton(nav, "chevron-up", t.preview.previous, () => this.scrollToPage(this.current - 1));
		this.iconButton(nav, "chevron-down", t.preview.next, () => this.scrollToPage(this.current + 1));
		this.iconButton(nav, "maximize-2", t.preview.zoom, () => {
			this.modalEl.toggleClass("is-zoomed", !this.modalEl.hasClass("is-zoomed"));
			// Page width changed: draw the pages again at the new size
			window.setTimeout(() => this.pdf && void this.layoutPages(this.pdf, this.token), 50);
		});

		const stage = side.createDiv({ cls: "pdfs-pv-stage" });
		this.scrollEl = stage.createDiv({ cls: "pdfs-pv-scroll", attr: { tabindex: "-1" } });
		this.statusEl = stage.createDiv({ cls: "pdfs-pv-status" });
		this.scrollEl.addEventListener("scroll", () => this.onScroll());
	}

	private iconButton(parent: HTMLElement, icon: string, label: string, onClick: () => void) {
		const b = parent.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
		setIcon(b, icon);
		b.addEventListener("click", onClick);
	}

	private setStatus(text: string | null, isError = false) {
		this.statusEl.toggleClass("is-visible", !!text);
		this.statusEl.toggleClass("is-error", isError);
		this.statusEl.setText(text ?? "");
	}

	/** Rebuilds the preview; the note is laid out again only when page options changed. */
	private refresh(): Promise<void> {
		const p = this.doRefresh();
		this.refreshing = p;
		return p;
	}

	private async doRefresh(): Promise<void> {
		const token = ++this.token;
		const version = this.version;
		const s = this.effective();
		try {
			const opts = pageOptions(s);
			const key = `${JSON.stringify(opts)}:${this.file.stat.mtime}:${this.file.stat.size}`;
			if (!this.base || this.base.key !== key) {
				this.setStatus(t.preview.layingOut);
				const bytes = await generateNotePdf(this.app, this.file, opts, () => token !== this.token || this.closed);
				this.base = { key, bytes };
				if (token !== this.token) return;
			}
			this.setStatus(t.preview.stamping);
			const logo = s.coverEnabled ? await this.plugin.readLogo(s.coverLogo) : null;
			const logoPath = s.coverLogo.trim();
			if (s.coverEnabled && logoPath && !logo && this.warnedLogo !== logoPath) {
				this.warnedLogo = logoPath;
				new Notice(t.image.missing(logoPath));
			}
			// Header and footer line up with the page margins, like in a word processor
			const mm = marginsMm(s);
			const insets = { left: (mm.left * 72) / 25.4, right: (mm.right * 72) / 25.4 };
			const stamped = await stampPdf(this.base.bytes, s, this.file.basename, { cover: true, logo, insets });
			if (token !== this.token) return;
			this.stamped = stamped;
			this.stampedVersion = version;

			const doc = await openPdf(stamped);
			if (token !== this.token) {
				void doc.destroy();
				return;
			}
			await this.layoutPages(doc, token);
			if (token === this.token) this.setStatus(null);
		} catch (e) {
			if (e instanceof StaleRequestError || token !== this.token) return;
			console.error("[pdf-setup]", e);
			if (!this.closed) this.setStatus(t.preview.failed(describeError(e)), true);
		}
	}

	/**
	 * Shows all pages one below the other. The pages in view are drawn before the old preview
	 * is replaced (no blank flash), the others as they scroll into view.
	 */
	private async layoutPages(doc: PdfDocument, token: number) {
		const width = Math.floor(Math.max(200, this.scrollEl.clientWidth - 24));
		const ratios: number[] = [];
		for (let i = 1; i <= doc.numPages; i++) {
			const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
			ratios.push(vp.width / vp.height);
		}
		const discard = () => {
			if (doc !== this.pdf) void doc.destroy();
		};
		if (token !== this.token) return discard();

		const list = createDiv({ cls: "pdfs-pv-pages" });
		const pages: PreviewPage[] = ratios.map((ratio, i) => {
			const el = list.createDiv({ cls: "pdfs-pv-page", attr: { "data-index": String(i) } });
			el.setCssStyles({ width: `${width}px`, height: `${width / ratio}px` });
			return { el, ratio, rendered: false };
		});

		// Draw the pages that will be visible at the current scroll position first
		const scrollTop = this.scrollEl.scrollTop;
		const viewHeight = this.scrollEl.clientHeight || 600;
		let top = 12;
		for (const [i, page] of pages.entries()) {
			const height = width / page.ratio;
			if (top + height >= scrollTop && top <= scrollTop + viewHeight) await this.drawPage(doc, i, page, width);
			top += height + 12;
			if (token !== this.token) return discard();
		}

		if (this.pdf !== doc) void this.pdf?.destroy();
		this.pdf = doc;
		this.pages = pages;
		this.observer?.disconnect();
		this.scrollEl.empty();
		this.scrollEl.appendChild(list);
		this.scrollEl.scrollTop = scrollTop;

		this.observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					const i = Number(entry.target.getAttribute("data-index"));
					const page = this.pages[i];
					if (page && !page.rendered && this.pdf === doc) void this.drawPage(doc, i, page, width);
				}
			},
			{ root: this.scrollEl, rootMargin: "400px 0px" }
		);
		pages.forEach((p) => this.observer?.observe(p.el));
		this.updateCurrentPage();
	}

	private async drawPage(doc: PdfDocument, index: number, page: PreviewPage, width: number) {
		page.rendered = true;
		const canvas = await renderPageToCanvas(doc, index + 1, width);
		if (canvas) page.el.replaceChildren(canvas);
		else page.rendered = false;
	}

	private onScroll() {
		if (this.scrollFrame) return;
		this.scrollFrame = window.requestAnimationFrame(() => {
			this.scrollFrame = 0;
			this.updateCurrentPage();
		});
	}

	private updateCurrentPage() {
		const mark = this.scrollEl.scrollTop + this.scrollEl.clientHeight * 0.4;
		let current = 0;
		for (const [i, page] of this.pages.entries()) {
			if (page.el.offsetTop <= mark) current = i;
			else break;
		}
		this.current = current;
		const total = this.pages.length;
		if (total) this.labelEl.setText(t.preview.pageLabel(this.effective().coverEnabled && current === 0, current + 1, total));
	}

	private scrollToPage(i: number) {
		const page = this.pages[Math.max(0, Math.min(this.pages.length - 1, i))];
		if (page) this.scrollEl.scrollTo({ top: page.el.offsetTop - 12, behavior: "smooth" });
	}

	// ---------- Export ----------

	private async doExport() {
		this.exportBtn.setDisabled(true).setButtonText(t.exportModal.preparing);
		try {
			// Make sure the displayed PDF matches the latest settings
			this.scheduleRefresh.cancel();
			if (this.stampedVersion !== this.version || !this.stamped) await this.refresh();
			else if (this.refreshing) await this.refreshing;
			const bytes = this.stamped;
			if (!bytes || this.stampedVersion !== this.version) throw new Error(t.errors.generation);

			const { fs, path, dialog, shell } = desktop();
			if (!dialog) throw new Error(t.errors.noDialog);
			const s = this.plugin.settings;
			const name = `${this.file.basename}.pdf`;
			const res = await dialog.showSaveDialog({
				defaultPath: s.lastExportDir ? path.join(s.lastExportDir, name) : name,
				filters: [{ name: "PDF", extensions: ["pdf"] }],
				properties: ["showOverwriteConfirmation", "createDirectory"],
			});
			if (res.canceled || !res.filePath) return;
			const target = /\.pdf$/i.test(res.filePath) ? res.filePath : `${res.filePath}.pdf`;

			await fs.promises.writeFile(target, bytes);
			s.lastExportDir = path.dirname(target);
			await this.persist();
			new Notice(t.exportModal.exported(target));
			if (s.openAfterExport) shell?.openPath(target).catch((e: unknown) => console.error("[pdf-setup]", e));
			this.close();
		} catch (e) {
			console.error("[pdf-setup]", e);
			new Notice(t.exportModal.failed(describeError(e)));
		} finally {
			if (!this.closed) this.exportBtn.setDisabled(false).setButtonText(t.exportModal.export);
		}
	}

	/** Remembers the note's own header, footer and cover page (only what differs from the defaults). */
	private async persist() {
		await this.plugin.rememberFileSettings(this.file.path, this.values);
	}
}
