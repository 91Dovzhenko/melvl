// Настройки → «Claude» (30_ТЗ, 3.2; холст v11, ряды 1–3; спецификация, раздел 22).
// Подключения — grants текущего пользователя из supabase-js; «Отключить» — отзыв grant.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../lib/store';
import { IS_PREVIEW } from '../../lib/previewMode';
import { connectorUrl, dateWithYear, lastUsedLabel, listGrants, previewGrants, revokeGrant, type Grant } from '../../lib/claude';
import { useIsPhone } from '../../ui/useIsPhone';
import { CL, G } from './icons';

export type GrantsState = { status: 'loading' | 'ready' | 'error'; grants: Grant[] };

/** Список подключений: грузится при открытии Настроек (значение «Подключено» в списке разделов). */
export function useClaudeGrants() {
  const store = useStore();
  const [state, setState] = useState<GrantsState>({ status: 'loading', grants: [] });
  const toastRef = useRef(store.toast);
  toastRef.current = store.toast;
  useEffect(() => {
    let alive = true;
    if (IS_PREVIEW) { setState({ status: 'ready', grants: previewGrants() }); return; }
    listGrants().then(
      (grants) => { if (alive) setState({ status: 'ready', grants }); },
      (e) => {
        if (!alive) return;
        console.warn('oauth grants', e instanceof Error ? e.message : e);
        setState({ status: 'error', grants: [] });
        // Тихо, как в остальных разделах.
        toastRef.current('Не удалось загрузить подключения Claude');
      },
    );
    return () => { alive = false; };
  }, []);
  const remove = useCallback((clientId: string) => setState((s) => ({ ...s, grants: s.grants.filter((g) => g.clientId !== clientId) })), []);
  return { ...state, remove };
}

/** Значение в списке разделов; пока грузится или не загрузилось — пусто (не утверждаем «Не подключено» без данных). */
export const grantsValue = (s: GrantsState) => (s.status !== 'ready' ? '' : s.grants.length ? 'Подключено' : 'Не подключено');

