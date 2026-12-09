// CLU: this computer, ported from the original CLU's device side. DeviceRoutes.snapshot (processors, storage, battery)
// and AndroidTools' device.settings (open a system settings screen: an app can't flip Wi-Fi or Bluetooth itself, so it
// opens the panel and says the owner switches it). On a desktop that's the OS settings app, by platform.
// Nothing here changes a setting; the flashlight, phone volume and dialling tools have no desktop counterpart.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const MB = 1024 * 1024;

/** The settings panels, by name and by platform: Windows ms-settings: URIs, macOS System Settings URLs, Linux GNOME. */
export const PANELS = Object.freeze({
  wifi: { label: 'Wi-Fi', win: 'ms-settings:network-wifi', mac: 'x-apple.systempreferences:com.apple.wifi-settings-extension', linux: 'wifi' },
  bluetooth: { label: 'Bluetooth', win: 'ms-settings:bluetooth', mac: 'x-apple.systempreferences:com.apple.BluetoothSettings', linux: 'bluetooth' },
  network: { label: 'Network', win: 'ms-settings:network-status', mac: 'x-apple.systempreferences:com.apple.Network-Settings.extension', linux: 'network' },
  sound: { label: 'Sound', win: 'ms-settings:sound', mac: 'x-apple.systempreferences:com.apple.Sound-Settings.extension', linux: 'sound' },
  display: { label: 'Display', win: 'ms-settings:display', mac: 'x-apple.systempreferences:com.apple.Displays-Settings.extension', linux: 'display' },
  battery: { label: 'Battery and power', win: 'ms-settings:batterysaver', mac: 'x-apple.systempreferences:com.apple.Battery-Settings.extension', linux: 'power' },
  notifications: { label: 'Notifications', win: 'ms-settings:notifications', mac: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension', linux: 'notifications' },
  privacy: { label: 'Privacy', win: 'ms-settings:privacy', mac: 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension', linux: 'privacy' },
  camera: { label: 'Camera privacy', win: 'ms-settings:privacy-webcam', mac: 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Camera', linux: 'privacy' },
  microphone: { label: 'Microphone privacy', win: 'ms-settings:privacy-microphone', mac: 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Microphone', linux: 'privacy' },
  storage: { label: 'Storage', win: 'ms-settings:storagesense', mac: 'x-apple.systempreferences:com.apple.settings.Storage', linux: 'info-overview' },
  date: { label: 'Date and time', win: 'ms-settings:dateandtime', mac: 'x-apple.systempreferences:com.apple.Date-Time-Settings.extension', linux: 'datetime' },
});
// The original's aliases ("wi fi", "brightness", "screen", "volume"…), and a few more.
const ALIAS = { 'wi fi': 'wifi', 'wi-fi': 'wifi', wireless: 'wifi', internet: 'network', ethernet: 'network', volume: 'sound', audio: 'sound', speakers: 'sound',
  brightness: 'display', screen: 'display', monitor: 'display', power: 'battery', webcam: 'camera', mic: 'microphone', disk: 'storage', time: 'date', 'date and time': 'date' };
export const panelOf = (name) => { const n = String(name ?? '').toLowerCase().trim(); return PANELS[n] ? n : ALIAS[n] ?? null; };

/** What opens a panel on this platform: [command, args]. */
export function opener(name, platform = process.platform) {
  const p = PANELS[panelOf(name)];
  if (!p) return null;
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', p.win]];
  if (platform === 'darwin') return ['open', [p.mac]];
  return ['gnome-control-center', [p.linux]];
}

const run = (cmd, args, ms = 3000) => new Promise((resolve) => {
  try { execFile(cmd, args, { timeout: ms, windowsHide: true }, (e, out) => resolve(e ? null : String(out))); } catch { resolve(null); }
});

/** The battery, if there is one and it can be read: { percent, charging } or null. */
export async function battery(platform = process.platform, { readDir = fs.readdirSync, readFile = fs.readFileSync, exec = run } = {}) {
  try {
    if (platform === 'linux') {
      const base = '/sys/class/power_supply';
      for (const d of readDir(base)) {
        const at = (f) => readFile(`${base}/${d}/${f}`, 'utf8').trim();
        try { if (at('type') !== 'Battery') continue; } catch { continue; }
        const status = (() => { try { return at('status'); } catch { return ''; } })();
        return { percent: Number(at('capacity')), charging: status === 'Charging' || status === 'Full' };
      }
      return null;
    }
    if (platform === 'darwin') {
      const out = await exec('pmset', ['-g', 'batt']);
      const m = /(\d{1,3})%;\s*([a-z ]+);/i.exec(out ?? '');
      return m ? { percent: Number(m[1]), charging: /charg|charged|finishing/i.test(m[2]) && !/discharg/i.test(m[2]) } : null;
    }
    if (platform === 'win32') {
      const out = await exec('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress']);
      const j = out ? JSON.parse(out) : null;
      return j && Number.isFinite(j.EstimatedChargeRemaining) ? { percent: j.EstimatedChargeRemaining, charging: [2, 6, 7, 8, 9].includes(j.BatteryStatus) } : null;
    }
  } catch { /* unreadable: none */ }
  return null;
}

/** The snapshot (DeviceRoutes.snapshot): processors, memory, storage of CLU's data folder, battery, uptime. */
export async function snapshot({ dataDir, platform = process.platform, statfs = fs.statfsSync, bat = battery } = {}) {
  const out = { platform, processors: os.cpus().length, memory: { freeMB: Math.round(os.freemem() / MB), totalMB: Math.round(os.totalmem() / MB) }, uptimeHours: Math.round(os.uptime() / 360) / 10 };
  try { const s = statfs(dataDir); out.storage = { freeMB: Math.round((s.bavail * s.bsize) / MB), totalMB: Math.round((s.blocks * s.bsize) / MB) }; } catch { /* unreadable */ }
  const b = await bat(platform);
  if (b) out.battery = b;
  return out;
}

/** The snapshot in words, for the model. */
export function describeSnapshot(s) {
  const gb = (mb) => `${(mb / 1024).toFixed(1)} GB`;
  return [
    `Processors: ${s.processors}.`,
    `Memory: ${gb(s.memory.freeMB)} free of ${gb(s.memory.totalMB)}.`,
    s.storage ? `Storage (the drive CLU's data is on): ${gb(s.storage.freeMB)} free of ${gb(s.storage.totalMB)}.` : 'Storage: unknown.',
    s.battery ? `Battery: ${s.battery.percent}%${s.battery.charging ? ', charging' : ''}.` : 'Battery: none found (or it can\'t be read).',
    `Up for ${s.uptimeHours} hours.`,
  ].join(' ');
}

// Requests that are about this computer: only then are the device tools offered (so other requests are unchanged).
export const DEVICE_WORDS = /\b(battery|charging|wi-?fi|wireless|bluetooth|network settings|internet settings|ethernet|sound settings|volume settings|display settings|brightness|storage|disk space|free space|memory usage|ram|processors?|cpu|uptime|settings (?:app|panel|page)|system settings|control panel|notifications? settings|privacy settings|camera (?:settings|privacy|access)|microphone (?:settings|privacy|access)|date and time settings|this (?:computer|pc|laptop|mac))\b/i;
