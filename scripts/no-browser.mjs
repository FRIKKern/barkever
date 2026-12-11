import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const NO_BROWSER_MARKER = join(homedir(), '.config', 'fleet', 'no-browser');
export const NO_BROWSER_MESSAGE =
  'Nettleseren startes ikke her: maskinen er merket med ~/.config/fleet/no-browser (eierens arbeidsmaskin). ' +
  "Kjør skjermbilde-, nettleser-, Playwright-, simulator- og vindutester på Mac mini: zsh ~/rex-tailscale-setup/scripts/mac-run.sh mac-mini '<kommando>'. " +
  'Air er reserve.';

export function assertBrowserAllowed(markerPath = NO_BROWSER_MARKER) {
  if (existsSync(markerPath)) {
    const err = new Error(NO_BROWSER_MESSAGE);
    err.code = 'FLEET_NO_BROWSER';
    throw err;
  }
}
