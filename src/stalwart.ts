import type { Config } from "./config";

/** Basic auth for the Stalwart account; CalDAV and JMAP share it. */
export function stalwartAuthHeader(config: Config): string {
  const { username, password } = config.stalwart;
  return "Basic " + Buffer.from(`${username}:${password}`).toString("base64");
}
