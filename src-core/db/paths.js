import { homedir } from 'node:os';
import { join } from 'node:path';

/** Default local database location on the user's Windows computer. */
export function defaultDbPath() {
  const base = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  return join(base, 'AlZaytouna', 'al-zaytouna.sqlite');
}
