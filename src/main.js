import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Launcher, MicrosoftAuth, CrackAuth } from 'eml-lib';
import { ROOT_NAME, getInstanceDir } from './lib/paths.js';
import { MOD_CATALOG, planMods, syncMods } from './lib/mods.js';
import { listFabricVersions, getLatestFabricLoader } from './lib/minecraft.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOD_IDS = MOD_CATALOG.map((mod) => mod.id);
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

// EML Lib cleans unknown files from the instance before each launch.
// Keep our mods folder (and everything that belongs to the player) out of it.
const CLEAN_IGNORED = [
  'crash-reports/',
  'logs/',
  'resourcepacks/',
  'resources/',
  'saves/',
  'screenshots/',
  'shaderpacks/',
  'config/',
  'mods/',
  'options.txt',
  'optionsof.txt'
];

let mainWindow = null;
let state = null;
let launching = false;

function defaultState() {
  return {
    account: null,
    settings: {
      version: null,
      memoryMin: 512,
      memoryMax: 4096,
      fullscreen: false,
      width: 1280,
      height: 720,
      enabledMods: [...MOD_IDS]
    }
  };
}

function stateFile() {
  return path.join(app.getPath('userData'), 'launcher-state.json');
}

async function loadState() {
  const base = defaultState();
  try {
    const data = JSON.parse(await fs.readFile(stateFile(), 'utf8'));
    state = {
      account: data.account ?? null,
      settings: { ...base.settings, ...(data.settings ?? {}) }
    };
  } catch {
    state = base;
  }
  state.settings.enabledMods = normalizeModIds(state.settings.enabledMods);
}

async function saveState() {
  await fs.mkdir(path.dirname(stateFile()), { recursive: true });
  await fs.writeFile(stateFile(), JSON.stringify(state, null, 2), 'utf8');
}

