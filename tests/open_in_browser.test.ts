import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openInBrowser } from "../examples/charts/_shared/browser";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

const FILE = "/charts/my chart.html";
const spawnMock = vi.mocked(spawn);
const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
const log = vi.spyOn(console, "log");
const realPlatform = process.platform;

beforeEach(() => {
	log.mockImplementation(() => {});
	spawnMock.mockReturnValue(child as unknown as ReturnType<typeof spawn>);
});

afterEach(() => {
	stubPlatform(realPlatform);
	vi.clearAllMocks();
	child.removeAllListeners();
});

/**
 * Makes `process.platform` report the given platform.
 *
 * @param platform - The platform to report.
 */
function stubPlatform(platform: string): void {
	Object.defineProperty(process, "platform", { value: platform });
}

describe("openInBrowser", () => {
	it.each([
		["win32", "rundll32.exe", ["url.dll,FileProtocolHandler", FILE]],
		["darwin", "open", [FILE]],
		["linux", "xdg-open", [FILE]],
	])(
		"on %s starts %s with the path as one argument",
		(platform, command, args) => {
			stubPlatform(platform);

			openInBrowser(FILE);

			expect(spawnMock).toHaveBeenCalledExactlyOnceWith(command, args, {
				detached: true,
				stdio: "ignore",
			});
			expect(child.unref).toHaveBeenCalledOnce();
			expect(log).not.toHaveBeenCalled();
		},
	);

	it("prints the path when the opener cannot start", () => {
		stubPlatform("linux");
		openInBrowser(FILE);

		child.emit("error", new Error("spawn xdg-open ENOENT"));

		expect(log).toHaveBeenCalledExactlyOnceWith(`Open manually: ${FILE}`);
	});

	it("prints the path on a platform with no opener", () => {
		stubPlatform("aix");

		openInBrowser(FILE);

		expect(spawnMock).not.toHaveBeenCalled();
		expect(log).toHaveBeenCalledExactlyOnceWith(`Open manually: ${FILE}`);
	});
});
