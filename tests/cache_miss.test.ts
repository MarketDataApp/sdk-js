import { describe, expect, it } from "vitest";
import { MarketDataClient } from "@/client";
import type { MarketDataParams } from "@/types";
import type { MarketDataPromise } from "@/utils";
import { fetchMock } from "./setup";
import { createMockResponse, loadMock } from "./test-utils";

const HIT = "AAPL271217C00255000";
const MISS = "AAPL271217P00255000";
const CSV_BODY = `optionSymbol,bid\r\n${HIT},65.1\r\n`;

type AnyPromise = MarketDataPromise<unknown>;

/** Answers every data request with `route`, and `/user/` with an empty object. */
function answer(route: (url: string) => Partial<Response>): void {
	fetchMock.mockImplementation(async (url: string | URL) => {
		const u = url.toString();
		return u.includes("/user/") ? createMockResponse() : route(u);
	});
}

const noContent = () => new Response(null, { status: 204 });
const notFound = () => Response.json({ s: "no_data" }, { status: 404 });

/** Awaits a call and gives its value, with a Blob read as its text. */
async function settle(pending: AnyPromise): Promise<unknown> {
	const value = await pending;
	return value instanceof Blob ? value.text() : value;
}

const client = new MarketDataClient({ token: "test-token" });

const CALLS: [string, (options: MarketDataParams) => AnyPromise][] = [
	["stocks.quotes", (o) => client.stocks.quotes("AAPL", o)],
	["stocks.prices", (o) => client.stocks.prices("AAPL", o)],
	[
		"stocks.candles in two ranges",
		(o) =>
			client.stocks.candles("AAPL", {
				resolution: "5",
				from: "2023-01-01",
				to: "2024-06-01",
				...o,
			}),
	],
	["stocks.news", (o) => client.stocks.news("AAPL", o)],
	["stocks.earnings", (o) => client.stocks.earnings("AAPL", o)],
	["options.chain", (o) => client.options.chain("AAPL", o)],
	["options.quotes", (o) => client.options.quotes(HIT, o)],
	[
		"options.quotes of two symbols",
		(o) => client.options.quotes([HIT, MISS], o),
	],
	["options.expirations", (o) => client.options.expirations("AAPL", o)],
	["options.lookup", (o) => client.options.lookup("AAPL 12/17/27 $255 C", o)],
	["options.strikes", (o) => client.options.strikes("AAPL", o)],
	["funds.candles", (o) => client.funds.candles("VFINX", o)],
	["markets.status", (o) => client.markets.status(o)],
];

const OPTIONS: [string, MarketDataParams][] = [
	["internal", { outputFormat: "internal" }],
	["json", { outputFormat: "json" }],
	["csv", { outputFormat: "csv" }],
	["human", { useHumanReadable: true }],
];

const CASES = CALLS.flatMap(([name, call]) =>
	OPTIONS.map(
		([format, options]) => [name, format, () => call(options)] as const,
	),
);

describe("an empty 204", () => {
	it.each(CASES)(
		"%s (%s) resolves as a 404 does, with cacheMiss true",
		async (_name, _format, call) => {
			answer(notFound);
			const missing = call();
			const expected = await settle(missing);
			answer(noContent);
			const uncached = call();

			expect(await settle(uncached)).toEqual(expected);
			expect([missing.no_data, missing.cacheMiss]).toEqual([true, false]);
			expect([uncached.no_data, uncached.cacheMiss]).toEqual([true, true]);
			expect(await uncached.hasData()).toBe(false);
		},
	);

	it.each([
		["internal", { outputFormat: "internal" }, "options_quotes_response_200"],
		["json", { outputFormat: "json" }, "options_quotes_response_200"],
		["human", { useHumanReadable: true }, "options_quotes_human_response_200"],
	])(
		"options.quotes (%s) keeps the symbol that has data",
		async (_format, options, mock) => {
			const hit = () => Response.json(loadMock(mock), { status: 203 });
			answer(hit);
			const alone = client.options.quotes(HIT, options);
			const expected = await alone;
			expect(alone.cacheMiss).toBe(false);

			answer((url) => (url.includes(MISS) ? noContent() : hit()));
			for (const symbols of [
				[HIT, MISS],
				[MISS, HIT],
			]) {
				const pending = client.options.quotes(symbols, options);
				expect(await pending).toEqual(expected);
				expect([pending.no_data, pending.cacheMiss]).toEqual([false, true]);
			}
		},
	);

	it("options.quotes (csv) keeps the symbol that has data", async () => {
		const hit = () =>
			new Response(CSV_BODY, {
				status: 203,
				headers: { "content-type": "text/csv" },
			});
		answer((url) => (url.includes(MISS) ? noContent() : hit()));

		const alone = client.options.quotes(HIT, { outputFormat: "csv" });
		const both = client.options.quotes([MISS, HIT], { outputFormat: "csv" });

		expect(await settle(alone)).toBe(CSV_BODY);
		expect(alone.cacheMiss).toBe(false);
		expect(await settle(both)).toBe(CSV_BODY);
		expect([both.no_data, both.cacheMiss]).toEqual([false, true]);
	});

	it("tells a 204 from a 404 when no symbol has data", async () => {
		answer((url) => (url.includes(MISS) ? noContent() : notFound()));

		const pending = client.options.quotes([MISS, HIT]);

		expect(await pending).toEqual([]);
		expect([pending.no_data, pending.cacheMiss]).toEqual([true, true]);
	});
});
