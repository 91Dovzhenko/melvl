// Метка «моё действие» (34_ТЗ, раздел 2): анимируется только то, что сделано на этом устройстве.
// Стор отмечает каждое своё изменение (вставка, правка, удаление, отмена) — markLocal;
// загрузка, события Realtime (другое устройство, Claude) и автоперенос в Журнал — markRemote / quietly.
// Компонент, у которого поменялись данные, спрашивает isLocal() в том же кадре: если последнее изменение
// было моим и только что — двигается, иначе встаёт сразу.

/** Сколько миллисекунд изменение считается «только что сделанным». Перерисовка от действия — в том же кадре; запас — на медленный телефон. */
export const LOCAL_WINDOW = 700;

export type Clock = () => number;

export class MotionOrigin {
  private lastKind: 'local' | 'remote' = 'remote';
  private lastAt = -Infinity;
  private quiet = 0;
  private clock: Clock;
  /** Вызывается перед каждым моим изменением (не в quietly) — пункт 4 снимает положения строк до перерисовки. */
  onLocal: (() => void) | null = null;
  constructor(clock: Clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
    this.clock = clock;
  }

  /** Своё изменение данных (стор). Внутри quietly() — не считается. */
  markLocal() {
    if (this.quiet > 0) { this.markRemote(); return; }
    this.onLocal?.();
    this.lastKind = 'local';
    this.lastAt = this.clock();
  }

  /** Изменение не от меня: загрузка, Realtime, автоматика. */
  markRemote() {
    this.lastKind = 'remote';
    this.lastAt = this.clock();
  }

  /** Последнее изменение данных — моё и только что: анимировать. */
  isLocal() {
    return this.lastKind === 'local' && this.clock() - this.lastAt <= LOCAL_WINDOW;
  }

  /** Выполнить правки стора так, будто они пришли извне (автоперенос в Журнал, посадка после перетаскивания). */
  quietly<R>(fn: () => R): R {
    this.quiet++;
    try { return fn(); } finally { this.quiet--; }
  }
}

/** Одна на приложение. */
export const motionOrigin = new MotionOrigin();
