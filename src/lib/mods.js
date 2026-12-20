import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const USER_AGENT = 'fps-boost-launcher/0.1.0 (local desktop launcher)';
const MANIFEST_NAME = '.fpsboost-managed.json';

export const MOD_CATALOG = [
  {
    id: 'sodium',
    slug: 'sodium',
    name: 'Sodium',
    description: 'Rewrites the rendering engine for much higher FPS and less stutter.'
  },
  {
    id: 'lithium',
    slug: 'lithium',
    name: 'Lithium',
    description: 'Optimizes game logic: mob AI, physics and block ticking.'
  },
  {
    id: 'ferrite-core',
    slug: 'ferrite-core',
    name: 'FerriteCore',
    description: 'Cuts memory use, which helps when RAM is tight.'
  },
  {
    id: 'immediatelyfast',
    slug: 'immediatelyfast',
    name: 'ImmediatelyFast',
    description: 'Speeds up drawing of entities, text, particles and menus.'
  },
  {
    id: 'entityculling',
    slug: 'entityculling',
    name: 'Entity Culling',
    description: 'Skips drawing mobs and blocks that you cannot see.'
  }
];

async function modrinthGet(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
  });
  if (!res.ok) {
    throw new Error(`Modrinth request failed: HTTP ${res.status}`);
  }
  return res.json();
}

// Returns the newest Fabric build of a mod for one Minecraft version, or null.
export async function resolveModVersion(slug, mcVersion) {
  const params = new URLSearchParams({
    loaders: JSON.stringify(['fabric']),
    game_versions: JSON.stringify([mcVersion])
  });
  const versions = await modrinthGet(
    `https://api.modrinth.com/v2/project/${slug}/version?${params.toString()}`
  );
  if (!Array.isArray(versions) || versions.length === 0) return null;
  const picked = versions.find((v) => v.version_type === 'release') ?? versions[0];
  const file = picked.files.find((f) => f.primary) ?? picked.files[0];
  if (!file) return null;
  return {
    version: picked.version_number,
    filename: file.filename,
    url: file.url,
    sha1: file.hashes.sha1,
    size: file.size
  };
}

// Checks every catalog mod for one Minecraft version.
export async function planMods(mcVersion, enabledIds = []) {
  return Promise.all(
    MOD_CATALOG.map(async (mod) => {
      const base = { ...mod, enabled: enabledIds.includes(mod.id) };
      try {
        const info = await resolveModVersion(mod.slug, mcVersion);
        if (!info) return { ...base, available: false };
        return { ...base, available: true, ...info };
      } catch (err) {
        return { ...base, available: false, error: err.message };
      }
    })
  );
}

async function readManifest(modsDir) {
  try {
    const raw = await fs.readFile(path.join(modsDir, MANIFEST_NAME), 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data.files === 'object' && data.files ? data : { files: {} };
  } catch {
    return { files: {} };
  }
}

async function sha1Matches(filePath, expected) {
  try {
    const data = await fs.readFile(filePath);
    return crypto.createHash('sha1').update(data).digest('hex') === expected;
  } catch {
    return false;
  }
}

async function downloadMod(mod, modsDir) {
  const res = await fetch(mod.url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} while downloading ${mod.filename}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const hash = crypto.createHash('sha1').update(buffer).digest('hex');
  if (mod.sha1 && hash !== mod.sha1) {
    throw new Error(`Hash check failed for ${mod.filename}`);
  }
  const target = path.join(modsDir, mod.filename);
  const tmp = `${target}.part`;
  await fs.writeFile(tmp, buffer);
  await fs.rename(tmp, target);
}

// Puts the enabled mods into <instanceDir>/mods and removes the jars that
// this launcher put there earlier. Files added by the user are not touched.
export async function syncMods(instanceDir, mcVersion, enabledIds, onEvent = () => {}) {
  const modsDir = path.join(instanceDir, 'mods');
  await fs.mkdir(modsDir, { recursive: true });
  const manifest = await readManifest(modsDir);
  const plan = await planMods(mcVersion, enabledIds);
  const warnings = [];
  const toDownload = [];

  for (const mod of plan) {
    const oldFile = manifest.files[mod.id];
    if (mod.enabled && mod.available) {
      if (oldFile && oldFile !== mod.filename) {
        await fs.rm(path.join(modsDir, oldFile), { force: true });
      }
      manifest.files[mod.id] = mod.filename;
      const target = path.join(modsDir, mod.filename);
      if (!(await sha1Matches(target, mod.sha1))) toDownload.push(mod);
    } else {
      if (oldFile) {
        await fs.rm(path.join(modsDir, oldFile), { force: true });
        delete manifest.files[mod.id];
      }
      if (mod.enabled && !mod.available) {
        warnings.push(`${mod.name} has no build for Minecraft ${mcVersion}. It was skipped.`);
      }
    }
  }

  let index = 0;
  for (const mod of toDownload) {
    index += 1;
    onEvent({
      type: 'mod_progress',
      message: `Installing mod ${index}/${toDownload.length}: ${mod.name} ${mod.version}`
    });
    await downloadMod(mod, modsDir);
  }

  await fs.writeFile(
    path.join(modsDir, MANIFEST_NAME),
    JSON.stringify(manifest, null, 2),
    'utf8'
  );

  return { warnings, installed: toDownload.map((m) => m.filename) };
}
