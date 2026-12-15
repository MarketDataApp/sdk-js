# Stock Candles (JavaScript SDK)

Retrieve historical OHLCV (open/high/low/close/volume) candles for any supported stock symbol.

## Making Requests

Use the `candles()` method on the `stocks` resource to fetch candles. The method handles large intraday date ranges automatically by splitting them into year-sized chunks and fetching them concurrently (up to 50 in-flight at once), then merging the results.

| Output Format          | Result Payload                          | Description                                     |
|------------------------|-----------------------------------------|-------------------------------------------------|
| **internal** (default) | `StockCandle[]` or `StockCandleHuman[]` | Array of decoded candle records, one per bar.   |
| **json**               | Raw JSON object                         | The compressed, array-keyed response object.    |
| **csv**                | `Blob`                                  | CSV payload. Use `.save(filename)` to write it. |

<a name="candles"></a>
## candles

```typescript
// Positional form
candles<P>(
  symbol: string,
  params?: P,
): MarketDataPromise<StockCandle[] | StockCandleHuman[]>

// Object form
candles<P>(
  params: P & { symbol: string },
): MarketDataPromise<StockCandle[] | StockCandleHuman[]>
```

Fetches historical candles for a single symbol.

### Parameters

- `symbol` (string)

  The stock symbol to fetch candles for.

- `resolution` (string, optional, default `"D"`)

  The candle resolution. Common values:
  - Minute-based: `"1"`, `"5"`, `"15"`, `"30"`, `"45"`, `"minutely"`
  - Hour-based: `"H"`, `"1H"`, `"2H"`, `"hourly"`
  - Day-and-up: `"D"`, `"daily"`, `"W"`, `"weekly"`, `"M"`, `"monthly"`, `"Y"`, `"yearly"`

