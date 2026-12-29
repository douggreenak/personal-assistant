import { readFileSync, readdirSync, statfsSync } from 'node:fs';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { cpus, loadavg } from 'node:os';

/** Host resource stats for the Code tab (read from /proc and /sys, which show the whole machine even inside the container). */
const rd = (p: string) => { try { return readFileSync(p, 'utf8').trim(); } catch { return ''; } };
const num = (p: string) => { const v = Number(rd(p)); return Number.isFinite(v) && rd(p) !== '' ? v : null; };

type Cpu = { idle: number; total: number };
function cpuTimes(): Cpu[] {
  const out: Cpu[] = [];
  for (const l of rd('/proc/stat').split('\n')) {
    if (!/^cpu\d*\s/.test(l)) continue;
    const f = l.trim().split(/\s+/).slice(1).map(Number);
    out.push({ idle: (f[3] ?? 0) + (f[4] ?? 0), total: f.slice(0, 8).reduce((a, b) => a + b, 0) });
  }
  return out;   // [overall, cpu0, cpu1, ...]
}
let prev = { t: 0, s: cpuTimes() };
let last: number[] = [];
function cpuPercent(): number[] {
  const now = Date.now();
  if (now - prev.t >= 500) {   // (short enough for a reading a second, long enough to mean something)
    const cur = cpuTimes();
    last = cur.map((c, i) => { const p = prev.s[i]; if (!p) return 0; const dt = c.total - p.total; return dt > 0 ? Math.round(((dt - (c.idle - p.idle)) / dt) * 100) : 0; });
    prev = { t: now, s: cur };
  }
  return last;
}

function mem() {
  const m: Record<string, number> = {};
  for (const l of rd('/proc/meminfo').split('\n')) { const x = /^(\w+):\s+(\d+)/.exec(l); if (x) m[x[1]] = Number(x[2]) * 1024; }
  return { total: m.MemTotal ?? 0, available: m.MemAvailable ?? 0, swapTotal: m.SwapTotal ?? 0, swapFree: m.SwapFree ?? 0 };
}

function temps() {
  const out: { label: string; c: number }[] = [];
  try {
    for (const d of readdirSync('/sys/class/hwmon')) {
      const name = rd(`/sys/class/hwmon/${d}/name`);
      if (!/coretemp|k10temp|zenpower|amdgpu|nvme|acpitz/.test(name)) continue;
      const v = num(`/sys/class/hwmon/${d}/temp1_input`); const lab = rd(`/sys/class/hwmon/${d}/temp1_label`);
      if (v !== null) out.push({ label: name === 'coretemp' || name === 'k10temp' ? 'CPU' : name === 'nvme' ? 'NVMe' : name === 'amdgpu' ? 'GPU' : name, c: Math.round(v / 100) / 10 });
      void lab;
    }
  } catch { /* none */ }
  return out;
}

