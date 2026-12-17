import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketDataClient } from "@/client";
import { type MarketDataClientError, ParseError } from "@/error";
import { fetchMock } from "./setup";
import { createMockResponse } from "./test-utils";

const LIMIT = 1000;
const CHUNK = 100;
const TOTAL_CHUNKS = 1000;
const CSV_HEADERS = { "content-type": "text/csv; charset=utf-8" };
const JSON_HEADERS = { "content-type": "application/json" };

/** What a mocked body saw of its own reading. */
interface BodyTrace {
	chunks: number;
	cancelled: boolean;
}

/**
 * Makes every fetch answer with a body of 100,000 bytes in small chunks.
 *
 * @param init - The status and headers of the response.
 * @returns How many chunks were produced, and whether the read was cancelled.
 */
function mockLargeBody(init: ResponseInit = {}): BodyTrace {
	const trace: BodyTrace = { chunks: 0, cancelled: false };
	fetchMock.mockImplementation(async () => {
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (trace.chunks === TOTAL_CHUNKS) {
					controller.close();
					return;
				}
				trace.chunks++;
				controller.enqueue(new Uint8Array(CHUNK).fill(0x20));
			},
			cancel() {
				trace.cancelled = true;
			},
		});
		return new Response(body, init);
	});
	return trace;
}

/**
 * Makes every fetch answer with the given bytes, one chunk per item.
 *
 * @param chunks - The chunks of the body.
 * @param init - The status and headers of the response.
 */
function mockChunks(chunks: Uint8Array[], init: ResponseInit = {}): void {
	fetchMock.mockImplementation(async () => {
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				for (const chunk of chunks) controller.enqueue(chunk);
				controller.close();
			},
		});
		return new Response(body, init);
	});
}

/**
 * Builds a client with a small cap and no startup request.
 *
 * @returns The client.
 */
function limitedClient(): MarketDataClient {
	return new MarketDataClient({
		token: "test-token",
		maxResponseBytes: LIMIT,
		skipStartupValidation: true,
	});
}

/**
 * Runs a request that must fail.
 *
 * @param request - The pending request.
 * @returns The error it rejected with.
 */
