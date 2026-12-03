import { describe, expect, it } from "vitest";
import { fileNameFrom, formatTemplate, noteProps, pageNumbering } from "../src/pdf/headerFooter";
import { DEFAULT_SETTINGS } from "../src/settings/model";

const props = noteProps({
	author: "[[Jordan Lee]]",
	Team: "Product & Design",
	tags: ["report", "website"],
	people: ["[[A|Alice]]", "[[Bob]]"],
	count: 3,
	done: true,
	nested: { a: 1 },
	empty: null,
});
const ctx = { page: 2, pages: 9, title: "Report", date: "03/12/2026", props };

describe("formatTemplate", () => {
	it("replaces the built-in variables", () => {
		expect(formatTemplate("{page} / {pages} - {title} {date}", ctx)).toBe("2 / 9 - Report 03/12/2026");
	});
	it("replaces note properties, whatever the letter case", () => {
		expect(formatTemplate("{author} · {TEAM}", ctx)).toBe("Jordan Lee · Product & Design");
	});
	it("joins lists and shows link text", () => {
		expect(formatTemplate("{tags} | {people}", ctx)).toBe("report, website | Alice, Bob");
	});
	it("writes numbers and booleans", () => {
		expect(formatTemplate("{count}/{done}", ctx)).toBe("3/true");
	});
	it("prints nothing for a missing or unusable property", () => {
		expect(formatTemplate("[{missing}][{nested}][{empty}]", ctx)).toBe("[][][]");
	});
	it("leaves lone braces alone", () => {
		expect(formatTemplate("a {b", ctx)).toBe("a {b");
		expect(formatTemplate("{}", ctx)).toBe("{}");
	});
	it("keeps built-in variables first", () => {
		const own = { ...ctx, props: noteProps({ title: "From property" }) };
		expect(formatTemplate("{title}", own)).toBe("Report");
	});
});

describe("fileNameFrom", () => {
	it("replaces characters not allowed in file names", () => {
		expect(fileNameFrom("{title} - {date}", ctx)).toBe("Report - 03-12-2026");
		expect(fileNameFrom('a:b*c?"d<e>f|g\\h', ctx)).toBe("a-b-c--d-e-f-g-h");
	});
	it("removes line breaks and outer dots or spaces", () => {
		expect(fileNameFrom("  ..My\nfile..  ", ctx)).toBe("My file");
	});
	it("falls back to the note name", () => {
		expect(fileNameFrom("{missing}", ctx)).toBe("Report");
	});
	it("limits the length", () => {
		expect(Array.from(fileNameFrom("x".repeat(400), ctx)).length).toBe(150);
	});
});

describe("pageNumbering", () => {
	const s = { ...DEFAULT_SETTINGS, coverEnabled: true, coverCounts: true };
	it("counts the cover page when asked", () => {
		expect(pageNumbering(s, 0, 5, true)).toEqual({ page: 2, pages: 6 });
	});
	it("starts at 1 otherwise", () => {
		expect(pageNumbering({ ...s, coverCounts: false }, 0, 5, true)).toEqual({ page: 1, pages: 5 });
		expect(pageNumbering(s, 0, 5, false)).toEqual({ page: 1, pages: 5 });
	});
});
