import { describe, expect, it } from "vitest";
import { PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream, degrees } from "pdf-lib";
import { EncryptedPdfError, gradientStripes, stampPdf } from "../src/pdf/stamp";
import { noteProps } from "../src/pdf/headerFooter";
import { DEFAULT_SETTINGS, PdfSetupSettings } from "../src/settings/model";

const settings = (over: Partial<PdfSetupSettings> = {}): PdfSetupSettings => ({ ...structuredClone(DEFAULT_SETTINGS), ...over });

async function samplePdf(): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	doc.addPage([595, 842]).drawText("Portrait", { x: 72, y: 760, size: 14, font });
	doc.addPage([842, 595]).drawText("Landscape", { x: 72, y: 520, size: 14, font });
	const rotated = doc.addPage([595, 842]);
	rotated.setRotation(degrees(90));
	return doc.save();
}

/** Decoded drawing instructions of a page (all its content streams, in upper case). */
function pageContent(doc: PDFDocument, index: number): string {
	const contents = doc.context.lookup(doc.getPage(index).node.get(PDFName.of("Contents")));
	const parts = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
	return parts
		.map((p) => (p instanceof PDFRawStream ? new TextDecoder("latin1").decode(decodePDFRawStream(p).decode()) : ""))
		.join("\n")
		.toUpperCase();
}

async function pageCount(bytes: Uint8Array) {
	return (await PDFDocument.load(bytes)).getPageCount();
}

describe("stampPdf", () => {
	it("keeps the pages and adds the cover page first", async () => {
		const src = await samplePdf();
		expect(await pageCount(await stampPdf(src, settings(), "Report"))).toBe(3);
		const withCover = await stampPdf(src, settings({ coverEnabled: true }), "Report", { cover: true });
		const doc = await PDFDocument.load(withCover);
		expect(doc.getPageCount()).toBe(4);
		// The cover page takes the size of the first page
		expect(doc.getPage(0).getSize()).toEqual({ width: 595, height: 842 });
	});

	it("writes a watermark on every page, rotated pages included", async () => {
		const src = await samplePdf();
		const plain = await stampPdf(src, settings(), "Report", { watermark: true });
		const marked = await stampPdf(src, settings({ watermarkText: "Draft {status}" }), "Report", {
			watermark: true,
			props: noteProps({ status: "Final" }),
		});
		expect(marked.length).toBeGreaterThan(plain.length);
		expect(await pageCount(marked)).toBe(3);
	});

	it("keeps the watermark off the cover page", async () => {
		const out = await stampPdf(await samplePdf(), settings({ coverEnabled: true, watermarkText: "DRAFT" }), "Report", { cover: true, watermark: true });
		const doc = await PDFDocument.load(out);
		// Page text is written as hexadecimal character codes: "DRAFT" is 4452414654
		const hasWatermark = (index: number) => pageContent(doc, index).includes("4452414654");
		expect(hasWatermark(0)).toBe(false);
		for (let i = 1; i < doc.getPageCount(); i++) expect(hasWatermark(i)).toBe(true);
	});

	it("adds nothing for an empty watermark", async () => {
		const src = await samplePdf();
		const a = await stampPdf(src, settings(), "Report", { watermark: true });
		const b = await stampPdf(src, settings({ watermarkText: "   " }), "Report", { watermark: true });
		expect(Math.abs(a.length - b.length)).toBeLessThan(64);
	});

	it("does not fail on characters the PDF font cannot write", async () => {
		const s = settings({ header: [{ align: "left", text: "Émoji 😀 日本" }], watermarkText: "😀" });
		await expect(stampPdf(await samplePdf(), s, "T", { watermark: true })).resolves.toBeInstanceOf(Uint8Array);
	});

	it("refuses an encrypted PDF instead of producing a broken one", async () => {
		const src = await samplePdf();
		const doc = await PDFDocument.load(src);
		// Mark the document as encrypted, as a protected PDF would be
		doc.context.trailerInfo.Encrypt = doc.context.obj({ Filter: "Standard" });
		const encrypted = await doc.save();
		await expect(stampPdf(encrypted, settings(), "T")).rejects.toBeInstanceOf(EncryptedPdfError);
	});

	it("rejects a file that is not a PDF", async () => {
		await expect(stampPdf(new TextEncoder().encode("not a pdf"), settings(), "T")).rejects.toThrow();
	});
});

describe("gradientStripes", () => {
	for (const [name, w, h] of [["tall (page, side band)", 595, 842], ["wide (banner)", 595, 300], ["thin band", 18, 842]] as const) {
		it(`${name}: stripes overlap, cover the shape, stay inside`, () => {
			const stripes = gradientStripes(10, 20, w, h);
			const tall = h >= w;
			for (const [i, s] of stripes.entries()) {
				// Inside the rectangle
				expect(s.x).toBeGreaterThanOrEqual(10 - 1e-9);
				expect(s.y).toBeGreaterThanOrEqual(20 - 1e-9);
				expect(s.x + s.w).toBeLessThanOrEqual(10 + w + 1e-9);
				expect(s.y + s.h).toBeLessThanOrEqual(20 + h + 1e-9);
				if (i === 0) continue;
				// Never edge to edge with the previous stripe
				const prev = stripes[i - 1];
				if (tall) expect(s.y + s.h).toBeGreaterThan(prev.y + 0.1);
				else expect(s.x).toBeLessThan(prev.x + prev.w - 0.1);
			}
			// From one end of the shape to the other
			const first = stripes[0];
			const last = stripes[stripes.length - 1];
			if (tall) {
				expect(first.y + first.h).toBeCloseTo(20 + h, 6);
				expect(last.y).toBeCloseTo(20, 6);
			} else {
				expect(first.x).toBeCloseTo(10, 6);
				expect(last.x + last.w).toBeCloseTo(10 + w, 6);
			}
		});
	}
});
