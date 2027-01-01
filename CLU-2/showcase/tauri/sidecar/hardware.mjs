// CLU: what this computer has, and which engine build to use on it (docs/hardware/HARDWARE.md).
//
// Detected, never assumed from a vendor or a CPU name: the CPU's model, cores and instruction sets (Windows:
// IsProcessorFeaturePresent through PowerShell; Linux: /proc/cpuinfo), RAM, each GPU (vendor, model, driver, dedicated
// memory from the driver's own registry value; shared memory is Windows' default of up to half the RAM, said as an
// estimate), Vulkan (the loader and a GPU that isn't Microsoft's basic adapter), DirectX 12 (Windows 10 and later
// have its runtime; the feature level isn't measured here), the ONNX Runtime execution providers the bundled runtime
// reports, an NPU if Windows lists one (its presence only: no model is assumed to run on it), and free storage.
// One PowerShell call on Windows, a few file reads elsewhere; cached per computer, and detected again when CLU starts
// on a different computer (a portable drive: docs/portable/PORTABLE.md).
//
// The backend choice puts measured results first: a build that has been benchmarked on this computer ranks by its
// time; the others follow, in an order from what was detected, marked "not measured here". The CPU build always
// comes last as the fallback that works everywhere.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = (cmd, args, ms = 20_000) => new Promise((res) => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 4 << 20 }, (e, out) => res(e ? '' : String(out))));

