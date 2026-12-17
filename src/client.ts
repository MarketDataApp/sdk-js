import { errAsync, ResultAsync } from "neverthrow";
import pLimit, { type LimitFunction } from "p-limit";
import pRetry, { AbortError } from "p-retry";
import { z } from "zod";
import { APIStatusResult, globalApiStatus } from "@/apiStatus";
import {
	DEFAULT_MAX_RESPONSE_BYTES,
	limitBody,
	type ResponseBody,
} from "@/bodyLimit";
import {
	CSV_CHECK_MAX_BYTES,
	isCsvNoData,
	parseCsvStatusTable,
	withoutByteOrderMark,
} from "@/csv";
import {
	AuthenticationError,
	BadRequestError,
	type ErrorContext,
	ForbiddenError,
	MarketDataClientError,
	NetworkError,
	NotFoundError,
	ParseError,
	PaymentRequiredError,
	RateLimitError,
	ServerError,
	ValidationError,
} from "@/error";
import {
	CHECK_RATE_LIMITS,
	Endpoints,
	isRetriableStatusCode,
	MAX_CONCURRENT_REQUESTS,
	Service,
} from "@/internalSettings";
import { DefaultLogger, type Logger, LogLevel } from "@/logger";
import { FundsResource } from "@/resources/funds/index";
import { MarketsResource } from "@/resources/markets/index";
import { OptionsResource } from "@/resources/options/index";
import { StocksResource } from "@/resources/stocks/index";
import { UtilitiesResource } from "@/resources/utilities/index";
import {
	isInsecureBaseUrl,
	loadSettings,
	type MarketDataSettings,
} from "@/settings";
import type {
	IMarketDataClient,
	MarketDataConfig,
	MarketDataParams,
	MarketDataResult,
	UserRateLimits,
} from "@/types";
import { formatDurationLog } from "@/utils";

import pkg from "../package.json";

export const FETCH_TIMEOUT_MS = 99_000;

/**
 * Cap on how much of a response body may be copied into an error message.
 * Legitimate API error messages are short sentences; the cap only bounds
 * hostile or malformed bodies so they can't balloon errors and log output.
 */
const MAX_ERROR_BODY_CHARS = 512;

function truncateErrorBody(body: unknown): string {
	const text = typeof body === "string" ? body : String(body);
	if (text.length <= MAX_ERROR_BODY_CHARS) return text;
	return `${text.slice(0, MAX_ERROR_BODY_CHARS)}… [truncated ${text.length - MAX_ERROR_BODY_CHARS} chars]`;
}

/**
 * Checks that `fetch` accepts the headers, because it quotes a refused value,
 * such as the API token, in its own error.
 *
 * @param headers - The request headers.
 * @throws NetworkError When a header cannot be sent; the message has no value.
 */
function assertSendableHeaders(headers: Record<string, string>): void {
	try {
		new Headers(headers);
	} catch {
		throw new NetworkError(
			"A request header has a character that HTTP does not allow; check the API token for line breaks",
		);
	}
}

/** A path segment that URL parsing treats as `.` or `..`, literal or percent-encoded. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/**
 * Sentinel payload returned by `_performFetch` when the server responds
 * with 404. Base resource `_fetch` detects this by identity and flags the
 * returned `MarketDataPromise` as `no_data: true`.
 */
export const NO_DATA_SENTINEL = Object.freeze({
	s: "no_data" as const,
});

export class MarketDataClient implements IMarketDataClient {
	public readonly funds: FundsResource;
	public readonly headers: Record<string, string>;
	public readonly logger: Logger;
	public readonly markets: MarketsResource;
	public readonly options: OptionsResource;
	public rateLimits?: UserRateLimits;
	/**
	 * Resolves when the eager `/user/` validation has completed. Invalid
	 * tokens reject this Promise with `AuthenticationError` so the first
	 * request fails fast. Transient startup errors (network, 5xx) are
	 * logged and swallowed — `ready` still resolves so the caller can
	 * retry on a real request.
	 */
	public readonly ready: Promise<void>;
	public readonly settings: MarketDataSettings;
	public readonly stocks: StocksResource;
	public readonly utilities: UtilitiesResource;

