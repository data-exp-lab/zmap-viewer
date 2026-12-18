/**
 * The subset of `fetch` that loaders need, so callers can serve files from anywhere (a dropped
 * folder, a test, a cache) without a server.
 */
export type Fetch = (url: string, init?: FetchInit) => Promise<Response>;

/** What callers may pass: loaders send headers only; catalogs and stores also send a method and a body. */
export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit;
  signal?: AbortSignal;
}
