# @marketdata/sdk examples

Runnable snippets showing typical integrations. These are not part of the published SDK; they live here so contributors have end-to-end working references.

```bash
cd examples
pnpm install
```

Set `MARKETDATA_TOKEN` in a root-level `.env` or in your shell if you want authenticated endpoints. The default `AAPL` symbol works on the free tier.

## Chart libraries on `stocks.candles`

Five candlestick examples on a common dataset (1 year of AAPL daily candles). Each script writes a self-contained HTML file next to itself and opens it in your default browser. The chart library is loaded from a public CDN — there are no per-library `npm install` steps.

| Library | Command | Output file | License |
|---|---|---|---|
| [TradingView Lightweight Charts](./charts/lightweight-charts) | `pnpm chart:lightweight` | `lightweight-charts.html` | Apache-2.0 |
| [Apache ECharts](./charts/echarts) | `pnpm chart:echarts` | `echarts.html` | Apache-2.0 |
| [Plotly.js](./charts/plotly) | `pnpm chart:plotly` | `plotly.html` | MIT |
| [Simul8or JavaScript Stock Charts](./charts/simul8or) | `pnpm chart:simul8or` | `simul8or.html` | [MIT with required attribution](https://github.com/day-trading-simulator/javascript-stock-charts/blob/v4.1.2/LICENSE) |
| [Highcharts Stock](./charts/highcharts-stock) | `pnpm chart:highcharts` | `highcharts-stock.html` | Commercial (free for non-commercial only) |

The shared helpers live in [`charts/_shared`](./charts/_shared): `candles.ts` fetches the candles and `browser.ts` opens the page, so each `index.ts` is just the library-specific wiring.

> Chart.js isn't in this set because it has no native candlestick type — it needs the `chartjs-chart-financial` plugin. It's used below for an options-chain example instead.

## Other examples

| Script | Command | What it does |
|---|---|---|
| [`charts/chartjs`](./charts/chartjs) | `pnpm chart:chartjs` (or `pnpm chart:chartjs TSLA`) | Fetches the next-monthly options chain and renders an interactive Chart.js page — calls vs puts plotted across strikes, with an in-page dropdown to switch between IV, Delta, Gamma, Theta, and Vega without a refetch. |
| [`options_chain_monitor`](./options_chain_monitor) | `pnpm monitor` (or `pnpm monitor TSLA 10`) | Polls the next monthly options chain on an interval and renders a live `cli-table3` dashboard — calls on the left, puts on the right, strike in the middle — with colour-coded bid/ask/mid/last deltas. |
