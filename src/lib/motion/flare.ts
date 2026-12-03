// Всполох перебора лимита (пункт 8): один раз за день на проект или область, на этом устройстве.
// Хранится локально (localStorage), не в базе.

export type FlareStore = { get(key: string): string | null; set(key: string, value: string): void };

const KEY = 'melvl:flare';

/**
 * Решает, показывать ли всполох. Перебор «впервые за день» — переход «не перебор → перебор», если за этот день
 * для этого проекта / области всполоха ещё не было. Вернулся в лимит и снова перебор в тот же день — нет.
 */
export class FlareLog {
  private seen: Record<string, string>;
  private store: FlareStore | null;
  constructor(store: FlareStore | null) {
    this.store = store;
    let parsed: Record<string, string> = {};
    try { parsed = JSON.parse(store?.get(KEY) ?? '{}') ?? {}; } catch { parsed = {}; }
    this.seen = parsed;
  }

  /** wasOver → isOver для id (например, 'project:…') в день today. true — показать всполох (и запомнить). */
  shouldFlare(id: string, today: string, wasOver: boolean, isOver: boolean): boolean {
    if (!isOver || wasOver) return false;
    if (this.seen[id] === today) return false;
    this.seen[id] = today;
    // Старые дни не копим.
    for (const k of Object.keys(this.seen)) if (this.seen[k] !== today) delete this.seen[k];
    try { this.store?.set(KEY, JSON.stringify(this.seen)); } catch { /* приватный режим — живём в памяти */ }
    return true;
  }
}

export const browserFlareStore = (): FlareStore | null => {
  try {
    const ls = globalThis.localStorage;
    return ls ? { get: (k) => ls.getItem(k), set: (k, v) => ls.setItem(k, v) } : null;
  } catch { return null; }
};
