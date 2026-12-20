const USER_AGENT = 'fps-boost-launcher/0.1.0 (local desktop launcher)';

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

// Recent Minecraft release versions that Fabric supports, newest first.
export async function listFabricVersions(limit = 20) {
  const versions = await getJson('https://meta.fabricmc.net/v2/versions/game');
  if (!Array.isArray(versions)) return [];
  return versions
    .filter((v) => v && v.stable === true && typeof v.version === 'string')
    .slice(0, limit)
    .map((v) => v.version);
}

// Latest stable Fabric loader for a Minecraft version, or null if Fabric has none.
export async function getLatestFabricLoader(mcVersion) {
  const res = await fetch(
    `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`,
    { headers: { 'User-Agent': USER_AGENT } }
  );
  if (!res.ok) return null;
  const list = await res.json();
  if (!Array.isArray(list) || list.length === 0) return null;
  const stable = list.find((entry) => entry?.loader?.stable === true) ?? list[0];
  return stable?.loader?.version ?? null;
}