/** CPU instruction sets. Windows: the OS's own answer; Linux: the kernel's flags. */
export async function cpuFeatures({ platform = process.platform, readFile = fs.readFileSync, runFn = run } = {}) {
  if (platform === 'win32') {
    // The OS's own answer (IsProcessorFeaturePresent), through Windows PowerShell 5.1's Add-Type: no native module.
    const ps = "$s='[DllImport(\"kernel32.dll\")] public static extern bool IsProcessorFeaturePresent(uint f);'; $k=Add-Type -MemberDefinition $s -Name CluCpu -Namespace Clu -PassThru; @{sse3=$k::IsProcessorFeaturePresent(13);ssse3=$k::IsProcessorFeaturePresent(36);sse41=$k::IsProcessorFeaturePresent(37);sse42=$k::IsProcessorFeaturePresent(38);avx=$k::IsProcessorFeaturePresent(39);avx2=$k::IsProcessorFeaturePresent(40);avx512f=$k::IsProcessorFeaturePresent(41)} | ConvertTo-Json -Compress";
    try { const j = JSON.parse(await runFn('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps])); return { source: 'IsProcessorFeaturePresent', ...Object.fromEntries(Object.entries(j).map(([k, v]) => [k, !!v])) }; } catch (e) { return { source: `unknown (${String(e?.message ?? e).slice(0, 80)})` }; }
  }
  try {
    const flags = new Set((/^flags\s*:\s*(.*)$/m.exec(readFile('/proc/cpuinfo', 'utf8'))?.[1] ?? '').split(/\s+/));
    return { source: '/proc/cpuinfo', sse3: flags.has('pni'), ssse3: flags.has('ssse3'), sse41: flags.has('sse4_1'), sse42: flags.has('sse4_2'), avx: flags.has('avx'), avx2: flags.has('avx2'), avx512f: flags.has('avx512f'), neon: flags.has('asimd') };
  } catch { return { source: platform === 'darwin' ? 'Apple silicon or macOS: not read' : 'unknown' }; }
}

const PS = `
$ErrorActionPreference='SilentlyContinue'
$cls='HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
$vram=@{}; Get-ChildItem $cls | ForEach-Object { $p=Get-ItemProperty $_.PSPath; if ($p.DriverDesc) { $q=$p.'HardwareInformation.qwMemorySize'; if ($q) { $vram[$p.DriverDesc]=[uint64]$q } } }
$g=@(Get-CimInstance Win32_VideoController | ForEach-Object { [pscustomobject]@{ name=$_.Name; vendor=$_.AdapterCompatibility; driver=$_.DriverVersion; adapterRam=[uint64]$_.AdapterRAM; dedicated=$vram[$_.Name] } })
$npu=@(Get-PnpDevice -PresentOnly | Where-Object { $_.Class -eq 'ComputeAccelerator' -or $_.FriendlyName -match 'NPU|AI Boost|Neural' } | ForEach-Object { $_.FriendlyName })
$cpu=Get-CimInstance Win32_Processor | Select-Object -First 1
$os=Get-CimInstance Win32_OperatingSystem
[pscustomobject]@{ gpus=$g; npus=$npu; cpu=$cpu.Name; cores=$cpu.NumberOfCores; threads=$cpu.NumberOfLogicalProcessors; os=$os.Caption; build=$os.BuildNumber; vulkan=(Test-Path (Join-Path $env:SystemRoot 'System32\\vulkan-1.dll')) } | ConvertTo-Json -Depth 4 -Compress
`;

const vendorOf = (s) => (/nvidia|geforce|quadro|rtx/i.test(s) ? 'nvidia' : /amd|radeon|advanced micro/i.test(s) ? 'amd' : /intel|arc|iris|uhd/i.test(s) ? 'intel' : /qualcomm|adreno/i.test(s) ? 'qualcomm' : /microsoft|basic/i.test(s) ? 'basic' : 'other');

/** Everything detected. runFn/readFile/platform: for tests. */
export async function detect({ platform = process.platform, runFn = run, readFile = fs.readFileSync, dataDir = null, ort = null } = {}) {
  const t0 = Date.now();
  const cpus = os.cpus();
  const out = {
    platform, arch: process.arch, detectedAt: new Date().toISOString(),
    cpu: { model: cpus[0]?.model?.trim() ?? 'unknown', threads: cpus.length, features: await cpuFeatures({ platform, readFile, runFn }) },
    ram: { totalGB: +(os.totalmem() / 2 ** 30).toFixed(1), freeGB: +(os.freemem() / 2 ** 30).toFixed(1) },
    gpus: [], npus: [], vulkan: false, directx12: null, onnx: [], storage: null,
  };
  if (platform === 'win32') {
    let j = null; try { j = JSON.parse(await runFn('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS])); } catch { /* reported as unknown below */ }
    if (j) {
      out.os = `${j.os ?? 'Windows'} (build ${j.build ?? '?'})`;
      if (j.cores) out.cpu.cores = j.cores;
      for (const g of [].concat(j.gpus ?? [])) {
        const v = vendorOf(`${g.vendor} ${g.name}`);
        const dedicated = g.dedicated || null;
        out.gpus.push({ name: g.name, vendor: v, driver: g.driver ?? null, dedicatedGB: dedicated ? +(dedicated / 2 ** 30).toFixed(1) : null, integrated: v === 'intel' || (v === 'amd' && /(\d{3,4}M\b|Graphics$|Vega|Radeon\(TM\) Graphics)/i.test(g.name)) || (dedicated != null && dedicated <= 2 ** 29) });
      }
      out.npus = [].concat(j.npus ?? []).filter(Boolean);
      out.vulkan = !!j.vulkan && out.gpus.some((g) => g.vendor !== 'basic');
      out.directx12 = Number(j.build) >= 10240 ? { runtime: true, featureLevel: 'not measured' } : { runtime: false };
    }
  } else if (platform === 'linux') {
    try {
      for (const card of fs.readdirSync('/sys/class/drm').filter((d) => /^card\d+$/.test(d))) {
        const ven = readFile(`/sys/class/drm/${card}/device/vendor`, 'utf8').trim();
        const v = { '0x10de': 'nvidia', '0x1002': 'amd', '0x8086': 'intel' }[ven] ?? 'other';
        out.gpus.push({ name: `${v} GPU (${card})`, vendor: v, driver: null, dedicatedGB: null, integrated: v === 'intel' });
      }
    } catch { /* no DRM devices: a server or a container */ }
    out.vulkan = ['/usr/lib/x86_64-linux-gnu/libvulkan.so.1', '/usr/lib/libvulkan.so.1', '/usr/lib64/libvulkan.so.1'].some((p) => fs.existsSync(p)) && out.gpus.length > 0;
  }
  out.sharedGpuMemoryGB = platform === 'win32' ? { estimate: +(os.totalmem() / 2 ** 31).toFixed(1), note: "Windows' default: up to half the RAM" } : null;
  try { const o = ort ?? (await import('onnxruntime-node')); out.onnx = (o.listSupportedBackends?.() ?? []).map((b) => `${b.name}${b.bundled ? '' : ' (not bundled)'}`); } catch { out.onnx = []; }
  try { const st = fs.statfsSync(dataDir ?? os.homedir()); out.storage = { freeGB: +((st.bavail * st.bsize) / 2 ** 30).toFixed(1), totalGB: +((st.blocks * st.bsize) / 2 ** 30).toFixed(1) }; } catch { out.storage = null; }
  out.ms = Date.now() - t0;
  return out;
}

/** The same computer again? A short hash of what identifies it (not its name or user: no personal detail kept). */
export function fingerprint(h) {
  return createHash('sha256').update(JSON.stringify([h.platform, h.arch, h.cpu.model, h.cpu.threads, Math.round(h.ram.totalGB), h.gpus.map((g) => g.name).sort()])).digest('hex').slice(0, 16);
}

/**
 * The stable-diffusion.cpp builds to try on this computer, best first: measured ones by their time (bench: { build:
 * seconds }), then the rest in an order from what was detected, then the CPU build that suits the CPU's instruction
 * sets. Each: { build, why, measured }.
 */
export function imageBackends(h, bench = {}) {
  const cands = [];
  const f = h.cpu.features ?? {};
  const cpu = f.avx512f ? 'avx512' : f.avx2 ? 'avx2' : f.avx ? 'avx' : 'noavx';
  if (h.platform === 'win32' || h.platform === 'linux') {
    if (h.gpus.some((g) => g.vendor === 'nvidia')) cands.push({ build: 'cuda', why: 'an NVIDIA GPU (needs its driver; the CUDA runtime is a separate download)' });
    if (h.vulkan) cands.push({ build: 'vulkan', why: `Vulkan with ${h.gpus.filter((g) => g.vendor !== 'basic').map((g) => g.name).join(', ')}` });
  }
  if (h.platform === 'darwin') cands.push({ build: 'metal', why: 'macOS: Metal' });
  cands.push({ build: `cpu-${cpu}`, why: `the CPU (${cpu === 'noavx' ? 'no AVX' : cpu.toUpperCase()}): works on every computer, slowest` });
  const measured = cands.filter((c) => bench[c.build] != null).sort((a, b) => bench[a.build] - bench[b.build]).map((c) => ({ ...c, measured: bench[c.build] }));
  const rest = cands.filter((c) => bench[c.build] == null).map((c) => ({ ...c, measured: null }));
  // The CPU build stays last unless it was measured faster.
  return [...measured, ...rest.filter((c) => !c.build.startsWith('cpu')), ...rest.filter((c) => c.build.startsWith('cpu'))];
}

/** Kept per computer in Data/hardware.json: what was detected and any benchmark results; says if this one is new. */
export function remember(file, h) {
  let store = {}; try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first time */ }
  const fp = fingerprint(h);
  const isNew = !store.machines?.[fp];
  const last = store.last ?? null;
  store.machines = { ...(store.machines ?? {}), [fp]: { ...(store.machines?.[fp] ?? {}), detected: h } };
  store.last = fp;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`; fs.writeFileSync(tmp, JSON.stringify(store, null, 2)); fs.renameSync(tmp, file);
  return { fingerprint: fp, isNew, movedFrom: last && last !== fp ? last : null, bench: store.machines[fp].bench ?? {} };
}
export function recordBench(file, fp, build, seconds) {
  const store = JSON.parse(fs.readFileSync(file, 'utf8'));
  store.machines[fp].bench = { ...(store.machines[fp].bench ?? {}), [build]: seconds };
  const tmp = `${file}.tmp`; fs.writeFileSync(tmp, JSON.stringify(store, null, 2)); fs.renameSync(tmp, file);
}

/** In words, for the chat and the panel. */
export function describeHardware(h) {
  const f = h.cpu.features ?? {};
  const isa = ['avx512f', 'avx2', 'avx'].find((k) => f[k]) ?? (f.source?.startsWith('unknown') ? 'unknown' : 'no AVX');
  const gpus = h.gpus.length ? h.gpus.map((g) => `${g.name}${g.integrated ? ' (integrated)' : ''}${g.dedicatedGB ? `, ${g.dedicatedGB} GB dedicated` : ''}${g.driver ? `, driver ${g.driver}` : ''}`).join('; ') : 'none found';
  return [
    `CPU: ${h.cpu.model}, ${h.cpu.cores ? `${h.cpu.cores} cores, ` : ''}${h.cpu.threads} threads, ${isa.toUpperCase()}`,
    `RAM: ${h.ram.totalGB} GB (${h.ram.freeGB} GB free)`,
    `GPU: ${gpus}${h.sharedGpuMemoryGB ? `; shared graphics memory up to about ${h.sharedGpuMemoryGB.estimate} GB (${h.sharedGpuMemoryGB.note})` : ''}`,
    `Vulkan: ${h.vulkan ? 'yes' : 'no'}${h.directx12 ? `; DirectX 12 runtime: ${h.directx12.runtime ? 'yes (feature level not measured)' : 'no'}` : ''}`,
    `NPU: ${h.npus.length ? `${h.npus.join(', ')} (present; no model is assumed to run on it)` : 'none found'}`,
    `ONNX Runtime can use: ${h.onnx.length ? h.onnx.join(', ') : 'unknown'}`,
    h.storage ? `Storage: ${h.storage.freeGB} GB free of ${h.storage.totalGB} GB` : null,
  ].filter(Boolean).join('\n');
}
