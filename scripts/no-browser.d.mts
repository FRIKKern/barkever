export declare const NO_BROWSER_MARKERS: readonly string[];
export declare const NO_BROWSER_MARKER: string;
export declare function noBrowserMessage(marker: string): string;
export declare const NO_BROWSER_MESSAGE: string;
export declare function assertBrowserAllowed(markerPath?: string | readonly string[]): void;
export interface NoBrowserError extends Error {
  code: 'FLEET_NO_BROWSER';
  marker: string;
}
