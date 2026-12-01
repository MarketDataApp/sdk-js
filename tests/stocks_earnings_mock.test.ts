import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketDataClient } from "@/client";
import { fetchMock } from "./setup";
import { createMockResponse, loadMock } from "./test-utils";

const mockData = loadMock("stocks_earnings_response_200");
const mockHumanData = loadMock("stocks_earnings_human_response_200");

describe("StocksResource (Mock Earnings)", () => {
	it("earnings returns correct data structure from mock", async () => {
		const client = new MarketDataClient({ token: "test" });

		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/earnings/AAPL/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		const result = await client.stocks.earnings("AAPL");

		expect(Array.isArray(result)).toBe(true);
		expect(result).toHaveLength(2);

		const first = result[0];
		expect(first).toHaveProperty("symbol", "AAPL");
		expect(first).toHaveProperty("reportedEPS", null);
		expect(first).toHaveProperty("estimatedEPS", 2.67);
	});

	it("earnings returns correct human-readable data structure from mock", async () => {
		const client = new MarketDataClient({ token: "test" });

		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/earnings/AAPL/")) {
				return createMockResponse({ json: mockHumanData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});

		const result = await client.stocks.earnings("AAPL", {
			useHumanReadable: true,
		});

		expect(Array.isArray(result)).toBe(true);
		expect(result).toHaveLength(2);

		const first = result[0];
		expect(first).toHaveProperty("Symbol", "AAPL");
		expect(first).toHaveProperty("Reported_EPS", null);
		expect(first).toHaveProperty("Estimated_EPS", 2.67);
		expect(first).toHaveProperty("Surprise_EPS_Percent", null);
	});
});

describe("stocks.earnings countback anchor", () => {
	const client = new MarketDataClient({ token: "test" });

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		// 22:30 on 2026-12-01 in US/Eastern, already 2026-12-02 in UTC.
		vi.setSystemTime(new Date("2026-12-02T03:30:00Z"));
		fetchMock.mockImplementation(async (url: string) => {
			if (url.includes("stocks/earnings/AAPL/")) {
				return createMockResponse({ json: mockData });
			}
			return createMockResponse({ ok: false, status: 404, text: "Not Found" });
		});
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	function earningsUrl(): URL {
		const urls = fetchMock.mock.calls
			.map((c) => c[0]?.toString() ?? "")
			.filter((u) => u.includes("stocks/earnings/AAPL/"));
		expect(urls).toHaveLength(1);
		return new URL(urls[0]);
	}

	it("sends to as today's US/Eastern date for a bare countback", async () => {
		await client.stocks.earnings("AAPL", { countback: 4 });

		const url = earningsUrl();
		expect(url.searchParams.get("countback")).toBe("4");
		expect(url.searchParams.get("to")).toBe("2026-12-01");
		expect(url.searchParams.has("from")).toBe(false);
		expect(url.searchParams.has("date")).toBe(false);
	});

	it("anchors the object form too", async () => {
		await client.stocks.earnings({ symbol: "AAPL", countback: 4 });

		expect(earningsUrl().searchParams.get("to")).toBe("2026-12-01");
	});

	it.each([
		["to", "2025-06-30"],
		["from", "2025-01-01"],
		["date", "2025-07-31"],
	])("sends a caller's %s unchanged and adds no to", async (key, value) => {
		await client.stocks.earnings("AAPL", { countback: 4, [key]: value });

		const url = earningsUrl();
		expect(url.searchParams.get(key)).toBe(value);
		expect(url.searchParams.get("to")).toBe(key === "to" ? value : null);
	});

	it("sends no to without countback", async () => {
		await client.stocks.earnings("AAPL");

		expect(earningsUrl().searchParams.has("to")).toBe(false);
	});
});