function normalizeModIds(ids) {
  if (!Array.isArray(ids)) return [...MOD_IDS];
  return ids.filter((id) => MOD_IDS.includes(id));
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function sanitizeSettings(input = {}) {
  const current = state.settings;
  const totalMemGB = os.totalmem() / 1073741824;
  const maxMemLimit = Math.max(2048, Math.min(65536, Math.floor(totalMemGB * 1024)));
  const memoryMax = clampInt(input.memoryMax, 1024, maxMemLimit, current.memoryMax);
  const memoryMin = Math.min(clampInt(input.memoryMin, 256, 8192, current.memoryMin), memoryMax - 256);
  return {
    version:
      typeof input.version === 'string' && input.version.length > 0 && input.version.length < 32
        ? input.version
        : current.version,
    memoryMin: Math.max(256, memoryMin),
    memoryMax,
    fullscreen: Boolean(input.fullscreen),
    width: clampInt(input.width, 400, 7680, current.width),
    height: clampInt(input.height, 300, 4320, current.height),
    enabledMods: normalizeModIds(input.enabledMods ?? current.enabledMods)
  };
}

function accountSummary(account) {
  if (!account) return null;
  const type = account.meta?.type ?? 'crack';
  return {
    name: account.name,
    type,
    label: type === 'msa' ? 'Microsoft account' : 'Offline profile'
  };
}

function send(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('game:event', payload);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 720,
    minWidth: 860,
    minHeight: 620,
    backgroundColor: '#0f1419',
    title: 'FPS Boost Launcher',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpc() {
  ipcMain.handle('state:get', () => ({
    account: accountSummary(state.account),
    settings: state.settings,
    system: {
      totalMemMB: Math.floor(os.totalmem() / 1048576),
      platform: process.platform
    }
  }));

  ipcMain.handle('versions:list', async () => {
    try {
      return await listFabricVersions(20);
    } catch (err) {
      send({ type: 'log', line: `Could not load Minecraft versions: ${err.message}` });
      return [];
    }
  });

  ipcMain.handle('mods:plan', async (_event, payload = {}) => {
    const version = typeof payload.version === 'string' ? payload.version : '';
    if (!version) return [];
    const enabled = normalizeModIds(payload.enabledMods);
    const plan = await planMods(version, enabled);
    return plan.map((mod) => ({
      id: mod.id,
      name: mod.name,
      description: mod.description,
      enabled: mod.enabled,
      available: mod.available,
      version: mod.version ?? null,
      filename: mod.filename ?? null,
      size: mod.size ?? null,
      error: mod.error ?? null
    }));
  });

  ipcMain.handle('settings:save', async (_event, payload = {}) => {
    state.settings = sanitizeSettings(payload);
    await saveState();
    return state.settings;
  });

  ipcMain.handle('auth:offline', async (_event, username) => {
    const name = String(username ?? '').trim();
    if (!USERNAME_RE.test(name)) {
      throw new Error('Use 3 to 16 letters, numbers or underscores.');
    }
    const account = new CrackAuth().auth(name);
    state.account = account;
    await saveState();
    return accountSummary(account);
  });

  ipcMain.handle('auth:microsoft', async () => {
    const auth = new MicrosoftAuth(mainWindow);
    const account = await auth.auth();
    state.account = account;
    await saveState();
    return accountSummary(account);
  });

  ipcMain.handle('auth:logout', async () => {
    state.account = null;
    await saveState();
    return null;
  });

  ipcMain.handle('game:launch', async (_event, payload = {}) => {
    if (launching) throw new Error('A launch is already in progress.');
    if (!state.account) throw new Error('Sign in first.');
    launching = true;

    try {
      const settings = sanitizeSettings(payload);
      state.settings = settings;
      await saveState();

      let version = settings.version;
      if (!version) {
        send({ type: 'status', message: 'Finding the newest Minecraft version…' });
        const versions = await listFabricVersions(5);
        version = versions[0];
        if (!version) {
          throw new Error('Could not load Minecraft versions. Check your internet connection.');
        }
        settings.version = version;
      }

      send({ type: 'status', message: `Finding Fabric for Minecraft ${version}…` });
      const loaderVersion = await getLatestFabricLoader(version);
      if (!loaderVersion) {
        throw new Error(`Fabric does not support Minecraft ${version} yet. Pick another version.`);
      }

      let account = state.account;
      if (account.meta?.type === 'msa') {
        send({ type: 'status', message: 'Checking Microsoft login…' });
        const auth = new MicrosoftAuth(mainWindow);
        const valid = await auth.validate(account);
        if (!valid) {
          try {
            account = await auth.refresh(account);
          } catch {
            throw new Error('Your Microsoft session expired. Sign in again.');
          }
          state.account = account;
          await saveState();
        }
      }

      send({ type: 'status', message: 'Checking mods…' });
      const { warnings } = await syncMods(
        getInstanceDir(),
        version,
        settings.enabledMods,
        (ev) => send(ev)
      );
      for (const warning of warnings) {
        send({ type: 'log', line: `Warning: ${warning}` });
      }

      const launcher = new Launcher({
        root: ROOT_NAME,
        account,
        minecraft: {
          version,
          loader: { loader: 'fabric', version: loaderVersion }
        },
        memory: { min: settings.memoryMin, max: settings.memoryMax },
        window: {
          width: settings.width,
          height: settings.height,
          fullscreen: settings.fullscreen
        },
        storage: 'isolated',
        cleaning: { enabled: true, ignored: CLEAN_IGNORED },
        java: { install: 'auto' }
      });

      launcher.on('launch_compute_download', () =>
        send({ type: 'status', message: 'Checking game files…' })
      );
      launcher.on('launch_download', (data) =>
        send({ type: 'download_start', total: data?.total ?? { amount: 0, size: 0 } })
      );
      launcher.on('download_progress', (data) =>
        send({
          type: 'progress',
          downloaded: data?.downloaded ?? { amount: 0, size: 0 },
          total: data?.total ?? { amount: 0, size: 0 },
          speed: data?.speed ?? 0
        })
      );
      launcher.on('download_end', (data) =>
        send({
          type: 'progress',
          downloaded: data?.downloaded ?? { amount: 0, size: 0 },
          total: data?.downloaded ?? { amount: 0, size: 0 },
          speed: 0
        })
      );
      launcher.on('launch_install_loader', (data) =>
        send({
          type: 'status',
          message: `Installing Fabric ${data?.loader?.version ?? loaderVersion}…`
        })
      );
      launcher.on('launch_patch_loader', () =>
        send({ type: 'status', message: 'Applying loader patches…' })
      );
      launcher.on('launch_extract_natives', () =>
        send({ type: 'status', message: 'Extracting native libraries…' })
      );
      launcher.on('launch_copy_assets', () =>
        send({ type: 'status', message: 'Copying game assets…' })
      );
      launcher.on('launch_clean', () =>
        send({ type: 'status', message: 'Checking instance folder…' })
      );
      launcher.on('launch_check_java', () =>
        send({ type: 'status', message: 'Checking Java…' })
      );
      launcher.on('launch_launch', () => send({ type: 'launched' }));
      launcher.on('launch_data', (line) => send({ type: 'log', line }));
      launcher.on('launch_crash', (info) =>
        send({
          type: 'log',
          line: `Minecraft stopped with exit code ${info?.code}. Check ${info?.logsPath ?? 'the game logs'}.`
        })
      );
      launcher.on('launch_close', (code) => send({ type: 'closed', code }));

      send({ type: 'status', message: 'Preparing game files…' });
      await launcher.launch();
    } catch (err) {
      send({ type: 'error', message: err?.message ?? String(err) });
      throw err;
    } finally {
      launching = false;
      send({ type: 'idle' });
    }
  });
}

app.whenReady().then(async () => {
  await loadState();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
