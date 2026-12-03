# PDF Setup

[![Latest release](https://img.shields.io/github/v/release/Arp0one/obsidian-pdf-setup?label=release&color=7c3aed)](https://github.com/Arp0one/obsidian-pdf-setup/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Arp0one/obsidian-pdf-setup/total?color=7c3aed&label=downloads)](https://github.com/Arp0one/obsidian-pdf-setup/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-1.13%2B-7c3aed?logo=obsidian)](https://obsidian.md)
![Desktop only](https://img.shields.io/badge/platform-desktop-lightgrey)
[![License: MIT](https://img.shields.io/github/license/Arp0one/obsidian-pdf-setup?color=blue)](LICENSE)

**Export your notes to PDF like a word processor: see every page before saving, add a header, a footer and a cover page.**

![A note exported with PDF Setup: cover page, header and footer](assets/pdf-pages.png)

## Features

- 👀 **Real preview**: see the actual pages before exporting. What you see is what you get.
- 📄 **Header and footer**: text and logo on the left, center and right, with page numbers, title, date and note properties.
- 📘 **Cover page**: title, subtitle, author, date and up to two logos placed anywhere, in five styles, with solid colors or gradients.
- 💧 **Watermark**: a see-through text across every page, such as DRAFT or CONFIDENTIAL.
- 📐 **Page layout**: A4, Letter, A3, A5, Legal or custom size, portrait or landscape, margins.
- 🗂️ **Profiles**: save a complete setup (for example "Company"), apply it to any note in one click, share it as a file.
- 📁 **Folder export**: one PDF per note, or all the notes of a folder in one PDF.
- 📝 **Per-note settings**: each note remembers its own header, footer and cover page.

![The export dialog: real preview on the left, settings on the right](assets/export-dialog.png)

## Install

1. Download `pdf-setup-x.x.x.zip` from the [latest release](https://github.com/Arp0one/obsidian-pdf-setup/releases/latest).
2. Unzip it into `<your vault>/.obsidian/plugins/` (you get a `pdf-setup` folder).
3. In Obsidian, open *Settings → Community plugins*, reload the list and enable **PDF Setup**.

## Use

1. Open a note.
2. Right-click it and choose **Export to PDF…**, or run the command **PDF Setup: Export current note to PDF**.
3. Adjust the settings, check the preview, click **Export PDF**.

In the header, footer and cover page, `{page}`, `{pages}`, `{title}` and `{date}` are replaced automatically, and so is any property of the note: `{author}` gives the note's `author` property. The **{ }** button next to each text inserts them for you.

To export a whole folder, right-click it and choose **Export folder to PDF…**.

<details>
<summary><b>Cover page settings</b></summary>

![Cover page settings, Banner style](assets/cover-page-settings.png)

</details>

> [!TIP]
> To open this dialog from Obsidian's own **Export to PDF** command, turn on **Replace the Export to PDF dialog** in the plugin settings.

## Good to know

- Desktop only (Windows, macOS, Linux), Obsidian 1.13 or later.
- Header, footer and cover page support Latin characters with accents; other characters (emoji, other alphabets) are replaced with `?`.
- Also includes a PDF viewer that shows the header and footer over PDF files of your vault.

## Privacy and disclosures

- **No network access, no telemetry, no account.** Nothing leaves your computer.
- **Files outside the vault**: exported PDFs (one note or a whole folder) are saved where you choose. The preview briefly writes a temporary file to your system's temporary folder and deletes it right away. A logo imported from your computer is copied into your vault. **Export profiles** and **Import profiles** write and read the profiles file you choose.
- **Undocumented Obsidian API**: Obsidian has no public API for its PDF export. The plugin reuses Obsidian's internal export (hidden) so the result matches it exactly, and adjusts its print padding during its own exports only. Opening PDF files with this plugin's viewer (an option, off by default) also uses an internal API. Everything is restored when the plugin is disabled.

## Credits

Built with [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT, with pako, MIT and Zlib, and tslib, 0BSD) and [monkey-around](https://github.com/pjeby/monkey-around) (ISC). Full notices in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Released under the [MIT License](LICENSE).

<details>
<summary><b>Development</b></summary>

```bash
npm install
npm run dev     # rebuild on change
npm run lint    # Obsidian's official lint rules
npm test        # unit tests
npm run build   # type check and production build
```

**Release**: the tag must be exactly the version in `manifest.json`, without `v`.

- First release: `git tag 1.0.0 && git push --tags`.
- Next ones: `npm version patch` (or `minor`, `major`), then `git push --follow-tags`.

The GitHub workflow builds the plugin and creates a draft release with `main.js`, `manifest.json` and `styles.css`.

</details>
