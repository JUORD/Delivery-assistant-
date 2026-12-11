export interface WikimediaImageInspector {
  inspect(candidate: {
    id: string;
    sourceId: string;
    title: string;
    downloadUrl?: string;
    format?: string;
    fileSizeBytes?: number;
    metadata?: Record<string, string | number | boolean | null>;
  }, context?: { signal?: AbortSignal }): Promise<{
    binding: {
      candidateId: string;
      inspectedUrl: string;
      expectedExtension: "png" | "jpg";
      maxBytes: number;
    };
    metadata: { sourceId: string; displayName: string; license?: string };
    summary: { contentType: string; byteSize: number; format: string };
  }>;
}
export function createWikimediaImageInspector(options: {
  transport: {
    request(url: string, options: {
      method: "HEAD";
      headers: { accept: string };
      maxBytes: number;
      timeoutMs: number;
      maxRedirects: number;
      signal?: AbortSignal;
    }): Promise<{
      status: number;
      finalUrl: string;
      headers: Readonly<Record<string, string>>;
      body: Uint8Array;
    }>;
  };
}): WikimediaImageInspector;