async function failure(
	request: Promise<unknown>,
): Promise<MarketDataClientError> {
	return request.then(
		() => {
			throw new Error("the request did not fail");
		},
		(e: MarketDataClientError) => e,
	);
}

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("response body cap", () => {
	it.each([
		["a JSON body", 200, JSON_HEADERS, undefined],
		["a CSV body", 200, CSV_HEADERS, "csv"],
		["a JSON body on a CSV request", 200, JSON_HEADERS, "csv"],
		["a 400 body", 400, JSON_HEADERS, undefined],
		["a 401 body", 401, JSON_HEADERS, undefined],
		["a 503 body", 503, JSON_HEADERS, undefined],
		["a 503 CSV body", 503, CSV_HEADERS, "csv"],
	] as const)(
		"stops reading %s with no Content-Length",
		async (_, status, headers, format) => {
			const trace = mockLargeBody({ status, headers });

			const error = await failure(
				limitedClient().stocks.prices("AAPL", format ? { format } : {}),
			);

			expect(error).toBeInstanceOf(ParseError);
			expect(error.message).toContain(String(LIMIT));
			expect(error.message).toContain("maxResponseBytes");
			expect(error.status_code).toBe(status);
			expect(trace.cancelled).toBe(true);
			expect(trace.chunks).toBeLessThan(TOTAL_CHUNKS / 10);
			expect(fetchMock).toHaveBeenCalledTimes(1);
		},
	);

	it.each([
		["JSON", 200, JSON_HEADERS, undefined],
		["CSV", 200, CSV_HEADERS, "csv"],
		["error", 503, JSON_HEADERS, undefined],
	] as const)(
		"does not read a %s body with a Content-Length over the cap",
		async (_, status, headers, format) => {
			const trace = mockLargeBody({
				status,
				headers: { ...headers, "content-length": String(LIMIT + 1) },
			});

			const error = await failure(
				limitedClient().stocks.prices("AAPL", format ? { format } : {}),
			);

			expect(error).toBeInstanceOf(ParseError);
			expect(error.status_code).toBe(status);
			expect(trace.cancelled).toBe(true);
			expect(trace.chunks).toBeLessThanOrEqual(1);
			expect(fetchMock).toHaveBeenCalledTimes(1);
		},
	);

	it.each(["1", "0", "-1", "abc"])(
		"stops reading when Content-Length is %s and wrong",
		async (length) => {
			const trace = mockLargeBody({
				headers: { ...JSON_HEADERS, "content-length": length },
			});

			const error = await failure(limitedClient().stocks.prices("AAPL"));

			expect(error).toBeInstanceOf(ParseError);
			expect(error.message).toContain("maxResponseBytes");
			expect(trace.cancelled).toBe(true);
		},
	);

	it("fails the same way when the body cannot be cancelled", async () => {
		fetchMock.mockImplementation(async () => {
			const body = new ReadableStream({
				cancel() {
					throw new Error("cancel failed");
				},
			});
			return new Response(body, {
				headers: { "content-length": String(LIMIT + 1) },
			});
		});

		const error = await failure(limitedClient().stocks.prices("AAPL"));

		expect(error).toBeInstanceOf(ParseError);
		expect(error.message).toContain("maxResponseBytes");
	});

	it.each(["gzip", "br", "deflate", "gzip, br"])(
		"reads a %s body whose Content-Length is over the cap but whose decoded size is not",
		async (encoding) => {
			const bytes = new Uint8Array(LIMIT).fill(0x61);
			mockChunks([bytes], {
				headers: {
					...CSV_HEADERS,
					"content-encoding": encoding,
					"content-length": String(LIMIT + 500),
				},
			});

			const blob = (await limitedClient().stocks.prices("AAPL", {
				format: "csv",
			})) as unknown as Blob;

			expect(blob.size).toBe(LIMIT);
		},
	);

	it("stops a compressed body whose decoded size is over the cap", async () => {
		const trace = mockLargeBody({
			headers: {
				...JSON_HEADERS,
				"content-encoding": "gzip",
				"content-length": "10",
			},
		});

		const error = await failure(limitedClient().stocks.prices("AAPL"));

		expect(error).toBeInstanceOf(ParseError);
		expect(trace.cancelled).toBe(true);
		expect(trace.chunks).toBeLessThan(TOTAL_CHUNKS / 10);
	});

	it("rejects a Content-Length over the cap when there is no stream", async () => {
		fetchMock.mockImplementation(async () =>
			createMockResponse({
				json: {},
				headers: { "content-length": String(LIMIT + 1) },
			}),
		);

		const error = await failure(limitedClient().stocks.prices("AAPL"));

		expect(error).toBeInstanceOf(ParseError);
		expect(error.message).toContain("maxResponseBytes");
	});

	it.each(["identity", " Identity ", "identity, identity", ""])(
		"rejects Content-Length over the cap with Content-Encoding %j and no stream",
		async (encoding) => {
			fetchMock.mockImplementation(async () =>
				createMockResponse({
					json: {},
					headers: {
						"content-encoding": encoding,
						"content-length": String(LIMIT + 1),
					},
				}),
			);

			const error = await failure(limitedClient().stocks.prices("AAPL"));

			expect(error).toBeInstanceOf(ParseError);
			expect(error.message).toContain("maxResponseBytes");
		},
	);

	it("does not read an identity-encoded body with a Content-Length over the cap", async () => {
		const trace = mockLargeBody({
			headers: {
				...JSON_HEADERS,
				"content-encoding": "identity",
				"content-length": String(LIMIT + 1),
			},
		});

		const error = await failure(limitedClient().stocks.prices("AAPL"));

		expect(error).toBeInstanceOf(ParseError);
		expect(trace.chunks).toBeLessThanOrEqual(1);
	});

	it("fails a call for several symbols when a part is over the cap", async () => {
		mockLargeBody({ headers: CSV_HEADERS });

		const error = await failure(
			limitedClient().options.quotes(
				["AAPL250117C00150000", "AAPL250117P00150000"],
				{ format: "csv" },
			),
		);

		expect(error).toBeInstanceOf(ParseError);
	});

	it("lets the client start when the startup body is over the cap", async () => {
		const trace = mockLargeBody({ headers: JSON_HEADERS });
		const client = new MarketDataClient({
			token: "test-token",
			maxResponseBytes: LIMIT,
		});

		await expect(client.ready).resolves.toBeUndefined();
		expect(trace.cancelled).toBe(true);
	});

	it("reads a CSV body of exactly the cap, with its type and bytes unchanged", async () => {
		const bytes = new Uint8Array(LIMIT).fill(0x61);
		bytes[500] = 0x0a;
		mockChunks([bytes.slice(0, 333), bytes.slice(333)], {
			headers: CSV_HEADERS,
		});

		const blob = (await limitedClient().stocks.prices("AAPL", {
			format: "csv",
		})) as unknown as Blob;

		expect(blob.size).toBe(LIMIT);
		expect(blob.type).toBe("text/csv;charset=utf-8");
		expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
	});

	it("fails one byte over the cap", async () => {
		mockChunks([new Uint8Array(LIMIT), new Uint8Array(1)], {
			headers: CSV_HEADERS,
		});

		const error = await failure(
			limitedClient().stocks.prices("AAPL", { format: "csv" }),
		);

		expect(error).toBeInstanceOf(ParseError);
	});

	it("decodes a character split across chunks", async () => {
		const bytes = new TextEncoder().encode('{"s":"error","errmsg":"né"}');
		const split = bytes.indexOf(0xc3) + 1;
		mockChunks([bytes.slice(0, split), bytes.slice(split)], { status: 400 });

		const error = await failure(limitedClient().stocks.prices("AAPL"));

		expect(error.message).toBe("Request failed (400): né");
	});

	it("still reports invalid JSON under the cap as such", async () => {
		mockChunks([new TextEncoder().encode("{")], { headers: JSON_HEADERS });

		const error = await failure(limitedClient().stocks.prices("AAPL"));

		expect(error).toBeInstanceOf(ParseError);
		expect(error.message).toContain("Invalid JSON");
	});

	it("is 250 MB by default", async () => {
		const trace = mockLargeBody({
			headers: { ...JSON_HEADERS, "content-length": "250000001" },
		});
		const client = new MarketDataClient({
			token: "test-token",
			skipStartupValidation: true,
		});

		const error = await failure(client.stocks.prices("AAPL"));

		expect(error.message).toContain("250000000");
		expect(trace.chunks).toBeLessThanOrEqual(1);
	});
});

