import { describe, expect, it } from "vitest";
import { profilesInFile } from "../src/settings/profileTransfer";

describe("profilesInFile", () => {
	it("reads a file made with Export profiles", () => {
		const profiles = profilesInFile({ pdfSetupProfiles: 1, profiles: [{ name: "Airbus", values: { coverEnabled: true } }] });
		expect(profiles.map((p) => p.name)).toEqual(["Airbus"]);
		expect(profiles[0]?.values.coverEnabled).toBe(true);
	});
	it("reads the plugin's data.json from another vault", () => {
		const profiles = profilesInFile({ replaceExportDialog: true, fileOverrides: {}, profiles: [{ name: "Company", values: {} }] });
		expect(profiles.map((p) => p.name)).toEqual(["Company"]);
	});
	it("cleans names and drops unusable entries", () => {
		const profiles = profilesInFile({ profiles: [{ name: "My profile", values: {} }, { name: "!!!", values: {} }, null, 3] });
		expect(profiles.map((p) => p.name)).toEqual(["Myprofile"]);
	});
	it("refuses other files with a clear message", () => {
		expect(() => profilesInFile({ hello: "world" })).toThrow(/not a PDF Setup profiles file/);
		expect(() => profilesInFile([1, 2])).toThrow(/not a PDF Setup profiles file/);
		expect(() => profilesInFile({ profiles: [] })).toThrow(/no usable profiles/);
	});
});

describe("user errors", () => {
	it("file and choice problems are not logged as bugs", async () => {
		const { UserError, isUserError } = await import("../src/export/errors");
		const pdfjs = (name: string) => Object.assign(new Error("x"), { name });
		expect(isUserError(new UserError("too large"))).toBe(true);
		expect(isUserError(pdfjs("InvalidPDFException"))).toBe(true);
		expect(isUserError(pdfjs("PasswordException"))).toBe(true);
		expect(isUserError(new Error("something else"))).toBe(false);
	});
	it("describes damaged and protected PDFs in plain words", async () => {
		const { describeError } = await import("../src/export/errors");
		const pdfjs = (name: string) => Object.assign(new Error("x"), { name });
		expect(describeError(pdfjs("InvalidPDFException"))).toMatch(/damaged or is not a PDF/);
		expect(describeError(pdfjs("PasswordException"))).toMatch(/protected/);
	});
});
