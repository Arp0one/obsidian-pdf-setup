import { Platform } from "obsidian";

/**
 * Typed access to the Node.js and Electron modules available in Obsidian's desktop app.
 * Every entry point checks `Platform.isDesktopApp` first: none of this exists on mobile.
 */

interface FsPromises {
	readFile(path: string): Promise<Uint8Array>;
	writeFile(path: string, data: Uint8Array): Promise<void>;
	unlink(path: string): Promise<void>;
	stat(path: string): Promise<{ size: number }>;
}

interface NodeFs {
	existsSync(path: string): boolean;
	promises: FsPromises;
}

interface NodePath {
	join(...parts: string[]): string;
	dirname(path: string): string;
	basename(path: string): string;
}

interface NodeOs {
	tmpdir(): string;
}

interface SaveDialogOptions {
	defaultPath?: string;
	filters?: { name: string; extensions: string[] }[];
	properties?: string[];
}

interface OpenDialogOptions extends SaveDialogOptions {
	title?: string;
}

export interface ElectronDialog {
	showSaveDialog(options: SaveDialogOptions): Promise<{ canceled: boolean; filePath?: string }>;
	showOpenDialog(options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
}

interface ElectronShell {
	openPath(path: string): Promise<string>;
}

interface ElectronModule {
	remote?: { dialog?: ElectronDialog; shell?: ElectronShell };
	shell?: ElectronShell;
}

export interface Desktop {
	fs: NodeFs;
	path: NodePath;
	os: NodeOs;
	dialog: ElectronDialog | null;
	shell: ElectronShell | null;
}

let cached: Desktop | null = null;

/** Returns the desktop modules, or throws on mobile. */
export function desktop(): Desktop {
	if (cached) return cached;
	if (!Platform.isDesktopApp) throw new Error("desktop-only");
	const req = (window as unknown as { require?: (id: string) => unknown }).require;
	if (typeof req !== "function") throw new Error("desktop-only");
	const electron = req("electron") as ElectronModule;
	cached = {
		fs: req("fs") as NodeFs,
		path: req("path") as NodePath,
		os: req("os") as NodeOs,
		dialog: electron.remote?.dialog ?? null,
		shell: electron.remote?.shell ?? electron.shell ?? null,
	};
	return cached;
}

/** Opens a file with the system's default app (for example an exported PDF). Errors are only logged. */
export async function openWithSystem(path: string): Promise<void> {
	try {
		const error = await desktop().shell?.openPath(path);
		if (error) console.error("[pdf-setup]", error);
	} catch (e) {
		console.error("[pdf-setup]", e);
	}
}
