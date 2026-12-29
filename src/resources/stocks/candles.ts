import { errAsync, okAsync, ResultAsync } from "neverthrow";
import { mergeCsvBlobs } from "@/csv";
import { MarketDataClientError, NetworkError } from "@/error";
import { saveBlobToFile } from "@/fileUtils";
import { Endpoints, Service } from "@/internalSettings";
import { processParams } from "@/params";
import { isNoData } from "@/resources/base";
import {
	type StockCandleHumanRawResponse,
	type StockCandleHumanResponse,
	StockCandleHumanSchema,
	type StockCandleRawResponse,
	type StockCandleResponse,
	StockCandleSchema,
} from "@/resources/stocks/outputs";

import {
	type StocksCandlesParams,
	StocksCandlesParamsSchema,
} from "@/resources/stocks/types";
import type { MarketDataParams, MarketDataResult, TypedPromise } from "@/types";

import {
	easternDate,
	encodePathSegment,
	getDataRecords,
	isCacheMiss,
	MarketDataPromise,
	normalizeArgs,
	splitIntoInclusiveDateRanges,
} from "@/utils";
import type { StocksResource } from "./index";

type CandleRange = [from?: Date | string, to?: Date | string];

interface DateBound {
	/** The calendar day, when the SDK can read it. */
	day?: Date;
	/** The value to send. */
	wire: Date | string;
}

/**
 * Fetches the candles of one stock symbol.
 *
 * An intraday request over more than 365 days is split into ranges of 365
 * days that share no day, fetched concurrently and merged. In CSV, the merged
 * Blob has the header row once; a range with no data adds no rows. A `from` or
 * `to` that only the API can read, such as `yesterday`, is sent as given in one
 * request.
 *
 * @param symbol - The stock symbol, or an object form carrying `symbol`.
 * @param params - `resolution`, `from`, `to`, `countback` and the other
 *   endpoint and universal parameters.
 * @returns A `MarketDataPromise` of the decoded candles, raw JSON or a CSV
 *   Blob, with `no_data` true when no range has data. It rejects with
 *   `ValidationError` for invalid input, or with the error class of the
 *   first failed range, such as `BadRequestError` for dates the API refuses.
 */
export function candles<
	P extends Omit<StocksCandlesParams, "symbol"> & MarketDataParams,
>(
	this: StocksResource,
	symbol: string,
	params?: P,
): TypedPromise<
	StockCandleResponse,
	StockCandleHumanResponse,
	P & { symbol: string }
>;

export function candles<P extends StocksCandlesParams & MarketDataParams>(
	this: StocksResource,
	params: P,
): TypedPromise<StockCandleResponse, StockCandleHumanResponse, P>;

export function candles(
	this: StocksResource,
	arg1: string | (StocksCandlesParams & MarketDataParams),
	arg2: MarketDataParams = {},
): TypedPromise<
	StockCandleResponse,
	StockCandleHumanResponse,
	StocksCandlesParams & MarketDataParams
> {
	const params = normalizeArgs(arg1, arg2, "symbol") as StocksCandlesParams &
		MarketDataParams;

	const normalization = this._validateAndNormalize(
		params,
		StocksCandlesParamsSchema,
	);
	if (normalization.isErr()) {
		return MarketDataPromise.fromResult(
			errAsync(normalization.error),
			saveBlobToFile,
		) as TypedPromise<
			StockCandleResponse,
			StockCandleHumanResponse,
			StocksCandlesParams & MarketDataParams
		>;
	}

	const validated = normalization.value;

	const ranges = candleRanges(
		validated.resolution as string,
		validated.from as Date | string | undefined,
		validated.to as Date | string | undefined,
	);

	this.logger.debug("Fetching stock candles...");

	const useHuman =
		validated.human ||
		validated.useHumanReadable ||
		this.client.settings.marketdataUseHumanReadable;
	const isHuman = useHuman === true || useHuman === "true" || useHuman === "1";

	const schema = this._getSchema(
		validated,
		StockCandleSchema,
		StockCandleHumanSchema,
	);

	const requestRange = ([start, end]: CandleRange) => {
		const rangeParams = { ...validated, from: start, to: end };
		const { symbol, resolution, ...queryParams } = rangeParams;

		return ResultAsync.fromPromise(
			Promise.resolve(
				this._makeRequest<StockCandleRawResponse | StockCandleHumanRawResponse>(
					`${Endpoints.STOCKS_CANDLES}${encodePathSegment(validated.resolution)}/${encodePathSegment(validated.symbol)}/`,

					queryParams as MarketDataParams,
					{
						schema,
						service: Service.CANDLES,
					},
				),
			),
			(e) =>
				e instanceof MarketDataClientError ? e : new NetworkError(String(e)),
		).andThen((res) => res);
	};

	const { symbol: _symbol, resolution: _resolution, ...baseQuery } = validated;
	const wire = processParams(
		baseQuery as MarketDataParams,
		this.client.settings,
	);
	let cacheMiss = false;
	if (wire.format === "csv") {
		const parts = ranges.map(
			(range) => requestRange(range) as unknown as MarketDataResult<Blob>,
		);
		return MarketDataPromise.fromResult(
			ResultAsync.combine(parts).andThen((blobs) => {
				cacheMiss = blobs.some(isCacheMiss);
				return mergeCsvBlobs(blobs, wire.headers !== "false");
			}),
			saveBlobToFile,
			{
				format: "csv",
				isNoData: (v) => v instanceof Blob && v.size === 0,
				isCacheMiss: () => cacheMiss,
			},
		) as unknown as TypedPromise<
			StockCandleResponse,
			StockCandleHumanResponse,
			StocksCandlesParams & MarketDataParams
		>;
	}

	let sentinelCount = 0;
	const requests = ranges.map((range) =>
		requestRange(range).andThen((res) => {
			if (isNoData(res)) {
				sentinelCount++;
				cacheMiss ||= isCacheMiss(res);
				return okAsync(emptyCandleResponse(isHuman));
			}
			return okAsync(res);
		}),
	);

	return MarketDataPromise.fromResult(
		ResultAsync.combine(requests).map((responses) => {
			const merged = mergeResponses(responses);
			return getDataRecords(merged, ["s"]);
		}),
		saveBlobToFile,
		{
			isNoData: () => ranges.length > 0 && sentinelCount === ranges.length,
			isCacheMiss: () => cacheMiss,
			emptyValue: [] as unknown as StockCandleResponse &
				StockCandleHumanResponse,
		},
	) as TypedPromise<
		StockCandleResponse,
		StockCandleHumanResponse,
		StocksCandlesParams & MarketDataParams
	>;
}

