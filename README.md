# PDF Setup

[![Latest release](https://img.shields.io/github/v/release/Arp0one/obsidian-pdf-setup?label=release&color=7c3aed)](https://github.com/Arp0one/obsidian-pdf-setup/releases/latest)
[![Downloads](https://img.shields.io/badge/dynamic/json?logo=obsidian&color=7c3aed&label=downloads&query=%24%5B%22pdf-setup%22%5D.downloads&url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json)](https://obsidian.md/plugins?id=pdf-setup)
[![Obsidian](https://img.shields.io/badge/Obsidian-1.13%2B-7c3aed?logo=obsidian)](https://obsidian.md)
![Desktop only](https://img.shields.io/badge/platform-desktop-lightgrey)
[![License: MIT](https://img.shields.io/github/license/Arp0one/obsidian-pdf-setup?color=blue)](LICENSE)

**Export your notes to PDF like a word processor: see every page before saving, add a header, a footer and a cover page.**

<!-- Screenshot: the export dialog (preview on the left, settings on the right) -->

## Features

- 👀 **Real preview**: see the actual pages before exporting. What you see is what you get.
- 📄 **Header and footer**: text on the left, center and right, with page numbers, title and date.
- 📘 **Cover page**: title, subtitle, author, date and logo, in four styles.
- 📐 **Page layout**: A4, Letter, A3, A5, Legal or custom size, portrait or landscape, margins.
- 📝 **Per-note settings**: each note remembers its own header, footer and cover page.

<!-- Screenshot: an exported PDF with a cover page -->

## Install

**From Obsidian** (once listed): *Settings → Community plugins → Browse*, search for **PDF Setup**, then **Install** and **Enable**.

**Manually**: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/Arp0one/obsidian-pdf-setup/releases/latest), put them in `<your vault>/.obsidian/plugins/pdf-setup/`, then enable **PDF Setup** in *Settings → Community plugins*.

## Use

1. Open a note.
2. Right-click it and choose **Export to PDF…**, or run the command **PDF Setup: Export current note to PDF**.
3. Adjust the settings, check the preview, click **Export PDF**.

In the header and footer, `{page}`, `{pages}`, `{title}` and `{date}` are replaced automatically.

> [!TIP]
> To open this dialog from Obsidian's own **Export to PDF** command, turn on **Replace the Export to PDF dialog** in the plugin settings.

## Good to know

- Desktop only (Windows, macOS, Linux), Obsidian 1.13 or later.
- Header, footer and cover page support Latin characters with accents; other characters (emoji, other alphabets) are replaced with `?`.
- Also includes a PDF viewer that shows the header and footer over PDF files of your vault.

## Privacy and disclosures

- **No network access, no telemetry, no account.** Nothing leaves your computer.
- **Files outside the vault**: the PDF is saved where you choose. The preview briefly writes a temporary file to your system's temporary folder and deletes it right away. A logo imported from your computer is copied into your vault.
- **Undocumented Obsidian API**: Obsidian has no public API for its PDF export. The plugin reuses Obsidian's internal export (hidden) so the result matches it exactly, and adjusts its print padding during its own exports only. Everything is restored when the plugin is disabled.

## Credits

Built with [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT), [pako](https://github.com/nodeca/pako) (MIT and Zlib) and [monkey-around](https://github.com/pjeby/monkey-around) (ISC). Full notices in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Released under the [MIT License](LICENSE).

<details>
<summary><b>Development</b></summary>

```bash
npm install
npm run dev     # rebuild on change
npm run lint    # Obsidian's official lint rules
npm run build   # type check and production build
```

**Release**: the tag must be exactly the version in `manifest.json`, without `v`.

- First release: `git tag 1.0.0 && git push --tags`.
- Next ones: `npm version patch` (or `minor`, `major`), then `git push --follow-tags`.

The GitHub workflow builds the plugin and creates a draft release with `main.js`, `manifest.json` and `styles.css`.

</details>
