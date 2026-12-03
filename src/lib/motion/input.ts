// Откуда пришло последнее действие: клавиатура или мышь / палец (34_ТЗ, раздел 2).
// Окна и карточка, открытые с клавиатуры (⌘S, Enter), появляются без анимации; исключение — новая задача по N / Пробелу.

let last: 'keyboard' | 'pointer' = 'pointer';
let installed = false;

export function installInputTracker() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('keydown', (e) => { if (!['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) last = 'keyboard'; }, true);
  window.addEventListener('pointerdown', () => { last = 'pointer'; }, true);
}

/** Последнее действие — с клавиатуры. */
export const fromKeyboard = () => last === 'keyboard';