function emptyCandleResponse(
	isHuman: boolean,
): StockCandleRawResponse | StockCandleHumanRawResponse {
	if (isHuman) {
		return {
			s: "no_data",
			Date: [],
			Open: [],
			High: [],
			Low: [],
			Close: [],
			Volume: [],
		} as StockCandleHumanRawResponse;
	}
	return {
		s: "no_data",
		t: [],
		o: [],
		h: [],
		l: [],
		c: [],
		v: [],
	} as StockCandleRawResponse;
}

/**
 * Tells whether a resolution is in minutes or hours.
 *
 * @param resolution - The candle resolution.
 * @returns True for minutes as a number, `H`, `2H`, `minutely` or `hourly`.
 */
function isIntraday(resolution: string): boolean {
	return /^(?:[1-9]\d*H?|H|minutely|hourly)$/i.test(resolution);
}

/**
 * Reads the calendar day of a number, with the API's rule.
 *
 * @param value - A spreadsheet date or Unix seconds.
 * @returns The US/Eastern day at midnight UTC, or `undefined` for a number the
 *   API does not read as a date.
 */
function readNumericDay(value: number): Date | undefined {
	if (value < 10_000 || value >= 1e10) return undefined;
	return value < 200_000
		? new Date(Date.UTC(1899, 11, 30 + Math.floor(value)))
		: new Date(easternDate(new Date(value * 1000)));
}

/**
 * Reads a `from` or `to`.
 *
 * @param value - The value as the caller gave it.
 * @returns The value to send, with its day when the SDK can read it. A number,
 *   or text that is not a date, is sent as given.
 */
function readBound(value: Date | string): DateBound {
	if (typeof value === "string" && /^\s*[+-]?\d+(?:\.\d+)?\s*$/.test(value)) {
		return { day: readNumericDay(Number(value)), wire: value };
	}
	const date = new Date(value);
	return Number.isNaN(date.getTime())
		? { wire: value }
		: { day: date, wire: date };
}

/**
 * Plans the requests of a candles call.
 *
 * @param resolution - The candle resolution.
 * @param from - The start, as the caller gave it.
 * @param to - The end, as the caller gave it. Without it, the end is today,
 *   unless only the API can read `from`.
 * @returns One range, or ranges of 365 days for an intraday resolution over
 *   more than that.
 */
function candleRanges(
	resolution: string,
	from?: Date | string,
	to?: Date | string,
): CandleRange[] {
	const start = from ? readBound(from) : undefined;
	const onlyApiReadsFrom = start !== undefined && start.day === undefined;
	const lastMoment = to || (onlyApiReadsFrom ? undefined : new Date());
	const end = lastMoment ? readBound(lastMoment) : undefined;
	if (
		!isIntraday(resolution) ||
		!start?.day ||
		!end?.day ||
		start.day >= end.day
	) {
		return [[start?.wire, end?.wire]];
	}
	const ranges: CandleRange[] = splitIntoInclusiveDateRanges(
		start.day,
		end.day,
		365,
	);
	ranges[0][0] = start.wire;
	ranges[ranges.length - 1][1] = end.wire;
	return ranges;
}

function mergeResponses<T extends Record<string, unknown>>(responses: T[]): T {
	if (responses.length === 0) return {} as T;
	if (responses.length === 1) return responses[0];

	const result = { ...responses[0] };

	for (const key of Object.keys(result) as (keyof T)[]) {
		const val = result[key];
		if (Array.isArray(val)) {
			result[key] = responses.flatMap((r) => r[key] as unknown[]) as T[keyof T];
		}
	}

	return result;
}
