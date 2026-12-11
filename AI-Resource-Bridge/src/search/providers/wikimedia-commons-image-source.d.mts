import type { ResourceSourceAdapter } from "../source-adapter.mjs";

export interface WikimediaImageSearchTransport {
  request(url: string, options: {
    method: "GET";
    headers: { accept: "application/json" };
    maxBytes: number;
    timeoutMs: number;
    maxRedirects: number;
    signal?: AbortSignal;
  }): Promise<{ status: number; body: Uint8Array }>;
}

export function createWikimediaCommonsImageSource(options: {
  transport: WikimediaImageSearchTransport;
}): ResourceSourceAdapter;
