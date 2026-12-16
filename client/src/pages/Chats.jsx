import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Send, MessageSquare, Mic, Pause, Play, Square, Trash2, ArrowLeft } from 'lucide-react';
import { api, fmtDateTime, fmtDuration, useSession } from '../api.jsx';
import { InlineError, Loading, Empty } from '../components.jsx';
import { useT } from '../i18n.jsx';
import { io } from 'socket.io-client';

let socket;
export function getSocket() {
  if (!socket) socket = io({ withCredentials: true, autoConnect: true });
  return socket;
}

const MAX_VOICE_SECONDS = 300; // mirrors the server cap for chat audio

function pickRecorderMime() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/aac'];
  return candidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m)) || '';
}
function extForMime(mime) {
  if (mime.includes('mp4') || mime.includes('aac')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  return 'webm';
}

/** Playback for a voice note: lazy authenticated fetch, play/pause, seek. */
function AudioPlayer({ conversationId, message }) {
  const t = useT();
  const audioRef = useRef(null);
  const [url, setUrl] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState((message.audio?.durationMs || 0) / 1000);
  const [failed, setFailed] = useState(!message.audio?.available);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const load = async () => {
    const res = await fetch(`/api/v1/chats/${conversationId}/messages/${message.id}/audio`, { credentials: 'include' });
    if (!res.ok) throw new Error('unavailable');
    return URL.createObjectURL(await res.blob());
  };

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!url) {
      try {
        const objectUrl = await load();
        setUrl(objectUrl);
        // Wait a tick for the element to pick up the new src, then play.
        requestAnimationFrame(() => audioRef.current?.play().catch(() => {}));
      } catch {
        setFailed(true);
      }
      return;
    }
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  };

  if (failed) {
    return <span className="tiny" style={{ opacity: 0.8 }}>{t('chats.audioUnavailable')}</span>;
  }

  return (
    <span className="voice-note">
      <button type="button" className="voice-note-btn" onClick={toggle} aria-label={playing ? t('common.pause') : t('common.play')}>
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <span className="voice-note-main">
        <input
          type="range"
          className="voice-note-seek"
          min="0"
          max={duration || 0}
          step="0.1"
          value={Math.min(current, duration || 0)}
          disabled={!url}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (audioRef.current) audioRef.current.currentTime = next;
            setCurrent(next);
          }}
          aria-label={t('chats.voiceMessage')}
        />
        <span className="tiny voice-note-time">{fmtDuration(current * 1000)} / {fmtDuration(duration * 1000)}</span>
      </span>
      <audio
        ref={audioRef}
        src={url || undefined}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCurrent(0); }}
        onTimeUpdate={(e) => setCurrent(e.target.currentTime)}
        onLoadedMetadata={(e) => { if (e.target.duration && Number.isFinite(e.target.duration)) setDuration(e.target.duration); }}
        onError={() => { if (url) setFailed(true); }}
      />
    </span>
  );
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
  const messagesRef = useRef(null);

  // Voice-note recorder state. `preview` holds the finished take until the
  // user sends or deletes it; nothing is uploaded before Send.
  const [recState, setRecState] = useState('idle'); // idle | recording | paused | preview
  const [recSeconds, setRecSeconds] = useState(0);
  const [recUrl, setRecUrl] = useState(null);
  const [recBlob, setRecBlob] = useState(null);
  const [recDurationMs, setRecDurationMs] = useState(0);
  const [canPause, setCanPause] = useState(true);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const secondsRef = useRef(0);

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

  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages.length]);

  // ---- Recorder ------------------------------------------------------------
  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
  };
  const discardRecording = () => {
    try { if (recorderRef.current?.state !== 'inactive') recorderRef.current.stop(); } catch { /* already stopped */ }
    recorderRef.current = null;
    stopTracks();
    if (recUrl) URL.revokeObjectURL(recUrl);
    chunksRef.current = [];
    secondsRef.current = 0;
    setRecSeconds(0);
    setRecBlob(null);
    setRecUrl(null);
    setRecDurationMs(0);
    setRecState('idle');
  };
  // Leaving the conversation (or unmounting) must release the microphone.
  useEffect(() => () => { stopTracks(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { discardRecording(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (recState !== 'recording') return undefined;
    const timer = setInterval(() => {
      secondsRef.current += 1;
      setRecSeconds(secondsRef.current);
    }, 1000);
    return () => clearInterval(timer);
  }, [recState]);

  const finishRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    setRecDurationMs(secondsRef.current * 1000);
    try { recorder.stop(); } catch { stopTracks(); setRecState('idle'); }
  };

  useEffect(() => {
    if (recState === 'recording' && recSeconds >= MAX_VOICE_SECONDS) finishRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recSeconds]);

  const startRecording = async () => {
    setErr(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErr(new Error(t('chats.audioUnsupported')));
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setErr(new Error(e?.name === 'NotAllowedError' ? t('speaking.micDenied') : t('chats.audioUnsupported')));
      return;
    }
    streamRef.current = stream;
    const mime = pickRecorderMime();
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunksRef.current = [];
    secondsRef.current = 0;
    setRecSeconds(0);
    recorder.ondataavailable = (e) => { if (e.data?.size) chunksRef.current.push(e.data); };
    recorder.onstop = () => {
      stopTracks();
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mime || 'audio/webm' });
      chunksRef.current = [];
      if (!blob.size) { setRecState('idle'); return; }
      setRecBlob(blob);
      setRecUrl(URL.createObjectURL(blob));
      setRecState('preview');
    };
    recorder.onerror = () => { stopTracks(); setRecState('idle'); setErr(new Error(t('chats.audioUnsupported'))); };
    setCanPause(typeof recorder.pause === 'function' && typeof recorder.resume === 'function');
    recorderRef.current = recorder;
    try {
      recorder.start(250);
    } catch {
      stopTracks();
      setErr(new Error(t('chats.audioUnsupported')));
      return;
    }
    setRecState('recording');
  };

  const pauseRecording = () => {
    const recorder = recorderRef.current;
    if (recorder?.state === 'recording' && typeof recorder.pause === 'function') {
      recorder.pause();
      setRecState('paused');
    }
  };
  const resumeRecording = () => {
    const recorder = recorderRef.current;
    if (recorder?.state === 'paused' && typeof recorder.resume === 'function') {
      recorder.resume();
      setRecState('recording');
    }
  };

  const sendVoice = async () => {
    if (!id || !recBlob || sending) return;
    setSending(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append('audio', recBlob, `voice.${extForMime(recBlob.type)}`);
      fd.append('durationMs', String(recDurationMs));
      const msg = await api(`/chats/${id}/messages/audio`, { method: 'POST', body: fd });
      setMessages((m) => (m.some((x) => String(x.id) === String(msg.id)) ? m : [...m, { ...msg, mine: true }]));
      if (recUrl) URL.revokeObjectURL(recUrl);
      setRecBlob(null); setRecUrl(null); setRecDurationMs(0); setRecSeconds(0); secondsRef.current = 0;
      setRecState('idle');
      loadList();
    } catch (e2) {
      setErr(e2?.message ? e2 : new Error(t('chats.audioSendFailed')));
    } finally { setSending(false); }
  };

  // ---- Text messages ---------------------------------------------------------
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

  const recordingActive = recState === 'recording' || recState === 'paused';

  return (
    <div className="stack">
      {!connected && (
        <div className="row"><span className="pill pill-warn">{t('chats.reconnecting')}</span></div>
      )}
      <InlineError error={err} />
      <div className={`chat-layout${id ? ' has-active' : ''}`}>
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
              <div className="tiny muted" style={{ marginTop: 2 }}>{c.lastMessagePreview === 'Voice message' ? t('chats.voiceMessage') : (c.lastMessagePreview || t('chats.noPreview'))}</div>
              <div className="tiny muted">{c.lastMessageAt ? fmtDateTime(c.lastMessageAt) : ''}</div>
            </button>
          ))}
        </div>
        <div className="chat-pane">
          {!id ? (
            <Empty title={t('chats.choose')}>{t('chats.chooseHint')}</Empty>
          ) : (
            <>
              <Link className="chat-back" to="/chats"><ArrowLeft size={15} />{t('chats.title')}</Link>
              <div className="messages" ref={messagesRef}>
                {messages.length === 0 && <p className="small muted" style={{ textAlign: 'center' }}>{t('chats.noMessages')}</p>}
                {messages.map((m) => (
                  <div key={m.id} className={`bubble ${m.type?.startsWith('system') ? 'sys' : m.mine ? 'mine' : ''}`}>
                    {m.type === 'system_submission' || m.type === 'system_grade' ? (
                      m.submissionId ? <Link to={`/${session.user.role === 'student' ? 'history' : 'teacher/submissions'}/${m.submissionId}`}>{m.content}</Link> : m.content
                    ) : m.type === 'audio' ? (
                      <>
                        {!m.mine && <div className="tiny" style={{ fontWeight: 700, marginBottom: 2 }}>{m.sender?.fullName}</div>}
                        <AudioPlayer conversationId={id} message={m} />
                        <div className="tiny" style={{ opacity: 0.65, marginTop: 3 }}>{fmtDateTime(m.createdAt)}</div>
                      </>
                    ) : (
                      <>
                        {!m.mine && <div className="tiny" style={{ fontWeight: 700, marginBottom: 2 }}>{m.sender?.fullName}</div>}
                        {m.content}
                        <div className="tiny" style={{ opacity: 0.65, marginTop: 3 }}>{fmtDateTime(m.createdAt)}</div>
                      </>
                    )}
                  </div>
                ))}
              </div>
              <div className="tiny muted" style={{ padding: '0 14px', minHeight: 16 }}>{recordingActive ? '' : typing}</div>

              {recordingActive ? (
                <div className="composer composer-recording" role="group" aria-label={t('chats.recording')}>
                  <span className={`live-dot${recState === 'paused' ? ' paused' : ''}`} aria-hidden="true" />
                  <span className="timer composer-timer" aria-live="polite">{fmtDuration(recSeconds * 1000)}</span>
                  <span className="tiny muted">{recState === 'paused' ? t('speaking.paused') : t('chats.recording')}</span>
                  <span className="composer-rec-actions">
                    {recState === 'recording' ? (canPause && (
                      <button type="button" className="btn btn-ghost btn-icon" onClick={pauseRecording} aria-label={t('chats.pauseRecording')} title={t('chats.pauseRecording')}><Pause size={17} /></button>
                    )) : (
                      <button type="button" className="btn btn-ghost btn-icon" onClick={resumeRecording} aria-label={t('chats.resumeRecording')} title={t('chats.resumeRecording')}><Play size={17} /></button>
                    )}
                    <button type="button" className="btn btn-primary btn-icon" onClick={finishRecording} aria-label={t('chats.stopRecording')} title={t('chats.stopRecording')}><Square size={16} /></button>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={discardRecording} aria-label={t('chats.deleteRecording')} title={t('chats.deleteRecording')}><Trash2 size={17} /></button>
                  </span>
                </div>
              ) : recState === 'preview' ? (
                <div className="composer composer-preview" role="group" aria-label={t('chats.voiceMessage')}>
                  <audio controls src={recUrl || undefined} className="voice-preview-audio" />
                  <span className="tiny muted">{fmtDuration(recDurationMs)}</span>
                  <span className="composer-rec-actions">
                    <button type="button" className="btn btn-ghost btn-icon" onClick={discardRecording} aria-label={t('chats.deleteRecording')} title={t('chats.deleteRecording')}><Trash2 size={17} /></button>
                    <button type="button" className="btn btn-primary btn-icon" onClick={sendVoice} disabled={sending || !recBlob} aria-label={t('chats.sendVoice')} title={t('chats.sendVoice')}><Send size={16} /></button>
                  </span>
                </div>
              ) : (
                <form className="composer" onSubmit={send}>
                  <textarea key={id} rows={1} className="input" placeholder={t('chats.placeholder')} value={text} onChange={(e) => { setText(e.target.value); getSocket().emit('typing', { conversationId: id, typing: true }); const el = e.target; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 140)}px`; }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e); } }} aria-label={t('chats.placeholder')} />
                  {!text.trim() && (
                    <button type="button" className="btn btn-ghost btn-icon composer-mic" onClick={startRecording} aria-label={t('chats.recordVoice')} title={t('chats.recordVoice')}><Mic size={18} /></button>
                  )}
                  <button className="btn btn-primary" disabled={sending || !text.trim()} aria-label={t('chats.sendMessage')}><Send size={16} /></button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
