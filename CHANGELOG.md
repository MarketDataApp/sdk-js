# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `StocksCandlesParams.premarket`: the API's new optional session-selection parameter for `stocks.candles()` (API release 5.0.0).
- `StocksCandlesParams.regular`: the API's new optional session-selection parameter for `stocks.candles()` (API release 5.0.0).
- `StocksCandlesParams.postmarket`: the API's new optional session-selection parameter for `stocks.candles()` (API release 5.0.0).
- `StocksCandlesParams.overnight`: the API's new optional session-selection parameter for `stocks.candles()` (API release 5.0.0).
- `OptionsChainParams.dte` also accepts a `string`, in the forms the API documents (API release 2.0.0). A `number` works as before.
- `OptionsChainParams.model`: the API's new optional `model` parameter, accepting `"bsm"`, `"bjs"`, `"crr"`, or `"baw"` for the pricing model on `options.chain()` (API release 3.0.0).
- `OptionsQuotesParams.model`: the API's new optional `model` parameter, accepting `"bsm"`, `"bjs"`, `"crr"`, or `"baw"` for the pricing model on `options.quotes()` (API release 3.0.0).
- `OptionsPricingModel` — exported type alias for the four named pricing models on options endpoints.
- `OptionsPricingModelSchema` — exported Zod schema backing `OptionsPricingModel`.
- `ForbiddenError.authorizedIp`: the IP the account is bound to, read from the `X-API-Authorized-IP` header of a 403 IP block. It is `undefined` on any other 403. `ForbiddenError` takes it as a new optional last constructor parameter. The SDK does not write it to its logs.

### Changed

- `stocks.candles()` with `extended: true` on an intraday resolution now returns the overnight session too, so the candles of a trading date start at 21:00 ET on the calendar day before it (Sunday for Monday). This is a change in API release 5.0.0, not in the SDK, which sends `extended` as before. For the previous behavior, pass `premarket: true, postmarket: true` instead of `extended: true`. Daily, weekly, monthly and yearly candles never include extended hours, as before.
- `stocks.quotes()` now requests `stocks/quotes/` instead of the deprecated `stocks/bulkquotes/`, and checks the status of that service before a retry. The method, its parameters and its output are unchanged.

### Fixed

- `stocks.earnings("AAPL", { countback: 4 })` now returns the four latest reports up to today. With no `from`, `to` or `date`, the SDK now sends `to` as today's date in US/Eastern. Before, it sent `countback` alone, and the API counted back from the end of its default window (today to three years ahead), so the call returned only upcoming reports. A `from`, `to` or `date` that the caller gives is sent unchanged.
- A CSV request now ends as the same request in JSON does. The API's CSV no-data answer on a `200` (the placeholder `0\r\n""\r\n`, or `""\r\n` with headers off, or a `no_data` table) resolves to an empty Blob with `no_data` true, and `save()` writes an empty file; before, the placeholder came back, and was saved, as the data. A CSV error table (`s,errmsg` with `error`) on a `2xx` now raises `BadRequestError` with the API's message instead of coming back as data, and on an error status the error keeps its class but its message is now the API's `errmsg` instead of the raw table. A `404` still resolves as no data, as in JSON. A leading UTF-8 byte order mark is removed from every CSV body.
- `options.quotes()` for several symbols and `stocks.candles()` split into ranges now return CSV when CSV is requested: one Blob with the header row once, then the rows of each part, and `isCsv()` true. A part with no data (a `404` or the placeholder) adds no rows, a part that fails with an error status raises its error, and a call where no part has data resolves to an empty Blob with `no_data` true. Before, `options.quotes()` failed with `ValidationError` on any CSV part, and `stocks.candles()` resolved to `[]` and lost the rows.
- `stocks.candles()` split into ranges (an intraday request over more than 365 days) no longer returns the candles of the day between two ranges twice, in JSON or in CSV. The API includes the `to` day, and each range started on the day the previous one ended; now each range starts the day after. Every day from `from` to `to` is still requested.
- `stocks.candles()` now accepts the date forms that the API accepts:
  - An intraday request for one day (`from` equal to `to`) returns that day. Before, it threw `Error("start must be before end")`.
  - Unix seconds and spreadsheet dates as a string, words such as `yesterday`, and relative ranges such as `-5 days` or `60` work. Before, they threw, never returned, or were read as a year (`60` as 1960, `2025` as the year 2025, `45721` as the year 45721). Unix seconds and spreadsheet dates are split into ranges like any other date; words and relative ranges are sent as given in one request. A number under 10000 counts days back, as in the API and in sdk-py, so `2025` now means 2025 days back; for the year, pass `2025-01-01`.
  - Minutes as a number (`1`, `5`, `15`) are split over more than 365 days, as the docs said. Before, the API refused them with a `413`.
  - Dates that the API refuses, such as a `from` after `to` or text that is not a date, now reject with `BadRequestError` and the API's message. Before, they threw `Error` or `RangeError` synchronously, or never returned (the process ran out of memory).

