import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketDataClient } from "@/client";
import { BadRequestError } from "@/error";
import { fetchMock } from "./setup";
import { createMockResponse, loadMock } from "./test-utils";

const mockData = loadMock("stocks_candles_response_200");

/**
 * Mocks the candles endpoint.
 *
 * @param errmsg - The message of a 400 answer; without it, the answer is data.
 * @returns The `from` and `to` of each candles request, filled as they arrive.
 */
function mockCandles(errmsg?: string): [string | null, string | null][] {
	const requested: [string | null, string | null][] = [];
	fetchMock.mockImplementation(async (input: string | URL) => {
		const url = new URL(input.toString());
		if (!url.pathname.includes("/stocks/candles/")) {
			return createMockResponse({ json: {} });
		}
		requested.push([url.searchParams.get("from"), url.searchParams.get("to")]);
		return errmsg
			? createMockResponse({
					ok: false,
					status: 400,
					json: { s: "error", errmsg },
				})
			: createMockResponse({ json: mockData });
	});
	return requested;
}

describe("stocks.candles: from and to", () => {
	const client = new MarketDataClient({ token: "test" });

	beforeEach(() => {
		vi.useFakeTimers({
			now: new Date("2025-06-02T18:00:00Z"),
			toFake: ["Date"],
		});
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	describe("one day", () => {
		it.each([
			["H", "2025-03-05", "2025-03-05"],
			["5", "2025-03-05", "2025-03-05"],
			["D", "2025-03-05", "2025-03-05"],
			["H", "2025-03-05T16:00:00Z", "2025-03-05T10:00:00Z"],
		])("%s from %s to %s is one request", async (resolution, from, to) => {
			const requested = mockCandles();

			const rows = await client.stocks.candles("AAPL", {
				resolution,
				from,
				to,
			});

			expect(requested).toEqual([["2025-03-05", "2025-03-05"]]);
			expect(rows.length).toBeGreaterThan(0);
		});

		it("accepts the same Date as from and to", async () => {
			const requested = mockCandles();
			const day = new Date("2025-03-05");

			await client.stocks.candles("AAPL", {
				resolution: "H",
				from: day,
				to: day,
			});

			expect(requested).toEqual([["2025-03-05", "2025-03-05"]]);
		});
	});

	describe("resolutions", () => {
		const from = "2023-03-06";
		const to = "2025-05-01";

		it.each(["1", "5", "15", "45", "60", "minutely", "H", "2H", "hourly"])(
			"splits %s over more than 365 days",
			async (resolution) => {
				const requested = mockCandles();

				await client.stocks.candles("AAPL", { resolution, from, to });

				expect(requested).toEqual([
					["2023-03-06", "2024-03-04"],
					["2024-03-05", "2025-03-04"],
					["2025-03-05", "2025-05-01"],
				]);
			},
		);

		it.each(["D", "1D", "daily", "W", "1W", "M", "Y"])(
			"does not split %s",
			async (resolution) => {
				const requested = mockCandles();

				await client.stocks.candles("AAPL", { resolution, from, to });

				expect(requested).toEqual([[from, to]]);
			},
		);
	});

	describe("numbers", () => {
		it.each(["H", "5", "D"])(
			"sends Unix seconds as given for %s",
			async (resolution) => {
				const requested = mockCandles();

				await client.stocks.candles("AAPL", {
					resolution,
					from: "1741184000",
					to: "1741190000",
				});

				expect(requested).toEqual([["1741184000", "1741190000"]]);
			},
		);

		it.each(["H", "D"])(
			"ends today for %s when only from is Unix seconds",
			async (resolution) => {
				const requested = mockCandles();

				await client.stocks.candles("AAPL", { resolution, from: "1741184000" });

				expect(requested).toEqual([["1741184000", "2025-06-02"]]);
			},
		);

		it("splits a span between Unix seconds and keeps both ends as given", async () => {
			const requested = mockCandles();

			await client.stocks.candles("AAPL", {
				resolution: "H",
				from: String(Date.parse("2023-03-06T14:30:00Z") / 1000),
				to: String(Date.parse("2025-05-01T20:00:00Z") / 1000),
			});

			expect(requested).toEqual([
				["1678113000", "2024-03-04"],
				["2024-03-05", "2025-03-04"],
				["2025-03-05", "1746129600"],
			]);
		});

		it("reads the day of Unix seconds in US/Eastern", async () => {
			const requested = mockCandles();
			const eveningOfMarch4 = String(Date.parse("2025-03-05T02:30:00Z") / 1000);

			await client.stocks.candles("AAPL", {
				resolution: "H",
				from: "2024-03-04T12:00:00Z",
				to: eveningOfMarch4,
			});

			expect(requested).toEqual([["2024-03-04", eveningOfMarch4]]);
		});

		it("splits a span between spreadsheet dates and keeps both ends as given", async () => {
			const requested = mockCandles();

			await client.stocks.candles("AAPL", {
				resolution: "H",
				from: "44991",
				to: "45778.5",
			});

			expect(requested).toEqual([
				["44991", "2024-03-04"],
				["2024-03-05", "2025-03-04"],
				["2025-03-05", "45778.5"],
			]);
		});

		it.each(["60", "-60", "1900", "2025", " 2025 ", "1741184000000"])(
			"sends %s as given in one request",
			async (from) => {
				const requested = mockCandles();

				await client.stocks.candles("AAPL", { resolution: "H", from });

				expect(requested).toEqual([[from, null]]);
			},
		);

		it("sends a four-digit number as given for D and as to", async () => {
			const requested = mockCandles();

			await client.stocks.candles("AAPL", { resolution: "D", from: "2025" });
			await client.stocks.candles("AAPL", {
				resolution: "H",
				from: "2023-03-06",
				to: "2025",
			});

			expect(requested).toEqual([
				["2025", null],
				["2023-03-06", "2025"],
			]);
		});
	});

	describe("words", () => {
		it.each([
			["H", "yesterday"],
			["5", "-5 days"],
			["D", "2 weeks ago"],
		])("sends %s from %s as given and adds no to", async (resolution, from) => {
			const requested = mockCandles();

			await client.stocks.candles("AAPL", { resolution, from });

			expect(requested).toEqual([[from, null]]);
		});

		it("sends a to in words as given, in one request", async () => {
			const requested = mockCandles();

			await client.stocks.candles("AAPL", {
				resolution: "H",
				from: "2023-03-06",
				to: "yesterday",
			});
			await client.stocks.candles("AAPL", { to: "yesterday", countback: 3 });

			expect(requested).toEqual([
				["2023-03-06", "yesterday"],
				[null, "yesterday"],
			]);
		});

		it("sends from in words and to as a date in one request", async () => {
			const requested = mockCandles();

			await client.stocks.candles("AAPL", {
				resolution: "H",
				from: "-5 days",
				to: "2025-03-05",
			});

			expect(requested).toEqual([["-5 days", "2025-03-05"]]);
		});
	});

	describe("without from", () => {
		it("ends today", async () => {
			const requested = mockCandles();

			await client.stocks.candles("AAPL", { resolution: "H", countback: 5 });

			expect(requested).toEqual([[null, "2025-06-02"]]);
		});
	});

	describe("dates the API refuses", () => {
		it.each([
			["H", "2025-03-06", "2025-03-05"],
			["5", "2025-03-06", "2025-03-05"],
			["D", "2025-03-06", "2025-03-05"],
			["H", "2099-01-01", undefined],
			["H", "notadate", "2025-03-05"],
			["H", "2025-13-45", "2025-03-05"],
			["D", "notadate", "2025-03-05"],
			["D", undefined, "notadate"],
		])(
			"%s from %s to %s rejects with the API's message",
			async (resolution, from, to) => {
				const requested = mockCandles("Invalid date");

				const pending = client.stocks.candles("AAPL", { resolution, from, to });
				const error = await pending.catch((e) => e);

				expect(error).toBeInstanceOf(BadRequestError);
				expect(error.message).toContain("Invalid date");
				expect(requested).toHaveLength(1);
			},
		);
	});
});