export function ClaudeSection({ state }: { state: ReturnType<typeof useClaudeGrants> }) {
  const phone = useIsPhone();
  const store = useStore();
  const [ask, setAsk] = useState<Grant | null>(null);
  const [howOpen, setHowOpen] = useState(false);
  const connected = state.grants.length > 0;
  const sub = 'Claude может читать и менять ваши задачи — после вашего подтверждения в чате';

  const disconnect = async (g: Grant) => {
    try {
      if (!IS_PREVIEW) await revokeGrant(g.clientId);
      state.remove(g.clientId);
      store.toast('Доступ отключён');
    } catch (e) {
      console.warn('revoke grant', e instanceof Error ? e.message : e);
      store.toast('Не получилось отключить — проверьте связь');
    }
  };

  const conns = connected && (
    <div className="set-card">
      <div className="cl-cap">Подключено · {state.grants.length}</div>
      {state.grants.map((g) => {
        const off = <button type="button" className="cl-off" style={phone ? { alignSelf: 'flex-start', marginTop: 8 } : undefined} onClick={() => setAsk(g)}>Отключить</button>;
        return (
          <div key={g.clientId} className="cl-conn">
            <span className="cl-ic"><G d={CL.claude} size={phone ? 20 : 18} color="#3D6A00" /></span>
            <span className="cl-conn-text">
              <span className="cl-name">{g.name}</span>
              <span className="cl-meta">подключено {dateWithYear(g.grantedAt)}</span>
              {g.lastUsedAt && <span className="cl-meta">последнее обращение {lastUsedLabel(g.lastUsedAt)}</span>}
              {phone && off}
            </span>
            {!phone && off}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      {phone
        ? <p className="set-sub" style={{ margin: '0 4px' }}>{sub}</p>
        : <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><h2 className="set-h2">Claude</h2><p className="set-sub">{sub}</p></div>}
      {connected ? (
        <>
          {conns}
          {howOpen
            ? <HowTo collapsible onCollapse={() => setHowOpen(false)} />
            : (
              <button type="button" className="set-card cl-more" aria-expanded={false} onClick={() => setHowOpen(true)}>
                <span>Как подключить ещё раз</span><G d={CL.chevron} size={phone ? 18 : 16} color="#8E9289" width={2} />
              </button>
            )}
        </>
      ) : <HowTo />}
      <div className="set-card set-pad cl-can">
        <span className="set-label">Что умеет Claude</span>
        <div className="cl-can-row"><G d={CL.sees} size={phone ? 18 : 16} color="#8E9289" /><span><b>Видит:</b> задачи, проекты, области, навыки, Журнал</span></div>
        <div className="cl-can-row"><G d={CL.can} size={phone ? 18 : 16} color="#8E9289" /><span><b>Может:</b> создавать, менять, переносить, отмечать и удалять задачи; создавать проекты и области; настраивать повторы</span></div>
        <div className="cl-can-row"><G d={CL.blind} size={phone ? 18 : 16} color="#8E9289" /><span><b>Не видит:</b> цели, время, персонажа</span></div>
      </div>
      {ask && (
        <DisconnectDialog grant={ask} many={state.grants.length > 1} phone={phone}
          onClose={() => setAsk(null)} onConfirm={() => { const g = ask; setAsk(null); void disconnect(g); }} />
      )}
    </>
  );
}

/** «Как подключить»: 3 шага, адрес коннектора и «Скопировать». */
function HowTo({ collapsible, onCollapse }: { collapsible?: boolean; onCollapse?: () => void }) {
  const phone = useIsPhone();
  const url = connectorUrl(IS_PREVIEW);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); } catch { /* без доступа к буферу — адрес можно выделить вручную */ }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="set-card set-pad cl-how">
      {collapsible
        ? (
          <button type="button" className="cl-more-head" aria-expanded onClick={onCollapse}>
            <span className="set-label">Как подключить ещё раз</span>
            <G d={CL.chevron} size={phone ? 18 : 16} color="#8E9289" width={2} style={{ transform: 'rotate(180deg)' }} />
          </button>
        ) : null}
      {phone && (
        <div className="cl-desk">
          <G d={CL.desk} size={20} color="#3E423C" />
          <span><b>Подключается с компьютера.</b> На iPhone Claude не даёт добавлять коннекторы — скопируйте адрес и откройте Claude на Mac.</span>
        </div>
      )}
      {!collapsible && <span className="set-label">Как подключить</span>}
      <ol className="cl-steps">
        <li><span className="cl-num">1</span><span>В Claude откройте <b>Customize → Connectors → «Добавить свой коннектор»</b></span></li>
        <li>
          <span className="cl-num">2</span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, flex: 1 }}>
            Вставьте адрес
            <span className="cl-field-row">
              <span className="cl-field" role="textbox" aria-readonly="true" aria-label="Адрес сервера ME:LVL">{url}</span>
              <button type="button" className={'cl-copy' + (copied ? ' done' : '')} onClick={copy}>
                {copied ? <G d={CL.check} size={phone ? 18 : 16} color="#3D6A00" width={2.2} /> : <G d={CL.copy} size={phone ? 18 : 16} color="#3E423C" />}
                {copied ? 'Скопировано' : 'Скопировать'}
              </button>
            </span>
          </span>
        </li>
        <li><span className="cl-num">3</span><span>Нажмите <b>«Разрешить»</b> на открывшейся странице ME:LVL</span></li>
      </ol>
    </div>
  );
}

/** Окно «Отключить доступ» (Mac) / нижний лист (iPhone). */
function DisconnectDialog({ grant, many, phone, onClose, onConfirm }: { grant: Grant; many: boolean; phone: boolean; onClose: () => void; onConfirm: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return createPortal(
    <div className={'modal-scrim' + (phone ? ' sheet-mode' : '')} data-keep-card onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={'modal cl-modal' + (phone ? ' sheet is-phone' : '')} role="alertdialog" aria-modal="true" aria-labelledby="cl-off"
        style={phone ? undefined : { width: 420 }}>
        {phone && <span className="cl-handle" />}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="cl-ic" style={{ width: 36, height: 36, borderRadius: 18 }}><G d={CL.claude} size={18} color="#3D6A00" /></span>
          <h2 id="cl-off">Отключить доступ Claude?</h2>
        </div>
        {many && <div className="cl-which">{grant.name} · подключено {dateWithYear(grant.grantedAt)}</div>}
        <p>Claude перестанет видеть и менять ваши задачи. Задачи, созданные им, останутся. Подключить снова можно в Claude.</p>
        <div className="cl-modal-btns">
          <button type="button" className="btn-text" style={{ padding: '0 12px' }} onClick={onClose}>Отмена</button>
          <button type="button" className="cl-dark" onClick={onConfirm} autoFocus>Отключить</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
