import { App, ButtonComponent, DropdownComponent, Modal, Notice, Setting, TFile, debounce, setIcon } from "obsidian";
import type PdfSetupPlugin from "../main";
import { CUSTOM_MARGIN_KEYS, CUSTOM_MAX_MM, CUSTOM_MIN_MM, DEFAULT_SETTINGS, FileOverride, MARGIN_MAX_MM, MARGIN_PRESETS, MarginPreset, OVERRIDE_KEYS, OverrideKey, PROFILE_KEYS, PdfSetupSettings, Profile, ProfileValues, Zone, profileValues, sameProfileName, COVER_STYLES, CoverStyle } from "../settings/model";
import { NameModal } from "../ui/nameModal";
import { COVER_FIELDS, FieldAccess, FieldDef, HEADER_FOOTER_FIELDS, WATERMARK_FIELDS, renderField } from "../ui/fields";
import { maxLogoHeight, pageOptions } from "../pdf/pageOptions";
import { stampPdf } from "../pdf/stamp";
import { fileNameFrom, formatDate, noteProps } from "../pdf/headerFooter";
import { StaleRequestError, generateNotePdf } from "./obsidianPrint";
import { PdfDocument, openPdf, renderPageToCanvas } from "../platform/pdfjs";
import { desktop, openWithSystem } from "../platform/desktop";
import { describeError, logError } from "./errors";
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
/** Preview zoom levels, relative to the whole page in view */
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** The plugin's default settings, as a profile ("Default settings" and new profiles). */
function defaultValues(): ProfileValues {
	return profileValues(DEFAULT_SETTINGS);
}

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
	/** Preview zoom: 1 = the whole page fits in view, 2 = twice as large, and so on */
	private zoom = 1;
	private zoomLabel!: HTMLElement;
	private closed = false;
	private warnedLogo = "";
	private scrollFrame = 0;

	private statusEl!: HTMLElement;
	private scrollEl!: HTMLElement;
	private labelEl!: HTMLElement;
	private pageInput!: HTMLInputElement;
	private pageTotalEl!: HTMLElement;
	private coverFieldsEl!: HTMLElement;
	/** Refreshes the summaries shown next to the section titles */
	private summaries: (() => void)[] = [];
	/** Shows or hides fields that depend on another field (custom title size…) */
	private conditional: (() => void)[] = [];
	/** Refresh the logo height limits when the page margins change */
	private marginWatchers: (() => void)[] = [];
	private formEl!: HTMLElement;
	/** Profile last chosen or saved in this dialog ("" = none) */
	private selectedProfile = "";
	private profileDropdown: DropdownComponent | null = null;
	private profileUpdateEl: HTMLElement | null = null;
	private resetEl: HTMLElement | null = null;
	private exportBtn!: ButtonComponent;

	private scheduleRefresh = debounce(() => void this.refresh(), 300, true);
	private scheduleJump = debounce((jump: () => void) => jump(), 250, true);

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

	/** Starting point (settings and default profile) + working copy */
	private effective(): PdfSetupSettings {
		return { ...this.plugin.baseSettings(), ...this.values };
	}

	onOpen() {
		this.modalEl.addClass("pdfs-modal");
		this.setTitle(t.exportModal.title(this.file.basename));

		const wrap = this.contentEl.createDiv({ cls: "pdfs-layout" });
		const side = wrap.createDiv({ cls: "pdfs-layout-preview" });
		const form = wrap.createDiv({ cls: "pdfs-layout-form" });
		this.buildPreview(side);
		this.formEl = form;
		// A note without settings of its own starts from the default profile, page included
		const preset = this.plugin.defaultProfile();
		if (preset && !this.plugin.hasFileOverride(this.file)) this.applyProfileValues(preset);
		// A note exported with a profile and not changed since shows that profile; a note with
		// the default settings shows "Default settings", even if a profile has the same values
		this.selectedProfile = this.isDefault() ? "" : (this.matchingProfile()?.name ?? "");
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
		this.scheduleJump.cancel();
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
		this.buildProfileRow(form);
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
		// Fields in the order given here
		const pick = (keys: OverrideKey[]) => keys.flatMap((k) => COVER_FIELDS.filter((f) => f.key === k));
		this.fields(cover, pick(["coverEnabled"]));
		// Details only show when the cover page is on, grouped in small titled blocks
		this.coverFieldsEl = cover.createDiv({ cls: "pdfs-cover-fields" });
		this.styleBlock(this.block(this.coverFieldsEl, t.coverBlocks.style));
		this.fields(this.block(this.coverFieldsEl, t.coverBlocks.text), pick(["coverTitle", "coverSubtitle", "coverAuthor", "coverDate", "coverTitleSize", "coverTitleSizeCustom"]));
		this.fields(this.block(this.coverFieldsEl, t.coverBlocks.colors), pick(["coverColor", "coverGradient", "coverColor2"]));
		this.fields(this.block(this.coverFieldsEl, t.coverBlocks.logo1), pick(["coverLogo", "coverLogoSize", "coverLogoAlign", "coverLogoX", "coverLogoY"]));
		this.fields(this.block(this.coverFieldsEl, t.coverBlocks.logo2), pick(["coverLogo2", "coverLogo2Size", "coverLogo2Align", "coverLogo2X", "coverLogo2Y"]));
		this.fields(this.block(this.coverFieldsEl, t.coverBlocks.numbering), pick(["coverCounts"]));
		this.updateCoverVisibility();

		const watermark = this.section(form, "watermark", t.settings.watermarkHeading, () => this.values.watermarkText?.trim() || t.settings.off);
		this.fields(watermark, WATERMARK_FIELDS);

	}

	// ---------- Profiles ----------


	/** Profile menu, "update profile" and "save as profile" buttons, above the sections. */
	private buildProfileRow(form: HTMLElement) {
		const row = new Setting(form).setName(t.profiles.label).setClass("pdfs-profile-row");
		row.addDropdown((d) => {
			this.profileDropdown = d;
			d.onChange((name) => {
				// "Default settings" puts everything back to the plugin's defaults
				const profile = this.plugin.settings.profiles.find((p) => p.name === name) ?? { name: "", values: defaultValues() };
				this.applyProfile(profile);
			});
		});
		row.addExtraButton((b) => {
			b.setIcon("rotate-ccw")
				.setTooltip(t.profiles.reset)
				.onClick(() => this.applyProfile({ name: "", values: defaultValues() }));
			this.resetEl = b.extraSettingsEl;
		});
		row.addExtraButton((b) => {
			b.setIcon("save")
				.setTooltip(t.profiles.update)
				.onClick(() => void this.updateSelectedProfile());
			this.profileUpdateEl = b.extraSettingsEl;
		});
		row.addExtraButton((b) =>
			b
				.setIcon("plus")
				.setTooltip(t.profiles.saveAs)
				.onClick(() => this.saveAsProfile())
		);
		this.updateProfileState();
	}

	/** The profile settings shown in this dialog right now. */
	private currentProfileValues(): ProfileValues {
		return profileValues(this.effective());
	}

	/** True when the dialog holds exactly the plugin's default settings. */
	private isDefault(): boolean {
		return JSON.stringify(this.currentProfileValues()) === JSON.stringify(defaultValues());
	}

	/** The profile with exactly these settings; the chosen one first, when several match. */
	private matchingProfile(): Profile | undefined {
		const current = JSON.stringify(this.currentProfileValues());
		const same = (p: Profile) => JSON.stringify(p.values) === current;
		const profiles = this.plugin.settings.profiles;
		const chosen = profiles.find((p) => p.name === this.selectedProfile);
		return chosen && same(chosen) ? chosen : profiles.find(same);
	}

	/**
	 * Fills the profile menu: "Default settings" first (the plugin's defaults, like a built-in
	 * profile that cannot be changed), then the user's profiles. The chosen entry shows
	 * "(modified)" when the settings differ from it; the update button only shows for a
	 * user's profile.
	 */
	private updateProfileState() {
		const d = this.profileDropdown;
		if (!d) return;
		// The chosen entry only changes when the user picks another one in the menu
		const profiles = this.plugin.settings.profiles;
		const selected = profiles.find((p) => p.name === this.selectedProfile);
		if (!selected) this.selectedProfile = "";
		const current = JSON.stringify(this.currentProfileValues());
		const modified = current !== JSON.stringify(selected ? selected.values : defaultValues());

		d.selectEl.empty();
		d.addOption("", !selected && modified ? t.profiles.modified(t.profiles.none) : t.profiles.none);
		for (const p of profiles) d.addOption(p.name, p === selected && modified ? t.profiles.modified(p.name) : p.name);
		d.setValue(selected ? selected.name : "");
		this.profileUpdateEl?.toggleClass("pdfs-hidden", !(selected && modified));
		// Reset only when there is something to reset
		this.resetEl?.toggleClass("pdfs-hidden", this.isDefault());
	}

	/** Applies a profile to the whole dialog, then rebuilds the form with its values. */
	private applyProfile(profile: Profile) {
		this.applyProfileValues(profile);
		this.selectedProfile = profile.name;
		this.rebuildForm();
		this.changed(true);
	}

	/** Copies a profile into this note's settings (and the shared page settings). */
	private applyProfileValues(profile: Profile) {
		const values = this.values as Record<string, unknown>;
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		const own = new Set<string>(OVERRIDE_KEYS);
		for (const key of PROFILE_KEYS) {
			const value = structuredClone(profile.values[key]);
			if (own.has(key)) values[key] = value;
			else settings[key] = value; // page options are shared settings
		}
		void this.plugin.saveSettings();
	}

	private rebuildForm() {
		this.formEl.empty();
		this.summaries = [];
		this.conditional = [];
		this.marginWatchers = [];
		this.buildForm(this.formEl);
	}

	private saveAsProfile() {
		new NameModal(this.app, t.profiles.newTitle, t.profiles.namePlaceholder, (name) => {
			const existing = this.plugin.settings.profiles.find((p) => sameProfileName(p.name, name));
			if (existing) return t.profiles.exists(existing.name);
			void this.createProfile(name);
			return null;
		}).open();
	}

	/**
	 * A new profile starts from scratch (default settings) and is applied at once: the user
	 * then sets it up and saves the changes with the update button.
	 */
	private async createProfile(name: string) {
		await this.plugin.saveProfile(name, defaultValues());
		const profile = this.plugin.settings.profiles.find((p) => p.name === name);
		if (profile) this.applyProfile(profile);
		new Notice(t.profiles.saved(name));
	}

	private async updateSelectedProfile() {
		if (!this.selectedProfile) return;
		await this.plugin.saveProfile(this.selectedProfile, this.currentProfileValues(), true);
		this.updateProfileState();
		new Notice(t.profiles.updated(this.selectedProfile));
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

	/** Small titled group of settings inside a section. */
	private block(parent: HTMLElement, title: string): HTMLElement {
		const block = parent.createDiv({ cls: "pdfs-block" });
		block.createDiv({ cls: "pdfs-block-title", text: title });
		return block;
	}

	/**
	 * Cover styles as small clickable pictures of the page, drawn in the current colors, so a
	 * style is chosen by its look rather than its name.
	 */
	private styleBlock(container: HTMLElement) {
		const grid = container.createDiv({ cls: "pdfs-style-grid", attr: { role: "radiogroup", "aria-label": t.fields.coverStyle } });
		const buttons = new Map<CoverStyle, HTMLElement>();
		for (const style of COVER_STYLES) {
			const button = grid.createEl("button", { cls: "pdfs-style-option", attr: { type: "button", role: "radio" } });
			const thumb = button.createDiv({ cls: `pdfs-style-thumb is-${style}` });
			thumb.createDiv({ cls: "pdfs-thumb-fill" });
			thumb.createDiv({ cls: "pdfs-thumb-title" });
			thumb.createDiv({ cls: "pdfs-thumb-line" });
			thumb.createDiv({ cls: "pdfs-thumb-line is-short" });
			button.createDiv({ cls: "pdfs-style-name", text: t.coverStyles[style] });
			button.addEventListener("click", () => {
				this.values.coverStyle = style;
				this.changed(true);
			});
			buttons.set(style, button);
		}
		// Selection and colors follow every change (accent color, gradient)
		const update = () => {
			const current = this.values.coverStyle ?? "classic";
			for (const [style, button] of buttons) {
				button.toggleClass("is-active", style === current);
				button.setAttr("aria-checked", String(style === current));
			}
			const accent = this.values.coverColor ?? "#1f3864";
			const second = this.values.coverGradient && this.values.coverColor2 ? this.values.coverColor2 : accent;
			grid.setCssProps({ "--pdfs-thumb-accent": accent, "--pdfs-thumb-accent-2": second });
		};
		this.summaries.push(update);
		update();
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
				this.changed(!def || !["text", "zones", "number", "slider", "color"].includes(def.type));
			},
		};
		for (const def of defs) {
			const setting = renderField(container, def, access, {
				app: this.app,
				sourcePath: this.file.path,
				logoMax: (part) => maxLogoHeight(this.effective(), part),
				onMarginsChange: (refresh) => this.marginWatchers.push(refresh),
			});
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
		for (const refresh of this.marginWatchers) refresh();
		this.updateProfileState();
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
		// "Cover page" when on it, then the page number (typed to jump to a page) and the total
		const label = nav.createDiv({ cls: "pdfs-pv-label" });
		this.labelEl = label.createSpan({ cls: "pdfs-pv-cover", text: t.preview.title });
		this.pageInput = label.createEl("input", {
			cls: "pdfs-pv-page-input",
			attr: { type: "number", min: "1", "aria-label": t.preview.goToPage },
		});
		this.pageTotalEl = label.createSpan();
		this.pageInput.addClass("pdfs-hidden");
		// Goes to the page as soon as a valid number is typed (after a short pause), at once
		const jump = () => {
			const n = Math.round(Number(this.pageInput.value));
			if (this.pageInput.value.trim() && Number.isFinite(n) && n >= 1 && n <= this.pages.length) this.scrollToPage(n - 1, false);
		};
		this.pageInput.addEventListener("input", () => this.scheduleJump(jump));
		this.pageInput.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				this.scheduleJump.cancel();
				jump();
				this.pageInput.blur();
			}
		});
		this.iconButton(nav, "chevron-up", t.preview.previous, () => this.scrollToPage(this.current - 1));
		this.iconButton(nav, "chevron-down", t.preview.next, () => this.scrollToPage(this.current + 1));
		// Zoom: smaller, whole page (shows the level, click to come back), larger
		this.iconButton(nav, "zoom-out", t.preview.zoomOut, () => this.stepZoom(-1));
		this.zoomLabel = nav.createEl("button", { cls: "pdfs-pv-zoom", attr: { "aria-label": t.preview.zoomFit } });
		this.zoomLabel.addEventListener("click", () => this.setZoom(1));
		this.iconButton(nav, "zoom-in", t.preview.zoomIn, () => this.stepZoom(1));
		this.updateZoomLabel();
		this.iconButton(nav, "maximize-2", t.preview.zoom, () => {
			this.modalEl.toggleClass("is-zoomed", !this.modalEl.hasClass("is-zoomed"));
			// Room changed: draw the pages again at the new size
			window.setTimeout(() => this.pdf && void this.layoutPages(this.pdf, this.token, true), 50);
		});

		const stage = side.createDiv({ cls: "pdfs-pv-stage" });
		this.scrollEl = stage.createDiv({ cls: "pdfs-pv-scroll", attr: { tabindex: "-1" } });
		this.statusEl = stage.createDiv({ cls: "pdfs-pv-status" });
		this.scrollEl.addEventListener("scroll", () => this.onScroll());
		// Ctrl + mouse wheel (or a trackpad pinch) zooms, as in a PDF reader
		this.scrollEl.addEventListener(
			"wheel",
			(e) => {
				if (!e.ctrlKey) return;
				e.preventDefault();
				this.stepZoom(e.deltaY < 0 ? 1 : -1);
			},
			{ passive: false }
		);
	}

	private stepZoom(direction: 1 | -1) {
		const index = ZOOM_STEPS.findIndex((z) => z >= this.zoom - 1e-6);
		const next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, (index < 0 ? ZOOM_STEPS.length - 1 : index) + direction))];
		if (next !== undefined) this.setZoom(next);
	}

	/** Changes the zoom and draws the pages again, staying on the same page. */
	private setZoom(zoom: number) {
		if (Math.abs(zoom - this.zoom) < 1e-6) return;
		this.zoom = zoom;
		this.updateZoomLabel();
		if (this.pdf) void this.layoutPages(this.pdf, this.token, true);
	}

	private updateZoomLabel() {
		this.zoomLabel.setText(this.zoom === 1 ? t.preview.wholePage : `${Math.round(this.zoom * 100)} %`);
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
			const { logo, logo2, insets, images, logoMax } = await this.plugin.stampExtras(s);
			// A cover logo that cannot be read is reported once
			for (const [path, data] of [[s.coverLogo.trim(), logo], [s.coverLogo2.trim(), logo2]] as const) {
				if (s.coverEnabled && path && !data && this.warnedLogo !== path) {
					this.warnedLogo = path;
					new Notice(t.image.missing(path));
				}
			}
			// Note properties, for {author} and the like
			const props = noteProps(this.app.metadataCache.getFileCache(this.file)?.frontmatter);
			const stamped = await stampPdf(this.base.bytes, s, this.file.basename, { cover: true, logo, logo2, insets, images, logoMax, props, watermark: true });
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
			logError(e);
			if (!this.closed) this.setStatus(t.preview.failed(describeError(e)), true);
		}
	}

	/**
	 * Shows all pages one below the other. The pages in view are drawn before the old preview
	 * is replaced (no blank flash), the others as they scroll into view.
	 */
	/**
	 * Shows all pages one below the other. At zoom 1 the whole page fits in view (width and
	 * height); other zoom levels multiply that size. `keepPage` scrolls back to the page that
	 * was in view (after a zoom change), instead of keeping the scroll position.
	 */
	private async layoutPages(doc: PdfDocument, token: number, keepPage = false) {
		const ratios: number[] = [];
		for (let i = 1; i <= doc.numPages; i++) {
			const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
			ratios.push(vp.width / vp.height);
		}
		const roomW = Math.max(120, this.scrollEl.clientWidth - 24);
		const roomH = Math.max(120, (this.scrollEl.clientHeight || 600) - 24);
		// The whole of the first page fits; the others share its width
		const fit = Math.min(roomW, roomH * (ratios[0] ?? 0.7071));
		const width = Math.floor(Math.max(80, fit * this.zoom));
		const keepIndex = this.current;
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
		if (keepPage) {
			const target = pages[Math.min(keepIndex, pages.length - 1)];
			this.scrollEl.scrollTop = target ? target.el.offsetTop - 12 : 0;
		} else {
			this.scrollEl.scrollTop = scrollTop;
		}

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
		if (!total) return;
		this.labelEl.setText(this.effective().coverEnabled && current === 0 ? t.preview.coverPage : "");
		this.pageInput.removeClass("pdfs-hidden");
		this.pageInput.max = String(total);
		// Not while the user is typing a number
		if (activeDocument.activeElement !== this.pageInput) this.pageInput.value = String(current + 1);
		this.pageTotalEl.setText(`/ ${total}`);
	}

	/** Arrows scroll smoothly; a typed page number goes there at once. */
	private scrollToPage(i: number, smooth = true) {
		const page = this.pages[Math.max(0, Math.min(this.pages.length - 1, i))];
		if (page) this.scrollEl.scrollTo({ top: page.el.offsetTop - 12, behavior: smooth ? "smooth" : "auto" });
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

			const { fs, path, dialog } = desktop();
			if (!dialog) throw new Error(t.errors.noDialog);
			const s = this.plugin.settings;
			const props = noteProps(this.app.metadataCache.getFileCache(this.file)?.frontmatter);
			const name = `${fileNameFrom(s.fileName, { page: 1, pages: 1, title: this.file.basename, date: formatDate(this.effective()), props })}.pdf`;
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
			if (s.openAfterExport) void openWithSystem(target);
			this.close();
		} catch (e) {
			logError(e);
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
