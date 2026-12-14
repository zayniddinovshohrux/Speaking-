import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Send, MessageSquare } from 'lucide-react';
import { api, fmtDateTime, useSession } from '../api.jsx';
import { InlineError, Loading, Empty } from '../components.jsx';
import { useT } from '../i18n.jsx';
import { io } from 'socket.io-client';

let socket;
export function getSocket() {
  if (!socket) socket = io({ withCredentials: true, autoConnect: true });
  return socket;
}

export default function Chats() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { session } = useSession();
  const t = useT();
  const [conversations, setConversations] = useState(null);
  const [err, setErr] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(true);
  const [typing, setTyping] = useState('');
  const [teachers, setTeachers] = useState([]);
  const endRef = useRef(null);

  const loadList = () => api('/chats').then((d) => setConversations(d.items)).catch(setErr);
  useEffect(() => { loadList(); }, []);
  useEffect(() => {
    if (session.user.role === 'student') api('/users/teachers').then((d) => setTeachers(d.items)).catch(() => {});
  }, [session.user.role]);

  useEffect(() => {
    if (!id) return undefined;
    setMessages([]);
    api(`/chats/${id}/messages?limit=40`).then((d) => {
      setMessages(d.items);
      loadList();
    }).catch(setErr);
    const s = getSocket();
    const join = () => s.emit('conversation:join', id, () => {});
    join();
    s.on('connect', () => { setConnected(true); join(); });
    s.on('disconnect', () => setConnected(false));
    const onMsg = (payload) => {
      if (String(payload.conversationId) !== String(id)) return;
      if (payload.message) setMessages((m) => (m.some((x) => String(x.id) === String(payload.message.id)) ? m : [...m, { ...payload.message, mine: String(payload.message.sender?.id) === String(session.user.id) }]));
      else api(`/chats/${id}/messages?limit=40`).then((d) => setMessages(d.items)).catch(() => {});
    };
    const onTyping = (p) => { if (p.userId !== session.user.id) { setTyping(p.typing ? t('chats.typing', { name: p.name }) : ''); } };
    s.on('chat:message', onMsg);
    s.on('typing', onTyping);
    return () => { s.emit('conversation:leave', id); s.off('chat:message', onMsg); s.off('typing', onTyping); };
  }, [id, session.user.id, t]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.length]);

  const send = async (e) => {
    e.preventDefault();
    if (!text.trim() || !id) return;
    setSending(true);
    try {
      const msg = await api(`/chats/${id}/messages`, { method: 'POST', body: { content: text.trim() } });
      setMessages((m) => (m.some((x) => String(x.id) === String(msg.id)) ? m : [...m, { ...msg, mine: true }]));
      setText('');
      loadList();
    } catch (e2) { setErr(e2); } finally { setSending(false); }
  };

  const startWith = async (teacherId) => {
    try {
      const c = await api('/chats', { method: 'POST', body: { teacherId } });
      navigate(`/chats/${c.id}`);
      loadList();
    } catch (e) { setErr(e); }
  };

  return (
    <div className="stack">
      <div className="row between">
        <h1>{t('chats.title')}</h1>
        {!connected && <span className="pill pill-warn">{t('chats.reconnecting')}</span>}
      </div>
      <InlineError error={err} />
      <div className={`card chat-layout${id ? ' has-active' : ''}`}>
        <div className="chat-list">
          {!conversations ? <div className="pad"><Loading rows={2} /></div> : conversations.length === 0 ? (
            <div className="pad stack" style={{ gap: 10 }}>
              <p className="small muted">{t('chats.empty')}</p>
              {teachers.map((x) => (
                <button key={x.id} className="btn btn-sm btn-ghost" onClick={() => startWith(x.id)}>
                  <MessageSquare size={14} /> {t('chats.messageTeacher')}
                </button>
              ))}
            </div>
          ) : conversations.map((c) => (
            <button key={c.id} className={`chat-item ${String(id) === String(c.id) ? 'active' : ''}`} onClick={() => navigate(`/chats/${c.id}`)}>
              <div className="row between">
                <strong className="small">{c.peer?.fullName || t('chats.conversation')}</strong>
                {c.unread > 0 && <span className="pill pill-info">{c.unread}</span>}
              </div>
              <div className="tiny muted" style={{ marginTop: 2 }}>{c.lastMessagePreview || t('chats.noPreview')}</div>
              <div className="tiny muted">{c.lastMessageAt ? fmtDateTime(c.lastMessageAt) : ''}</div>
            </button>
          ))}
        </div>
        <div className="chat-pane">
          {!id ? (
            <Empty title={t('chats.choose')}>{t('chats.chooseHint')}</Empty>
          ) : (
            <>
              <Link className="chat-back" to="/chats">← {t('chats.title')}</Link>
              <div className="messages">
                {messages.length === 0 && <p className="small muted" style={{ textAlign: 'center' }}>{t('chats.noMessages')}</p>}
                {messages.map((m) => (
                  <div key={m.id} className={`bubble ${m.type?.startsWith('system') ? 'sys' : m.mine ? 'mine' : ''}`}>
                    {m.type === 'system_submission' || m.type === 'system_grade' ? (
                      m.submissionId ? <Link to={`/${session.user.role === 'student' ? 'history' : 'teacher/submissions'}/${m.submissionId}`}>{m.content}</Link> : m.content
                    ) : (
                      <>
                        {!m.mine && <div className="tiny" style={{ fontWeight: 700, marginBottom: 2 }}>{m.sender?.fullName}</div>}
                        {m.content}
                        <div className="tiny" style={{ opacity: 0.65, marginTop: 3 }}>{fmtDateTime(m.createdAt)}</div>
                      </>
                    )}
                  </div>
                ))}
                <div ref={endRef} />
              </div>
              <div className="tiny muted" style={{ padding: '0 14px', minHeight: 16 }}>{typing}</div>
              <form className="composer" onSubmit={send}>
                <textarea className="input" placeholder={t('chats.placeholder')} value={text} onChange={(e) => { setText(e.target.value); getSocket().emit('typing', { conversationId: id, typing: true }); }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e); } }} aria-label={t('chats.placeholder')} />
                <button className="btn btn-primary" disabled={sending || !text.trim()} aria-label={t('chats.sendMessage')}><Send size={16} /></button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
