import type { IncomingMessage, ServerResponse } from "node:http";
import { createPrimusApiHandler } from "./api";

let apiHandler: ReturnType<typeof createPrimusApiHandler> | null = null;

function getHandler() {
  if (!apiHandler) {
    apiHandler = createPrimusApiHandler();
  }
  return apiHandler;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await getHandler()(req, res);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!res.headersSent) {
      const payload = JSON.stringify({ error: { code: "serverless_error", message } });
      res.writeHead(500, {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(Buffer.byteLength(payload, "utf8")),
        "cache-control": "no-store",
      });
      res.end(payload);
    }
  }
}
