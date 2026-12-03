import { App, ButtonComponent, Modal, TextComponent } from "obsidian";
import { PROFILE_NAME_MAX, cleanProfileName } from "../settings/model";
import { t } from "../i18n";

/**
 * Asks for a profile name. Enter confirms, Escape cancels. Only letters and digits can be
 * typed (or pasted): other characters are removed at once, and the length is limited.
 */
export class NameModal extends Modal {
	constructor(
		app: App,
		private title: string,
		private placeholder: string,
		/** Returns an error message to show, or null when the name is accepted */
		private onSubmit: (name: string) => string | null
	) {
		super(app);
	}

	onOpen() {
		this.setTitle(this.title);
		const input = new TextComponent(this.contentEl).setPlaceholder(this.placeholder);
		input.inputEl.addClass("pdfs-name-input");
		input.inputEl.maxLength = PROFILE_NAME_MAX;
		this.contentEl.createDiv({ cls: "pdfs-name-hint", text: t.profiles.nameRule(PROFILE_NAME_MAX) });
		const error = this.contentEl.createDiv({ cls: "pdfs-name-error" });
		input.inputEl.addEventListener("input", () => {
			const value = input.inputEl.value;
			const clean = cleanProfileName(value);
			if (clean === value) return;
			// Keep the cursor where it was, minus the removed characters before it
			const caret = input.inputEl.selectionStart ?? clean.length;
			const before = cleanProfileName(value.slice(0, caret)).length;
			input.inputEl.value = clean;
			input.inputEl.setSelectionRange(before, before);
		});

		const submit = () => {
			const name = cleanProfileName(input.getValue());
			if (!name) {
				error.setText(t.profiles.nameRequired);
				return;
			}
			const problem = this.onSubmit(name);
			if (problem) error.setText(problem);
			else this.close();
		};
		input.inputEl.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				submit();
			}
		});

		const buttons = this.contentEl.createDiv({ cls: "pdfs-modal-footer" });
		new ButtonComponent(buttons).setButtonText(t.common.save).setCta().onClick(submit);
		new ButtonComponent(buttons).setButtonText(t.common.cancel).onClick(() => this.close());
		window.setTimeout(() => input.inputEl.focus(), 0);
	}

	onClose() {
		this.contentEl.empty();
	}
}
