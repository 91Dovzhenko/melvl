// Точка «новый уровень» в меню. Пункт 12: после захода в «Персонаж» гаснет — opacity и scale 1 → 0.6, 180 мс,
// потом уходит из разметки (до этого вид в покое тот же).
import { useEffect, useState } from 'react';

export function BadgeDot({ on, phone }: { on: boolean; phone?: boolean }) {
  const [shown, setShown] = useState(on);
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (on) { setShown(true); setOff(false); return; }
    if (!shown) return;
    setOff(true);
    const t = window.setTimeout(() => { setShown(false); setOff(false); }, 180);
    return () => window.clearTimeout(t);
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return null;
  return <span className={'badge-dot' + (phone ? ' badge-dot-phone' : '') + (off ? ' mo-off' : '')} role="img" aria-label="Новый уровень" aria-hidden={off || undefined} />;
}
