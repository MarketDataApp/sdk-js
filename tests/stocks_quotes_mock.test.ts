import { describe, expect, it, vi } from "vitest";
import { APIStatusResult, globalApiStatus } from "@/apiStatus";
import { MarketDataClient } from "@/client";
import { ServerError } from "@/error";
import { fetchMock } from "./setup";
import { createMockResponse, loadMock } from "./test-utils";

const mockData = loadMock("stocks_quotes_response_200");
const mockHumanData = loadMock("stocks_quotes_human_response_200");

describe("StocksResource Quotes (Mock Data)", () => {
	it("quotes returns correct data structure from mock", async () => {
		const client = new MarketDataClient({ token: "test" });

		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/quotes/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		const result = await client.stocks.quotes({ symbols: ["AAPL", "MSFT"] });

		expect(Array.isArray(result)).toBe(true);
		expect(result).toHaveLength(2);

		const aapl = result.find((r) => r.symbol === "AAPL");
		expect(aapl).toBeDefined();
		expect(aapl).toHaveProperty("ask", 278.02);
		expect(aapl).toHaveProperty("bid", 277.97);
		expect(aapl).toHaveProperty("mid", 277.995);
		expect(aapl).toHaveProperty("volume", 4964676);

		const msft = result.find((r) => r.symbol === "MSFT");
		expect(msft).toBeDefined();
		expect(msft).toHaveProperty("ask", 479.45);
		expect(msft).toHaveProperty("bid", 479.37);
	});

	it("quotes returns correct human-readable data structure from mock", async () => {
		const client = new MarketDataClient({ token: "test" });

		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/quotes/")) {
				return createMockResponse({ json: mockHumanData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		const result = await client.stocks.quotes("AAPL", {
			useHumanReadable: true,
		});

		expect(Array.isArray(result)).toBe(true);
		expect(result).toHaveLength(1);

		const aapl = result[0];
		expect(aapl).toHaveProperty("Symbol", "AAPL");
		expect(aapl).toHaveProperty("Ask", 278.55);
		expect(aapl).toHaveProperty("Bid", 278.54);
		expect(aapl).toHaveProperty("Change_Price", 0.51);
		expect(aapl).toHaveProperty("Change_Percent", 0.0018);
	});

	it("quotes handles symbol as string or array via overload", async () => {
		const client = new MarketDataClient({ token: "test" });

		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/quotes/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		const result1 = await client.stocks.quotes("AAPL");
		expect(result1).toBeDefined();

		const result2 = await client.stocks.quotes(["AAPL", "MSFT"]);
		expect(result2).toHaveLength(2);

		const result3 = await client.stocks.quotes({
			symbols: "AAPL",
			"52week": true,
			extended: true,
		});
		expect(result3).toBeDefined();

		const url = new URL(
			fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0],
		);
		expect(url.searchParams.get("52week")).toBe("true");
		expect(url.searchParams.get("extended")).toBe("true");
	});

	it.each([
		["one symbol", "AAPL", "AAPL"],
		["several symbols", ["AAPL", "MSFT"], "AAPL,MSFT"],
	])("quotes sends %s to /v1/stocks/quotes/", async (_, symbols, sent) => {
		const client = new MarketDataClient({ token: "test" });

		fetchMock.mockImplementation(async () =>
			createMockResponse({ json: mockData }),
		);

		await client.stocks.quotes(symbols);

		const urls = fetchMock.mock.calls
			.map((call) => new URL(call[0]))
			.filter((url) => url.pathname.startsWith("/v1/stocks/"));
		expect(urls).toHaveLength(1);
		expect(urls[0].pathname).toBe("/v1/stocks/quotes/");
		expect(urls[0].searchParams.get("symbols")).toBe(sent);
	});

	it("quotes checks the status of /v1/stocks/quotes/ before a retry", async () => {
		const client = new MarketDataClient({ token: "test" });
		const getApiStatus = vi
			.spyOn(globalApiStatus, "getApiStatus")
			.mockResolvedValue(APIStatusResult.OFFLINE);

		fetchMock.mockImplementation(async () =>
			createMockResponse({ ok: false, status: 502, text: "Error" }),
		);

		try {
			await expect(client.stocks.quotes("AAPL")).rejects.toBeInstanceOf(
				ServerError,
			);
			expect(getApiStatus.mock.calls.map((call) => call[1])).toContain(
				"/v1/stocks/quotes/",
			);
		} finally {
			getApiStatus.mockRestore();
		}
	});
});
