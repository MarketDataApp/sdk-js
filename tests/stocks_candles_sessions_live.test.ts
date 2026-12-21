/**
 * The session parameters of GET /v1/stocks/candles/{resolution}/{symbol}/
 * against the live API. tests/stocks_candles_sessions.test.ts proves what
 * the SDK sends; this proves what the API answers for a selection, and that
 * the decoded candles are usable values, not only a status.
 *
 * The date is a fixed, already-elapsed Monday, and the Sunday before it, so
 * the asserts do not depend on today's weekday or on whether the market is
 * open right now. The overnight session exists since Sunday 2026-12-06 at
 * 21:00 ET, so 2026-12-07 is the first trading date whose candles can start
 * the evening before. Session boundaries are read in America/New_York,
 * whatever the time zone of the machine.
 */
import { describe, expect, it } from "vitest";
import { MarketDataClient } from "@/client";
import type { StockCandle } from "@/resources/stocks/outputs";
import { fetchMock, realFetch } from "./setup";

const SYMBOL = "AAPL";
const MONDAY = "2026-12-07";
const SUNDAY = "2026-12-06";

// Minutes past midnight, US/Eastern.
const PREMARKET_OPEN = 4 * 60;
const REGULAR_OPEN = 9 * 60 + 30;
const REGULAR_CLOSE = 16 * 60;
const OVERNIGHT_OPEN = 21 * 60;

const EASTERN = new Intl.DateTimeFormat("en-US", {
	timeZone: "America/New_York",
	hourCycle: "h23",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
});

/** The calendar date and the minutes past midnight of a Unix time in US/Eastern. */
function eastern(unixSeconds: number): { date: string; minutes: number } {
	const parts = EASTERN.formatToParts(new Date(unixSeconds * 1000));
	const part = (type: string) =>
		parts.find((p) => p.type === type)?.value ?? "";
	return {
		date: `${part("year")}-${part("month")}-${part("day")}`,
		minutes: Number(part("hour")) * 60 + Number(part("minute")),
	};
}

/** Every candle decodes to usable numbers, in time order. */
function expectUsableCandles(candles: StockCandle[]) {
	expect(candles.length).toBeGreaterThan(0);
	for (const candle of candles) {
		expect(candle).toEqual({
			t: expect.any(Number),
			o: expect.any(Number),
			h: expect.any(Number),
			l: expect.any(Number),
			c: expect.any(Number),
			v: expect.any(Number),
		});
		expect(Number.isInteger(candle.t)).toBe(true);
		expect(candle.l).toBeGreaterThan(0);
		expect(candle.o).toBeGreaterThanOrEqual(candle.l);
		expect(candle.o).toBeLessThanOrEqual(candle.h);
		expect(candle.c).toBeGreaterThanOrEqual(candle.l);
		expect(candle.c).toBeLessThanOrEqual(candle.h);
		expect(Number.isInteger(candle.v)).toBe(true);
		expect(candle.v).toBeGreaterThanOrEqual(0);
	}
	const stamps = candles.map((candle) => candle.t);
	expect(stamps).toEqual([...stamps].sort((a, b) => a - b));
	expect(new Set(stamps).size).toBe(stamps.length);
	expect(candles.reduce((sum, candle) => sum + candle.v, 0)).toBeGreaterThan(0);
}

function candleRequests(): URL[] {
	return fetchMock.mock.calls
		.map(([url]) => new URL(String(url)))
		.filter((url) => url.pathname.startsWith("/v1/stocks/candles/"));
}

// With no MARKETDATA_TOKEN the client runs in demo mode, which serves AAPL, so these tests never skip.
describe("stocks.candles sessions (live API)", () => {
	it("premarket: true, regular: false returns only the 04:00-09:30 ET candles", {
		timeout: 60_000,
	}, async () => {
		fetchMock.mockImplementation(realFetch);
		const client = new MarketDataClient();

		const candles = await client.stocks.candles({
			symbol: SYMBOL,
			resolution: "1",
			from: MONDAY,
			to: MONDAY,
			premarket: true,
			regular: false,
		});

		const [request] = candleRequests();
		expect(request.pathname).toBe(`/v1/stocks/candles/1/${SYMBOL}/`);
		expect(request.searchParams.get("premarket")).toBe("true");
		expect(request.searchParams.get("regular")).toBe("false");

		expectUsableCandles(candles);
		for (const candle of candles) {
			const { date, minutes } = eastern(candle.t);
			expect(date).toBe(MONDAY);
			expect(minutes).toBeGreaterThanOrEqual(PREMARKET_OPEN);
			expect(minutes).toBeLessThan(REGULAR_OPEN);
		}
	});

	it("overnight: true starts the Monday's candles on Sunday at 21:00 ET", {
		timeout: 60_000,
	}, async () => {
		fetchMock.mockImplementation(realFetch);
		const client = new MarketDataClient();

		const candles = await client.stocks.candles({
			symbol: SYMBOL,
			resolution: "1",
			from: MONDAY,
			to: MONDAY,
			overnight: true,
		});

		const [request] = candleRequests();
		expect(request.searchParams.get("overnight")).toBe("true");

		expectUsableCandles(candles);
		expect(eastern(candles[0].t)).toEqual({
			date: SUNDAY,
			minutes: OVERNIGHT_OPEN,
		});
		// The regular session stays selected by default, so the day ends
		// with Monday's regular candles.
		const last = eastern(candles[candles.length - 1].t);
		expect(last.date).toBe(MONDAY);
		expect(last.minutes).toBeGreaterThanOrEqual(REGULAR_OPEN);
		expect(last.minutes).toBeLessThan(REGULAR_CLOSE);
		for (const candle of candles) {
			const { date, minutes } = eastern(candle.t);
			if (date === SUNDAY) {
				expect(minutes).toBeGreaterThanOrEqual(OVERNIGHT_OPEN);
			} else {
				expect(date).toBe(MONDAY);
				expect(minutes).toBeLessThan(REGULAR_CLOSE);
			}
		}
	});
});
