import type { Bar } from "../_shared/candles";

export function toStockChartData(bars: Bar[]) {
	// Market Data returns epoch seconds; StockChart expects milliseconds.
	return bars
		.map(({ time, ...ohlcv }) => ({
			t: time * 1000,
			...ohlcv,
		}))
		.sort((a, b) => a.t - b.t);
}