	public get apiVersion(): string {
		return this.settings.marketdataApiVersion;
	}

	public get baseUrl(): string {
		return this.settings.marketdataBaseUrl;
	}

	public get token(): string | undefined {
		return this.settings.marketdataToken;
	}

	/**
	 * Builds the client and starts the startup validation.
	 *
	 * @param config - The client configuration; the environment fills the rest.
	 * @throws An error when a setting is not valid.
	 */
	constructor(config: MarketDataConfig = {}) {
		this.settings = loadSettings({
			marketdataToken: config.token,
			marketdataBaseUrl: config.baseUrl,
			marketdataApiVersion: config.apiVersion,
			marketdataMaxResponseBytes: config.maxResponseBytes,
			marketdataMaxRetries: config.maxRetries,
			marketdataRetryInitialWait: config.retryInitialWait,
			marketdataRetryFactor: config.retryFactor,
			marketdataRetryMaxWait: config.retryMaxWait,
		});
		const defaultLevel = config.debug
			? LogLevel.DEBUG
			: (this.settings.marketdataLoggingLevel ?? LogLevel.INFO);
		this.logger = config.logger || new DefaultLogger(defaultLevel);

		this.logger.info("Initializing MarketDataClient");
		// Reveal the last 4 characters only when the token is long enough that
		// they are a negligible fraction of it; otherwise mask it entirely.
		const tokenLog = this.token
			? this.token.length >= 8
				? `${"*".repeat(this.token.length - 4)}${this.token.slice(-4)}`
				: "*".repeat(this.token.length)
			: "None";
		this.logger.debug(`Token: ${tokenLog}`);
		this.logger.info(`Base URL: ${this.baseUrl}`);
		this.logger.info(`API Version: ${this.apiVersion}`);
		if (isInsecureBaseUrl(this.baseUrl)) {
			this.logger.warn(
				"Base URL does not use https. Without https, the API token and the request data can be read on the network. Use an https:// base URL.",
			);
		}

		this.headers = {
			Accept: "application/json",
			"User-Agent": `marketdata-sdk-js/${pkg.version}`,
		};

		this._initAuth();
		this.stocks = new StocksResource(this);
		this.markets = new MarketsResource(this);
		this.funds = new FundsResource(this);
		this.options = new OptionsResource(this);
		this.utilities = new UtilitiesResource(this);

		this.ready = this._runStartupValidation(
			config.skipStartupValidation ?? false,
		);
		// Attach a no-op handler synchronously so an AuthenticationError on a
		// bad token doesn't surface as an unhandledRejection when the caller
		// never awaits `client.ready`. The rejection stays observable to anyone
		// who does await it (including the internal gate in _executeWithRetry).
		this.ready.catch(() => {});
	}

	private async _runStartupValidation(skip: boolean): Promise<void> {
		if (skip || !this.token) return;
		// Probe /user/ directly. The body is discarded — the side effect is
		// _updateRateLimits running on the response headers, populating
		// client.rateLimits. Going through _makeRequest (not BaseResource)
		// keeps the URL clean and matches the globalApiStatus.refresh pattern.
		const res = await this._makeRequest(Endpoints.USER, undefined, {
			includeApiVersion: false,
			service: Service.USER,
			skipRateLimitCheck: true,
			throwOn404: true,
		});
		if (res.isErr()) {
			if (res.error instanceof AuthenticationError) throw res.error;
			this.logger.warn(
				`Startup /user/ validation failed: ${res.error.message}. Proceeding without rate-limit snapshot.`,
			);
		}
	}