describe("maxResponseBytes", () => {
	it("is read from MARKETDATA_MAX_RESPONSE_BYTES", async () => {
		vi.stubEnv("MARKETDATA_MAX_RESPONSE_BYTES", String(LIMIT));
		mockLargeBody({ headers: JSON_HEADERS });
		const client = new MarketDataClient({
			token: "test-token",
			skipStartupValidation: true,
		});

		const error = await failure(client.stocks.prices("AAPL"));

		expect(error.message).toContain(String(LIMIT));
	});

	it("wins over MARKETDATA_MAX_RESPONSE_BYTES, and can be raised", async () => {
		vi.stubEnv("MARKETDATA_MAX_RESPONSE_BYTES", String(LIMIT));
		mockChunks([new Uint8Array(LIMIT * 2).fill(0x61)], {
			headers: CSV_HEADERS,
		});
		const client = new MarketDataClient({
			token: "test-token",
			maxResponseBytes: LIMIT * 2,
			skipStartupValidation: true,
		});

		const blob = (await client.stocks.prices("AAPL", {
			format: "csv",
		})) as unknown as Blob;

		expect(blob.size).toBe(LIMIT * 2);
	});

	it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
		"does not accept %s",
		(maxResponseBytes) => {
			expect(() => new MarketDataClient({ maxResponseBytes })).toThrow(
				"marketdataMaxResponseBytes",
			);
		},
	);

	it("does not accept text in MARKETDATA_MAX_RESPONSE_BYTES", () => {
		vi.stubEnv("MARKETDATA_MAX_RESPONSE_BYTES", "250MB");
		expect(() => new MarketDataClient()).toThrow("marketdataMaxResponseBytes");
	});
});
