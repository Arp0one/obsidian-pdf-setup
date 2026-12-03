import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, cleanProfileName, parseHexColor, cleanZones, normalizeSettings, profileValues, sameProfileName, sanitizeSetting } from "../src/settings/model";

describe("profile names", () => {
	it("keep letters and digits only", () => {
		expect(cleanProfileName("Mon profil")).toBe("Monprofil");
		expect(cleanProfileName("Société-2")).toBe("Socit2");
		expect(cleanProfileName("<script>")).toBe("script");
		expect(cleanProfileName("a​b‮c")).toBe("abc");
	});
	it("are at most 40 characters", () => {
		expect(cleanProfileName("x".repeat(60))).toHaveLength(40);
	});
	it("are the same whatever the letter case", () => {
		expect(sameProfileName("Airbus", "AIRBUS")).toBe(true);
	});
});

describe("normalizeSettings", () => {
	it("cleans stored profiles and drops duplicates and empty names", () => {
		const s = normalizeSettings({
			profiles: [
				{ name: "Web Report", values: {} },
				{ name: "Airbus", values: {} },
				{ name: "air bus", values: {} },
				{ name: "!!!", values: {} },
				null,
				5,
			],
			defaultProfile: "Web Report",
		});
		expect(s.profiles.map((p) => p.name)).toEqual(["WebReport", "Airbus"]);
		expect(s.defaultProfile).toBe("WebReport");
	});
	it("forgets a default profile that no longer exists", () => {
		expect(normalizeSettings({ defaultProfile: "Ghost" }).defaultProfile).toBe("");
	});
	it("falls back to defaults for invalid values", () => {
		const s = normalizeSettings({ fontSize: "big", coverColor: "red", watermarkColor: "#12345", pageSize: "Huge" });
		expect(s.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
		expect(s.coverColor).toBe(DEFAULT_SETTINGS.coverColor);
		expect(s.watermarkColor).toBe(DEFAULT_SETTINGS.watermarkColor);
	});
	it("fills settings added in later versions", () => {
		const s = normalizeSettings({ profiles: [{ name: "Old", values: { coverEnabled: true } }] });
		expect(s.profiles[0]?.values.watermarkText).toBe("");
		expect(s.profiles[0]?.values.coverEnabled).toBe(true);
	});
});

describe("sanitizeSetting", () => {
	it("brings numbers back within limits", () => {
		expect(sanitizeSetting("watermarkOpacity", 500)).toBe(60);
		expect(sanitizeSetting("watermarkOpacity", 0)).toBe(5);
		expect(sanitizeSetting("fontSize", "abc")).toBeUndefined();
	});
});

describe("cleanZones", () => {
	it("drops empty positions, keeps logo-only ones, orders left to right", () => {
		const zones = cleanZones([
			{ align: "right", text: "", image: "logo.png" },
			{ align: "left", text: "" },
			{ align: "center", text: "  " },
			{ align: "left", text: "dup" },
		]);
		expect(zones).toEqual([
			{ align: "left", text: "dup" },
			{ align: "right", text: "", image: "logo.png", imageHeight: 24 },
		]);
	});
	it("clamps logo heights", () => {
		expect(cleanZones([{ align: "left", text: "", image: "a.png", imageHeight: 2200 }])?.[0]?.imageHeight).toBe(80);
	});
});

describe("profileValues", () => {
	it("copies values, so changing them does not change the source", () => {
		const s = structuredClone(DEFAULT_SETTINGS);
		const values = profileValues(s);
		values.header.push({ align: "center", text: "x" });
		expect(s.header).toHaveLength(DEFAULT_SETTINGS.header.length);
	});
});

describe("parseHexColor", () => {
	it("reads full, short and hash-less codes", () => {
		expect(parseHexColor("#1F3864")).toBe("#1f3864");
		expect(parseHexColor("1f3864")).toBe("#1f3864");
		expect(parseHexColor(" #abc ")).toBe("#aabbcc");
		expect(parseHexColor("#12345")).toBeNull();
		expect(parseHexColor("red")).toBeNull();
	});
});

describe("header and footer text style", () => {
	it("is fixed: values stored by older versions are ignored", () => {
		const s = normalizeSettings({ fontSize: 20, color: "#ff0000", dateFormat: "YYYY" });
		expect(s.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
		expect(s.color).toBe(DEFAULT_SETTINGS.color);
		expect(s.dateFormat).toBe(DEFAULT_SETTINGS.dateFormat);
	});
});
