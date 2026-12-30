import { describe, expect, it } from "vitest";
import { MarketDataClient } from "@/client";
import { PaymentRequiredError } from "@/error";
import { fetchMock, realFetch } from "./setup";

const YEAR_2000 = Date.UTC(2000, 0, 1) / 1000;
const YEAR_2100 = Date.UTC(2100, 0, 1) / 1000;

// With no MARKETDATA_TOKEN the client runs in demo mode, which serves AAPL, so this test never skips.
describe("stocks.quotes (live API)", () => {
	it("decodes an AAPL quote from /v1/stocks/quotes/", {
		timeout: 60_000,
	}, async () => {
		fetchMock.mockImplementation(realFetch);
		const client = new MarketDataClient();

		const rows = await client.stocks.quotes("AAPL");

		const stockRequests = fetchMock.mock.calls
			.map(([url]) => new URL(String(url)))
			.filter((url) => url.pathname.startsWith("/v1/stocks/"));
		expect(stockRequests.map((url) => url.pathname)).toEqual([
			"/v1/stocks/quotes/",
		]);
		expect(stockRequests[0].searchParams.get("symbols")).toBe("AAPL");

		expect(rows).toEqual([
			{
				symbol: "AAPL",
				ask: expect.any(Number),
				askSize: expect.any(Number),
				bid: expect.any(Number),
				bidSize: expect.any(Number),
				mid: expect.any(Number),
				last: expect.any(Number),
				change: expect.any(Number),
				changepct: expect.any(Number),
				volume: expect.any(Number),
				updated: expect.any(Number),
			},
		]);
		const [quote] = rows;
		for (const field of [
			"ask",
			"askSize",
			"bid",
			"bidSize",
			"volume",
		] as const) {
			expect(quote[field]).toBeGreaterThanOrEqual(0);
		}
		expect(quote.mid).toBeGreaterThan(0);
		expect(quote.last).toBeGreaterThan(0);
		expect(Number.isFinite(quote.change)).toBe(true);
		expect(Number.isFinite(quote.changepct)).toBe(true);
		expect(Number.isInteger(quote.updated)).toBe(true);
		expect(quote.updated).toBeGreaterThan(YEAR_2000);
		expect(quote.updated).toBeLessThan(YEAR_2100);
	});

	it("resolves a cached AAPL quote to a row or to an empty cache miss", {
		timeout: 60_000,
	}, async () => {
		fetchMock.mockImplementation(realFetch);
		const client = new MarketDataClient();
		// In the regular session the answer is a 204: no cached quote is 999 days
		// old. Outside it the API serves the last close, whatever the ages are,
		// and refuses an extended quote with a 400.
		const pending = client.stocks.quotes("AAPL", {
			mode: "cached",
			minage: "999d",
			maxage: "999d",
			extended: false,
		});

		// Cached mode needs a paid plan: demo mode gets a 402.
		if (!client.token) {
			await expect(pending).rejects.toBeInstanceOf(PaymentRequiredError);
			return;
		}

		const rows = await pending;
		const quoteCall = fetchMock.mock.calls
			.map(([url]) => String(url).includes("/v1/stocks/quotes/"))
			.lastIndexOf(true);
		const response = await fetchMock.mock.results[quoteCall].value;
		const missed = response.status === 204;
		expect({
			rows: rows.length,
			no_data: pending.no_data,
			cacheMiss: pending.cacheMiss,
		}).toEqual({ rows: missed ? 0 : 1, no_data: missed, cacheMiss: missed });
	});
});
