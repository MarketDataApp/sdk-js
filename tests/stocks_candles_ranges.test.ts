import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketDataClient } from "@/client";
import { splitDatesByTimeframe, splitIntoInclusiveDateRanges } from "@/utils";
import { fetchMock } from "./setup";
import { createMockResponse } from "./test-utils";

const DAY_MS = 24 * 60 * 60 * 1000;
const CSV_HEADER = "t,o,h,l,c,v";

/**
 * Lists the calendar days between two dates, both included.
 *
 * @param from - The first day, as `YYYY-MM-DD`.
 * @param to - The last day, as `YYYY-MM-DD`.
 * @returns The days in order, as `YYYY-MM-DD`.
 */
function daysBetween(from: string, to: string): string[] {
	const days: string[] = [];
	for (let t = Date.parse(from); t <= Date.parse(to); t += DAY_MS) {
		days.push(new Date(t).toISOString().slice(0, 10));
	}
	return days;
}

/**
 * Converts candle times to calendar days.
 *
 * @param times - The candle times, in Unix seconds.
 * @returns The day of each candle, as `YYYY-MM-DD`.
 */
function toDays(times: unknown[]): string[] {
	return times.map((t) =>
		new Date(Number(t) * 1000).toISOString().slice(0, 10),
	);
}

/**
 * Builds a CSV response.
 *
 * @param body - The CSV text.
 * @returns A 200 response with that body.
 */
function csvResponse(body: string): Partial<Response> {
	return {
		ok: true,
		status: 200,
		url: "https://api.marketdata.app/v1/stocks/candles/H/AAPL/",
		headers: new Headers({ "content-type": "text/csv" }),
		blob: async () => new Blob([body], { type: "text/csv" }),
		text: async () => body,
	};
}

/**
 * Mocks an API with one candle per calendar day that includes both the `from`
 * and the `to` day.
 *
 * @param closedDays - Days with no candle, as `YYYY-MM-DD`.
 * @returns The `from` and `to` of each candles request, filled as they arrive.
 */
function mockInclusiveApi(closedDays: string[] = []): [string, string][] {
	const requested: [string, string][] = [];
	fetchMock.mockImplementation(async (input: string | URL) => {
		const url = new URL(input.toString());
		if (!url.pathname.includes("/stocks/candles/")) {
			return createMockResponse({ json: {} });
		}
		const from = url.searchParams.get("from") ?? "";
		const to = url.searchParams.get("to") ?? "";
		requested.push([from, to]);
		const t = daysBetween(from, to)
			.filter((day) => !closedDays.includes(day))
			.map((day) => Date.parse(`${day}T14:30:00Z`) / 1000);
		if (t.length === 0) return createMockResponse({ ok: false, status: 404 });
		const ones = t.map(() => 1);
		if (url.searchParams.get("format") === "csv") {
			const rows = t.map((time) => `${time},1,1,1,1,1`);
			const lines =
				url.searchParams.get("headers") === "false"
					? rows
					: [CSV_HEADER, ...rows];
			return csvResponse(`${lines.join("\r\n")}\r\n`);
		}
		if (url.searchParams.get("human") === "true") {
			return createMockResponse({
				json: {
					Date: t,
					Open: ones,
					High: ones,
					Low: ones,
					Close: ones,
					Volume: ones,
				},
			});
		}
		return createMockResponse({
			json: { s: "ok", t, o: ones, h: ones, l: ones, c: ones, v: ones },
		});
	});
	return requested;
}

