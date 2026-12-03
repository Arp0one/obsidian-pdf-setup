import { describe, expect, it } from "vitest";
import { layoutCover } from "../src/pdf/cover";
import { marginsMm, maxLogoHeight, pageOptions } from "../src/pdf/pageOptions";
import { DEFAULT_SETTINGS, PdfSetupSettings } from "../src/settings/model";

const settings = (over: Partial<PdfSetupSettings> = {}): PdfSetupSettings => ({ ...structuredClone(DEFAULT_SETTINGS), ...over });
/** Rough Helvetica width: half the size per character */
const measure = (text: string, size: number) => text.length * size * 0.5;

describe("margins", () => {
	it("match the presets", () => {
		expect(marginsMm(settings({ marginPreset: "small" })).top).toBe(12.7);
		expect(marginsMm(settings({ marginPreset: "normal" })).left).toBe(25.4);
		expect(marginsMm(settings({ marginPreset: "big" })).right).toBe(38.1);
	});
	it("take the Obsidian print padding off the sides", () => {
		const o = pageOptions(settings({ marginPreset: "normal" }));
		// 1 inch, less 24 pt
		expect(o.margins.left).toBeCloseTo(1 - 24 / 72, 3);
	});
});

describe("maxLogoHeight", () => {
	it("is limited by the margin and never above 80 pt", () => {
		expect(maxLogoHeight(settings({ marginPreset: "normal" }), "header")).toBe(28);
		expect(maxLogoHeight(settings({ marginPreset: "custom", customMarginTop: 100 }), "header")).toBe(80);
		expect(maxLogoHeight(settings({ marginPreset: "small" }), "footer")).toBeGreaterThanOrEqual(0);
	});
});

describe("cover page", () => {
	it("automatic first logo goes opposite the second one", () => {
		const natural = { w: 200, h: 80 };
		const s = settings({ coverEnabled: true, coverStyle: "classic", coverLogoAlign: "auto", coverLogo2Align: "right" });
		const layout = layoutCover(s, { title: "Title", date: "D" }, 595, 842, measure, natural, natural);
		expect(layout.logo!.x).toBeLessThan(layout.logo2!.x);
		expect(layout.logo2!.y).toBe(layout.logo!.y);
	});
	it("two logos: same row when apart, stacked when they would overlap, title below", () => {
		const natural = { w: 200, h: 80 };
		const apart = layoutCover(settings({ coverEnabled: true, coverLogoAlign: "left", coverLogo2Align: "right" }), { title: "Title", date: "D" }, 595, 842, measure, natural, natural);
		expect(apart.logo2?.y).toBe(apart.logo?.y);
		const same = layoutCover(settings({ coverEnabled: true, coverLogoAlign: "right", coverLogo2Align: "right" }), { title: "Title", date: "D" }, 595, 842, measure, natural, natural);
		expect(same.logo2!.y).toBeGreaterThanOrEqual(same.logo!.y + same.logo!.h);
		const titleTop = Math.min(...same.texts.map((t) => t.baseline - t.size));
		expect(titleTop).toBeGreaterThan(same.logo2!.y + same.logo2!.h);
	});
	it("free logo position stays on the page", () => {
		const s = settings({ coverEnabled: true, coverLogoAlign: "custom", coverLogoX: 100, coverLogoY: 100, coverLogoSize: 300 });
		const logo = layoutCover(s, { title: "T", date: "D" }, 595, 842, measure, { w: 400, h: 100 }).logo;
		expect(logo).not.toBeNull();
		expect(logo!.x + logo!.w).toBeLessThanOrEqual(595 + 0.01);
		expect(logo!.y + logo!.h).toBeLessThanOrEqual(842 + 0.01);
	});
	it("gradient only on filled shapes, with readable text", () => {
		const s = settings({ coverEnabled: true, coverStyle: "bold", coverGradient: true, coverColor: "#000000", coverColor2: "#222222" });
		const layout = layoutCover(s, { title: "Title", date: "D" }, 595, 842, measure, null);
		expect(layout.rects[0]).toMatchObject({ w: 595, h: 842, color2: "#222222" });
		expect(layout.texts[0]?.color).toBe("#ffffff");
	});
	const A4 = { w: 595.28, h: 841.89 };
	for (const style of ["classic", "modern", "banner", "minimal", "bold"] as const) {
		it(`${style}: a very long title still fits on the page`, () => {
			const s = settings({ coverEnabled: true, coverStyle: style, coverTitle: "Word ".repeat(120), coverSubtitle: "Sub", coverAuthor: "Me" });
			const layout = layoutCover(s, { title: "T", date: "D" }, A4.w, A4.h, measure, { w: 200, h: 100 });
			for (const text of layout.texts) {
				expect(text.baseline).toBeLessThanOrEqual(A4.h - 54 + 1);
				expect(text.x).toBeGreaterThanOrEqual(0);
			}
		});
	}
});
