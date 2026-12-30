import { err, errAsync, ok, okAsync, type Result } from "neverthrow";

import type { z } from "zod";
import { NO_DATA_SENTINEL } from "@/client";
import { ValidationError } from "@/error";
import { saveBlobToFile } from "@/fileUtils";
import { DEFAULT_EXCLUDE_KEYS } from "@/internalSettings";
import { processParams } from "@/params";
import type {
	IMarketDataClient,
	MarketDataParams,
	MarketDataResult,
	TypedPromise,
} from "@/types";
import {
	getDataRecords,
	isCacheMiss,
	MarketDataPromise,
	type ResponseFormat,
	transformHumanKeys,
	type UnpackedObject,
} from "@/utils";

export function isNoData(raw: unknown): boolean {
	if (raw === NO_DATA_SENTINEL) return true;
	if (raw instanceof Blob) return raw.size === 0;
	return (
		typeof raw === "object" &&
		raw !== null &&
		(raw as { s?: unknown }).s === "no_data"
	);
}

export abstract class BaseResource {
	constructor(client: IMarketDataClient) {
		this.client = client;
	}

	protected readonly client: IMarketDataClient;
	protected get logger() {
		return this.client.logger;
	}

	protected _fetch<
		T extends Record<string, unknown>,
		H extends Record<string, unknown>,
		P extends MarketDataParams,
	>(
		path: string,
		params: P,
		options: {
			inputSchema: z.ZodType<unknown>;
			regularSchema?: z.ZodType<T>;
			humanSchema: z.ZodType<H>;
			service: string;
			excludeKeys?: string[];
		},
	): TypedPromise<UnpackedObject<T>[], UnpackedObject<H>[], P> {
		const validation = this._validateAndNormalize(params, options.inputSchema);
		if (validation.isErr()) {
			return MarketDataPromise.fromResult(
				errAsync(validation.error),
				saveBlobToFile,
			) as TypedPromise<UnpackedObject<T>[], UnpackedObject<H>[], P>;
		}

		const validated = validation.value;
		const outputFormat =
			validated.outputFormat || this.client.settings.marketdataOutputFormat;

		if (outputFormat === "csv") {
			const csvResult = this._makeRequest<Blob>(
				path,
				validated as MarketDataParams,
				{ service: options.service },
			);
			return MarketDataPromise.fromResult(csvResult, saveBlobToFile, {
				format: "csv",
				isNoData: (v) => v instanceof Blob && v.size === 0,
			}) as unknown as TypedPromise<
				UnpackedObject<T>[],
				UnpackedObject<H>[],
				P
			>;
		}

		const isHuman = this._isHumanFormat(validated as MarketDataParams);

		const schema = this._getSchema(
			validated as MarketDataParams,
			options.regularSchema,
			options.humanSchema,
		);

		let noData = false;
		let cacheMiss = false;
		const result = this._makeRequest<Record<string, unknown>>(
			path,
			validated as MarketDataParams,
			{
				// biome-ignore lint/suspicious/noExplicitAny: Generic schema requires any type assertion
				schema: isHuman ? undefined : (schema as z.ZodType<any>),
				service: options.service,
			},
		).andThen((response) => {
			if (isNoData(response)) {
				noData = true;
				cacheMiss = isCacheMiss(response);
				return okAsync([]);
			}
			let data = response;
			if (isHuman) {
				const transformed = transformHumanKeys(data as Record<string, unknown>);
				const parseResult = options.humanSchema.safeParse(transformed);
				if (!parseResult.success) {
					return errAsync(
						new ValidationError(JSON.stringify(parseResult.error.issues)),
					);
				}
				// biome-ignore lint/suspicious/noExplicitAny: Parsed data needs to be cast to any for further processing
				data = parseResult.data as any;
			}
			return okAsync(
				getDataRecords(
					// biome-ignore lint/suspicious/noExplicitAny: Data records utility handles any type input
					data as any,
					options.excludeKeys || [...DEFAULT_EXCLUDE_KEYS],
				),
			);
		});

		const format: ResponseFormat = "json";
		return MarketDataPromise.fromResult(result, saveBlobToFile, {
			format,
			isNoData: () => noData,
			isCacheMiss: () => cacheMiss,
		}) as TypedPromise<UnpackedObject<T>[], UnpackedObject<H>[], P>;
	}

	protected _getSchema<T, H>(
		params: MarketDataParams,
		regularSchema?: z.ZodType<T>,
		humanSchema?: z.ZodType<H>,
	): z.ZodType<T | H> | undefined {
		if (this._isHumanFormat(params) && humanSchema) {
			return humanSchema;
		}

		const isInternal = this._isInternalFormat(params);
		return isInternal ? regularSchema : undefined;
	}

	protected _isInternalFormat(params: MarketDataParams): boolean {
		const format =
			(params.outputFormat as string) ||
			this.client.settings.marketdataOutputFormat;
		return format === "internal";
	}

	// Resolves the human-readable flag per the config cascade
	// (method param `useHumanReadable` → method param `human` → env default).
	// `??` not `||` so an explicit `false` from the caller wins over env.
	protected _isHumanFormat(params: MarketDataParams): boolean {
		const useHuman =
			(params.useHumanReadable as boolean | string | undefined) ??
			(params.human as boolean | string | undefined) ??
			this.client.settings.marketdataUseHumanReadable;
		return useHuman === true || useHuman === "true" || useHuman === "1";
	}

	protected _makeRequest<T>(
		path: string,
		params: MarketDataParams = {},
		options: {
			headers?: Record<string, string>;
			schema?: z.ZodType<T>;
			service?: string;
			includeApiVersion?: boolean;
			skipRateLimitCheck?: boolean;
			skipRetry?: boolean;
			throwOnNoData?: boolean;
		} = {},
	): MarketDataResult<T> {
		const finalParams = processParams(params, this.client.settings);
		return this.client._makeRequest(path, finalParams, options);
	}

	protected _validateAndNormalize<P extends MarketDataParams>(
		params: P,
		schema: z.ZodType<unknown>,
	): Result<P, ValidationError> {
		const result = schema.safeParse(params);
		if (!result.success) {
			return err(new ValidationError(result.error.message));
		}
		return ok(result.data as P);
	}
}
