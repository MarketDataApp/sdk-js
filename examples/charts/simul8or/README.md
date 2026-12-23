# Simul8or JavaScript Stock Charts

Render Market Data daily candles with the [Simul8or chart library](https://www.simul8or.com/Javascript-stock-chart.php). The example uses the shared SDK candle-fetch helper; the browser receives only the OHLCV bars, never the API token.

From the repository root:

```bash
pnpm install
pnpm build
cd examples
pnpm chart:simul8or
```

Use `pnpm chart:simul8or --no-open` to generate the HTML without opening a browser. The default dataset is AAPL daily candles for the past year. Set `MARKETDATA_TOKEN` if your endpoint requires authentication. An internet connection is needed for the pinned v4.1.2 CDN assets. Open `simul8or.html` in a modern browser (desktop width to see the drawing toolbar and indicator picker).

The adapter converts epoch seconds to milliseconds and sorts the OHLCV bars chronologically. The initial view includes volume, a 20-day SMA and visible-range volume profile (estimated from OHLCV, not individual trade prints). The single daily timeframe reflects the data supplied.

The chart itself is loaded separately under its [MIT License with Attribution Requirement](https://github.com/day-trading-simulator/javascript-stock-charts/blob/v4.1.2/LICENSE); keep the built-in simul8or.com attribution visible, legible and clickable. The chart library is not bundled with the SDK. Generated HTML contains the fetched data; keep it local unless your Market Data entitlement permits sharing.

- [Chart integration documentation](https://www.simul8or.com/Javascript-stock-chart.php)
- [Chart source](https://github.com/day-trading-simulator/javascript-stock-charts)
- [Market Data API documentation](https://www.marketdata.app/docs/api)
