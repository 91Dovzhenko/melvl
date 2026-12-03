// «Живое» на моё нажатие (пункт 1): у задачи, которую я только что отметил или снял, переходы включены ~0,5 с.
// Остальные изменения статуса (Realtime, загрузка, отмена отметки с другого устройства) встают сразу.

const touched = new Map<string, number>();
const LIVE_MS = 600;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Отметить ключ как «только что нажатый». */
export function touchLive(key: string) {
  touched.set(key, now());
  if (touched.size > 50) for (const [k, t] of touched) if (now() - t > LIVE_MS) touched.delete(k);
}

/** Ключ нажат меньше LIVE_MS назад. */
export function isLive(key: string) {
  const t = touched.get(key);
  return t !== undefined && now() - t < LIVE_MS;
}
