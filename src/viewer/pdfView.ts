import { FileView, TFile, ViewStateResult, WorkspaceLeaf, normalizePath, setIcon } from "obsidian";
import type PdfSetupPlugin from "../main";
import { Line, appliesToPage, footerLine, formatDate, headerLine } from "../pdf/headerFooter";
import { ALIGNS, ZONE_IMAGE_DEFAULT } from "../settings/model";
import { PdfDocument, PdfRenderTask, isCancelled, openPdf, renderRatio } from "../platform/pdfjs";
import { PdfOverrideModal } from "../ui/overrideModal";
import { MIN_INSET } from "../pdf/stamp";
import { describeError, logError } from "../export/errors";
import { t } from "../i18n";

export const VIEW_TYPE_PDF = "pdf-setup-viewer";

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
const ZOOM_STEP = 1.2;
const PAGE_GAP = 16; // px, must match the CSS

interface PageSlot {
	index: number;
	/** Page size at 100 % (1 PDF point = 1 CSS pixel) */
	width: number;
	height: number;
	el: HTMLElement;
	canvasHolder: HTMLElement;
	header: HTMLElement;
	footer: HTMLElement;
	visible: boolean;
	renderedScale: number;
	renderId: number;
	task: PdfRenderTask | null;
}

interface ViewerState {
	page?: number;
	scale?: number;
}

/** PDF viewer (continuous scroll, zoom) showing the header and footer over each page. */
export class PdfSetupView extends FileView {
	private pdf: PdfDocument | null = null;
	private slots: PageSlot[] = [];
	private scale = 1;
	private fitWidth = false;
	private showHeaderFooter: boolean;
	private currentPage = 1;
	private pendingState: ViewerState | null = null;
	private loadToken = 0;
	private observer: IntersectionObserver | null = null;
	private scrollFrame = 0;

