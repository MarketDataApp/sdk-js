import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketDataClient } from "@/client";
import type { Logger } from "@/logger";
import type { MarketDataConfig } from "@/types";

const WARNING = "Base URL does not use https";

afterEach(() => {
	vi.unstubAllEnvs();
});

/**
 * Builds a client and keeps the base URL warnings it logs.
 *
 * @param config - The client configuration.
 * @returns The lines logged at warn level about the base URL.
 */
function baseUrlWarnings(config: MarketDataConfig): string[] {
	const warnings: string[] = [];
	const logger: Logger = {
		debug: () => {},
		info: () => {},
		warn: (message) => {
			if (message.includes(WARNING)) warnings.push(message);
		},
		error: () => {},
		setLogLevel: () => {},
	};
	new MarketDataClient({ ...config, logger, skipStartupValidation: true });
	return warnings;
}

describe("base URL without https", () => {
	it.each([
		"http://api.example.com",
		"HTTP://api.example.com",
		"http://localhost.example.com",
		"http://127.0.0.1.example.com",
		"http://localhost@api.example.com",
		"http://127.0.0.2",
		"ftp://api.example.com",
		"api.example.com",
	])("warns once for %s", (baseUrl) => {
		expect(baseUrlWarnings({ token: "test-token", baseUrl })).toHaveLength(1);
	});

	it.each([
		"https://api.example.com",
		"HTTPS://api.example.com",
		"http://localhost:3000",
		"http://LOCALHOST:3000",
		"http://127.0.0.1:8080",
		"http://[::1]:8080",
	])("does not warn for %s", (baseUrl) => {
		expect(baseUrlWarnings({ token: "test-token", baseUrl })).toEqual([]);
	});

	it("does not warn for the default base URL", () => {
		expect(baseUrlWarnings({ token: "test-token" })).toEqual([]);
	});

	it("warns in demo mode too", () => {
		vi.stubEnv("MARKETDATA_TOKEN", undefined);
		expect(baseUrlWarnings({ baseUrl: "http://api.example.com" })).toHaveLength(
			1,
		);
	});

	it("warns for MARKETDATA_BASE_URL", () => {
		vi.stubEnv("MARKETDATA_BASE_URL", "http://api.example.com");
		expect(baseUrlWarnings({ token: "test-token" })).toHaveLength(1);
	});

	it("puts no part of the URL or the token in the warning", () => {
		const [warning] = baseUrlWarnings({
			token: "test-token-1234",
			baseUrl: "http://someuser:somepass@api.example.com/?key=somekey",
		});

		expect(warning).toBeDefined();
		for (const part of [
			"someuser",
			"somepass",
			"example.com",
			"somekey",
			"1234",
		]) {
			expect(warning).not.toContain(part);
		}
	});

	it("still sends the request", async () => {
		const client = new MarketDataClient({
			baseUrl: "http://api.example.com",
			skipStartupValidation: true,
		});

		expect(client.baseUrl).toBe("http://api.example.com");
		await expect(client.stocks.prices("AAPL")).resolves.toEqual([]);
	});
});
