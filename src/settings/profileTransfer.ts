import { Notice } from "obsidian";
import type PdfSetupPlugin from "../main";
import { PROFILE_NAME_MAX, Profile, cleanProfile, sameProfileName } from "./model";
import { desktop } from "../platform/desktop";
import { UserError, describeError, logError } from "../export/errors";
import { t } from "../i18n";

/** Marks a file made by this plugin, with its format version */
const FORMAT_KEY = "pdfSetupProfiles";
const FORMAT_VERSION = 1;
/** A profiles file is small text: anything larger is not one */
const MAX_FILE_BYTES = 1024 * 1024;

/**
 * Profiles found in a parsed file: a file made by "Export profiles", or the plugin's own
 * data.json copied from another vault (both hold a "profiles" list).
 */
export function profilesInFile(data: unknown): Profile[] {
	const list = data && typeof data === "object" ? (data as Record<string, unknown>).profiles : undefined;
	if (!Array.isArray(list)) throw new UserError(t.profiles.invalidFile);
	const profiles = list.map(cleanProfile).filter((p): p is Profile => p !== null);
	if (!profiles.length) throw new UserError(t.profiles.noProfilesInFile);
	return profiles;
}

/**
 * Saves every profile to a JSON file chosen by the user, to share them or move them to another
 * vault. Logos are referenced by their path in the vault, not copied.
 */
export async function exportProfiles(plugin: PdfSetupPlugin): Promise<void> {
	const profiles = plugin.settings.profiles;
	if (!profiles.length) {
		new Notice(t.profiles.nothingToExport);
		return;
	}
	try {
		const { fs, dialog } = desktop();
		if (!dialog) throw new Error(t.errors.noDialog);
		const res = await dialog.showSaveDialog({
			defaultPath: "pdf-setup-profiles.json",
			filters: [{ name: "JSON", extensions: ["json"] }],
			properties: ["showOverwriteConfirmation", "createDirectory"],
		});
		if (res.canceled || !res.filePath) return;
		const target = /\.json$/i.test(res.filePath) ? res.filePath : `${res.filePath}.json`;
		const content = JSON.stringify({ [FORMAT_KEY]: FORMAT_VERSION, profiles }, null, "\t");
		await fs.promises.writeFile(target, new TextEncoder().encode(content));
		new Notice(t.profiles.exported(profiles.length));
	} catch (e) {
		logError(e);
		new Notice(t.profiles.transferFailed(describeError(e)));
	}
}

/**
 * Adds the profiles of a JSON file made by exportProfiles. Every profile is checked like the
 * stored settings; one whose name is already used gets a number (Company2).
 */
export async function importProfiles(plugin: PdfSetupPlugin): Promise<void> {
	try {
		const { fs, dialog } = desktop();
		if (!dialog) throw new Error(t.errors.noDialog);
		const res = await dialog.showOpenDialog({
			title: t.profiles.importTitle,
			filters: [{ name: "JSON", extensions: ["json"] }],
			properties: ["openFile"],
		});
		const src = res.filePaths?.[0];
		if (res.canceled || !src) return;
		if ((await fs.promises.stat(src)).size > MAX_FILE_BYTES) throw new UserError(t.profiles.invalidFile);

		let data: unknown;
		try {
			data = JSON.parse(new TextDecoder().decode(await fs.promises.readFile(src)));
		} catch {
			throw new UserError(t.profiles.invalidFile);
		}

		const imported: Profile[] = [];
		for (const profile of profilesInFile(data)) {
			profile.name = freeName(profile.name, [...plugin.settings.profiles, ...imported]);
			imported.push(profile);
		}
		for (const p of imported) await plugin.saveProfile(p.name, p.values);
		new Notice(t.profiles.imported(imported.length));
	} catch (e) {
		// A wrong file is the user's choice, not a bug: a message is enough
		logError(e);
		new Notice(t.profiles.transferFailed(describeError(e)));
	}
}

/** The name itself, or the name followed by the first free number (Company2, Company3...). */
function freeName(name: string, taken: Profile[]): string {
	const used = (n: string) => taken.some((p) => sameProfileName(p.name, n));
	if (!used(name)) return name;
	for (let i = 2; ; i++) {
		const suffix = String(i);
		const candidate = name.slice(0, PROFILE_NAME_MAX - suffix.length) + suffix;
		if (!used(candidate)) return candidate;
	}
}
