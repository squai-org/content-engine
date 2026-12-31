import { existsSync, readdirSync, readFileSync, statfsSync, statSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { Config } from './config.ts';
import type { Store } from './db.ts';
import { DAY_MS, type ServerSnapshot } from './domain.ts';
import { mediaFolder } from './media.ts';

type Egress = { month: string; bytes: number; last: number };
/** El procesador en un tramo: el promedio de sus `count` lecturas. */
type Stretch = { at: number; cpu: number; count: number };
type Storage = { total: number; used: number; media: number; workspace: number; database: number };

/** Lo que Oracle no cobra. Solo sirve para avisar de un posible cobro: el uso y la capacidad se miden en la máquina. */
const FREE_TIER = { ocpu: 4, memoryGb: 24, storageGb: 200, egressTb: 10 };

const SAMPLE_MS = 30000;
const FIRST_SAMPLE_MS = 1000;
const STRETCH_MS = 15 * 60 * 1000;
const STORAGE_TTL_MS = 5 * 60 * 1000;
const MIN_FREE_BYTES = 2 * 1024 ** 3;
const WARN_RATIO = 0.8;
const EGRESS_KEY = 'egress';
const CPU_KEY = 'cpu-history';
const GB = 1024 ** 3;

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
  }
  return { idle, total };
}

function memoryUsed(): number {
  try {
    const available = /MemAvailable:\s+(\d+) kB/.exec(readFileSync('/proc/meminfo', 'utf8'));
    if (available) return os.totalmem() - Number(available[1]) * 1024;
  } catch {}
  return os.totalmem() - os.freemem();
}

export function transmittedBytes(table: string): number {
  return table
    .split('\n')
    .slice(2)
    .map((line) => line.trim().split(/[:\s]+/))
    .filter((columns) => columns.length > 9 && columns[0] !== 'lo')
    .reduce((sum, columns) => sum + Number(columns[9]), 0);
}

export function addEgress(previous: Egress | null, month: string, counter: number): Egress {
  if (!previous) return { month, bytes: 0, last: counter };
  const delta = counter >= previous.last ? counter - previous.last : counter;
  return { month, bytes: previous.month === month ? previous.bytes + delta : delta, last: counter };
}

/** Suma una lectura a su tramo de 15 minutos y olvida lo de hace más de 24 horas. */
export function addCpu(history: Stretch[], at: number, cpu: number): Stretch[] {
  const start = at - (at % STRETCH_MS);
  const { cpu: mean, count } = history.find((stretch) => stretch.at === start) ?? { cpu: 0, count: 0 };
  const before = history.filter((stretch) => stretch.at < start && stretch.at > at - DAY_MS);
  return [...before, { at: start, cpu: (mean * count + cpu) / (count + 1), count: count + 1 }];
}

function sizeOf(path: string): number {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.size;
  return readdirSync(path).reduce((sum, name) => sum + sizeOf(join(path, name)), 0);
}

export function createMonitor(config: Config, store: Store) {
  let cpu = 0;
  let before = cpuTimes();
  let storage: (Storage & { at: number }) | null = null;

  function readStorage(): Storage {
    if (storage && Date.now() - storage.at < STORAGE_TTL_MS) return storage;
    const fs = statfsSync(config.dataDir);
    const total = fs.blocks * fs.bsize;
    storage = {
      at: Date.now(),
      total,
      used: total - fs.bavail * fs.bsize,
      media: sizeOf(mediaFolder(config).root),
      workspace: sizeOf(join(config.dataDir, 'workspace')),
      database: ['content.db', 'content.db-wal'].reduce(
        (sum, name) => sum + sizeOf(join(config.dataDir, name)),
        0,
      ),
    };
    return storage;
  }

  function sample(): void {
    const now = cpuTimes();
    const total = now.total - before.total;
    if (total > 0) cpu = 1 - (now.idle - before.idle) / total;
    before = now;
    // Se guarda: la app se reinicia con cada versión y la curva seguiría vacía.
    store.setSetting(CPU_KEY, addCpu(store.getSetting<Stretch[]>(CPU_KEY, []), Date.now(), cpu));
    try {
      const counter = transmittedBytes(readFileSync('/proc/net/dev', 'utf8'));
      const month = new Date().toISOString().slice(0, 7);
      store.setSetting(EGRESS_KEY, addEgress(store.getSetting<Egress | null>(EGRESS_KEY, null), month, counter));
    } catch {}
  }

  function pausedReason(): string {
    const disk = readStorage();
    return disk.total - disk.used < MIN_FREE_BYTES
      ? 'Queda menos de 2 GB libres en disco. Los agentes están en pausa hasta liberar espacio.'
      : '';
  }

  // El uso del procesador sale de comparar dos lecturas: la primera llega pronto para no decir 0 al arrancar.
  const first = setTimeout(sample, FIRST_SAMPLE_MS).unref();
  const timer = setInterval(sample, SAMPLE_MS).unref();

  return {
    pausedReason,
    stop() {
      clearTimeout(first);
      clearInterval(timer);
    },

    snapshot(): ServerSnapshot {
      const disk = readStorage();
      const egress = store.getSetting<Egress | null>(EGRESS_KEY, null);
      const month = new Date().toISOString().slice(0, 7);
      const egressBytes = egress?.month === month ? egress.bytes : 0;
      const warnings: string[] = [];
      const paused = pausedReason();
      if (paused) warnings.push(paused);
      else if (disk.used / disk.total > WARN_RATIO) warnings.push('El disco supera el 80 % de uso.');
      if (disk.total > FREE_TIER.storageGb * GB) {
        warnings.push(`El disco de la máquina supera los ${FREE_TIER.storageGb} GB gratuitos de Oracle.`);
      }
      if (os.cpus().length > FREE_TIER.ocpu || os.totalmem() > (FREE_TIER.memoryGb + 1) * GB) {
        warnings.push('La máquina es más grande que la capa gratuita de Oracle (4 OCPU, 24 GB).');
      }
      if (egressBytes > FREE_TIER.egressTb * 1024 * GB * WARN_RATIO) {
        warnings.push('El tráfico de salida del mes supera el 80 % de los 10 TB gratuitos.');
      }
      return {
        cpu: { used: cpu, cores: os.cpus().length, load: os.loadavg()[0] },
        memory: { used: memoryUsed(), total: os.totalmem() },
        disk,
        egress: { month, bytes: egressBytes },
        uptime: os.uptime(),
        jobsToday: store.countJobsSince(new Date(Date.now() - DAY_MS).toISOString()),
        warnings,
        history: store.getSetting<Stretch[]>(CPU_KEY, []).map(({ at, cpu }) => ({ at, cpu })),
      };
    },
  };
}

export type Monitor = ReturnType<typeof createMonitor>;
