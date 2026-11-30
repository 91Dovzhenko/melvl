// Экран «Разрешить доступ» — /oauth/consent (30_ТЗ, 3.1; холст v11, ряд 4; спецификация, раздел 23).
// Supabase Auth перенаправляет сюда с ?authorization_id=…; данные запроса, «Разрешить» и «Отказать» — через supabase-js.
// Вне оболочки приложения, как экран входа. В `?preview` — выдуманные данные: &state=login|card|busy|done|denied|expired|long.
import { useEffect, useState } from 'react';
import { useSession } from '../../lib/session';
import { IS_PREVIEW } from '../../lib/previewMode';
import { decideConsent, forgetPendingConsent, getConsent, rememberConsent } from '../../lib/claude';
import { Login } from '../Login';
import { CL, G } from './icons';

type View =
  | { s: 'loading' }
  | { s: 'login' }
  | { s: 'card' | 'busy'; client: string; site: string; email: string }
  | { s: 'done'; url: string }
  | { s: 'denied' }
  | { s: 'expired' };

const PREVIEW_CARD = { client: 'Claude', site: 'claude.ai', email: 'demo@example.com' };
const PREVIEW_LONG = {
  client: 'Claude Desktop для рабочего ноутбука с очень длинным названием клиента',
  site: 'claude.ai/api/mcp/auth_callback/very-long-return-address-segment',
  email: 'very.long.demo.address.for.checking.wraps@example-long-domain.com',
};

function previewView(): View {
  const st = new URLSearchParams(window.location.search).get('state') ?? 'card';
  if (st === 'login') return { s: 'login' };
  if (st === 'busy') return { s: 'busy', ...PREVIEW_CARD };
  if (st === 'done') return { s: 'done', url: '#' };
  if (st === 'denied') return { s: 'denied' };
  if (st === 'expired') return { s: 'expired' };
  if (st === 'long') return { s: 'card', ...PREVIEW_LONG };
  return { s: 'card', ...PREVIEW_CARD };
}

export function OAuthConsent() {
  const id = new URLSearchParams(window.location.search).get('authorization_id');
  const session = useSession();
  const status = session.status;
  const myEmail = session.status === 'in' ? session.session.user.email ?? '' : '';
  const [view, setView] = useState<View>(IS_PREVIEW ? previewView() : { s: 'loading' });

  useEffect(() => {
    if (IS_PREVIEW) return;
    if (!id) { setView({ s: 'expired' }); return; }
    if (status === 'loading') return;
    if (status === 'out') { setView({ s: 'login' }); return; }
    forgetPendingConsent();
    let alive = true;
    getConsent(id).then(
      (d) => {
        if (!alive) return;
        // Уже разрешали этому клиенту — Supabase сразу отдаёт адрес возврата.
        if (d.kind === 'redirect') { setView({ s: 'done', url: d.url }); window.location.assign(d.url); return; }
        setView({ s: 'card', client: d.client, site: d.site, email: d.email || myEmail });
      },
      (e) => { if (alive) { console.warn('oauth consent', e instanceof Error ? e.message : e); setView({ s: 'expired' }); } },
    );
    return () => { alive = false; };
    // Обновление токена не перезапрашивает карточку: только смена «вошёл / не вошёл».
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, status]);

  const decide = async (approve: boolean) => {
    if (view.s !== 'card') return;
    if (IS_PREVIEW) {
      if (!approve) { setView({ s: 'denied' }); return; }
      setView({ ...view, s: 'busy' });
      window.setTimeout(() => setView({ s: 'done', url: '#' }), 1200);
      return;
    }
    if (approve) setView({ ...view, s: 'busy' });
    try {
      const url = await decideConsent(id!, approve);
      setView(approve ? { s: 'done', url } : { s: 'denied' });
      // Дальше — по адресу, который вернул Supabase (при отказе Claude получит access_denied).
      window.location.assign(url);
    } catch (e) {
      console.warn('oauth decision', e instanceof Error ? e.message : e);
      setView({ s: 'expired' });
    }
  };

  if (view.s === 'loading') return <div className="login-page" aria-busy="true" />;
  if (view.s === 'login') {
    return (
      <Login note="Войдите, чтобы разрешить доступ Claude" redirectTo={window.location.href}
        onBeforeSignIn={() => { if (id) rememberConsent(id); }} />
    );
  }

  const mark = <span className="login-mark cl-mark"><span /></span>;
  if (view.s === 'done') {
    return (
      <Card>
        <div className="login-brand">
          <span className="login-mark cl-mark"><G d={CL.check} size={26} color="#C5F25A" width={2.4} /></span>
          <h1 className="cl-h1">Готово</h1>
          <p>Возвращаемся в Claude…</p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
          <a className="cl-back" href={view.url}><G d={CL.back} size={18} color="#3E423C" />Вернуться в Claude</a>
          <span className="cl-small">Если не перекинуло само — нажмите кнопку. Можно закрыть эту вкладку.</span>
        </div>
      </Card>
    );
  }
  if (view.s === 'denied') {
    return <Card><div className="login-brand">{mark}<h1 className="cl-h1">Доступ не выдан</h1><p>Claude не получил доступ к ME:LVL. Можно закрыть вкладку.</p></div></Card>;
  }
  if (view.s === 'expired') {
    return <Card><div className="login-brand">{mark}<h1 className="cl-h1">Ссылка устарела</h1><p>Ссылка на подключение устарела. Запустите подключение в Claude ещё раз.</p></div></Card>;
  }

  const busy = view.s === 'busy';
  const letter = (view.email || '?').trim().charAt(0).toUpperCase();
  return (
    <Card>
      <div className="login-brand" style={{ gap: 12 }}>
        {mark}
        <h1 className="cl-h1">{view.client} просит доступ к&nbsp;ME:LVL</h1>
        <p className="cl-client">{view.client} · {view.site}</p>
      </div>
      <div className="cl-acc">
        <span className="avatar" aria-hidden="true" style={{ width: 36, height: 36, fontSize: 15 }}>{letter}</span>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
          <span className="cl-small" style={{ textAlign: 'left' }}>Вы вошли как</span>
          <span className="cl-mail">{view.email}</span>
        </span>
      </div>
      <div className="cl-list">
        <div className="cl-list-row"><G d={CL.sees} size={18} color="#5F635C" /><span><b>Видит:</b> задачи, проекты, области, навыки, Журнал</span></div>
        <div className="cl-list-row"><G d={CL.can} size={18} color="#5F635C" /><span><b>Может:</b> создавать, менять, переносить, отмечать и удалять задачи; проекты, области, повторы</span></div>
        <div className="cl-list-row"><G d={CL.blind} size={18} color="#5F635C" /><span><b>Не видит:</b> цели, время, персонажа</span></div>
        <div className="cl-list-row ask"><G d={CL.shield} size={18} color="#3D6A00" /><span>Перед любым изменением Claude покажет список и спросит вас.</span></div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
        <button type="button" className="btn-dark" disabled={busy} onClick={() => void decide(true)}>
          {busy ? <><span className="cl-spin" aria-hidden="true" />Разрешаем…</> : 'Разрешить'}
        </button>
        <button type="button" className="btn-text" disabled={busy} style={{ width: '100%', height: 44 }} onClick={() => void decide(false)}>Отказать</button>
      </div>
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="login-page"><main className="login-card cl-card">{children}</main></div>;
}
