import { ResultAsync } from "neverthrow";
import { type MarketDataClientError, ParseError } from "@/error";

const UTF8_BOM = [0xef, 0xbb, 0xbf];

/** The bodies the API sends, on a 200, for a CSV request with no data. */
const NO_DATA_PLACEHOLDERS = new Set(['0\n""', '""']);

/** A body over this size is data: placeholders and error tables are a few hundred bytes. */
export const CSV_CHECK_MAX_BYTES = 64 * 1024;

/** The status and message of the table the API sends in place of CSV data. */
export interface CsvStatusTable {
	s: "error" | "no_data";
	errmsg: string;
}

/**
 * Removes a leading UTF-8 byte order mark from a Blob.
 *
 * @param blob - The response body.
 * @returns The body without the mark, or `blob` itself when it has none.
 */
export async function withoutByteOrderMark(blob: Blob): Promise<Blob> {
	const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
	const hasMark =
		head.length === 3 && head.every((byte, i) => byte === UTF8_BOM[i]);
	return hasMark ? blob.slice(3, blob.size, blob.type) : blob;
}

/**
 * Tells whether a CSV body is the API's answer for no data.
 *
 * @param text - The body, without a byte order mark.
 * @returns True for an empty body or the placeholder `0` / `""`, with
 *   headers on or off and with CRLF or LF line ends.
 */
export function isCsvNoData(text: string): boolean {
	const body = text.replace(/\r\n/g, "\n").replace(/\n+$/, "");
	return body === "" || NO_DATA_PLACEHOLDERS.has(body);
}

/**
 * Splits one CSV row into its fields.
 *
 * @param row - The row, without its line end.
 * @returns The fields, with quotes removed and doubled quotes unescaped.
 */
function parseCsvRow(row: string): string[] {
	const fields: string[] = [];
	let field = "";
	let quoted = false;
	for (let i = 0; i < row.length; i++) {
		const char = row[i];
		if (quoted) {
			if (char === '"' && row[i + 1] === '"') {
				field += '"';
				i++;
			} else if (char === '"') {
				quoted = false;
			} else {
				field += char;
			}
		} else if (char === '"') {
			quoted = true;
		} else if (char === ",") {
			fields.push(field);
			field = "";
		} else {
			field += char;
		}
	}
	fields.push(field);
	return fields;
}

/**
 * Parses the table the API sends on a CSV request in place of a JSON error
 * or no-data object: `s,errmsg` then one row, or the row alone.
 *
 * @param text - The body, without a byte order mark.
 * @param allowHeaderless - Whether a single row without the `s,errmsg`
 *   header row is accepted.
 * @returns The status and message, or `null` for any other body.
 */
export function parseCsvStatusTable(
	text: string,
	allowHeaderless: boolean,
): CsvStatusTable | null {
	const lines = text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
	const isHeaderRow = (line: string) =>
		parseCsvRow(line).join(",") === "s,errmsg";
	let row: string;
	if (lines.length === 2 && isHeaderRow(lines[0])) {
		row = lines[1];
	} else if (allowHeaderless && lines.length === 1) {
		row = lines[0];
	} else {
		return null;
	}
	const fields = parseCsvRow(row);
	if (fields.length !== 2) return null;
	const [s, errmsg] = fields;
	if (s !== "error" && s !== "no_data") return null;
	return { s, errmsg };
}

/**
 * Joins the CSV parts of a fan-out into one body.
 *
 * @param parts - The part bodies in request order, without byte order marks;
 *   a part with no data is an empty string.
 * @param hasHeader - Whether each part starts with the header row.
 * @returns The header row once, then the data rows of each part; an empty
 *   string when no part has data.
 */
export function mergeCsvParts(parts: string[], hasHeader: boolean): string {
	const bodies = parts.filter((part) => part.length > 0);
	if (bodies.length <= 1) return bodies[0] ?? "";
	const eol = bodies[0].includes("\r\n") ? "\r\n" : "\n";
	const withEol = (body: string) => (body.endsWith("\n") ? body : body + eol);
	const merged = [withEol(bodies[0])];
	for (const body of bodies.slice(1)) {
		const lineEnd = body.indexOf("\n");
		const rows = !hasHeader
			? body
			: lineEnd === -1
				? ""
				: body.slice(lineEnd + 1);
		if (rows.length > 0) merged.push(withEol(rows));
	}
	return merged.join("");
}

/**
 * Joins the CSV Blobs of a fan-out into one Blob.
 *
 * @param parts - The part Blobs in request order; a part with no data is an
 *   empty Blob.
 * @param hasHeader - Whether each part starts with the header row.
 * @returns A `ResultAsync` of the merged Blob, which is empty when no part has
 *   data. It fails with `ParseError` when a part cannot be read.
 */
export function mergeCsvBlobs(
	parts: Blob[],
	hasHeader: boolean,
): ResultAsync<Blob, MarketDataClientError> {
	const withData = parts.filter((part) => part.size > 0);
	if (withData.length <= 1) {
		return ResultAsync.fromSafePromise(
			Promise.resolve(withData[0] ?? new Blob([], { type: "text/csv" })),
		);
	}
	return ResultAsync.fromPromise(
		Promise.all(withData.map((part) => part.text())).then(
			(texts) =>
				new Blob([mergeCsvParts(texts, hasHeader)], { type: "text/csv" }),
		),
		(e) =>
			new ParseError(
				`Failed to read CSV part: ${e instanceof Error ? e.message : String(e)}`,
			),
	);
}
