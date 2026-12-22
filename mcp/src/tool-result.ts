/**
 * Helpers that turn a tool's payload (or a KhojApiError) into an MCP CallToolResult.
 * Centralising this keeps every tool handler to a few lines and guarantees that errors
 * come back as `isError` text content — never a thrown stack (DESIGN.md §6.2).
 */
import { KhojApiError } from "./errors.js";
import { toText } from "./shape.js";

export interface ToolResult {
  /** Index signature mirrors the SDK's CallToolResult so handlers are assignable. */
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** A successful tool result: pretty JSON in text, plus structuredContent for hosts that use it. */
export function ok(payload: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: "text", text: toText(payload) }],
    structuredContent: payload,
  };
}

/** An error tool result (visible to the model so it can recover / inform the user). */
export function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** Render a KhojApiError (or any error) into a user-facing error result. */
export function failFrom(e: unknown): ToolResult {
  if (e instanceof KhojApiError) {
    let msg = e.message;
    if (e.kind === "not_found" && e.candidates?.length) {
      const list = e.candidates.map((c) => `${c.name} (city: ${c.city})`).join("; ");
      msg += ` Did you mean: ${list}? Pass the matching \`city\`.`;
    }
    return fail(msg);
  }
  const detail = e instanceof Error ? e.message : String(e);
  return fail(`Unexpected error: ${detail}`);
}

/**
 * Wrap a tool handler so any thrown KhojApiError becomes an error result. The handler itself
 * only has to return a payload object.
 */
export function handler<A>(
  fn: (args: A) => Promise<Record<string, unknown>>,
): (args: A) => Promise<ToolResult> {
  return async (args: A) => {
    try {
      return ok(await fn(args));
    } catch (e) {
      return failFrom(e);
    }
  };
}
