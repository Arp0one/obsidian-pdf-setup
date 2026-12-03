# PDF Setup

[![Latest release](https://img.shields.io/github/v/release/Arp0one/obsidian-pdf-setup?label=release&color=7c3aed)](https://github.com/Arp0one/obsidian-pdf-setup/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Arp0one/obsidian-pdf-setup/total?color=7c3aed&label=downloads)](https://github.com/Arp0one/obsidian-pdf-setup/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-1.13%2B-7c3aed?logo=obsidian)](https://obsidian.md)
![Desktop only](https://img.shields.io/badge/platform-desktop-lightgrey)
[![License: MIT](https://img.shields.io/github/license/Arp0one/obsidian-pdf-setup?color=blue)](LICENSE)

Export your Obsidian notes to PDF like a word processor: see every page before saving, and add a header, a footer, a cover page and a watermark.

![A note exported with PDF Setup: cover page, header and footer](assets/pdf-pages.png)

## Features

- **Real preview** of the pages before you save.
- **Header and footer** with text or a logo on the left, center and right: page numbers, title, date, note properties.
- **Cover page** in five styles, with solid colors or gradients and up to two logos.
- **Watermark** such as DRAFT or CONFIDENTIAL.
- **Page layout**: A4, Letter, A3, A5, Legal or custom size, portrait or landscape, margins.
- **Profiles** to reuse a complete setup on any note, and share it with others.
- **Folder export**: one PDF per note, or a whole folder in one PDF.

![The export dialog: preview on the left, settings on the right](assets/export-dialog.png)

## Install

1. Download `pdf-setup-x.x.x.zip` from the [latest release](https://github.com/Arp0one/obsidian-pdf-setup/releases/latest).
2. Unzip it into `<your vault>/.obsidian/plugins/`. You get a `pdf-setup` folder.
3. In Obsidian, open **Settings > Community plugins**, reload the list and turn on **PDF Setup**.

## Use

**Export a note**

1. Right-click a note and choose **Export to PDF…**, or run the command **PDF Setup: Export current note to PDF**.
2. Set the page, header, footer, cover page and watermark. The preview follows each change.
3. Click **Export PDF** and choose where to save the file.

Each note remembers its own settings for the next export.

**Insert note details**

In the header, footer, cover page and watermark, these words in braces are replaced when exporting:

| Write | You get |
|---|---|
| `{page}` and `{pages}` | the page number and the number of pages |
| `{title}` | the note name |
| `{date}` | today's date |
| `{author}`, `{status}`... | any property of the note |

The **{ }** button next to each text field inserts them for you.

**Save a profile**

In the export dialog, click **+** next to **Profile**, give it a name, set it up, then click the save button. Choose it on any other note to apply everything at once. In the plugin settings you can pick a default profile and export or import profiles.

**Export a folder**

Right-click a folder and choose **Export folder to PDF…**.

> [!TIP]
> To open this dialog from Obsidian's own **Export to PDF** command too, turn on **Replace the Export to PDF dialog** in the plugin settings.

<details>
<summary><b>Cover page settings</b></summary>

![Cover page settings](assets/cover-page-settings.png)

</details>

## Good to know

- Desktop only (Windows, macOS, Linux), Obsidian 1.13 or later.
- Header, footer, cover page and watermark support Latin letters with accents. Other characters, such as emoji or other alphabets, are replaced with `?`.
- The plugin also includes a PDF viewer that shows the header and footer over the PDF files of your vault.

## Privacy

- **No network access, no telemetry, no account.** Nothing leaves your computer.
- **Files outside the vault**: exported PDFs and profiles files are saved where you choose, and imported profiles files are read from where you choose. While preparing the preview, the plugin writes a temporary file to your system's temporary folder and deletes it right away. A logo imported from your computer is copied into your vault.
- **Undocumented Obsidian API**: Obsidian has no public API for its PDF export. The plugin uses Obsidian's own export engine, hidden, so the result matches it exactly, and adjusts its print padding during its own exports only. Opening PDF files with this plugin's viewer, an option that is off by default, also uses an internal API. Everything is restored when the plugin is turned off.

## Credits

Built with [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT, including pako, MIT and Zlib, and tslib, 0BSD) and [monkey-around](https://github.com/pjeby/monkey-around) (ISC). Full notices in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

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

To release, push a tag equal to the version in `manifest.json`, without `v` (for example `1.1.1`). The GitHub workflow builds the plugin and attaches `main.js`, `manifest.json` and `styles.css` to the release.

</details>
