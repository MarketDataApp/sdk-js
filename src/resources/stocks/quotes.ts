import { Endpoints, Service } from "@/internalSettings";
import {
	type StockQuoteHumanResponse,
	StockQuoteHumanSchema,
	type StockQuoteResponse,
	StockQuoteSchema,
} from "@/resources/stocks/outputs";

import type { StocksQuotesParams } from "@/resources/stocks/types";
import { StocksQuotesParamsSchema } from "@/resources/stocks/types";
import type { MarketDataParams, TypedPromise } from "@/types";

import { normalizeArgs } from "@/utils";
import type { StocksResource } from "./index";

/**
 * Fetches quotes for one or more stock symbols in one request.
 *
 * @param symbols - One symbol, an array or a comma-separated list, or an
 *   object form carrying `symbols`.
 * @param params - Endpoint parameters (`52week`, `extended`, ...) and universal
 *   parameters.
 * @returns A `MarketDataPromise` of the decoded quotes or a CSV Blob, with
 *   `no_data` true when there is no data. It rejects with `ValidationError`
 *   for invalid input, or with the error class of a failed request.
 */
export function quotes<
	P extends Omit<StocksQuotesParams, "symbols"> & MarketDataParams,
>(
	this: StocksResource,
	symbols: string | string[],
	params?: P,
): TypedPromise<
	StockQuoteResponse,
	StockQuoteHumanResponse,
	P & { symbols: string | string[] }
>;

export function quotes<P extends StocksQuotesParams & MarketDataParams>(
	this: StocksResource,
	params: P,
): TypedPromise<StockQuoteResponse, StockQuoteHumanResponse, P>;

export function quotes(
	this: StocksResource,
	arg1: string | string[] | (StocksQuotesParams & MarketDataParams),
	arg2: MarketDataParams = {},
): TypedPromise<
	StockQuoteResponse,
	StockQuoteHumanResponse,
	StocksQuotesParams & MarketDataParams
> {
	const params = normalizeArgs(arg1, arg2, "symbols") as StocksQuotesParams &
		MarketDataParams;

	const { symbols, ...queryParams } = params;

	this.logger.debug("Fetching stock quotes...");

	return this._fetch(
		Endpoints.STOCKS_QUOTES,
		{ ...queryParams, symbols } as MarketDataParams,
		{
			inputSchema: StocksQuotesParamsSchema,
			regularSchema: StockQuoteSchema,
			humanSchema: StockQuoteHumanSchema,
			service: Service.STOCKS_QUOTES,
		},
	) as TypedPromise<
		StockQuoteResponse,
		StockQuoteHumanResponse,
		StocksQuotesParams & MarketDataParams
	>;
}
