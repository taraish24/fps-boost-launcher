import path from 'node:path';
import os from 'node:os';

// EML Lib turns this into a hidden folder in the user's home (Linux/macOS) or
// AppData (Windows). It is also the name of the game root folder.
export const ROOT_NAME = 'fps-boost-launcher';

function getAppDataFolder() {
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  return os.homedir();
}

// Mirrors EMLLib.utils.getRootFolder so the launcher and the mod manager
// work with the same folder.
export function getInstanceDir(rootName = ROOT_NAME) {
  const id = rootName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const folder = process.platform === 'darwin' ? id : `.${id}`;
  return path.join(getAppDataFolder(), folder);
}
