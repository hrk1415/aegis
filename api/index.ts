import type { IncomingMessage, ServerResponse } from "node:http";
import { createPrimusApiHandler } from "../server/api";

const apiHandler = createPrimusApiHandler();

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await apiHandler(req, res);
}
