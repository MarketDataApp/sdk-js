/**
 * Simul8or JavaScript Stock Charts — technical analysis on OHLCV data.
 * v4.1.2, free for commercial use with visible, clickable attribution.
 * https://www.simul8or.com/Javascript-stock-chart.php
 *
 * Run: pnpm chart:simul8or
 */
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Bar, fetchDailyCandles, openInBrowser } from "../_shared/candles";
import { toStockChartData } from "./adapter";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CDN =
	"https://cdn.jsdelivr.net/gh/day-trading-simulator/javascript-stock-charts@v4.1.2";

function renderHtml(symbol: string, bars: Bar[]): string {
	const data = toStockChartData(bars);
	return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${symbol} — Simul8or Stock Charts</title>
  <link rel="stylesheet" href="${CDN}/stock-chart.css" integrity="sha384-1pCpU683yDuPS85ZFsOrfQ4CqOg/BLFX6GRndRdK/FVC9bp6gww4GlMLz3zYiNTZ" crossorigin="anonymous" />
  <script src="${CDN}/indicators.js" integrity="sha384-bYvjw6TWOpYgvkSpQIhxafMBylOvprHUbVsyJA3c/4glIyButN0zGmxjUe2D2eww" crossorigin="anonymous"></script>
  <script src="${CDN}/patterns.js" integrity="sha384-i7+rWAkKDd5tBNJIjw+tOF3KOnt255OqT8C22dVsKu1IEbNuTKdI6LPXmCx/umH0" crossorigin="anonymous"></script>
  <script src="${CDN}/emoji-data.js" integrity="sha384-d+tzotm/H+anOw1AEXUWrJ+GZit9YOu1DDHmIxkD5tX/Lsc3OWvMySP+466ZJXkU" crossorigin="anonymous"></script>
  <script src="${CDN}/stock-chart.js" integrity="sha384-9bi6tKYkQ45bJi5Y4Sj1khV4m6KOFuUD+9EDT7SFjQWYwaC8FsegciSbPSSV0kkQ" crossorigin="anonymous"></script>
  <style>
    html, body { margin: 0; background: #111; color: #eee; font: 14px system-ui, sans-serif; }
    header { padding: 12px 16px; border-bottom: 1px solid #222; }
    a { color: #8bc4ff; }
    #chart { width: 100%; height: 85vh; min-height: 420px; }
    #status { margin: 12px 16px; color: #ffb4a9; }
  </style>
</head>
<body>
  <header><strong>${symbol}</strong> · ${data.length} daily bars from <a href="https://www.marketdata.app/">Market Data</a> · <a href="https://www.simul8or.com/Javascript-stock-chart.php">Simul8or JavaScript Stock Charts</a> v4.1.2</header>
  <div id="status" role="status" hidden></div>
  <div id="chart"></div>
  <script>
    const data = ${JSON.stringify(data)};
    if (typeof StockChart !== "function") {
      const status = document.getElementById("status");
      status.hidden = false;
      status.textContent = "Could not load the chart library. Check your internet connection.";
    } else {
      const chart = new StockChart("chart", {
        data,
        ticker: ${JSON.stringify(symbol)},
        timeframe: "1day",
        availableTimeframes: [{ value: "1day", label: "1 Day" }],
        chartType: "candlestick",
        darkMode: true,
        indicators: { volume: true, macd: false, vrvp: true },
        movingAverages: [{ type: "sma", period: 20, enabled: true, color: "#2196F3" }]
      });
    }
  </script>
</body>
</html>`;
}

async function main(): Promise<void> {
	const { symbol, bars } = await fetchDailyCandles();
	if (bars.length === 0) throw new Error("No daily candles returned");
	const out = resolve(__dirname, "simul8or.html");
	writeFileSync(out, renderHtml(symbol, bars), "utf-8");
	console.log(`Wrote ${bars.length} bars to ${out}`);
	if (!process.argv.includes("--no-open")) openInBrowser(out);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