	/**
	 * Sends a GET request to an API path, with retries, rate-limit tracking and
	 * error mapping.
	 *
	 * @param path - Endpoint path relative to the API version, segments already encoded.
	 * @param params - Query parameters; `undefined` values are dropped.
	 * @param options - Per-request headers, response schema, service name for
	 *   retries, and transport switches.
	 * @returns The parsed response, or a `MarketDataClientError`. A path with a
	 *   `.` or `..` segment returns a `ValidationError` without sending anything.
	 */
	public _makeRequest<T>(
		path: string,
		params: MarketDataParams = {},
		options: {
			headers?: Record<string, string>;
			schema?: z.ZodType<T>;
			service?: string;
			includeApiVersion?: boolean;
			skipRateLimitCheck?: boolean;
			skipRetry?: boolean;
			signal?: AbortSignal;
			responseLogLevel?: LogLevel;
			throwOn404?: boolean;
		} = {},
	): MarketDataResult<T> {
		if (path.split("/").some((segment) => DOT_SEGMENT.test(segment))) {
			return errAsync(
				new ValidationError(`Invalid path segment in request path: ${path}`),
			);
		}
		const includeApiVersion = options.includeApiVersion ?? true;
		const url = this._buildUrl(path, params, includeApiVersion);
		const headers = this._getHeaders(params, options);

		return this._executeWithRetry<T>(
			url,
			headers,
			params,
			options.schema,
			options.service,
			{
				skipRateLimitCheck: options.skipRateLimitCheck,
				skipRetry: options.skipRetry,
				signal: options.signal,
				responseLogLevel: options.responseLogLevel,
				throwOn404: options.throwOn404,
			},
		);
	}

	private _buildUrl(
		path: string,
		params: MarketDataParams,
		includeApiVersion = true,
	): URL {
		const urlPath = includeApiVersion ? `${this.apiVersion}/${path}` : path;
		const url = new URL(urlPath, this.baseUrl);
		const searchParams = new URLSearchParams();

		for (const [key, value] of Object.entries(params)) {
			if (value !== undefined) {
				searchParams.append(key, String(value));
			}
		}

		url.search = searchParams.toString();
		return url;
	}

	// Global sliding-window pool shared across every endpoint on this
	// client. The server caps concurrent requests per account at 50; this
	// enforces it client-side so we never send more than that in parallel,
	// regardless of how many resource methods fan out simultaneously.
	public readonly _concurrencyPool: LimitFunction = pLimit(
		MAX_CONCURRENT_REQUESTS,
	);

	// In-flight credits reserved by this client but not yet reconciled against
	// a server response. Prevents TOCTOU over-dispatch when N coroutines pass
	// the "remaining" check simultaneously before any of them lands a response.
	private _inflightReservedCredits = 0;

	private _reserveRateLimitCredit(): void {
		if (!CHECK_RATE_LIMITS) return;
		if (this.rateLimits) {
			const available =
				this.rateLimits.requestsRemaining - this._inflightReservedCredits;
			if (available <= 0) {
				throw new RateLimitError("Rate limit exceeded");
			}
		}
		this._inflightReservedCredits += 1;
	}

	private _releaseRateLimitCredit(): void {
		if (this._inflightReservedCredits > 0) {
			this._inflightReservedCredits -= 1;
		}
	}

	private async _checkServiceStatus(
		service: string,
		error: MarketDataClientError,
	): Promise<void> {
		const status = await globalApiStatus.getApiStatus(this, service);
		if (status === APIStatusResult.OFFLINE) {
			this.logger.error(`Service ${service} is OFFLINE. Aborting retries.`);
			throw new AbortError(error);
		}
	}

	private _executeWithRetry<T>(
		url: URL,
		headers: Record<string, string>,
		params?: MarketDataParams,
		schema?: z.ZodType<T>,
		service?: string,
		options: {
			skipRateLimitCheck?: boolean;
			skipRetry?: boolean;
			signal?: AbortSignal;
			responseLogLevel?: LogLevel;
			throwOn404?: boolean;
		} = {},
	): MarketDataResult<T> {
		return ResultAsync.fromPromise(
			pRetry(
				() =>
					this._concurrencyPool(() =>
						this._performFetch(url, headers, params, schema, service, options),
					),
				{
					retries: options.skipRetry ? 0 : this.settings.marketdataMaxRetries,
					minTimeout: this.settings.marketdataRetryInitialWait * 1000,
					maxTimeout: this.settings.marketdataRetryMaxWait * 1000,
					factor: this.settings.marketdataRetryFactor,
					onFailedAttempt: (error) => {
						this.logger.warn(
							`Attempt ${error.attemptNumber} failed. ${error.retriesLeft} retries left.`,
						);
					},
				},
			),
			(e) => this._mapFetchError(e),
		);
	}

