import { describe, expect, it } from "vitest";
import { MarketDataClient } from "@/client";
import {
	CSV_CHECK_MAX_BYTES,
	isCsvNoData,
	mergeCsvBlobs,
	mergeCsvParts,
	parseCsvStatusTable,
	withoutByteOrderMark,
} from "@/csv";
import { BadRequestError, ParseError, PaymentRequiredError } from "@/error";
import { fetchMock } from "./setup";
import { createMockResponse } from "./test-utils";

const BOM = "﻿";
const PLACEHOLDER = '0\r\n""\r\n';
const PLACEHOLDER_HEADERLESS = '""\r\n';

function csvResponse(body: string, status = 200): Partial<Response> {
	const blob = new Blob([body], { type: "text/csv" });
	return {
		ok: status >= 200 && status < 300,
		status,
		url: "https://api.marketdata.app/v1/test/",
		headers: new Headers({ "content-type": "text/csv" }),
		blob: async () => blob,
		text: async () => body,
		json: async () => {
			throw new SyntaxError("not JSON");
		},
	};
}

function routeFetch(
	route: (url: string, call: number) => Partial<Response> | undefined,
): void {
	let call = 0;
	fetchMock.mockImplementation(async (url: string | URL) => {
		const u = url.toString();
		if (u.includes("/user/")) return createMockResponse({ json: {} });
		return route(u, call++) ?? createMockResponse({ ok: false, status: 404 });
	});
}

