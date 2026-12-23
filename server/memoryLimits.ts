/**
 * Limites de memória para instância pequena (Render Free, 512 MB).
 * Valores por ambiente só reduzem/aumentam dentro de tetos seguros;
 * nenhum limite descarta mensagem/arquivo — só serializa ou pagina.
 */
export function boundedEnvInt(
  name: string,
  fallback: number,
  min: number,
  max: number,
  env: NodeJS.ProcessEnv = process.env
): number {
  const parsed = Number(env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

/** Insere em Map com teto de entradas, removendo as mais antigas. */
export function setBounded<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > Math.max(1, maxEntries)) {
    const oldest = map.keys().next().value as K;
    map.delete(oldest);
  }
}

export interface MemorySnapshot {
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  externalMb: number;
  arrayBuffersMb: number;
}

/** Métricas sem segredo para /health acompanhar pressão de memória. */
export function memorySnapshot(
  usage: NodeJS.MemoryUsage = process.memoryUsage()
): MemorySnapshot {
  const mb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;
  return {
    rssMb: mb(usage.rss),
    heapUsedMb: mb(usage.heapUsed),
    heapTotalMb: mb(usage.heapTotal),
    externalMb: mb(usage.external),
    arrayBuffersMb: mb(usage.arrayBuffers),
  };
}