- `from` (string | Date, optional)

  Start of the date range. Accepts a `Date`, or a string with an ISO date, Unix seconds, a spreadsheet date, or a [relative date](https://www.marketdata.app/docs/api/dates-and-times) that the API accepts, such as `yesterday` or `-5 days`. A number under 10000 counts days back, as in the API: `60` is 60 days back and `2025` is 2025 days back, not the year. For a year, give a full date such as `2025-01-01`.

- `to` (string | Date, optional)

  End of the date range, included in the result. Accepts the same forms as `from`. Default: today, unless `from` is a relative date.

- `countback` (number, optional)

  Fetch `N` candles before `to` (mutually exclusive with `from`).

- `extended` (boolean, optional)

  Include extended-hours data for intraday resolutions.

- `adjustsplits` (boolean, optional)

  Adjust historical prices for splits.

- `premarket` (boolean, optional, default `false`)

  Include the pre-market session (04:00 to 09:30 ET) in intraday candles. Intraday resolutions only: daily, weekly, monthly and yearly resolutions return `BadRequestError`. Cannot be combined with `extended: true`, which also returns `BadRequestError`.

- `regular` (boolean, optional, default `true`)

  Include the regular session (09:30 to 16:00 ET, or to the early close) in intraday candles. Set `regular: false` to return only the other sessions selected. Intraday resolutions only; cannot be combined with `extended: true`, for the same reasons as `premarket`.

- `postmarket` (boolean, optional, default `false`)

  Include the post-market session (16:00 to 20:00 ET, or from the early close to 17:00 ET) in intraday candles. Intraday resolutions only; cannot be combined with `extended: true`, for the same reasons as `premarket`.

- `overnight` (boolean, optional, default `false`)

  Include the overnight session (21:00 to 04:00 ET) in intraday candles. Intraday resolutions only; cannot be combined with `extended: true`, for the same reasons as `premarket`. When the overnight session is selected (`overnight: true` or `extended: true`), the candles of a trading date start at 21:00 ET on the calendar day before it (Sunday for Monday), and a date-only `from`, `to` or `date` selects trading dates, so `from: "2026-12-07"` includes the Sunday 21:00 candles. A timestamp stays an instant.

- [`outputFormat`](../settings.md#output-format) (optional): The format of the returned data. Alias: `format`.
- [`dateFormat`](../settings.md#date-format) (optional): Date format for response timestamps. Alias: `dateformat`.
- [`columns`](../settings.md#columns) (optional): Columns to include.
- [`addHeaders`](../settings.md#headers) (optional): Whether to include headers in CSV output. Alias: `headers`.
- [`useHumanReadable`](../settings.md#human-readable) (optional): Use human-readable field names. Alias: `human`.
- [`mode`](../settings.md#data-mode) (optional): The data mode to use.

### Returns

- [`MarketDataPromise<StockCandle[] | StockCandleHuman[] | Blob>`](../client.md#marketdatapromise)

### Notes

- For intraday resolutions (minute- or hour-based), date ranges longer than 365 days are split into chunks of 365 days and fetched concurrently. The API includes both the `from` and the `to` day, so each chunk starts the day after the previous one ends: every day is requested once. The individual responses are merged back into a single chronologically ordered result. A relative `from` or `to` is sent to the API as given, in one request, and the API accepts at most one year per intraday request.
- The API checks the dates. A `from` after `to`, or text that is not a date, rejects with `BadRequestError`.
- Up to 50 chunks can be in flight simultaneously (sliding window, not batching).
- `premarket`, `regular`, `postmarket` and `overnight` are not checked by the SDK; a non-intraday resolution or a combination with `extended: true` is sent to the API as given and rejects with `BadRequestError`.

### Daily Candles

```typescript
import { MarketDataClient } from "@marketdata/sdk";

const client = new MarketDataClient();

try {
  // Default resolution is "D" (daily)
  const candles = await client.stocks.candles("AAPL", { countback: 30 });
  for (const c of candles) {
    console.log(`t=${c.t} o=${c.o} h=${c.h} l=${c.l} c=${c.c} v=${c.v}`);
  }
} catch (error) {
  console.error(error);
}
```

### Intraday Range

```typescript
import { MarketDataClient } from "@marketdata/sdk";

const client = new MarketDataClient();

try {
  // Hourly candles over a multi-year range.
  // The SDK automatically splits into year-sized chunks
  // and fetches them concurrently.
  const candles = await client.stocks.candles("AAPL", {
    resolution: "1H",
    from: new Date("2023-01-01"),
    to: new Date("2024-12-31"),
  });
  console.log(`Got ${candles.length} bars`);
} catch (error) {
  console.error(error);
}
```

### Session Selection

```typescript
import { MarketDataClient } from "@marketdata/sdk";

const client = new MarketDataClient();

// Only the overnight and pre-market sessions, no regular session.
const candles = await client.stocks.candles("AAPL", {
  resolution: "1H",
  from: new Date("2023-01-01"),
  to: new Date("2023-01-31"),
  overnight: true,
  premarket: true,
  regular: false,
});
```

### Human Readable

```typescript
import { MarketDataClient } from "@marketdata/sdk";

const client = new MarketDataClient();

try {
  const candles = await client.stocks.candles("AAPL", {
    resolution: "D",
    countback: 10,
    human: true,
  });
  for (const c of candles) {
    console.log(`Date=${c.Date} Open=${c.Open} Close=${c.Close}`);
  }
} catch (error) {
  console.error(error);
}
```

### CSV

```typescript
import { MarketDataClient, OutputFormat } from "@marketdata/sdk";

const client = new MarketDataClient();

const csv = client.stocks.candles("AAPL", {
  resolution: "D",
  countback: 100,
  outputFormat: OutputFormat.CSV,
});

const filename = await csv.save("aapl_daily.csv");
console.log(`CSV saved to: ${filename}`);
```

An intraday range split into yearly chunks also resolves to one CSV Blob: the header row once, then the rows of each chunk in order, with no row repeated between chunks. A chunk with no data (a `404` or the API's no-data answer) adds no rows, and when no chunk has data the Blob is empty and `no_data` is `true`, so `save()` writes an empty file. A chunk that fails with another error rejects the whole call with that error.

```typescript
import { MarketDataClient, OutputFormat } from "@marketdata/sdk";

const client = new MarketDataClient();

const pending = client.stocks.candles("AAPL", {
  resolution: "H",
  from: "2023-01-01",
  to: "2024-06-01",
  outputFormat: OutputFormat.CSV,
});

if (await pending.hasData()) {
  console.log(`CSV saved to: ${await pending.save("aapl_hourly.csv")}`);
} else {
  console.log("No candles in that range");
}
```

<a name="StockCandle"></a>
## StockCandle

```typescript
interface StockCandle {
  s?: string;
  t: number;  // timestamp
  o: number;  // open
  h: number;  // high
  l: number;  // low
  c: number;  // close
  v: number;  // volume
}
```

`StockCandle` uses the API's short, machine-readable field names.

### Properties

- `s` (string, optional): Status indicator.
- `t` (number): Unix timestamp of the bar.
- `o` (number): Opening price.
- `h` (number): High price.
- `l` (number): Low price.
- `c` (number): Closing price.
- `v` (number): Volume.

<a name="StockCandleHuman"></a>
## StockCandleHuman

```typescript
interface StockCandleHuman {
  s?: string;
  Date: number;
  Open: number;
  High: number;
  Low: number;
  Close: number;
  Volume: number;
}
```

`StockCandleHuman` is returned when `human: true` is set.