describe("stocks.candles: ranges of a split request", () => {
	const client = new MarketDataClient({ token: "test" });
	const from = "2022-01-01";
	const to = "2024-06-01";
	const everyDay = daysBetween(from, to);
	const request = { symbol: "AAPL", resolution: "H", from, to };

	it("sends ranges that share no day and leave no gap", async () => {
		const requested = mockInclusiveApi();

		await client.stocks.candles(request);

		expect(requested).toEqual([
			["2022-01-01", "2022-12-31"],
			["2023-01-01", "2023-12-31"],
			["2024-01-01", "2024-06-01"],
		]);
	});

	it("returns each candle once in JSON", async () => {
		mockInclusiveApi();

		const rows = await client.stocks.candles(request);

		expect(toDays(rows.map((row) => row.t))).toEqual(everyDay);
	});

	it("returns each candle once in human-readable JSON", async () => {
		mockInclusiveApi();

		const rows = await client.stocks.candles({ ...request, human: true });

		expect(toDays(rows.map((row) => row.Date))).toEqual(everyDay);
	});

	it.each([true, false])(
		"returns each candle once in CSV with headers %s",
		async (addHeaders) => {
			mockInclusiveApi();

			const blob = (await client.stocks.candles({
				...request,
				outputFormat: "csv",
				addHeaders,
			})) as unknown as Blob;
			const lines = (await blob.text()).trimEnd().split("\r\n");
			const rows = addHeaders ? lines.slice(1) : lines;

			expect(lines[0] === CSV_HEADER).toBe(addHeaders);
			expect(toDays(rows.map((row) => row.split(",")[0]))).toEqual(everyDay);
		},
	);

	it("sends one request when to is 365 days after from", async () => {
		const requested = mockInclusiveApi();

		await client.stocks.candles({
			...request,
			from: "2023-01-01",
			to: "2024-01-01",
		});

		expect(requested).toEqual([["2023-01-01", "2024-01-01"]]);
	});

	it("sends two requests when to is 366 days after from", async () => {
		const requested = mockInclusiveApi();

		await client.stocks.candles({
			...request,
			from: "2023-01-01",
			to: "2024-01-02",
		});

		expect(requested).toEqual([
			["2023-01-01", "2023-12-31"],
			["2024-01-01", "2024-01-02"],
		]);
	});

	it("keeps the last day when it is a range of its own", async () => {
		const requested = mockInclusiveApi();

		const rows = await client.stocks.candles({
			...request,
			from: "2023-01-01T00:00:00Z",
			to: "2024-01-01T15:00:00Z",
		});

		expect(requested).toEqual([
			["2023-01-01", "2023-12-31"],
			["2024-01-01", "2024-01-01"],
		]);
		expect(toDays(rows.map((row) => row.t))).toEqual(
			daysBetween("2023-01-01", "2024-01-01"),
		);
	});

	it("keeps the other ranges when the last one has no data", async () => {
		mockInclusiveApi(["2024-01-01", "2024-01-02"]);

		const rows = await client.stocks.candles({
			...request,
			from: "2023-01-01",
			to: "2024-01-02",
		});

		expect(toDays(rows.map((row) => row.t))).toEqual(
			daysBetween("2023-01-01", "2023-12-31"),
		);
	});

	it.each([
		["2022-01-01T09:30:00Z", "2023-12-31T16:00:00Z"],
		["2022-01-01T16:00:00Z", "2023-12-31T09:30:00Z"],
		["2022-01-01T23:59:59.999Z", "2023-12-31T00:00:00Z"],
		["2022-01-01T00:00:00Z", "2023-12-31T23:59:59.999Z"],
		["2022-01-01T20:00:00-05:00", "2024-03-10T22:00:00-04:00"],
	])("returns each day once from %s to %s", async (start, end) => {
		const days = daysBetween(
			new Date(start).toISOString().slice(0, 10),
			new Date(end).toISOString().slice(0, 10),
		);
		mockInclusiveApi();

		const fromStrings = await client.stocks.candles({
			...request,
			from: start,
			to: end,
		});
		const fromDates = await client.stocks.candles({
			...request,
			from: new Date(start),
			to: new Date(end),
		});

		expect(toDays(fromStrings.map((row) => row.t))).toEqual(days);
		expect(toDays(fromDates.map((row) => row.t))).toEqual(days);
	});

	describe("without to", () => {
		beforeEach(() => {
			vi.useFakeTimers({
				now: new Date("2024-06-01T18:00:00Z"),
				toFake: ["Date"],
			});
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		it("ends the last range today", async () => {
			const requested = mockInclusiveApi();

			const rows = await client.stocks.candles({ ...request, to: undefined });

			expect(requested[requested.length - 1]).toEqual([
				"2024-01-01",
				"2024-06-01",
			]);
			expect(toDays(rows.map((row) => row.t))).toEqual(everyDay);
		});
	});
});

describe("splitIntoInclusiveDateRanges", () => {
	it("keeps the given start and end and steps one day between ranges", () => {
		const start = new Date("2023-01-01T15:00:00Z");
		const end = new Date("2023-01-08T10:00:00Z");

		expect(splitIntoInclusiveDateRanges(start, end, 3)).toEqual([
			[start, new Date("2023-01-03T15:00:00Z")],
			[new Date("2023-01-04T15:00:00Z"), new Date("2023-01-06T15:00:00Z")],
			[new Date("2023-01-07T15:00:00Z"), end],
		]);
	});
});

describe("splitDatesByTimeframe", () => {
	it("returns ranges that share their boundary instant", () => {
		const day = (n: number) => new Date(Date.UTC(2023, 0, n));

		expect(splitDatesByTimeframe(day(1), day(8), 3)).toEqual([
			[day(1), day(4)],
			[day(4), day(7)],
			[day(7), day(8)],
		]);
	});

	it("throws when start is not before end", () => {
		const day = new Date(Date.UTC(2023, 0, 1));

		expect(() => splitDatesByTimeframe(day, day, 3)).toThrow(
			"start must be before end",
		);
	});
});
