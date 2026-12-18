/**
 * The subset of `fetch` that loaders need, so callers can serve files from anywhere (a dropped
 * folder, a test, a cache) without a server.
 */
export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;
