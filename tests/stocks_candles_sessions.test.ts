/**
 * API 5.0.0 added four session query parameters to
 * GET /v1/stocks/candles/{resolution}/{symbol}/: `premarket`, `regular`,
 * `postmarket` and `overnight`. Each is a boolean, intraday-only, and each
 * returns HTTP 400 when combined with `extended=true` or with a
 * non-intraday resolution. This asserts each ships on the wire as given, for
 * both `true` and `false`, that omitting all four still works as before,
 * that an invalid type is rejected before anything is sent, and that a
 * combination the API refuses still reaches the API and rejects with the
 * API's own message. What the live API answers for a selection is in
 * tests/stocks_candles_sessions_live.test.ts.
 */
import { describe, expect, it } from "vitest";
import { MarketDataClient } from "@/client";
import { BadRequestError, ValidationError } from "@/error";
import { fetchMock } from "./setup";
import { createMockResponse, loadMock } from "./test-utils";

const mockData = loadMock("stocks_candles_response_200");

function firstMatchingRequestUrl(fragment: string): URL {
	const urls = fetchMock.mock.calls
		.map((c) => c[0]?.toString() ?? "")
		.filter((u) => u.includes(fragment))
		.map((u) => new URL(u));
	expect(urls.length).toBeGreaterThan(0);
	return urls[0];
}

describe("stocks.candles session parameters", () => {
	const client = new MarketDataClient({ token: "test-token" });

	it("sends premarket=true", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
			premarket: true,
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.get("premarket")).toBe("true");
	});

	it("sends premarket=false", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
			premarket: false,
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.get("premarket")).toBe("false");
	});

	it("sends regular=true", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
			regular: true,
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.get("regular")).toBe("true");
	});

	it("sends regular=false", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
			regular: false,
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.get("regular")).toBe("false");
	});

	it("sends postmarket=true", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
			postmarket: true,
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.get("postmarket")).toBe("true");
	});

	it("sends postmarket=false", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
			postmarket: false,
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.get("postmarket")).toBe("false");
	});

	it("sends overnight=true", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
			overnight: true,
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.get("overnight")).toBe("true");
	});

	it("sends overnight=false", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
			overnight: false,
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.get("overnight")).toBe("false");
	});

	it("omits all four as before when not given (regression)", async () => {
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/candles/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		await client.stocks.candles({
			symbol: "AAPL",
			resolution: "H",
			from: "2025-03-05",
			to: "2025-03-05",
		});

		const url = firstMatchingRequestUrl("stocks/candles/");
		expect(url.searchParams.has("premarket")).toBe(false);
		expect(url.searchParams.has("regular")).toBe(false);
		expect(url.searchParams.has("postmarket")).toBe(false);
		expect(url.searchParams.has("overnight")).toBe(false);
	});

	it.each(["premarket", "regular", "postmarket", "overnight"])(
		"rejects a non-boolean %s before sending anything",
		async (param) => {
			fetchMock.mockImplementation(async (url: string) => {
				if (url.includes("stocks/candles/")) {
					return createMockResponse({ json: mockData });
				}
				return createMockResponse({
					ok: false,
					status: 404,
					text: "Not Found",
				});
			});

			await expect(
				client.stocks.candles({
					symbol: "AAPL",
					resolution: "H",
					from: "2025-03-05",
					to: "2025-03-05",
					[param]: "yes" as unknown as boolean,
				}),
			).rejects.toBeInstanceOf(ValidationError);
		},
	);

	describe("combinations the API refuses", () => {
		it.each(["premarket", "regular", "postmarket", "overnight"])(
			"rejects %s combined with extended with the API's message",
			async (param) => {
				fetchMock.mockImplementation(async (url: string) =>
					url.includes("stocks/candles/")
						? createMockResponse({
								ok: false,
								status: 400,
								json: {
									s: "error",
									errmsg: "Cannot be combined with extended",
								},
							})
						: createMockResponse({
								ok: false,
								status: 404,
								text: "Not Found",
							}),
				);

				const error = await client.stocks
					.candles({
						symbol: "AAPL",
						resolution: "H",
						from: "2025-03-05",
						to: "2025-03-05",
						extended: true,
						[param]: true,
					})
					.catch((e) => e);

				expect(error).toBeInstanceOf(BadRequestError);
				expect(error.message).toContain("Cannot be combined with extended");
			},
		);

		it.each(["premarket", "regular", "postmarket", "overnight"])(
			"rejects %s on a daily resolution with the API's message",
			async (param) => {
				fetchMock.mockImplementation(async (url: string) =>
					url.includes("stocks/candles/")
						? createMockResponse({
								ok: false,
								status: 400,
								json: {
									s: "error",
									errmsg: "Intraday resolutions only",
								},
							})
						: createMockResponse({
								ok: false,
								status: 404,
								text: "Not Found",
							}),
				);

				const error = await client.stocks
					.candles({
						symbol: "AAPL",
						resolution: "D",
						from: "2025-03-05",
						to: "2025-03-05",
						[param]: true,
					})
					.catch((e) => e);

				expect(error).toBeInstanceOf(BadRequestError);
				expect(error.message).toContain("Intraday resolutions only");
			},
		);
	});
});
