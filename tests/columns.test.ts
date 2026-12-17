import { describe, expect, expectTypeOf, it } from "vitest";
import { MarketDataClient } from "@/client";
import type { ColumnsRow, StockQuote } from "@/index";
import { fetchMock } from "./setup";
import { createMockResponse } from "./test-utils";

function replyWith(body: unknown) {
	fetchMock.mockImplementation(async () => createMockResponse({ json: body }));
}

describe("columns parameter in the default internal format", () => {
	const client = new MarketDataClient({ token: "test" });

	it("stocks.quotes returns only the requested columns (docs example)", async () => {
		replyWith({ ask: [350.92], bid: [350.78] });

		const rows = await client.stocks.quotes("AAPL", {
			columns: ["ask", "bid"],
		});

		expect(rows).toEqual([{ ask: 350.92, bid: 350.78 }]);
		expectTypeOf(rows).toEqualTypeOf<ColumnsRow<StockQuote>[]>();
		const url = new URL(
			fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0] as string,
		);
		expect(url.searchParams.get("columns")).toBe("ask,bid");
	});

	it("stocks.prices returns only the requested columns", async () => {
		replyWith({ change: [1.2, 3.4], mid: [100, 200] });

		const rows = await client.stocks.prices(["AAPL", "MSFT"], {
			columns: ["change", "mid"],
		});

		expect(rows).toEqual([
			{ change: 1.2, mid: 100 },
			{ change: 3.4, mid: 200 },
		]);
	});

	it("stocks.candles returns only the requested columns", async () => {
		replyWith({ c: [349.08, 354.07, 355.58] });

		const rows = await client.stocks.candles("AAPL", {
			resolution: "D",
			from: "2026-11-23",
			to: "2026-11-25",
			columns: ["c"],
		});

		expect(rows).toEqual([{ c: 349.08 }, { c: 354.07 }, { c: 355.58 }]);
	});

	it("stocks.earnings returns only the requested columns", async () => {
		replyWith({ reportDate: [1700000000, 1700000001] });

		const rows = await client.stocks.earnings("AAPL", {
			columns: ["reportDate"],
		});

		expect(rows).toEqual([
			{ reportDate: 1700000000 },
			{ reportDate: 1700000001 },
		]);
	});

	it("options.chain returns only the requested columns", async () => {
		replyWith({ strike: [100, 110], delta: [0.5, 0.4] });

		const rows = await client.options.chain("AAPL", {
			columns: ["strike", "delta"],
		});

		expect(rows).toEqual([
			{ strike: 100, delta: 0.5 },
			{ strike: 110, delta: 0.4 },
		]);
	});

	it("options.quotes returns only the requested columns", async () => {
		replyWith({ strike: [100, 110], delta: [0.5, 0.4] });

		const rows = await client.options.quotes("AAPL271217C00255000", {
			columns: ["strike", "delta"],
		});

		expect(rows).toEqual([
			{ strike: 100, delta: 0.5 },
			{ strike: 110, delta: 0.4 },
		]);
	});

	it("funds.candles returns only the requested columns", async () => {
		replyWith({ c: [349.08, 354.07] });

		const rows = await client.funds.candles("VFINX", {
			resolution: "D",
			from: "2026-11-23",
			to: "2026-11-25",
			columns: ["c"],
		});

		expect(rows).toEqual([{ c: 349.08 }, { c: 354.07 }]);
	});

	it("markets.status returns only the requested columns", async () => {
		replyWith({ status: ["closed"] });

		const rows = await client.markets.status({ columns: ["status"] });

		expect(rows).toEqual([{ status: "closed" }]);
	});
});