async function bytes(blob: Blob): Promise<number[]> {
	return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

describe("csv helpers", () => {
	it.each([
		["", true],
		[PLACEHOLDER, true],
		[PLACEHOLDER_HEADERLESS, true],
		['0\n""\n', true],
		['0\r\n""', true],
		["s,p\r\nok,1\r\n", false],
		["0\r\n", false],
	])("isCsvNoData(%j) is %s", (text, expected) => {
		expect(isCsvNoData(text)).toBe(expected);
	});

	it("parses the error table with and without the header row", () => {
		const message = "Invalid option symbol. Use the OCC format.";
		expect(
			parseCsvStatusTable(`s,errmsg\r\nerror,${message}\r\n`, false),
		).toEqual({
			s: "error",
			errmsg: message,
		});
		expect(parseCsvStatusTable(`error,${message}\r\n`, true)).toEqual({
			s: "error",
			errmsg: message,
		});
		expect(parseCsvStatusTable(`error,${message}\r\n`, false)).toBeNull();
	});

	it("unquotes a quoted errmsg", () => {
		expect(
			parseCsvStatusTable(
				's,errmsg\r\nerror,"Bad ""symbol"", try again"\r\n',
				false,
			),
		).toEqual({ s: "error", errmsg: 'Bad "symbol", try again' });
	});

	it("reads a no_data table and ignores data", () => {
		expect(
			parseCsvStatusTable("s,errmsg\r\nno_data,No data.\r\n", false),
		).toEqual({
			s: "no_data",
			errmsg: "No data.",
		});
		expect(parseCsvStatusTable("s,p\r\nok,1\r\n", true)).toBeNull();
		expect(
			parseCsvStatusTable("s,errmsg\r\nerror,a\r\nerror,b\r\n", true),
		).toBeNull();
		expect(parseCsvStatusTable("ok,AAPL,150\r\n", true)).toBeNull();
	});

	it("removes only a leading byte order mark", async () => {
		const marked = new Blob([`${BOM}s,p\r\n`]);
		expect(await (await withoutByteOrderMark(marked)).text()).toBe("s,p\r\n");
		expect((await bytes(await withoutByteOrderMark(marked)))[0]).toBe(0x73);
		const plain = new Blob(["s,p\r\n"]);
		expect(await withoutByteOrderMark(plain)).toBe(plain);
	});

	it("merges parts with the header row once", () => {
		expect(mergeCsvParts(["h1,h2\r\na,1\r\n", "", "h1,h2\r\nb,2"], true)).toBe(
			"h1,h2\r\na,1\r\nb,2\r\n",
		);
		expect(mergeCsvParts(["a,1\n", "b,2\n"], false)).toBe("a,1\nb,2\n");
		expect(mergeCsvParts(["", ""], true)).toBe("");
		expect(mergeCsvParts(["h\r\n", "h\r\nx\r\n"], true)).toBe("h\r\nx\r\n");
	});
});

describe("CSV single request", () => {
	const client = new MarketDataClient({ token: "test" });
	const prices = (extra: Record<string, unknown> = {}) =>
		client.stocks.prices("AAPL", { outputFormat: "csv", ...extra });

	it.each([
		["the placeholder", PLACEHOLDER],
		["the headerless placeholder", PLACEHOLDER_HEADERLESS],
		["the placeholder with a byte order mark", BOM + PLACEHOLDER],
		[
			"the headerless placeholder with a byte order mark",
			BOM + PLACEHOLDER_HEADERLESS,
		],
		["a no_data table", "s,errmsg\r\nno_data,No data available.\r\n"],
	])("%s on a 200 is no data", async (_label, body) => {
		routeFetch(() => csvResponse(body));

		const pending = prices();
		const blob = (await pending) as unknown as Blob;

		expect(blob).toBeInstanceOf(Blob);
		expect(blob.size).toBe(0);
		expect(pending.no_data).toBe(true);
		expect(await pending.hasData()).toBe(false);
		expect(pending.isCsv()).toBe(true);
	});

	it("a JSON no_data body on a CSV request is no data", async () => {
		routeFetch(() =>
			createMockResponse({
				headers: { "content-type": "application/json" },
				json: { s: "no_data" },
			}),
		);

		const pending = prices();
		expect(((await pending) as unknown as Blob).size).toBe(0);
		expect(pending.no_data).toBe(true);
	});

	it("returns data unchanged", async () => {
		routeFetch(() => csvResponse("symbol,mid\r\nAAPL,150.00\r\n"));

		const pending = prices();
		const blob = (await pending) as unknown as Blob;

		expect(await blob.text()).toBe("symbol,mid\r\nAAPL,150.00\r\n");
		expect(pending.no_data).toBe(false);
	});

	it("removes a leading byte order mark from data", async () => {
		routeFetch(() => csvResponse(`${BOM}symbol,mid\r\nAAPL,150.00\r\n`));

		const blob = (await prices()) as unknown as Blob;

		expect((await bytes(blob)).slice(0, 3)).not.toEqual([0xef, 0xbb, 0xbf]);
		expect(await blob.text()).toBe("symbol,mid\r\nAAPL,150.00\r\n");
	});

	it("an error table on a 200 raises with the API's message", async () => {
		routeFetch(() => csvResponse("s,errmsg\r\nerror,Something failed.\r\n"));

		const error = await prices().catch((e) => e);

		expect(error).toBeInstanceOf(BadRequestError);
		expect(error.message).toBe("API returned error: Something failed.");
	});

	it("a headerless error row raises when headers are off, and is data otherwise", async () => {
		routeFetch(() => csvResponse("error,Something failed.\r\n"));

		const error = await prices({ addHeaders: false }).catch((e) => e);
		expect(error).toBeInstanceOf(BadRequestError);
		expect(error.message).toBe("API returned error: Something failed.");

		const blob = (await prices()) as unknown as Blob;
		expect(await blob.text()).toBe("error,Something failed.\r\n");
	});

	it.each([
		["with headers", "s,errmsg\r\nerror,Invalid option symbol.\r\n"],
		["without headers", "error,Invalid option symbol.\r\n"],
		[
			"with a byte order mark",
			`${BOM}s,errmsg\r\nerror,Invalid option symbol.\r\n`,
		],
	])("a 400 error table %s gives the API's message", async (_label, body) => {
		routeFetch(() => csvResponse(body, 400));

		const error = await prices().catch((e) => e);

		expect(error).toBeInstanceOf(BadRequestError);
		expect(error.message).toBe("Request failed (400): Invalid option symbol.");
		expect(error.status_code).toBe(400);
	});

	it("a 402 error table keeps its class and gives the API's message", async () => {
		routeFetch(() =>
			csvResponse(
				's,errmsg\r\nerror,"Upgrade your plan, then retry."\r\n',
				402,
			),
		);

		const error = await prices().catch((e) => e);

		expect(error).toBeInstanceOf(PaymentRequiredError);
		expect(error.message).toBe(
			"Request failed (402): Upgrade your plan, then retry.",
		);
	});
});

describe("CSV fan-out: options.quotes", () => {
	const client = new MarketDataClient({ token: "test" });
	const A = "AAPL271217C00255000";
	const B = "MSFT271217C00255000";
	const header = "s,optionSymbol,bid\r\n";
	const quotes = (extra: Record<string, unknown> = {}) =>
		client.options.quotes([A, B], { outputFormat: "csv", ...extra });

	it("merges the parts with the header row once", async () => {
		routeFetch((url) =>
			csvResponse(`${header}ok,${url.includes(A) ? A : B},1.5\r\n`),
		);

		const pending = quotes();
		const blob = (await pending) as unknown as Blob;

		expect(await blob.text()).toBe(`${header}ok,${A},1.5\r\nok,${B},1.5\r\n`);
		expect(pending.isCsv()).toBe(true);
		expect(pending.no_data).toBe(false);
	});

	it("takes the header row from the first part with data", async () => {
		routeFetch((url) =>
			url.includes(A)
				? csvResponse(PLACEHOLDER)
				: csvResponse(`${header}ok,${B},2\r\n`),
		);

		const blob = (await quotes()) as unknown as Blob;

		expect(await blob.text()).toBe(`${header}ok,${B},2\r\n`);
	});

	it("leaves out a 404 part", async () => {
		routeFetch((url) =>
			url.includes(A) ? undefined : csvResponse(`${header}ok,${B},2\r\n`),
		);

		const blob = (await quotes()) as unknown as Blob;

		expect(await blob.text()).toBe(`${header}ok,${B},2\r\n`);
	});

	it("is no data when no part has data", async () => {
		routeFetch((url) =>
			url.includes(A) ? csvResponse(PLACEHOLDER) : undefined,
		);

		const pending = quotes();
		const blob = (await pending) as unknown as Blob;

		expect(blob.size).toBe(0);
		expect(pending.no_data).toBe(true);
		expect(await pending.hasData()).toBe(false);
	});

	it("raises the error of a part with an error table", async () => {
		routeFetch((url) =>
			url.includes(B)
				? csvResponse("s,errmsg\r\nerror,Invalid option symbol.\r\n", 400)
				: csvResponse(`${header}ok,${A},1\r\n`),
		);

		const error = await quotes().catch((e) => e);

		expect(error).toBeInstanceOf(BadRequestError);
		expect(error.message).toBe("Request failed (400): Invalid option symbol.");
	});

	it("joins headerless parts as they are", async () => {
		routeFetch((url) => csvResponse(`ok,${url.includes(A) ? A : B},1\r\n`));

		const blob = (await quotes({ addHeaders: false })) as unknown as Blob;

		expect(await blob.text()).toBe(`ok,${A},1\r\nok,${B},1\r\n`);
	});

	it("leaves no byte order mark inside the merged body", async () => {
		routeFetch((url) =>
			csvResponse(`${BOM}${header}ok,${url.includes(A) ? A : B},1\r\n`),
		);

		const blob = (await quotes()) as unknown as Blob;
		const merged = await blob.text();

		expect(merged).toBe(`${header}ok,${A},1\r\nok,${B},1\r\n`);
		expect((await bytes(blob)).slice(0, 3)).not.toEqual([0xef, 0xbb, 0xbf]);
	});

	it("returns the Blob of a single symbol", async () => {
		routeFetch(() => csvResponse(`${header}ok,${A},1\r\n`));

		const pending = client.options.quotes(A, { outputFormat: "csv" });

		expect(await ((await pending) as unknown as Blob).text()).toBe(
			`${header}ok,${A},1\r\n`,
		);
		expect(pending.isCsv()).toBe(true);
	});
});

describe("CSV fan-out: stocks.candles", () => {
	const client = new MarketDataClient({ token: "test" });
	const header = "t,o,h,l,c,v\r\n";
	const intraday = () =>
		client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2022-01-01",
			to: "2024-06-01",
			outputFormat: "csv",
		});

	it("merges the ranges of a split request with the header row once", async () => {
		routeFetch((_url, call) => csvResponse(`${header}${call},1,1,1,1,1\r\n`));

		const pending = intraday();
		const text = await ((await pending) as unknown as Blob).text();
		const lines = text.trimEnd().split("\r\n");

		expect(lines[0]).toBe("t,o,h,l,c,v");
		expect(lines.filter((l) => l === "t,o,h,l,c,v")).toHaveLength(1);
		expect(lines.length).toBeGreaterThan(2);
		expect(pending.isCsv()).toBe(true);
		expect(pending.no_data).toBe(false);
	});

	it("is no data when every range is the placeholder", async () => {
		routeFetch(() => csvResponse(PLACEHOLDER));

		const pending = intraday();

		expect(((await pending) as unknown as Blob).size).toBe(0);
		expect(pending.no_data).toBe(true);
	});

	it("returns the CSV of a single range", async () => {
		routeFetch(() => csvResponse(`${header}1672531200,1,1,1,1,1\r\n`));

		const pending = client.stocks.candles({
			symbol: "AAPL",
			resolution: "D",
			from: "2023-01-01",
			to: "2023-01-10",
			outputFormat: "csv",
		});

		expect(await ((await pending) as unknown as Blob).text()).toBe(
			`${header}1672531200,1,1,1,1,1\r\n`,
		);
		expect(pending.isCsv()).toBe(true);
	});
});

