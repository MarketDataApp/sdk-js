import { errAsync, okAsync, ResultAsync } from "neverthrow";
import { mergeCsvBlobs } from "@/csv";
import { ValidationError } from "@/error";
import { saveBlobToFile } from "@/fileUtils";
import { Endpoints, Service } from "@/internalSettings";
import { processParams } from "@/params";
import { isNoData } from "@/resources/base";
import {
	type OptionsQuotesHumanResponse,
	OptionsQuotesHumanSchema,
	type OptionsQuotesResponse,
	OptionsQuotesSchema,
} from "@/resources/options/outputs";

import {
	OptionsPricingModelSchema,
	type OptionsQuotesParams,
} from "@/resources/options/types";
import type { MarketDataParams, MarketDataResult, TypedPromise } from "@/types";
import {
	encodePathSegment,
	getDataRecords,
	isCacheMiss,
	MarketDataPromise,
	normalizeArgs,
	transformHumanKeys,
} from "@/utils";
import type { OptionsResource } from "./index";

/**
 * Fetches quotes for one or more option symbols, one request per symbol.
 *
 * `model` picks the pricing model for `iv` and the greeks on a historical
 * request (`date`, `from` or `to`): one of `"bsm"`, `"bjs"`, `"crr"` or
 * `"baw"`. Omitted, American contracts price with `bjs` and European
 * contracts with `bsm`. See docs/options/quotes.md for the full contract.
 * In CSV, the parts are merged into one Blob with the header row once; a
 * symbol with no data adds no rows.
 *
 * @param symbols - One symbol, an array or a comma-separated list, or an
 *   object form carrying `symbols`.
 * @param params - Endpoint and universal parameters.
 * @returns A `MarketDataPromise` of the decoded quotes or a CSV Blob, with
 *   `no_data` true when no symbol has data and `cacheMiss` true when the API's
 *   cache could not serve at least one of them. It rejects with
 *   `ValidationError` for an unknown `model`, or with the error class of the
 *   first failed symbol.
 */
export function quotes<
	P extends Omit<OptionsQuotesParams, "symbols"> & MarketDataParams,
>(
	this: OptionsResource,
	symbols: string | string[],
	params?: P,
): TypedPromise<
	OptionsQuotesResponse,
	OptionsQuotesHumanResponse,
	P & { symbols: string | string[] }
>;
export function quotes<P extends OptionsQuotesParams & MarketDataParams>(
	this: OptionsResource,
	params: P,
): TypedPromise<OptionsQuotesResponse, OptionsQuotesHumanResponse, P>;
export function quotes(
	this: OptionsResource,
	arg1: string | string[] | (OptionsQuotesParams & MarketDataParams),
	arg2: MarketDataParams = {},
): TypedPromise<
	OptionsQuotesResponse,
	OptionsQuotesHumanResponse,
	OptionsQuotesParams & MarketDataParams
> {
	const params = normalizeArgs(arg1, arg2, "symbols") as OptionsQuotesParams &
		MarketDataParams;

	// `quotes` has no input-schema validation pipeline (unlike `chain`'s
	// `_fetch`), so other params keep reaching the wire unchecked. `model`
	// gets its own narrow check instead of adopting that pipeline wholesale,
	// which would newly validate `symbols` too and change its error type.
	if (params.model !== undefined) {
		const modelResult = OptionsPricingModelSchema.safeParse(params.model);
		if (!modelResult.success) {
			return MarketDataPromise.fromResult(
				errAsync(new ValidationError(JSON.stringify(modelResult.error.issues))),
				saveBlobToFile,
			) as unknown as TypedPromise<
				OptionsQuotesResponse,
				OptionsQuotesHumanResponse,
				OptionsQuotesParams & MarketDataParams
			>;
		}
	}

	const useHuman =
		params.human ||
		params.useHumanReadable ||
		this.client.settings.marketdataUseHumanReadable;

	const symbols = Array.isArray(params.symbols)
		? params.symbols
		: typeof params.symbols === "string"
			? params.symbols.split(",")
			: [];

	const { symbols: _symbols, ...queryParams } = params;

	this.logger.debug("Fetching options quotes...");

	const requestSymbol = (symbol: string) =>
		this._makeRequest<Record<string, unknown>>(
			`${Endpoints.OPTIONS_QUOTES}${encodePathSegment(symbol)}/`,
			queryParams as MarketDataParams,
			{
				service: Service.OPTIONS_QUOTES,
			},
		);

	const wire = processParams(
		queryParams as MarketDataParams,
		this.client.settings,
	);
	let cacheMiss = false;
	if (wire.format === "csv") {
		const parts = symbols.map(
			(symbol) => requestSymbol(symbol) as unknown as MarketDataResult<Blob>,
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
			OptionsQuotesResponse,
			OptionsQuotesHumanResponse,
			OptionsQuotesParams & MarketDataParams
		>;
	}

	let sentinelCount = 0;
	const requests = symbols.map((symbol) => {
		return requestSymbol(symbol).andThen((data) => {
			if (isNoData(data)) {
				sentinelCount++;
				cacheMiss ||= isCacheMiss(data);
				return okAsync([] as unknown as ReturnType<typeof getDataRecords>);
			}
			const finalData = useHuman ? transformHumanKeys(data) : data;
			const schema = useHuman ? OptionsQuotesHumanSchema : OptionsQuotesSchema;
			const result = schema.safeParse(finalData);

			if (!result.success) {
				return errAsync(
					new ValidationError(JSON.stringify(result.error.issues)),
				);
			}

			return okAsync(getDataRecords(result.data, ["s"]));
		});
	});

	return MarketDataPromise.fromResult(
		ResultAsync.combine(requests).map((results) => {
			return results.flat() as OptionsQuotesResponse &
				OptionsQuotesHumanResponse;
		}),
		saveBlobToFile,
		{
			isNoData: () => symbols.length > 0 && sentinelCount === symbols.length,
			isCacheMiss: () => cacheMiss,
			emptyValue: [] as unknown as OptionsQuotesResponse &
				OptionsQuotesHumanResponse,
		},
	) as unknown as TypedPromise<
		OptionsQuotesResponse,
		OptionsQuotesHumanResponse,
		OptionsQuotesParams & MarketDataParams
	>;
}