	/**
	 * Turns a non-OK response into the SDK error for its status.
	 *
	 * @param response - The HTTP response.
	 * @param service - The service path, used to check status before a retry.
	 * @returns Never; it always throws.
	 * @throws The status's `MarketDataClientError` subclass, with the API's
	 *   `errmsg` from a JSON body or a CSV `s,errmsg` table, or the raw body
	 *   otherwise. It is wrapped in `AbortError` unless the status is retried.
	 *   `ParseError` when the body is over `maxResponseBytes`.
	 */
	private async _handleResponseError(
		response: Response,
		service?: string,
	): Promise<never> {
		const text = await this._limitedBody(response).text();
		let errmsg = text;

		try {
			const data = JSON.parse(text);
			errmsg = data.errmsg || text;
		} catch (error) {
			const table = parseCsvStatusTable(text.replace(/^﻿/, ""), true);
			if (table) {
				errmsg = table.errmsg;
			} else {
				this.logger.debug(
					`Failed to parse error response: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		}

		const context = this._errorContext(response);

		const error = this._buildHttpError(
			response,
			truncateErrorBody(errmsg),
			context,
		);

		if (isRetriableStatusCode(response.status) && service) {
			await this._checkServiceStatus(service, error);
			throw error;
		}

		throw new AbortError(error);
	}

	/**
	 * Builds the error context of a response.
	 *
	 * @param response - The HTTP response.
	 * @returns Its request id, status, URL and the current time.
	 */
	private _errorContext(response: Response): ErrorContext {
		return {
			request_id: response.headers.get("cf-ray") ?? undefined,
			status_code: response.status,
			request_url: response.url,
			timestamp: new Date(),
		};
	}

	/**
	 * Builds the SDK error for a response's status.
	 *
	 * @param response - The HTTP response.
	 * @param errmsg - The API's error message.
	 * @param context - The request context.
	 * @returns The `MarketDataClientError` subclass of the status.
	 */
	private _buildHttpError(
		response: Response,
		errmsg: string,
		context: ErrorContext,
	): MarketDataClientError {
		const { status } = response;
		const prefix = `Request failed (${status}): ${errmsg}`;
		if (status === 400) return new BadRequestError(prefix, context);
		if (status === 401) return new AuthenticationError(prefix, context);
		if (status === 402) return new PaymentRequiredError(prefix, context);
		if (status === 403)
			return new ForbiddenError(
				prefix,
				context,
				response.headers.get("x-api-authorized-ip") || undefined,
			);
		if (status === 404) return new NotFoundError(prefix, context);
		if (status === 413) return new BadRequestError(prefix, context);
		if (status === 429)
			return new RateLimitError(`Rate limit exceeded: ${errmsg}`, context);
		if (status >= 500) return new ServerError(prefix, context);
		return new BadRequestError(prefix, context);
	}

	private _initAuth(): void {
		if (this.token) {
			this.headers.Authorization = `Bearer ${this.token}`;
		} else {
			this.logger.warn("No token provided, starting in demo mode");
		}
	}

	private _mapFetchError(e: unknown): MarketDataClientError {
		if (e instanceof MarketDataClientError) return e;
		if (e instanceof Error && e.name === "AbortError") {
			const original = (e as AbortError).originalError;
			if (original instanceof MarketDataClientError) return original;
			if (original instanceof z.ZodError)
				return new ParseError(original.message);
			if (original instanceof SyntaxError)
				return new ParseError(original.message);
			return new NetworkError(
				original instanceof Error ? original.message : String(original),
			);
		}
		if (e instanceof z.ZodError) return new ParseError(e.message);
		if (e instanceof SyntaxError) return new ParseError(e.message);
		return new NetworkError(e instanceof Error ? e.message : String(e));
	}

	/**
	 * Sends one GET request and reads its response.
	 *
	 * @param url - The full request URL.
	 * @param headers - The request headers.
	 * @param params - The processed query parameters.
	 * @param schema - The schema a JSON body is parsed with, if any.
	 * @param service - The service path, used for status checks.
	 * @param options - Rate-limit, abort, logging and 404 options.
	 * @returns The parsed body: a Blob for CSV, the no-data sentinel or an
	 *   empty Blob for a 404 unless `throwOn404` is set.
	 * @throws `ServerError` for a retried 5xx, or `AbortError` wrapping the
	 *   error of any other failure.
	 */
	private async _performFetch<T>(
		url: URL,
		headers: Record<string, string>,
		params?: MarketDataParams,
		schema?: z.ZodType<T>,
		service?: string,
		options: {
			skipRateLimitCheck?: boolean;
			signal?: AbortSignal;
			responseLogLevel?: LogLevel;
			throwOn404?: boolean;
		} = {},
	): Promise<T> {
		let reserved = false;
		try {
			if (!options.skipRateLimitCheck) {
				await this.ready;
			}

			if (this.token && !options.skipRateLimitCheck) {
				this._reserveRateLimitCredit();
				reserved = true;
			}

			this._preRequestLogs(url.toString());
			const start = performance.now();

			const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
			const signal = options.signal
				? AbortSignal.any([options.signal, timeoutSignal])
				: timeoutSignal;

			assertSendableHeaders(headers);
			const response = await fetch(url.toString(), {
				headers,
				method: "GET",
				signal,
			}).catch((err) => {
				if (timeoutSignal.aborted) {
					throw new NetworkError(
						`Request timed out after ${FETCH_TIMEOUT_MS / 1000}s`,
					);
				}
				throw err;
			});

			const duration = performance.now() - start;
			this._postRequestLogs(
				response,
				duration,
				options.responseLogLevel ?? LogLevel.INFO,
			);

			this._updateRateLimits(response.headers);

			// Spec §5: 404 is "no data" — return an empty sentinel rather
			// than throw. Resource pipelines downstream detect `s: "no_data"`
			// and flag the returned MarketDataPromise as empty. Endpoints
			// where 404 indicates a real error (e.g. /user/) opt in via
			// `throwOn404` and fall through to _handleResponseError.
			if (response.status === 404 && !options.throwOn404) {
				if (this._isCsvRequest(params, schema)) {
					return new Blob([], { type: "text/csv" }) as unknown as T;
				}
				return NO_DATA_SENTINEL as unknown as T;
			}

			if (!response.ok) {
				await this._handleResponseError(response, service);
			}

			if (this._isCsvRequest(params, schema)) {
				return (await this._handleCsvResponse(
					response,
					params?.headers === "false",
				)) as unknown as T;
			}

			const json = await this._limitedBody(response).json();
			// this.logger.debug(
			// 	`Response JSON: ${JSON.stringify(json).substring(0, 200)}`,
			// );

			if (schema) {
				const result = schema.safeParse(json);
				if (!result.success) {
					throw result.error;
				}
				return result.data;
			}
			return json as T;
		} catch (error) {
			if (error instanceof AbortError) throw error;

			// A bare ServerError is the only error p-retry retries; one that
			// must not be retried arrives here already wrapped in AbortError.
			if (error instanceof ServerError) throw error;

			// JSON.parse on a 2xx response body — this is response data,
			// not transport. Classify as ParseError, not NetworkError.
			if (error instanceof SyntaxError) {
				throw new AbortError(
					new ParseError(`Invalid JSON in response body: ${error.message}`),
				);
			}

			throw new AbortError(
				error instanceof Error ? error : new Error(String(error)),
			);
		} finally {
			if (reserved) this._releaseRateLimitCredit();
		}
	}

	private _preRequestLogs(url: string): void {
		this.logger.debug(`Making request to URL: ${url}`);
	}

	private _postRequestLogs(
		response: Response,
		duration: number,
		logLevel: LogLevel,
	): void {
		const cfRequestId = response.headers.get("cf-ray") || "None";
		const durationLog = formatDurationLog(duration);
		const method = "GET"; // Currently only GET is supported
		const status = response.status;
		const url = response.url;
		const message = `${method} ${status} ${durationLog} ${cfRequestId} ${url}`;

		if (logLevel === LogLevel.DEBUG) this.logger.debug(message);
		else if (logLevel === LogLevel.INFO) this.logger.info(message);
		else if (logLevel === LogLevel.WARN) this.logger.warn(message);
		else if (logLevel === LogLevel.ERROR) this.logger.error(message);
	}

	private _updateRateLimits(headers: Headers): void {
		if (!headers.has("x-api-ratelimit-remaining")) return;

		const incoming: UserRateLimits = {
			requestsConsumed: Number(headers.get("x-api-ratelimit-consumed")) || 0,
			requestsLimit: Number(headers.get("x-api-ratelimit-limit")) || 0,
			requestsRemaining: Number(headers.get("x-api-ratelimit-remaining")) || 0,
			requestsReset: Number(headers.get("x-api-ratelimit-reset")) || 0,
		};

		// Responses can arrive out of order under concurrent dispatch. Discard
		// snapshots older than what we already have. Within a single rate-limit
		// window, `consumed` is monotonic on the server side; a fresh window is
		// signalled by `requestsReset` advancing.
		if (this.rateLimits) {
			if (incoming.requestsReset < this.rateLimits.requestsReset) return;
			if (
				incoming.requestsReset === this.rateLimits.requestsReset &&
				incoming.requestsConsumed < this.rateLimits.requestsConsumed
			) {
				return;
			}
		}

		this.rateLimits = incoming;
	}

	/**
	 * Gives the body of a response, limited to `maxResponseBytes`.
	 *
	 * @param response - The HTTP response, with its body not read yet.
	 * @returns The body to read.
	 * @throws ParseError When the body is not compressed and its `Content-Length`
	 *   is already over the limit.
	 */
	private _limitedBody(response: Response): ResponseBody {
		return limitBody(
			response,
			this.settings.marketdataMaxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
			this._errorContext(response),
		);
	}

	/**
	 * Reads the body of a successful CSV response.
	 *
	 * @param response - The HTTP response, with a 2xx status.
	 * @param headersOff - Whether the request turned the CSV header row off.
	 * @returns The body without a leading byte order mark, or an empty Blob
	 *   when it is the API's no-data placeholder or `no_data` table.
	 * @throws BadRequestError When the body is a JSON error or a CSV table
	 *   with `s` = `error`; the message is the API's `errmsg`.
	 * @throws ParseError When the body is over `maxResponseBytes`.
	 */
	private async _handleCsvResponse(
		response: Response,
		headersOff: boolean,
	): Promise<Blob> {
		const empty = () => new Blob([], { type: "text/csv" });
		const contentType = response.headers.get("content-type");
		if (contentType?.includes("application/json")) {
			const json = await this._limitedBody(response).json();
			if (json?.s === "no_data") return empty();
			const errmsg = truncateErrorBody(json.errmsg || JSON.stringify(json));
			throw new BadRequestError(
				`API returned error: ${errmsg}`,
				this._errorContext(response),
			);
		}

		const blob = await withoutByteOrderMark(
			await this._limitedBody(response).blob(),
		);
		if (blob.size > CSV_CHECK_MAX_BYTES) return blob;

		const text = await blob.text();
		if (isCsvNoData(text)) return empty();

		// A headerless row starting with "error" is data unless headers are off.
		const table = parseCsvStatusTable(text, headersOff);
		if (table === null) return blob;
		if (table.s === "no_data") return empty();
		throw new BadRequestError(
			`API returned error: ${truncateErrorBody(table.errmsg)}`,
			this._errorContext(response),
		);
	}

	private _getHeaders(
		params?: MarketDataParams,
		options: {
			headers?: Record<string, string>;
			schema?: z.ZodType<unknown>;
		} = {},
	): Record<string, string> {
		return {
			...this.headers,
			Accept: this._isCsvRequest(params, options.schema)
				? "text/csv"
				: "application/json",
			...options.headers,
		};
	}

	private _isCsvRequest(
		params?: MarketDataParams,
		schema?: z.ZodType<unknown>,
	): boolean {
		if (params && (params.outputFormat === "csv" || params.format === "csv")) {
			return true;
		}
		return !params && this.settings.marketdataOutputFormat === "csv" && !schema;
	}
}
