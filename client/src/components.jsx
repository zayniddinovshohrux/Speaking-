import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X, CheckCircle2, AlertTriangle, Info, Eye, EyeOff } from 'lucide-react';
import { useT } from './i18n.jsx';

const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setItems((x) => [...x, { id, message, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {items.map((i) => <div key={i.id} className="toast">{i.message}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function Modal({ title, children, footer, onClose, labelId = 'modal-title' }) {
  const t = useT();
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  // Focus the first field exactly once, on mount. This must NOT live in the
  // effect above: callers pass inline onClose (new identity every render),
  // so re-running it after the first keystroke used to yank focus to the
  // first focusable in DOM order — the X close button in modal-head —
  // breaking typing after the first character. Scope to modal-body fields
  // so the close button is never the target.
  useEffect(() => {
    ref.current?.querySelector('.modal-body input, .modal-body textarea, .modal-body select')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={labelId} ref={ref}>
        <div className="modal-head">
          <h2 id={labelId}>{title}</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label={t('common.close')}><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Alert({ kind = 'info', children }) {
  const Icon = kind === 'error' ? AlertTriangle : kind === 'warn' ? AlertTriangle : Info;
  return (
    <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon size={16} style={{ flex: 'none', marginTop: 2 }} /> <div>{children}</div>
    </div>
  );
}

export function Field({ label, hint, error, children, id }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="fielderr">{error}</span>}
    </div>
  );
}

/** Password field with a borderless eye toggle that shares the input's own
 *  background (no chip/button chrome of its own). */
export function PasswordInput({ id, value, onChange, autoComplete, required, placeholder, ariaLabel }) {
  const t = useT();
  const [show, setShow] = useState(false);
  return (
    <div className="pw-wrap">
      <input id={id} className="input pw-input" type={show ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} required={required} placeholder={placeholder} aria-label={ariaLabel} />
      <button type="button" className="pw-toggle" onClick={() => setShow((v) => !v)} aria-label={show ? t('auth.hide') : t('auth.show')} aria-pressed={show}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

export function InlineError({ error }) {
  if (!error) return null;
  return <Alert kind="error">{error.message || String(error)}</Alert>;
}

export function StatusPill({ status }) {
  const t = useT();
  const map = {
    draft: '', submitted: 'pill-info', in_review: 'pill-warn',
    graded: 'pill-ok', returned: 'pill-warn', archived: '',
  };
  const known = Object.prototype.hasOwnProperty.call(map, status);
  return <span className={`pill ${known ? map[status] : ''}`}>{known ? t(`status.${status}`) : status}</span>;
}

export function Empty({ title, children }) {
  return <div className="empty"><h3>{title}</h3>{children && <p className="small">{children}</p>}</div>;
}

export function Loading({ rows = 3 }) {
  const t = useT();
  return (
    <div className="stack" aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="card pad"><div className="skeleton" style={{ width: `${70 - i * 12}%` }} /><div className="skeleton" style={{ width: '40%', marginTop: 10 }} /></div>
      ))}
    </div>
  );
}

/**
 * Renders transcript text with clickable annotation spans and an accessible popover.
 * `interimText` (the still-provisional tail of `text`) renders muted/italic so
 * listeners can tell live interim words from finalized transcript. Findings
 * only exist once recording stops (interim empty), so offsets are unaffected.
 */
export function Transcript({ text, findings = [], emptyText, interimText = '' }) {
  const t = useT();
  const [active, setActive] = useState(null);
  const wrapRef = useRef(null);
  const popRef = useRef(null);

  useEffect(() => {
    if (!active) return;
    const close = (e) => {
      if (popRef.current?.contains(e.target)) return;
      if (e.target.closest?.('.mark')) return;
      setActive(null);
    };
    const key = (e) => { if (e.key === 'Escape') setActive(null); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key); };
  }, [active]);

  if (!text && !interimText) return <div className="transcript muted">{emptyText || t('transcript.empty')}</div>;

  const finalText = interimText && text.endsWith(interimText) ? text.slice(0, -interimText.length) : text;
  const sorted = [...findings].filter((f) => f.start >= 0 && f.end > f.start && f.end <= finalText.length).sort((a, b) => a.start - b.start);
  const parts = [];
  let cursor = 0;
  for (const f of sorted) {
    if (f.start < cursor) continue;
    if (f.start > cursor) parts.push({ t: 'text', v: finalText.slice(cursor, f.start), k: `t${cursor}` });
    parts.push({ t: 'mark', f, v: finalText.slice(f.start, f.end), k: `m${f.id || f.start}` });
    cursor = f.end;
  }
  parts.push({ t: 'text', v: finalText.slice(cursor), k: 'tail' });

  const open = (e, f) => {
    const wrap = wrapRef.current.getBoundingClientRect();
    const rect = e.currentTarget.getBoundingClientRect();
    const width = Math.min(320, wrap.width - 16);
    setActive({
      f,
      left: Math.max(8, Math.min(rect.left - wrap.left, wrap.width - width - 8)),
      top: rect.bottom - wrap.top + 8,
    });
  };

  return (
    <div className="transcript" ref={wrapRef} style={{ position: 'relative' }} aria-label={t('speaking.yourWords')}>
      {parts.map((p) =>
        p.t === 'text' ? <span key={p.k}>{p.v}</span> : (
          <button
            key={p.k}
            type="button"
            className={`mark ${p.f.source === 'teacher' ? 'teacher' : ''} ${p.f.severity === 'low' ? 'low' : ''}`}
            onClick={(e) => open(e, p.f)}
            aria-expanded={active?.f?.id === p.f.id}
            aria-label={`${p.f.source === 'teacher' ? t('transcript.teacherCorrection') : t('transcript.possibleIssue')}: ${p.v}. ${p.f.explanation || ''}`}
          >
            {p.v}
          </button>
        ),
      )}
      {interimText && <span className="interim">{interimText}</span>}
      {active && (
        <div
          ref={popRef}
          className="popover"
          style={{ left: active.left, top: active.top }}
          role="dialog"
          aria-label={t('transcript.details')}
        >
          <div className="row between" style={{ marginBottom: 6 }}>
            <span className={`pill ${active.f.source === 'teacher' ? 'pill-warn' : 'pill-info'}`}>
              {active.f.source === 'teacher' ? t('transcript.teacherNote') : t('transcript.autoSuggestion')}
            </span>
            <button className="btn btn-icon btn-ghost" onClick={() => setActive(null)} aria-label={t('common.close')}><X size={14} /></button>
          </div>
          <p className="small muted" style={{ textTransform: 'capitalize', marginBottom: 6 }}>{String(active.f.category || 'grammar').replace('_', ' ')}</p>
          {active.f.suggestion && active.f.suggestion !== active.f.original && (
            <p className="fix">{active.f.original} → {active.f.suggestion}</p>
          )}
          <p style={{ marginTop: 8 }}>{active.f.explanation || t('transcript.defaultExplanation')}</p>
          {active.f.source === 'ai' && (
            <p className="tiny muted" style={{ marginTop: 8 }}>
              {t('transcript.autoNote')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function Spark({ data, max }) {
  if (!data?.length) return null;
  return (
    <div className="spark" aria-hidden="true">
      {data.map((d, i) => (
        <span key={i} style={{ height: `${Math.max(8, (d.score / (max || 9)) * 100)}%` }} />
      ))}
    </div>
  );
}