describe("csv edge cases", () => {
	it("a two-field row whose status is not error or no_data is data", () => {
		expect(parseCsvStatusTable("ok,fine\r\n", true)).toBeNull();
	});

	it("a later part with only its header row adds no rows", () => {
		expect(mergeCsvParts(["h\r\na\r\n", "h\r\n", "h"], true)).toBe(
			"h\r\na\r\n",
		);
	});

	it("fails with ParseError when a part cannot be read", async () => {
		const unreadable = {
			size: 5,
			text: () => Promise.reject(new Error("boom")),
		} as unknown as Blob;

		const result = await mergeCsvBlobs(
			[new Blob(["h\r\na\r\n"]), unreadable],
			true,
		);

		expect(result.isErr()).toBe(true);
		expect(result._unsafeUnwrapErr()).toBeInstanceOf(ParseError);
		expect(result._unsafeUnwrapErr().message).toBe(
			"Failed to read CSV part: boom",
		);
	});

	it("returns a body over the check size as data without reading it", async () => {
		const client = new MarketDataClient({ token: "test" });
		const big = `s,errmsg\r\nerror,${"x".repeat(CSV_CHECK_MAX_BYTES)}\r\n`;
		routeFetch(() => csvResponse(big));

		const blob = (await client.stocks.prices("AAPL", {
			outputFormat: "csv",
		})) as unknown as Blob;

		expect(blob.size).toBe(big.length);
	});
});
