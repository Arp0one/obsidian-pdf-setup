/** Minimal stand-in for the "obsidian" module, which only exists inside the app. */
export const moment = () => ({ format: (fmt?: string) => (fmt === "YYYY" ? "2026" : "03/12/2026") });
