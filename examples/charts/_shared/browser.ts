import { spawn } from "node:child_process";

const OPENERS: Partial<Record<NodeJS.Platform, string[]>> = {
	darwin: ["open"],
	// explorer.exe does not open a path that contains a comma.
	win32: ["rundll32.exe", "url.dll,FileProtocolHandler"],
	linux: ["xdg-open"],
};

/**
 * Opens a local file in the default browser, or prints its path when the
 * platform has no opener or the opener cannot start.
 *
 * @param path - Absolute path of the file to open.
 */
export function openInBrowser(path: string): void {
	const printPath = () => console.log(`Open manually: ${path}`);
	const opener = OPENERS[process.platform];
	if (!opener) {
		printPath();
		return;
	}
	const [command, ...args] = opener;
	const child = spawn(command, [...args, path], {
		detached: true,
		stdio: "ignore",
	});
	child.on("error", printPath);
	child.unref();
}
