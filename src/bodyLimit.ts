import { type ErrorContext, ParseError } from "@/error";

/** The cap on one response body when `maxResponseBytes` is not set: 250 MB. */
export const DEFAULT_MAX_RESPONSE_BYTES = 250_000_000;

/** The readers of a response body. */
export type ResponseBody = Pick<Response, "blob" | "json" | "text">;

/**
 * Limits how many bytes of a response body are read.
 *
 * @param response - The HTTP response, with its body not read yet.
 * @param maxBytes - The largest body allowed, counted after decompression.
 * @param context - The request context of the error.
 * @returns The body. A read that passes the limit stops the download and
 *   rejects with `ParseError`.
 * @throws ParseError When `Content-Length` is already over the limit.
 */
export function limitBody(
	response: Response,
	maxBytes: number,
	context: ErrorContext,
): ResponseBody {
	const tooLarge = () =>
		new ParseError(
			`Response body is larger than ${maxBytes} bytes, the maxResponseBytes limit`,
			context,
		);
	const { body } = response;

	if (Number(response.headers.get("content-length")) > maxBytes) {
		body?.cancel?.().catch(() => {});
		throw tooLarge();
	}

	// A mocked or replaced fetch may have no web stream to count.
	if (typeof body?.pipeThrough !== "function") return response;

	let size = 0;
	const counter = new TransformStream<Uint8Array, Uint8Array>({
		transform(chunk, controller) {
			size += chunk.byteLength;
			if (size > maxBytes) controller.error(tooLarge());
			else controller.enqueue(chunk);
		},
	});
	return new Response(body.pipeThrough(counter), {
		headers: response.headers,
	});
}
