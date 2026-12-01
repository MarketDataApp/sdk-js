import { errAsync } from "neverthrow";
import { saveBlobToFile } from "@/fileUtils";
import { Endpoints, Service } from "@/internalSettings";
import {
	type StockEarningsHumanResponse,
	StockEarningsHumanSchema,
	type StockEarningsResponse,
	StockEarningsSchema,
} from "@/resources/stocks/outputs";
import {
	type StocksEarningsParams,
	StocksEarningsParamsSchema,
} from "@/resources/stocks/types";
import {
	AlreadyValidatedSchema,
	type MarketDataParams,
	type TypedPromise,
} from "@/types";
import {
	easternDate,
	encodePathSegment,
	MarketDataPromise,
	normalizeArgs,
} from "@/utils";
import type { StocksResource } from "./index";

/**
 * Sets `to` to today's date in US/Eastern when `countback` is the only bound.
 *
 * @param query - The validated query parameters of the call.
 * @returns A copy with `to` set when `query` has `countback` and none of
 *   `from`, `to` or `date`; `query` itself otherwise.
 */
function anchorCountback(query: MarketDataParams): MarketDataParams {
	if (
		query.countback == null ||
		query.from != null ||
		query.to != null ||
		query.date != null
	) {
		return query;
	}
	// Without a bound the API counts back from its default end, three years ahead.
	return { ...query, to: easternDate() };
}

/**
 * Fetches the earnings reports of one stock symbol.
 *
 * A `countback` with no `from`, `to` or `date` is sent with `to` set to
 * today's date in US/Eastern, so it returns the latest reports up to today.
 *
 * @param symbol - The stock symbol, or an object form carrying `symbol`.
 * @param params - Endpoint parameters (`from`, `to`, `countback`, `date`, ...)
 *   and universal parameters.
 * @returns A `MarketDataPromise` of the decoded reports, raw JSON or a CSV Blob.
 *   It rejects with `ValidationError` for invalid input, or with the error
 *   class of a failed request.
 */
export function earnings<
	P extends Omit<StocksEarningsParams, "symbol"> & MarketDataParams,
>(
	this: StocksResource,
	symbol: string,
	params?: P,
): TypedPromise<
	StockEarningsResponse,
	StockEarningsHumanResponse,
	P & { symbol: string }
>;

export function earnings<P extends StocksEarningsParams & MarketDataParams>(
	this: StocksResource,
	params: P,
): TypedPromise<StockEarningsResponse, StockEarningsHumanResponse, P>;

export function earnings(
	this: StocksResource,
	arg1: string | (StocksEarningsParams & MarketDataParams),
	arg2: MarketDataParams = {},
): TypedPromise<
	StockEarningsResponse,
	StockEarningsHumanResponse,
	StocksEarningsParams & MarketDataParams
> {
	const params = normalizeArgs(arg1, arg2, "symbol") as StocksEarningsParams &
		MarketDataParams;

	const validation = this._validateAndNormalize(
		params,
		StocksEarningsParamsSchema,
	);
	if (validation.isErr()) {
		return MarketDataPromise.fromResult(
			errAsync(validation.error),
			saveBlobToFile,
		) as TypedPromise<
			StockEarningsResponse,
			StockEarningsHumanResponse,
			StocksEarningsParams & MarketDataParams
		>;
	}

	const { symbol, ...queryParams } = validation.value;

	this.logger.debug("Fetching stock earnings...");

	return this._fetch(
		`${Endpoints.STOCKS_EARNINGS}${encodePathSegment(symbol)}/`,
		anchorCountback(queryParams as MarketDataParams),
		{
			inputSchema: AlreadyValidatedSchema,
			regularSchema: StockEarningsSchema,
			humanSchema: StockEarningsHumanSchema,
			service: Service.EARNINGS,
		},
	) as TypedPromise<
		StockEarningsResponse,
		StockEarningsHumanResponse,
		StocksEarningsParams & MarketDataParams
	>;
}