	private scrollEl!: HTMLElement;
	private pagesEl!: HTMLElement;
	private pageInput!: HTMLInputElement;
	private pageCountEl!: HTMLElement;
	private zoomLabel!: HTMLElement;
	private headerFooterButton!: HTMLElement;
	private overrideButton!: HTMLElement;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: PdfSetupPlugin
	) {
		super(leaf);
		this.showHeaderFooter = true;
		this.buildUi();
	}

	getViewType() {
		return VIEW_TYPE_PDF;
	}
	getIcon() {
		return "file-text";
	}
	getDisplayText() {
		return this.file?.basename ?? "PDF";
	}
	canAcceptExtension(ext: string) {
		return ext === "pdf";
	}

	// ---------- Persistent state (page and zoom) ----------

	getState(): Record<string, unknown> {
		const state = super.getState();
		state.page = this.currentPage;
		state.scale = this.fitWidth ? 0 : this.scale;
		return state;
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		if (state && typeof state === "object") {
			const { page, scale } = state as Record<string, unknown>;
			if (typeof page === "number" || typeof scale === "number") {
				this.pendingState = {
					page: typeof page === "number" ? page : undefined,
					scale: typeof scale === "number" ? scale : undefined,
				};
			}
		}
		await super.setState(state, result);
	}

	// ---------- Interface ----------

	private buildUi() {
		this.contentEl.empty();
		this.contentEl.addClass("pdfs-view");
		const bar = this.contentEl.createDiv({ cls: "pdfs-toolbar" });

		this.button(bar, "chevron-up", t.viewer.previousPage, () => this.goToPage(this.currentPage - 1));
		this.pageInput = bar.createEl("input", { cls: "pdfs-page-input", type: "text" });
		this.registerDomEvent(this.pageInput, "change", () => {
			const n = parseInt(this.pageInput.value, 10);
			if (!isNaN(n)) this.goToPage(n);
			else this.pageInput.value = String(this.currentPage);
		});
		this.pageCountEl = bar.createSpan({ cls: "pdfs-page-count", text: "/ –" });
		this.button(bar, "chevron-down", t.viewer.nextPage, () => this.goToPage(this.currentPage + 1));
		bar.createDiv({ cls: "pdfs-sep" });

		this.button(bar, "zoom-out", t.viewer.zoomOut, () => this.setScale(this.scale / ZOOM_STEP));
		this.zoomLabel = bar.createEl("button", { cls: "pdfs-zoom-label", text: "100 %", attr: { "aria-label": t.viewer.resetZoom } });
		this.registerDomEvent(this.zoomLabel, "click", () => this.setScale(1));
		this.button(bar, "zoom-in", t.viewer.zoomIn, () => this.setScale(this.scale * ZOOM_STEP));
		this.button(bar, "move-horizontal", t.viewer.fitWidth, () => this.fitToWidth());
		bar.createDiv({ cls: "pdfs-sep" });

		this.headerFooterButton = this.button(bar, "panel-top", t.viewer.toggleHeaderFooter, () => this.toggleHeaderFooter());
		this.headerFooterButton.toggleClass("is-active", this.showHeaderFooter);
		this.overrideButton = this.button(bar, "pencil", t.viewer.ownHeaderFooter, () => this.editOverride());
		this.button(bar, "file-down", t.viewer.exportCopy, () => void this.exportCopy());

		this.scrollEl = this.contentEl.createDiv({ cls: "pdfs-scroll" });
		this.pagesEl = this.scrollEl.createDiv({ cls: "pdfs-pages" });

		this.registerDomEvent(this.scrollEl, "scroll", () => this.onScroll());
		this.registerDomEvent(
			this.scrollEl,
			"wheel",
			(e: WheelEvent) => {
				if (!e.ctrlKey && !e.metaKey) return;
				e.preventDefault();
				this.setScale(this.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
			},
			{ passive: false }
		);
	}

	private button(parent: HTMLElement, icon: string, label: string, onClick: () => void): HTMLElement {
		const b = parent.createEl("button", { cls: "clickable-icon pdfs-btn", attr: { "aria-label": label } });
		setIcon(b, icon);
		this.registerDomEvent(b, "click", onClick);
		return b;
	}

	// ---------- Loading ----------

	async onLoadFile(file: TFile): Promise<void> {
		const token = ++this.loadToken;
		this.closeDocument();

		let doc: PdfDocument;
		try {
			doc = await openPdf(new Uint8Array(await this.app.vault.readBinary(file)));
		} catch (e) {
			logError(e);
			if (token === this.loadToken) this.pagesEl.createDiv({ cls: "pdfs-error", text: t.viewer.cannotOpen(describeError(e)) });
			return;
		}
		if (token !== this.loadToken) {
			void doc.destroy();
			return;
		}
		this.pdf = doc;

		// Every page starts with the size of the first one, so a long PDF opens at once; a page
		// of another size is resized when it is first drawn (see renderSlot).
		const first = (await doc.getPage(1)).getViewport({ scale: 1 });
		if (token !== this.loadToken) return;

		this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), { root: this.scrollEl, rootMargin: "600px 0px" });
		this.slots = Array.from({ length: doc.numPages }, (_, index) => this.createSlot(index, first.width, first.height));
		this.pageCountEl.setText(`/ ${doc.numPages}`);

		const pending = this.pendingState;
		this.pendingState = null;
		// A PDF opens fitted to the width, unless the tab had its own zoom
		const initial = pending?.scale ?? 0;
		this.fitWidth = !initial;
		this.scale = initial ? clamp(initial, MIN_ZOOM, MAX_ZOOM) : this.computeFitScale();
		this.layout();
		this.slots.forEach((s) => this.observer?.observe(s.el));
		this.goToPage(pending?.page ?? 1);
	}

	async onUnloadFile(): Promise<void> {
		this.loadToken++;
		this.closeDocument();
		await Promise.resolve();
	}

	async onClose(): Promise<void> {
		this.loadToken++;
		this.closeDocument();
		await Promise.resolve();
	}

	private closeDocument() {
		if (this.scrollFrame) window.cancelAnimationFrame(this.scrollFrame);
		this.scrollFrame = 0;
		this.observer?.disconnect();
		this.observer = null;
		for (const s of this.slots) s.task?.cancel();
		this.slots = [];
		this.pagesEl.empty();
		void this.pdf?.destroy();
		this.pdf = null;
		this.currentPage = 1;
		this.pageInput.value = "";
		this.pageCountEl.setText("/ –");
	}

	private createSlot(index: number, width: number, height: number): PageSlot {
		const el = this.pagesEl.createDiv({ cls: "pdfs-page", attr: { "data-index": String(index) } });
		const canvasHolder = el.createDiv({ cls: "pdfs-page-canvas" });
		const header = el.createDiv({ cls: "pdfs-hf pdfs-header" });
		const footer = el.createDiv({ cls: "pdfs-hf pdfs-footer" });
		for (const zone of [header, footer]) {
			for (const align of ALIGNS) zone.createSpan({ cls: `pdfs-align-${align}` });
		}
		return { index, width, height, el, canvasHolder, header, footer, visible: false, renderedScale: 0, renderId: 0, task: null };
	}

	// ---------- Layout and zoom ----------

	/**
	 * Gives a page its real size once known. When the page is above the reading position, the
	 * scroll is shifted by the same amount, so what is on screen does not move.
	 */
	private resizeSlot(slot: PageSlot, width: number, height: number) {
		const before = slot.el.offsetHeight;
		const above = slot.el.offsetTop + before <= this.scrollEl.scrollTop;
		slot.width = width;
		slot.height = height;
		slot.el.setCssStyles({ width: `${width * this.scale}px`, height: `${height * this.scale}px` });
		if (above) this.scrollEl.scrollTop += slot.el.offsetHeight - before;
		if (this.fitWidth) {
			// A wider page changes the width to fit
			const fit = this.computeFitScale();
			if (Math.abs(fit - this.scale) > 1e-3) this.applyScale(fit);
		}
	}

	private layout() {
		for (const s of this.slots) s.el.setCssStyles({ width: `${s.width * this.scale}px`, height: `${s.height * this.scale}px` });
		this.zoomLabel.setText(`${Math.round(this.scale * 100)} %`);
		this.refreshOverlays();
	}

	private computeFitScale(): number {
		const available = this.scrollEl.clientWidth - 2 * PAGE_GAP;
		const widest = Math.max(1, ...this.slots.map((s) => s.width));
		return available > 0 ? clamp(available / widest, MIN_ZOOM, MAX_ZOOM) : 1;
	}

	fitToWidth() {
		this.fitWidth = true;
		this.applyScale(this.computeFitScale());
	}

	setScale(scale: number) {
		this.fitWidth = false;
		this.applyScale(scale);
	}

	private applyScale(scale: number) {
		scale = clamp(scale, MIN_ZOOM, MAX_ZOOM);
		if (!this.slots.length || Math.abs(scale - this.scale) < 1e-3) {
			this.scale = scale;
			this.zoomLabel.setText(`${Math.round(scale * 100)} %`);
			return;
		}
		// Keep the reading position
		const anchor = this.slots[this.currentPage - 1];
		const ratio = anchor ? (this.scrollEl.scrollTop - anchor.el.offsetTop) / anchor.el.offsetHeight : 0;
		this.scale = scale;
		this.layout();
		if (anchor) this.scrollEl.scrollTop = anchor.el.offsetTop + ratio * anchor.el.offsetHeight;
		for (const s of this.slots) if (s.visible) void this.renderSlot(s);
	}

	onResize() {
		if (this.fitWidth && this.slots.length) this.applyScale(this.computeFitScale());
	}

	// ---------- Navigation ----------

	goToPage(page: number) {
		if (!this.slots.length) return;
		page = clamp(Math.round(page), 1, this.slots.length);
		this.scrollEl.scrollTo({ top: this.slots[page - 1].el.offsetTop - PAGE_GAP / 2 });
		this.setCurrentPage(page);
	}

	private setCurrentPage(page: number) {
		this.currentPage = page;
		if (activeDocument.activeElement !== this.pageInput) this.pageInput.value = String(page);
	}

	private onScroll() {
		if (this.scrollFrame) return;
		this.scrollFrame = window.requestAnimationFrame(() => {
			this.scrollFrame = 0;
			const mark = this.scrollEl.scrollTop + this.scrollEl.clientHeight * 0.3;
			let page = 1;
			for (const s of this.slots) {
				if (s.el.offsetTop <= mark) page = s.index + 1;
				else break;
			}
			if (page !== this.currentPage) this.setCurrentPage(page);
		});
	}

	// ---------- Lazy rendering ----------

	private onIntersect(entries: IntersectionObserverEntry[]) {
		for (const entry of entries) {
			const slot = this.slots[Number(entry.target.getAttribute("data-index"))];
			if (!slot) continue;
			slot.visible = entry.isIntersecting;
			if (slot.visible) void this.renderSlot(slot);
			else this.releaseSlot(slot);
		}
	}

	private releaseSlot(slot: PageSlot) {
		slot.renderId++;
		slot.task?.cancel();
		slot.task = null;
		slot.canvasHolder.empty();
		slot.renderedScale = 0;
	}

	private async renderSlot(slot: PageSlot) {
		if (!this.pdf || slot.renderedScale === this.scale) return;
		const id = ++slot.renderId;
		slot.task?.cancel();
		slot.task = null;

		const page = await this.pdf.getPage(slot.index + 1);
		if (id !== slot.renderId) return;
		const natural = page.getViewport({ scale: 1 });
		if (Math.abs(natural.width - slot.width) > 0.5 || Math.abs(natural.height - slot.height) > 0.5) this.resizeSlot(slot, natural.width, natural.height);
		const scale = this.scale;

		const viewport = page.getViewport({ scale });
		const ratio = renderRatio(viewport.width, viewport.height);
		const canvas = createEl("canvas");
		canvas.width = Math.floor(viewport.width * ratio);
		canvas.height = Math.floor(viewport.height * ratio);
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const task = page.render({ canvasContext: ctx, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
		slot.task = task;
		try {
			await task.promise;
		} catch (e) {
			if (!isCancelled(e)) logError(e);
			return;
		}
		if (id !== slot.renderId) return;
		slot.task = null;
		slot.canvasHolder.empty();
		slot.canvasHolder.appendChild(canvas);
		slot.renderedScale = scale;
	}

	// ---------- Header and footer ----------

	toggleHeaderFooter() {
		this.showHeaderFooter = !this.showHeaderFooter;
		this.headerFooterButton.toggleClass("is-active", this.showHeaderFooter);
		this.refreshOverlays();
	}

	/** Updates header and footer text and size (also called after settings changes). */
	refreshOverlays() {
		const s = this.plugin.getEffectiveSettings(this.file);
		this.overrideButton.toggleClass("is-active", !!this.file && this.plugin.hasFileOverride(this.file));
		const k = this.scale;
		this.pagesEl.setCssProps({
			"--pdfs-font-size": `${s.fontSize * k}px`,
			"--pdfs-margin-v": `${s.marginVertical * k}px`,
			"--pdfs-margin-h": `${Math.max(MIN_INSET, s.marginHorizontal) * k}px`,
			"--pdfs-color": s.color,
		});

		const date = formatDate(s);
		const title = this.file?.basename ?? "";
		for (const slot of this.slots) {
			const show = this.showHeaderFooter && appliesToPage(s, slot.index);
			slot.header.toggleClass("is-hidden", !show);
			slot.footer.toggleClass("is-hidden", !show);
			if (!show) continue;
			const ctx = { page: slot.index + 1, pages: this.slots.length, title, date };
			this.fillLine(slot.header, headerLine(s, ctx), k);
			this.fillLine(slot.footer, footerLine(s, ctx), k);
		}
	}

	/** Fills the three positions of a header or footer: logo (if any) then text. */
	private fillLine(el: HTMLElement, line: Line, scale: number) {
		ALIGNS.forEach((align, i) => {
			const span = el.children[i];
			if (!span?.instanceOf(HTMLElement)) return;
			span.empty();
			const zone = line.find((z) => z.align === align);
			if (!zone) return;
			if (zone.image) {
				const file = this.app.vault.getAbstractFileByPath(normalizePath(zone.image));
				if (file instanceof TFile) {
					const img = span.createEl("img", { cls: "pdfs-hf-logo", attr: { src: this.app.vault.getResourcePath(file), alt: "" } });
					img.setCssStyles({ height: `${(zone.imageHeight ?? ZONE_IMAGE_DEFAULT) * scale}px` });
				}
			}
			if (zone.text) span.createSpan({ text: zone.text });
		});
	}

	editOverride() {
		if (this.file) new PdfOverrideModal(this.app, this.plugin, this.file).open();
	}

	async exportCopy() {
		if (!this.file) return;
		const created = await this.plugin.exportPdfCopy(this.file);
		if (created) await this.app.workspace.getLeaf("tab").openFile(created);
	}
}



function clamp(v: number, min: number, max: number) {
	return Math.min(max, Math.max(min, v));
}
