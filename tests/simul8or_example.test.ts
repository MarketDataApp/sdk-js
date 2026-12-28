import { describe, expect, it } from "vitest";
import { toStockChartData } from "../examples/charts/simul8or/adapter";

describe("Simul8or example candle adapter", () => {
	it("converts epoch seconds to milliseconds, preserves OHLCV, and sorts without mutating the input", () => {
		const early = {
			time: 1704153600,
			open: 100,
			high: 105,
			low: 99,
			close: 104,
			volume: 2000,
		};
		const late = {
			time: 1704240000,
			open: 104,
			high: 108,
			low: 103,
			close: 106,
			volume: 3000,
		};
		const bars = [late, early];
		expect(toStockChartData(bars)).toEqual([
			{
				t: 1704153600000,
				open: 100,
				high: 105,
				low: 99,
				close: 104,
				volume: 2000,
			},
			{
				t: 1704240000000,
				open: 104,
				high: 108,
				low: 103,
				close: 106,
				volume: 3000,
			},
		]);
		expect(bars).toEqual([late, early]);
	});
	it("handles empty input", () => {
		expect(toStockChartData([])).toEqual([]);
	});
});
