// Подключения Claude (30_ТЗ, разделы 3.1–3.2): экран доступа и Настройки → «Claude».
// Всё — через supabase-js (OAuth 2.1 server Supabase Auth). В `?preview` — выдуманные данные, сеть не трогаем.
import { supabase } from './supabase';
import { iso, shortDate } from './dates';

export type Grant = { clientId: string; name: string; grantedAt: string; lastUsedAt?: string | null };

export type ConsentDetails =
  | { kind: 'ask'; client: string; site: string; email: string }
  | { kind: 'redirect'; url: string };

/** Адрес коннектора: проект Supabase + /functions/v1/mcp. В превью — выдуманный, без адреса настоящего проекта. */
export function connectorUrl(preview = false) {
  const base = preview ? '' : (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
  return (base || 'https://abcdefghijklmnop.supabase.co').replace(/\/$/, '') + '/functions/v1/mcp';
}

/** «30 нояб. 2026». */
export function dateWithYear(ts: string) {
  const d = new Date(ts);
  return `${shortDate(iso(d))} ${d.getFullYear()}`;
}

/** «сегодня, 14:20» · «27 нояб., 09:05» — без года (правка после v11). */
export function lastUsedLabel(ts: string, today = iso(new Date())) {
  const d = new Date(ts);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${iso(d) === today ? 'сегодня' : shortDate(iso(d))}, ${time}`;
}

const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };

// ───────────── Превью ─────────────

const PREVIEW_GRANTS: Grant[] = [
  { clientId: 'demo-claude', name: 'Claude', grantedAt: '2026-11-30T09:12:00+03:00', lastUsedAt: null },
  { clientId: 'demo-code', name: 'Claude Code', grantedAt: '2026-11-18T18:40:00+03:00', lastUsedAt: null },
];

/** Сколько выдуманных подключений показать: ?claude=0 | 1 | 2 (по умолчанию 1). */
export function previewGrants(): Grant[] {
  const n = Number(new URLSearchParams(window.location.search).get('claude') ?? '1');
  return PREVIEW_GRANTS.slice(0, Math.max(0, Math.min(2, Number.isFinite(n) ? n : 1)));
}

// ───────────── Настоящие вызовы ─────────────

export async function listGrants(): Promise<Grant[]> {
  if (!supabase) throw new Error('Supabase не настроен');
  const { data, error } = await supabase.auth.oauth.listGrants();
  if (error) throw error;
  // Время последнего обращения Supabase не отдаёт — строки «последнее обращение» нет (30_ТЗ, 3.2).
  return (data ?? []).map((g) => ({ clientId: g.client.id, name: g.client.name || 'Claude', grantedAt: g.granted_at, lastUsedAt: null }))
    .sort((a, b) => (a.grantedAt < b.grantedAt ? 1 : -1));
}

export async function revokeGrant(clientId: string) {
  if (!supabase) throw new Error('Supabase не настроен');
  const { error } = await supabase.auth.oauth.revokeGrant({ clientId });
  if (error) throw error;
}

export async function getConsent(authorizationId: string): Promise<ConsentDetails> {
  if (!supabase) throw new Error('Supabase не настроен');
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (error || !data) throw error ?? new Error('Нет данных запроса');
  if (!('authorization_id' in data)) return { kind: 'redirect', url: data.redirect_url };
  return {
    kind: 'ask',
    client: data.client.name || 'Claude',
    site: host(data.client.uri || data.redirect_uri),
    email: data.user.email,
  };
}

/** Разрешить / отказать. Переход по адресу Supabase делает экран сам — чтобы успеть показать «Готово». */
export async function decideConsent(authorizationId: string, approve: boolean): Promise<string> {
  if (!supabase) throw new Error('Supabase не настроен');
  const r = approve
    ? await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
    : await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
  if (r.error || !r.data) throw r.error ?? new Error('Нет адреса возврата');
  return r.data.redirect_url;
}

// ───────────── Вход с экрана доступа ─────────────
// Google возвращает на адрес из redirectTo, если он есть в списке разрешённых Supabase; иначе — на Site URL.
// Поэтому authorization_id дублируется в sessionStorage: после входа приложение вернёт на экран доступа само.

const PENDING_KEY = 'melvl:oauth-consent';
const PENDING_TTL = 10 * 60 * 1000;

export function rememberConsent(authorizationId: string) {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ id: authorizationId, at: Date.now() })); } catch { /* приватный режим */ }
}

/** id запроса, который ждёт входа; null — нет или устарел. Стирает его экран доступа (forgetPendingConsent). */
export function peekPendingConsent(): string | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const { id, at } = JSON.parse(raw) as { id: string; at: number };
    if (Date.now() - at < PENDING_TTL) return id;
    sessionStorage.removeItem(PENDING_KEY);
    return null;
  } catch { return null; }
}

export function forgetPendingConsent() {
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* приватный режим */ }
}
