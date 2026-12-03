// Общий код движения (34_ТЗ, раздел 3). Без библиотек: CSS-переходы, ключевые кадры, Web Animations API.
export { BEZIER, DUR, EASE, LEGACY, ROW, cssVar, rowExitMs } from './tokens.ts';
export { bezier } from './ease.ts';
export { reducedMotion } from './reduced.ts';
export { motionOrigin, MotionOrigin, LOCAL_WINDOW } from './origin.ts';
export { diffDigits, changedAt, type DigitSlot } from './digits.ts';
export { FlareLog, browserFlareStore, type FlareStore } from './flare.ts';
export { reconcile, dropExited, type Entry } from './presence.ts';
export { touchLive, isLive } from './live.ts';
export { installInputTracker, fromKeyboard } from './input.ts';
export { movedKeys } from './lis.ts';
