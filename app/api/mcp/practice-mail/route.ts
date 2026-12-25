import { practiceMailAllowed } from "@/lib/server/mail/practice/allowed";
import { handlePracticeMcp } from "@/lib/server/mail/practice/server";
import { ownOrigin } from "@/lib/server/mail/token";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

/**
 * The practice mailbox: a mail server that speaks MCP, for trying out email with no real mailbox connected.
 * Only POST exists. Every other method is answered with 405 by Next itself, which is what MCP asks of a server without a stream.
 */
export async function POST(request: Request) {
  if (!practiceMailAllowed()) return new Response(null, { status: 404 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 65536) return new Response(null, { status: 413 });
  const res = handlePracticeMcp(
    {
      authorization: request.headers.get("authorization"),
      origin: request.headers.get("origin"),
      protocolVersion: request.headers.get("mcp-protocol-version"),
      mcpMethod: request.headers.get("mcp-method"),
      mcpName: request.headers.get("mcp-name"),
      bodyText: (await request.text()).slice(0, 65536),
    },
    new Date(),
    ownOrigin(),
  );
  return new Response(res.body, { status: res.status, headers: { "cache-control": "no-store", ...res.headers } });
}
