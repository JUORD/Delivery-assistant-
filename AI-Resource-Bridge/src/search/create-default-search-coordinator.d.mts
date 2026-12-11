import type { SearchCoordinator } from "./contracts";
import type { WikimediaImageInspector } from "./providers/wikimedia-image-inspector.mjs";

export interface DefaultSearchCoordinatorOptions {
  nativeHttpClient: {
    executeOnce(request: unknown): Promise<unknown>;
    cancel(requestId: string): void;
  };
  nativeDnsResolver(hostname: string): Promise<readonly string[]>;
}

export function createDefaultSearchCoordinator(
  options: DefaultSearchCoordinatorOptions
): SearchCoordinator;

export function createDefaultWikimediaImageInspector(
  options: DefaultSearchCoordinatorOptions
): WikimediaImageInspector;
