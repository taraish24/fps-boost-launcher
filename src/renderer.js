const $ = (id) => document.getElementById(id);

const ui = {
  chip: $('account-chip'),
  signedOut: $('account-signed-out'),
  signedIn: $('account-signed-in'),
  offlineForm: $('offline-form'),
  offlineName: $('offline-name'),
  btnMicrosoft: $('btn-microsoft'),
  btnSignOut: $('btn-signout'),
  avatar: $('account-avatar'),
  accountName: $('account-name'),
  accountType: $('account-type'),
  versionSelect: $('version-select'),
  memorySlider: $('memory-slider'),
  memoryValue: $('memory-value'),
  widthInput: $('width-input'),
  heightInput: $('height-input'),
  fullscreenCheck: $('fullscreen-check'),
  modList: $('mod-list'),
  summary: $('summary'),
  btnPlay: $('btn-play'),
  progressWrap: $('progress-wrap'),
  progressBar: $('progress-bar'),
  progress: document.querySelector('.progress'),
  status: $('status'),
  statusIdle: $('status-idle'),
  log: $('log'),
  btnClearLog: $('btn-clear-log')
};

let account = null;
let settings = null;
let versions = [];
let plan = [];
let busy = false;
let planRequestId = 0;
let planTimer = null;

function formatError(err) {
  const msg = err?.message ?? String(err);
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

function logLine(text) {
  const line = String(text ?? '').trimEnd();
  if (!line) return;
  const time = new Date().toTimeString().slice(0, 8);
  ui.log.textContent += `[${time}] ${line}\n`;
  ui.log.scrollTop = ui.log.scrollHeight;
}

function setStatus(message, isError = false) {
  ui.status.textContent = message ?? '';
  ui.status.classList.toggle('error', isError);
}

function setBusy(value) {
  busy = value;
  ui.progressWrap.classList.toggle('hidden', !value);
  ui.statusIdle.classList.toggle('hidden', value);
  updatePlayState();
}

function updatePlayState() {
  ui.btnPlay.disabled = busy || !account || !settings?.version;
}

function renderAccount() {
  const signedIn = Boolean(account);
  ui.signedOut.classList.toggle('hidden', signedIn);
  ui.signedIn.classList.toggle('hidden', !signedIn);
  ui.chip.classList.toggle('hidden', !signedIn);
  if (signedIn) {
    ui.chip.textContent = account.name;
    ui.avatar.textContent = account.name.slice(0, 1).toUpperCase();
    ui.accountName.textContent = account.name;
    ui.accountType.textContent = account.label;
    ui.statusIdle.textContent = `Ready to launch as ${account.name}.`;
  } else {
    ui.statusIdle.textContent = 'Sign in to start.';
  }
  updatePlayState();
}

function renderSummary() {
  if (!settings) return;
  const enabledCount = settings.enabledMods.length;
  const gb = (settings.memoryMax / 1024).toFixed(2).replace(/\.00$/, '');
  const fullscreen = settings.fullscreen ? 'fullscreen' : `${settings.width}×${settings.height}`;
  ui.summary.innerHTML = `
    <div>Version: <strong>Minecraft ${escapeHtml(settings.version ?? 'latest')}</strong> with <strong>Fabric</strong></div>
    <div>Memory: <strong>${gb} GB</strong> · Window: <strong>${fullscreen}</strong></div>
    <div>Mods: <strong>${enabledCount} of 5</strong> enabled</div>
  `;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function renderVersions() {
  ui.versionSelect.innerHTML = '';
  for (const version of versions) {
    const option = document.createElement('option');
    option.value = version;
    option.textContent = version;
    ui.versionSelect.appendChild(option);
  }
  if (settings.version && versions.includes(settings.version)) {
    ui.versionSelect.value = settings.version;
  } else if (versions.length > 0) {
    settings.version = versions[0];
    ui.versionSelect.value = versions[0];
    persistSettings();
  }
}

function renderMods() {
  ui.modList.innerHTML = '';
  if (plan.length === 0) {
    const item = document.createElement('li');
    item.className = 'mod-desc';
    item.textContent = 'Loading mods for this version…';
    ui.modList.appendChild(item);
    return;
  }
  for (const mod of plan) {
    const li = document.createElement('li');
    li.className = `mod-item${mod.enabled ? '' : ' off'}`;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = mod.enabled;
    checkbox.addEventListener('change', () => toggleMod(mod.id, checkbox.checked));

    const body = document.createElement('div');
    body.className = 'grow';

    const title = document.createElement('div');
    title.className = 'mod-title';
    const name = document.createElement('span');
    name.textContent = mod.name;
    const badge = document.createElement('span');
    if (mod.available) {
      badge.className = 'mod-badge ok';
      badge.textContent = mod.version;
    } else {
      badge.className = 'mod-badge bad';
      badge.textContent = 'No build for this version';
    }
    title.append(name, badge);

    const desc = document.createElement('div');
    desc.className = 'mod-desc';
    desc.textContent = mod.description;

    body.append(title, desc);
    li.append(checkbox, body);
    ui.modList.appendChild(li);
  }
}

function persistSettings() {
  window.api.saveSettings(settings).catch(() => {});
}

async function refreshPlan() {
  if (!settings?.version) return;
  const requestId = ++planRequestId;
  try {
    const result = await window.api.planMods(settings.version, settings.enabledMods);
    if (requestId !== planRequestId) return;
    plan = result;
    renderMods();
  } catch (err) {
    if (requestId !== planRequestId) return;
    logLine(`Could not load mod list: ${formatError(err)}`);
  }
}

function toggleMod(id, enabled) {
  if (enabled) {
    if (!settings.enabledMods.includes(id)) settings.enabledMods.push(id);
  } else {
    settings.enabledMods = settings.enabledMods.filter((m) => m !== id);
  }
  const entry = plan.find((m) => m.id === id);
  if (entry) entry.enabled = enabled;
  persistSettings();
  renderSummary();
  renderMods();
  clearTimeout(planTimer);
  planTimer = setTimeout(refreshPlan, 200);
}

function applyMemoryMaxLimit(totalMemMB) {
  const limitGB = Math.max(1, Math.min(16, Math.floor(totalMemMB / 1024)));
  ui.memorySlider.max = String(limitGB);
}

function renderSettings() {
  const maxMB = Number(ui.memorySlider.max) * 1024;
  if (settings.memoryMax > maxMB) settings.memoryMax = maxMB;
  ui.memorySlider.value = String(Math.round((settings.memoryMax / 1024) * 2) / 2);
  ui.memoryValue.textContent = `${(settings.memoryMax / 1024).toFixed(2).replace(/\.00$/, '')} GB`;
  ui.widthInput.value = String(settings.width);
  ui.heightInput.value = String(settings.height);
  ui.fullscreenCheck.checked = Boolean(settings.fullscreen);
  renderSummary();
}

function readSettingsFromForm() {
  settings.memoryMax = Math.round(Number(ui.memorySlider.value) * 1024);
  settings.memoryMin = Math.min(512, settings.memoryMax - 256);
  settings.width = Number(ui.widthInput.value) || settings.width;
  settings.height = Number(ui.heightInput.value) || settings.height;
  settings.fullscreen = ui.fullscreenCheck.checked;
}

async function onMicrosoftSignIn() {
  ui.btnMicrosoft.disabled = true;
  ui.btnMicrosoft.textContent = 'Waiting for sign-in…';
  try {
    account = await window.api.signInMicrosoft();
    renderAccount();
    logLine(`Signed in as ${account.name}.`);
  } catch (err) {
    logLine(`Microsoft sign-in failed: ${formatError(err)}`);
  } finally {
    ui.btnMicrosoft.disabled = false;
    ui.btnMicrosoft.textContent = 'Sign in with Microsoft';
  }
}

function onOfflineSignIn(event) {
  event.preventDefault();
  const name = ui.offlineName.value.trim();
  window.api
    .signInOffline(name)
    .then((result) => {
      account = result;
      ui.offlineName.value = '';
      renderAccount();
      logLine(`Using offline profile ${account.name}.`);
    })
    .catch((err) => {
      logLine(`Offline sign-in failed: ${formatError(err)}`);
    });
}

function onSignOut() {
  window.api
    .signOut()
    .then(() => {
      account = null;
      renderAccount();
      logLine('Signed out.');
    })
    .catch((err) => logLine(`Sign out failed: ${formatError(err)}`));
}

async function onPlay() {
  if (!account || busy) return;
  readSettingsFromForm();
  renderSummary();
  await window.api.saveSettings(settings).catch(() => {});
  ui.log.textContent = '';
  setStatus('Starting…');
  ui.progressBar.style.width = '0%';
  ui.progress.classList.add('indeterminate');
  setBusy(true);
  try {
    await window.api.launch(settings);
  } catch (err) {
    setStatus(formatError(err), true);
    logLine(`Error: ${formatError(err)}`);
  }
}

function handleGameEvent(event) {
  if (!event || typeof event !== 'object') return;
  switch (event.type) {
    case 'status':
      setStatus(event.message);
      ui.progress.classList.add('indeterminate');
      break;
    case 'mod_progress':
      setStatus(event.message);
      ui.progress.classList.add('indeterminate');
      break;
    case 'download_start':
      ui.downloadTotal = event.total ?? { amount: 0, size: 0 };
      break;
    case 'progress': {
      const total = event.total?.amount || 0;
      const done = event.downloaded?.amount || 0;
      if (total > 0) {
        const pct = Math.min(100, Math.round((done / total) * 100));
        ui.progress.classList.remove('indeterminate');
        ui.progressBar.style.width = `${pct}%`;
        const speed = event.speed ? ` · ${formatSpeed(event.speed)}` : '';
        setStatus(`Downloading game files: ${done}/${total} (${pct}%)${speed}`);
      }
      break;
    }
    case 'launched':
      ui.progress.classList.remove('indeterminate');
      ui.progressBar.style.width = '100%';
      setStatus('Minecraft is running. This launcher waits until the game closes.');
      logLine('Minecraft started.');
      break;
    case 'closed':
      if (event.code === 0) {
        setStatus('Minecraft closed.');
      } else {
        setStatus(`Minecraft closed with exit code ${event.code}. See the log.`, true);
      }
      logLine(`Minecraft exited with code ${event.code}.`);
      break;
    case 'log':
      logLine(event.line);
      break;
    case 'error':
      setStatus(event.message, true);
      break;
    case 'idle':
      ui.progress.classList.remove('indeterminate');
      if (!ui.status.classList.contains('error')) {
        ui.progressWrap.classList.add('hidden');
      }
      break;
    default:
      break;
  }
}

function formatSpeed(bytesPerSecond) {
  if (!bytesPerSecond || bytesPerSecond <= 0) return '';
  const mb = bytesPerSecond / 1048576;
  if (mb >= 1) return `${mb.toFixed(1)} MB/s`;
  return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

function wireEvents() {
  ui.btnMicrosoft.addEventListener('click', onMicrosoftSignIn);
  ui.offlineForm.addEventListener('submit', onOfflineSignIn);
  ui.btnSignOut.addEventListener('click', onSignOut);
  ui.btnPlay.addEventListener('click', onPlay);
  ui.btnClearLog.addEventListener('click', () => {
    ui.log.textContent = '';
  });

  ui.versionSelect.addEventListener('change', () => {
    settings.version = ui.versionSelect.value;
    persistSettings();
    plan = [];
    renderSummary();
    renderMods();
    refreshPlan();
  });

  ui.memorySlider.addEventListener('input', () => {
    settings.memoryMax = Math.round(Number(ui.memorySlider.value) * 1024);
    ui.memoryValue.textContent = `${Number(ui.memorySlider.value).toFixed(2).replace(/\.00$/, '')} GB`;
    renderSummary();
  });
  ui.memorySlider.addEventListener('change', persistSettings);
  ui.widthInput.addEventListener('change', () => {
    readSettingsFromForm();
    persistSettings();
    renderSummary();
  });
  ui.heightInput.addEventListener('change', () => {
    readSettingsFromForm();
    persistSettings();
    renderSummary();
  });
  ui.fullscreenCheck.addEventListener('change', () => {
    readSettingsFromForm();
    persistSettings();
    renderSummary();
  });

  window.api.onGameEvent(handleGameEvent);
}

async function init() {
  wireEvents();
  try {
    const initial = await window.api.getState();
    account = initial.account;
    settings = initial.settings;
    applyMemoryMaxLimit(initial.system?.totalMemMB ?? 8192);
    renderSettings();
    renderAccount();
  } catch (err) {
    logLine(`Could not load launcher state: ${formatError(err)}`);
    return;
  }

  versions = await window.api.listVersions();
  if (versions.length === 0) {
    logLine('Could not load Minecraft version list. Check your internet connection.');
  }
  renderVersions();
  renderSummary();
  updatePlayState();
  refreshPlan();
}

init();