### Security

- **`.env` isolation** (Tier 2 fix, maintainer-approved): importing the SDK no
  longer loads the consumer's entire `.env` file into `process.env`. The SDK now
  parses `.env` privately and reads only its own `MARKETDATA_*` variables;
  unrelated entries (database URLs, cloud credentials, ...) are ignored and
  `process.env` is never mutated. Real environment variables still take
  precedence over `.env` values. Consumers who relied on the SDK's import-time
  side effect to populate `process.env` for their own code must call
  `dotenv.config()` themselves.

Tier 1 fixes under the [Security Fix Policy](SECURITY.md#security-fix-policy),
API- and behavior-compatible for legitimate consumers:

- **Path-segment injection**: caller-supplied `symbol` and `resolution` values are
  now percent-encoded before being interpolated into request paths. Previously a
  crafted value (e.g. `"AAPL/../../other"`) could smuggle extra path segments or
  traverse to a different endpoint. A value that is exactly `.` or `..` is
  rejected with a `ValidationError` before any request is sent. Valid symbols
  (alphanumerics, `.`, `-`, `_`) are unaffected.
- **Prototype-reassignment defense in human-readable parsing**: `transformHumanKeys`
  now builds its result with own-property semantics, so a hostile API response key
  that transforms to `__proto__` can no longer reassign the result object's
  prototype and smuggle values past schema validation.
- **Credential redaction**: the startup debug log now fully masks tokens shorter
  than 8 characters instead of revealing the last 4 (which could be the entire
  token).
- **Token out of errors and logs**: a token that a header cannot carry, such as one
  with a line break inside it, no longer appears in the `NetworkError` of a request
  or in the startup warning. The request fails with `NetworkError` as before, and
  its message now says to check the token. Other tokens are sent as before.
- **Bounded error messages**: response bodies copied into thrown error messages
  are capped at 512 characters, so a hostile or malformed API response cannot
  balloon errors and log output.
- **Exclusive-create file writes**: `.save()` now uses an exclusive-create write (`wx`),
  closing a race where a concurrent writer could cause an existing file to be
  overwritten between the existence check and the write.
- **CI hardening**: the CI workflow's `GITHUB_TOKEN` is now restricted to
  `contents: read`, and the publish workflow pins npm to the 11.x major instead
  of installing `npm@latest` while holding the OIDC publishing credential.
- **Base URL without https**: the client now logs a warning when it is built with
  a base URL that does not use `https:`, because the token could be read on the
  network. `localhost`, `127.0.0.1` and `[::1]` do not log it. The warning has no
  part of the URL or the token, and the client still accepts the URL.

## [1.0.0] - 2026-05-29

**The official Market Data JavaScript / TypeScript SDK is here.** v1.0 is the first stable release — a typed, batteries-included client for the [Market Data API](https://www.marketdata.app/) covering stocks, options, funds, market status, and account utilities. Designed for production use in trading bots, dashboards, research notebooks, and anything else that needs reliable financial data with end-to-end type safety.

### Added

#### Core client

- `MarketDataClient` — single entry point with configurable token, base URL, API version, and logging.
- Demo mode: works without a token against the public sandbox so you can prototype before signing up.
- Eager startup validation: confirms credentials and surfaces rate-limit headroom before your first real call (skippable via `skipStartupValidation`).

#### Stocks

- `stocks.prices()` — real-time and delayed quotes for one or many symbols
- `stocks.candles()` — historical OHLCV with automatic date-range splitting, transparent concurrent fetching, and bar-aggregation across timeframes
- `stocks.quotes()` — bid/ask/last for one or many symbols
- `stocks.news()` — recent news stories per symbol
- `stocks.earnings()` — historical and upcoming earnings reports

#### Options

- `options.chain()` — full options chain with greeks, IV, and liquidity filters
- `options.expirations()` — available expiration dates per underlying
- `options.strikes()` — available strikes per expiration
- `options.quotes()` — quote a single option symbol (with fan-out support for arrays)
- `options.lookup()` — resolve OCC option symbols from human-readable input

#### Funds

- `funds.candles()` — historical OHLCV for mutual funds and ETFs

#### Markets

- `markets.status()` — current open/closed status per market with session details

#### Utilities

- `utilities.status()` — Market Data service health check
- `utilities.headers()` — echo your request headers for debugging

### Type safety and runtime guarantees

- Full TypeScript declarations across every endpoint, parameter, and response shape — autocomplete works out of the box in any modern editor.
- Runtime input and output validation via [Zod](https://zod.dev/) schemas, so malformed API responses surface as typed errors instead of silent corruption.
- Dual ESM and CommonJS builds; same import works for `import` and `require`.

### Reliability

- Automatic retries with exponential backoff (configurable: `maxRetries`, `retryInitialWait`, `retryMaxWait`, `retryFactor`).
- Proactive rate-limit tracking exposed via `client.rateLimits` — see your remaining headroom before you spend it.
- Global concurrency pool prevents accidentally hammering the API from large fan-outs.
- Structured error hierarchy: `MarketDataClientError` → `ValidationError`, `RateLimitError`, `RequestError`, `AuthenticationError`, `NotFoundError`, `ServerError`, `NetworkError`, and more — catch what you mean.
- Optional Result-style error handling via [neverthrow](https://github.com/supermacro/neverthrow) interop for callers who prefer explicit error propagation over `try/catch` (see ADR-007).

### Developer experience

- Multiple output formats per call: typed objects (default), `human`-readable strings, raw JSON, and CSV.
- Chainable `.save(path)` and `.blob()` helpers on every request promise — download to a file or get a Blob without extra plumbing.
- Method overloads: pass a positional symbol string, an array of symbols, or a fully-typed params object — whichever fits the call site.
- Comprehensive examples package under [`examples/`](examples/) covering charting (Lightweight Charts, ECharts, Chart.js, Plotly, Highcharts Stock) and a runnable options-chain monitor.
- Architecture Decision Records (ADR-001 through ADR-007) documenting the design choices behind retries, validation, output formats, error handling, and more.

### Supply chain

- Published from CI via npm Trusted Publishing (OIDC) — no long-lived tokens stored anywhere.
- Cryptographic [provenance attestation](https://docs.npmjs.com/generating-provenance-statements) on every release, linking the published tarball to the exact commit, workflow run, and build environment.

### Engines

- Requires Node.js 20+ (tested on 20.x and 22.x).
- Distributed as both ESM (`dist/index.js`) and CommonJS (`dist/index.cjs`) with matching TypeScript declarations (`dist/index.d.ts`, `dist/index.d.cts`).
