import { describe, expect, it, vi } from "vitest";
import { MarketDataClient } from "@/client";
import { ForbiddenError } from "@/error";
import type { Logger, LogLevel } from "@/logger";
import { fetchMock } from "./setup";
import { createMockResponse } from "./test-utils";

const AUTHORIZED_IP = "203.0.113.7";
const BLOCKED_IP = "198.51.100.24";
const ERRMSG =
	"Access denied. Only one device is permitted. Please wait 5 minutes before trying again.";
const BLOCK_BODY = JSON.stringify({
	s: "error",
	errmsg: ERRMSG,
	authorizedIP: AUTHORIZED_IP,
	blockedIP: BLOCKED_IP,
});

/**
 * Makes every fetch answer with a 403.
 *
 * @param headers - The response headers.
 * @param text - The response body.
 */
function mockForbidden(
	headers: Record<string, string>,
	text: string = BLOCK_BODY,
): void {
	fetchMock.mockImplementation(async () =>
		createMockResponse({ ok: false, status: 403, text, headers }),
	);
}

/**
 * Builds a logger that keeps every line at every level.
 *
 * @returns The logger and the lines written to it.
 */
function recordingLogger(): { logger: Logger; lines: string[] } {
	const lines: string[] = [];
	const write = (message: string) => {
		lines.push(message);
	};
	const logger: Logger = {
		debug: write,
		info: write,
		warn: write,
		error: write,
		setLogLevel: vi.fn<(level: LogLevel) => void>(),
	};
	return { logger, lines };
}

/**
 * Runs a request that must fail with `ForbiddenError`.
 *
 * @param request - The pending request.
 * @returns The error it rejected with.
 */
async function forbidden(request: Promise<unknown>): Promise<ForbiddenError> {
	const error = await request.then(
		() => undefined,
		(e: unknown) => e,
	);
	expect(error).toBeInstanceOf(ForbiddenError);
	return error as ForbiddenError;
}

describe("ForbiddenError.authorizedIp", () => {
	it("carries X-API-Authorized-IP from a 403", async () => {
		mockForbidden({ "X-API-Authorized-IP": AUTHORIZED_IP });
		const client = new MarketDataClient({
			token: "test-token",
			skipStartupValidation: true,
		});

		const error = await forbidden(client.stocks.prices("AAPL"));

		expect(error.authorizedIp).toBe(AUTHORIZED_IP);
		expect(error.status_code).toBe(403);
	});

	it("carries an IPv6 address as sent", async () => {
		mockForbidden({ "X-API-Authorized-IP": "2001:db8::7" });
		const client = new MarketDataClient({
			token: "test-token",
			skipStartupValidation: true,
		});

		const error = await forbidden(client.stocks.prices("AAPL"));

		expect(error.authorizedIp).toBe("2001:db8::7");
	});

	it("carries it on a CSV request, and the logs do not", async () => {
		mockForbidden(
			{ "X-API-Authorized-IP": AUTHORIZED_IP },
			`s,errmsg,authorizedIP,blockedIP\r\nerror,${ERRMSG},${AUTHORIZED_IP},${BLOCKED_IP}\r\n`,
		);
		const { logger, lines } = recordingLogger();
		const client = new MarketDataClient({
			token: "test-token",
			debug: true,
			logger,
			skipStartupValidation: true,
		});

		const error = await forbidden(
			client.stocks.prices("AAPL", { format: "csv" }),
		);

		expect(error.authorizedIp).toBe(AUTHORIZED_IP);
		expect(lines.join("\n")).not.toContain(AUTHORIZED_IP);
		expect(lines.join("\n")).not.toContain(BLOCKED_IP);
	});

	it("carries it on a call that fans out", async () => {
		mockForbidden({ "X-API-Authorized-IP": AUTHORIZED_IP });
		const client = new MarketDataClient({
			token: "test-token",
			skipStartupValidation: true,
		});

		const error = await forbidden(
			client.options.quotes(["AAPL250117C00150000", "AAPL250117P00150000"]),
		);

		expect(error.authorizedIp).toBe(AUTHORIZED_IP);
	});

	it.each([
		["no IP header", {}],
		["a blank header", { "X-API-Authorized-IP": " " }],
		["only the removed header", { "X-API-BLOCKED-IP": AUTHORIZED_IP }],
		["only the detected IP header", { "X-API-Detected-IP": BLOCKED_IP }],
	])("is undefined with %s", async (_, headers) => {
		mockForbidden(headers as Record<string, string>);
		const client = new MarketDataClient({
			token: "test-token",
			skipStartupValidation: true,
		});

		const error = await forbidden(client.stocks.prices("AAPL"));

		expect(error.authorizedIp).toBeUndefined();
	});

	it("is undefined on an error built without it", () => {
		expect(new ForbiddenError("denied").authorizedIp).toBeUndefined();
	});

	it("stays out of the JSON message, the support info and the logs", async () => {
		mockForbidden({ "X-API-Authorized-IP": AUTHORIZED_IP });
		const { logger, lines } = recordingLogger();
		const client = new MarketDataClient({
			token: "test-token",
			debug: true,
			logger,
		});
		await client.ready;

		const error = await forbidden(
			client.stocks.prices("AAPL", { skipRateLimitCheck: true }),
		);

		expect(error.authorizedIp).toBe(AUTHORIZED_IP);
		expect(error.message).toBe(`Request failed (403): ${ERRMSG}`);
		expect(error.support_info).not.toContain(AUTHORIZED_IP);
		expect(lines.join("\n")).toContain("Startup /user/ validation failed");
		expect(lines.join("\n")).not.toContain(AUTHORIZED_IP);
		expect(lines.join("\n")).not.toContain(BLOCKED_IP);
	});
});