function disk(path: string) { try { const s = statfsSync(path); return { path, total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch { return null; } }

type Gpu = { engines?: Record<string, number>; power?: number | null; name: string; busy: number | null; memUsed: number | null; memTotal: number | null; clock: number | null; clockMax: number | null; temp: number | null };
let nv: { at: number; v: Gpu[] } = { at: 0, v: [] };
function nvidia(): Promise<Gpu[]> {
  if (Date.now() - nv.at < 700) return Promise.resolve(nv.v);
  return new Promise((res) => {
    execFile('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total,clocks.gr,clocks.max.gr,temperature.gpu', '--format=csv,noheader,nounits'], { timeout: 3000 }, (err, so) => {
      const v = err ? [] : so.trim().split('\n').filter(Boolean).map((l) => { const f = l.split(',').map((s) => s.trim()); const n = (x: string) => (Number.isFinite(Number(x)) && x !== '' ? Number(x) : null); return { name: f[0], busy: n(f[1]), memUsed: n(f[2]) === null ? null : n(f[2])! * 1048576, memTotal: n(f[3]) === null ? null : n(f[3])! * 1048576, clock: n(f[4]), clockMax: n(f[5]), temp: n(f[6]) } as Gpu; });
      nv = { at: Date.now(), v }; res(v);
    });
  });
}

/** intel_gpu_top streams JSON samples; keep one running only while the Resources page is being read. */
type IntelSample = { busy: number; engines: Record<string, number>; power: number | null; mhz: number | null; rc6: number | null };
let igt: { proc: ChildProcess | null; sample: IntelSample | null; seen: number; failed: boolean } = { proc: null, sample: null, seen: 0, failed: false };
function startIntel() {
  if (igt.proc || igt.failed) return;
  let proc: ChildProcess;
  try { proc = spawn('intel_gpu_top', ['-J', '-s', '500'], { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { igt.failed = true; return; }
  igt.proc = proc; let buf = '', depth = 0, start = -1, inStr = false, esc = false, i0 = 0;
  proc.stdout!.on('data', (d: Buffer) => {
    buf += d.toString();
    for (let i = i0; i < buf.length; i++) {
      const ch = buf[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true; else if (ch === '{') { if (depth++ === 0) start = i; }
      else if (ch === '}' && --depth === 0 && start >= 0) {
        try {
          const j = JSON.parse(buf.slice(start, i + 1)); const engines: Record<string, number> = {};
          for (const [k, v] of Object.entries<{ busy?: number }>(j.engines ?? {})) engines[k.replace(/\/\d+$/, '')] = Math.round(v.busy ?? 0);
          igt.sample = { busy: Math.max(0, ...Object.values(engines)), engines, power: j.power?.GPU ?? null, mhz: j.frequency?.actual ?? null, rc6: j.rc6?.value ?? null };
        } catch { /* partial or malformed sample */ }
        buf = buf.slice(i + 1); i = -1; start = -1;
      }
    }
    i0 = 0;
  });
  proc.on('exit', (code) => { igt.proc = null; igt.sample = null; if (code !== 0 && !igt.seen) igt.failed = true; if (code !== 0) setTimeout(() => { igt.failed = false; }, 60000); });
  proc.on('error', () => { igt.proc = null; igt.failed = true; });
}
setInterval(() => { if (igt.proc && Date.now() - igt.seen > 10000) { igt.proc.kill(); igt.proc = null; igt.sample = null; } }, 5000).unref();
function intelSample(): IntelSample | null { igt.seen = Date.now(); startIntel(); return igt.sample; }
const PCI: Record<string, string> = { '0x8086': 'Intel', '0x1002': 'AMD', '0x10de': 'NVIDIA' };
function sysfsGpus(skipNvidia: boolean): Gpu[] {
  const out: Gpu[] = [];
  try {
    for (const c of readdirSync('/sys/class/drm').filter((n) => /^card\d+$/.test(n))) {
      const d = `/sys/class/drm/${c}/device`; const vendor = rd(`${d}/vendor`);
      if (!PCI[vendor] || (skipNvidia && vendor === '0x10de')) continue;
      let temp: number | null = null;
      try { for (const hm of readdirSync(`${d}/hwmon`)) { const t = num(`${d}/hwmon/${hm}/temp1_input`); if (t !== null) { temp = Math.round(t / 100) / 10; break; } } } catch { /* no hwmon */ }
      const g: Gpu = { name: `${PCI[vendor]} GPU`, busy: num(`${d}/gpu_busy_percent`), memUsed: num(`${d}/mem_info_vram_used`), memTotal: num(`${d}/mem_info_vram_total`), temp,
        clock: num(`/sys/class/drm/${c}/gt_act_freq_mhz`) || num(`/sys/class/drm/${c}/gt_cur_freq_mhz`), clockMax: num(`/sys/class/drm/${c}/gt_max_freq_mhz`) };
      if (vendor === '0x8086') { const x = intelSample(); if (x) { g.busy = x.busy; g.engines = x.engines; g.power = x.power; if (x.mhz) g.clock = Math.round(x.mhz); } }
      out.push(g);
    }
  } catch { /* none */ }
  return out;
}

export async function resources(dataPath: string, codeRoot: string) {
  const c = cpuPercent(); const cores = cpus();
  const nvg = await nvidia();
  return {
    at: Date.now(),
    cpu: { model: cores[0]?.model?.replace(/\s+/g, ' ') ?? '', threads: cores.length, percent: c[0] ?? 0, perCore: c.slice(1), load: loadavg() },
    mem: mem(),
    gpus: [...nvg, ...sysfsGpus(nvg.length > 0)],
    temps: temps(),
    disks: [disk(dataPath), disk(codeRoot)].filter((x, i, a) => x && a.findIndex((y) => y && y.total === x.total && y.free === x.free) === i),
    uptime: Number(rd('/proc/uptime').split(' ')[0]) || 0,
  };
}
