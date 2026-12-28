import http from "node:http";
import https from "node:https";
import { gunzipSync } from "node:zlib";

/** The server answered, and the answer is not a success. */
export class HttpError extends Error {
  override name = "HTTPError";
  readonly status: number;
  readonly body: Buffer;
  constructor(status: number, reason: string, body: Buffer = Buffer.alloc(0)) {
    super(`HTTP Error ${status}: ${reason}`);
    this.status = status;
    this.body = body;
  }
}

/** No answer: DNS, a refused or reset connection, a timeout. */
export class NetworkError extends Error {
  override name = "NetworkError";
}

export type Request = { method?: string; headers?: Record<string, string>; body?: string; timeoutSeconds?: number };
export type Response = { status: number; body: Buffer };

type RawResponse = { status: number; reason: string; location: string | undefined; body: Buffer };

function once(url: URL, request: Request): Promise<RawResponse> {
  const { method = "GET", headers = {}, body, timeoutSeconds = 30 } = request;
  return new Promise((resolve, reject) => {
    const fail = (error: Error) => reject(new NetworkError(error.message || error.name, { cause: error }));
    const length: Record<string, string> = body === undefined ? {} : { "content-length": String(Buffer.byteLength(body)) };
    const req = (url.protocol === "http:" ? http : https).request(
      url,
      // `agent: false` closes the connection after each call: no pool, no session kept.
      { method, headers: { ...headers, ...length }, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("error", fail);
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          try {
            resolve({
              status: res.statusCode ?? 0,
              reason: res.statusMessage ?? "",
              location: res.headers.location,
              body: res.headers["content-encoding"] === "gzip" && raw.length ? gunzipSync(raw) : raw,
            });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.setTimeout(timeoutSeconds * 1000, () => req.destroy(new Error("timed out")));
    req.on("error", fail);
    req.end(body);
  });
}

/**
 * One HTTP request that sends only the headers it is given. `fetch` adds its own
 * (`sec-fetch-mode` among them), which a page in a browser would not send this way.
 */
export async function send(target: string, request: Request = {}): Promise<Response> {
  let url = new URL(target);
  let current = request;
  for (let redirects = 0; ; redirects++) {
    const res = await once(url, current);
    if (res.status >= 200 && res.status < 300) return { status: res.status, body: res.body };
    const method = current.method ?? "GET";
    const isFollowed = [301, 302, 303].includes(res.status) || ([307, 308].includes(res.status) && method === "GET");
    if (!isFollowed || !res.location || redirects >= 10) throw new HttpError(res.status, res.reason, res.body);
    const next = new URL(res.location, url);
    const dropped = new Set(["content-type"]);
    // The session cookie never follows a redirect to another host, or from https to http.
    if (next.origin !== url.origin) dropped.add("cookie").add("csrf-token");
    const headers = Object.fromEntries(
      Object.entries(current.headers ?? {}).filter(([name]) => !dropped.has(name.toLowerCase())),
    );
    current = { method: "GET", headers, ...(current.timeoutSeconds === undefined ? {} : { timeoutSeconds: current.timeoutSeconds }) };
    url = next;
  }
}
