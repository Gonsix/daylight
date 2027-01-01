import { t } from './i18n';
import React, { useRef } from 'preact/compat';

/** A deadline is a date, optionally with a time: YYYY-MM-DD or YYYY-MM-DDTHH:MM. */
export function DueInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const day = value.slice(0, 10), time = value.slice(11);
  // The browser reports an empty date while one is being retyped; keep its time for when it is complete again.
  const kept = useRef('');
  if (day) kept.current = time;
  return <div className="daylight-due-input">
    <input type="date" aria-label={t("締切")} value={day}
      onChange={e => { const next = e.currentTarget.value; onChange(next && kept.current ? `${next}T${kept.current}` : next); }} />
    <input type="time" aria-label={t("締切の時刻（省略可）")} title={t("締切の時刻（省略可）")} disabled={!day} step={time.length > 5 ? 1 : 60} value={time}
      onChange={e => { const next = e.currentTarget.value; onChange(next ? `${day}T${next}` : day); }} />
  </div>;
}
