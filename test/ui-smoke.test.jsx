// @vitest-environment jsdom
//
// Renders the real application shell for every role in a DOM. This exists
// because a blank white page after sign-in is invisible to API tests: the API
// can be perfectly healthy while a client-side ReferenceError unmounts React.
// Mounting App catches that class of bug (undeclared identifiers, bad hooks,
// crashes in a page's first render).

import { describe, expect, it, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../client/src/api.jsx';
import App from '../client/src/App.jsx';
import { setLanguage } from '../client/src/i18n.jsx';

vi.mock('../client/src/speech-whisper.js', () => ({
  prepareWhisper: async () => {},
  createWhisperLiveSession: async (_context, _stream, callbacks) => {
    global.__whisperLive = callbacks;
    return { finish: async () => {}, dispose() {} };
  },
  transcribeAudioBlob: async (blob) => {
    global.__transcribedBlob = blob;
    return global.__whisperTranscript || '';
  },
  disposeWhisper() {},
}));

// The UI ships in Uzbek by default; this smoke test asserts the English copy,
// so it pins the language before mounting the shell.
setLanguage('en');

const tenant = {
  id: 't1',
  name: 'Harvard Learning Center',
  branding: { welcomeMessage: 'Your practice room is ready.', primary: '#0E5A4A' },
  footer: { label: 'Harvard Learning Center', url: 'https://example.edu' },
  settings: { audioRetentionDays: 30, gradingScaleMax: 10, min: 0 },
};

const users = {
  student: { id: 'u1', firstName: 'Demo', lastName: 'Student', username: 'oquvchi1', role: 'student', appearance: 'light', preferences: {} },
  teacher: { id: 'u2', firstName: 'Demo', lastName: 'Teacher', username: 'alisher', role: 'teacher', appearance: 'light', preferences: {} },
  center_admin: { id: 'u3', firstName: 'Demo', lastName: 'Admin', username: 'alisher', role: 'center_admin', teaches: true, appearance: 'light', preferences: {} },
  super_admin: { id: 'u4', firstName: 'Platform', lastName: 'Owner', username: 'shohrux', role: 'super_admin', appearance: 'light', preferences: {} },
};

const summary = {
  averageScore: 8,
  averageScaleMax: 10,
  gradedCountForAverage: 3,
  totalSpeakings: 4,
  gradedSpeakings: 3,
  drafts: 1,
  trend: [6, 7, 8],
  trendDirection: 'up',
  recent: [],
  pendingReview: 1,
};

function payload(url) {
  const path = url.replace(/^.*\/api\/v1/, '').split('?')[0];
  if (path === '/auth/session') return { authenticated: true, user: users[global.__role], tenant: global.__role === 'super_admin' ? null : tenant, limits: { gradingScaleMax: 10, audioRetentionDays: 30 } };
  if (path === '/speaking/summary') return summary;
  if (path === '/quotes') return { items: [{ text: 'The limits of my language mean the limits of my world.', author: 'Ludwig Wittgenstein', source: 'Tractatus (1921)' }] };
  if (path === '/users/notifications') return { unread: 0, items: [] };
  if (path === '/users/me') return users[global.__role];
  if (path === '/speaking/config')
    return {
      speech: global.__speechStreaming
        ? { provider: 'deepgram', configured: true, streaming: true, message: 'Live transcription is available.' }
        : { provider: 'browser', configured: true, streaming: false, fallback: 'browser', message: 'Browser recognition is available.', deepgramConfigured: false },
      limits: { maxRecordingSeconds: 300, minRecordingSeconds: 10, maxUploadMb: 25, audioRetentionDays: 30, gradingScaleMin: 0, gradingScaleMax: 10 },
      tasks: [],
    };
  if (path === '/speaking/drafts') return { id: 'draft-1', status: 'draft' };
  if (path === '/settings')
    return {
      tenant: {
        ...tenant,
        contact: { email: 'hello@example.edu', phone: '', website: '', address: '' },
        features: { quotes: true, grammarDetection: true, groups: true, analytics: true, teacherCorrections: true },
        settings: { gradingScaleMin: 0, gradingScaleMax: 10, allowDownloads: true, audioRetentionDays: 30, studentEnrollmentCode: 'HARVARD2026' },
      },
      integrationStatus: {
        speech: { provider: 'browser', configured: true, streaming: false, message: 'Browser recognition is available.' },
        grammar: { configured: true, message: 'LanguageTool is reachable.' },
        storage: { configured: true, driver: 'local', note: 'Local disk storage.' },
      },
    };
  if (path === '/admin/health')
    return {
      status: 'ok',
      uptimeSeconds: 600,
      memoryMb: 90,
      database: { state: 'connected', latencyMs: 2 },
      counts: { users: 11, tenants: 2, submissions: 5, messages: 17, grades: 3 },
      integrations: {
        speech: { provider: 'browser', configured: true, streaming: false },
        storage: { driver: 'local', configured: true },
        email: { configured: false },
      },
    };
  if (path === '/users/tasks' || path === '/users/groups/all' || path === '/admin/tenants' || path === '/admin/users' || path === '/users/assignments') return { items: [], total: 0 };
  if (path === '/admin/audit') return { items: [], total: 0, page: 1, pages: 1 };
  if (path === '/analytics/teacher')
    return { totals: { students: 3, pending: 1, graded: 2, average: 7.5 }, distribution: [], queue: [{ id: 's1', title: 'Why I want to study abroad', submittedAt: new Date().toISOString(), student: 'Timur Saidov' }] };
  if (path === '/analytics/tenant')
    return {
      totals: { students: 3, teachers: 2, submissions: 3, pendingReview: 1, graded: 2, averageScore: 7, averageScaleMax: 10 },
      byStatus: { graded: 2, submitted: 1 },
      weeklyVolume: [{ date: '2026-11-29', count: 1 }, { date: '2026-12-03', count: 1 }],
      teacherWorkload: [{ teacherId: 't1', name: 'Nodira Karimova', graded: 1, average: 6 }],
    };
  if (path === '/admin/overview')
    return {
      totals: { tenants: 2, users: 11, submissions: 5, pending: 1 },
      tenants: [
        { id: 't1', name: 'Harvard Learning Center', slug: 'harvard', status: 'active', students: 3, teachers: 2, admins: 1 },
        { id: 't2', name: 'Northside Learning Center', slug: 'northside', status: 'active', students: 2, teachers: 1, admins: 1 },
      ],
      recentAudit: [{ id: 'a1', action: 'user.login', actorRole: 'super_admin', createdAt: new Date().toISOString() }],
    };
  if (path === '/admin/health') return { database: 'ok', queue: 'ok', storage: 'ok', speech: 'not configured', uptimeSeconds: 600, memoryMb: 90 };
  return { items: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 }, total: 0, unread: 0 };
}

const consoleErrors = [];

async function mount(role, path) {
  global.__role = role;
  global.fetch = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => payload(String(url)),
    text: async () => JSON.stringify(payload(String(url))),
  });
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <SessionProvider>
          <App />
        </SessionProvider>
      </MemoryRouter>,
    );
  });
  // Let the session fetch and the page's first data fetch settle.
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return { el, unmount: () => act(() => root.unmount()) };
}

// React 18 reports render errors through console.error; treat them as failures.
const realError = console.error;
console.error = (...args) => { consoleErrors.push(args.map(String).join(' ')); realError(...args); };

afterEach(() => {
  consoleErrors.length = 0;
  global.__speechStreaming = false;
  global.__whisperTranscript = '';
  global.__whisperLive = null;
  global.__transcribedBlob = null;
  document.body.innerHTML = '';
});

describe('application shell renders for every role', () => {
  const cases = [
    ['student', '/', 'Home', 'Welcome, Demo Student!'],
    ['teacher', '/teacher', 'Overview', null],
    ['center_admin', '/admin', 'Overview', null],
    ['super_admin', '/platform', 'Platform overview', null],
  ];

  for (const [role, path, navLabel, heading] of cases) {
    it(`mounts ${role} at ${path} without crashing`, async () => {
      const { el, unmount } = await mount(role, path);
      expect(el.textContent).not.toBe('');
      expect(el.textContent).toContain(navLabel);
      if (heading) expect(el.textContent).toContain(heading);
      await unmount();
    });
  }

  it('keeps the language picker inline with the theme and bell buttons', async () => {
    const { el, unmount } = await mount('student', '/');
    const actions = el.querySelector('.topbar-actions');
    expect(actions).toBeTruthy();
    // Order is theme, notifications, language — the picker sits last and inline.
    expect(actions.lastElementChild?.tagName).toBe('SELECT');
    expect(actions.querySelectorAll('button').length).toBe(2);
    // The learner's name lives in the sidebar footer, not the top bar.
    expect(el.querySelector('.topbar').textContent).not.toContain('Demo Student');
    await unmount();
  });

  it('shows the sign-in form when there is no session', async () => {
    global.__role = 'student';
    global.fetch = async () => ({ ok: false, status: 401, headers: { get: () => 'application/json' }, json: async () => ({ error: { code: 'unauthorized', message: 'Sign in' } }), text: async () => '' });
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <SessionProvider><App /></SessionProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => { await Promise.resolve(); });
    expect(el.textContent.toLowerCase()).toMatch(/sign in|log in|create account/);
    expect(el.textContent).not.toContain('Shohrux!2026');
    expect(el.textContent).not.toContain('Student!2026');
    await act(() => root.unmount());
  });
});

describe('every page route renders for its role', () => {
  const routes = {
    student: ['/', '/speaking', '/history', '/chats', '/settings'],
    teacher: ['/teacher', '/teacher/students', '/teacher/submissions', '/teacher/tasks', '/chats', '/teacher/analytics', '/settings'],
    center_admin: ['/admin', '/admin/students', '/admin/teachers', '/admin/groups', '/admin/submissions', '/admin/analytics', '/admin/branding', '/admin/accounts', '/settings'],
    super_admin: ['/platform', '/platform/tenants', '/platform/users', '/platform/health', '/platform/audit', '/settings'],
  };

  for (const [role, paths] of Object.entries(routes)) {
    for (const path of paths) {
      it(`${role} renders ${path}`, async () => {
        const { el, unmount } = await mount(role, path);
        expect(el.textContent.trim().length).toBeGreaterThan(20);
        expect(el.querySelector('.shell')).not.toBeNull();
        await unmount();
      });
    }
  }
});

describe('speaking recorder', () => {
  it('shows native interim words while the microphone is still recording', async () => {
    const previousMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    const previousAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext');
    const previousSpeechRecognition = Object.getOwnPropertyDescriptor(window, 'SpeechRecognition');
    const previousMediaRecorder = global.MediaRecorder;
    const stream = { getTracks: () => [{ stop() {} }] };

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => stream },
    });
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: class {
        start() { global.__fastRecognizer = this; }
        stop() { this.onend?.(); }
        abort() { this.onend?.(); }
      },
    });
    global.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor() { this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    };

    try {
      const { el, unmount } = await mount('student', '/speaking');
      await act(async () => {
        el.querySelector('.rec-orb').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await act(async () => {
        global.__fastRecognizer.onresult({
          resultIndex: 0,
          results: [{ 0: { transcript: 'hello whats up' }, isFinal: false }],
        });
      });

      expect(el.querySelector('.rec-orb').classList.contains('recording')).toBe(true);
      expect(el.textContent).toContain('hello whats up');
      expect(global.__whisperLive).toBeFalsy();
      await unmount();
    } finally {
      if (previousMediaDevices) Object.defineProperty(navigator, 'mediaDevices', previousMediaDevices);
      else delete navigator.mediaDevices;
      if (previousAudioContext) Object.defineProperty(window, 'AudioContext', previousAudioContext);
      else delete window.AudioContext;
      if (previousSpeechRecognition) Object.defineProperty(window, 'SpeechRecognition', previousSpeechRecognition);
      else delete window.SpeechRecognition;
      if (previousMediaRecorder === undefined) delete global.MediaRecorder;
      else global.MediaRecorder = previousMediaRecorder;
    }
  });

  it('switches to Whisper when native speech returns no words', async () => {
    const previousMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    const previousAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext');
    const previousSpeechRecognition = Object.getOwnPropertyDescriptor(window, 'SpeechRecognition');
    const previousMediaRecorder = global.MediaRecorder;
    const stream = { getTracks: () => [{ stop() {} }] };

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => stream },
    });
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: class {
        start() { global.__slowRecognizer = this; }
        stop() { this.onend?.(); }
        abort() { this.onend?.(); }
      },
    });
    global.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor() { this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    };

    try {
      const { el, unmount } = await mount('student', '/speaking');
      await act(async () => {
        el.querySelector('.rec-orb').click();
        await new Promise((resolve) => setTimeout(resolve, 2600));
      });

      expect(global.__slowRecognizer).toBeTruthy();
      expect(global.__whisperLive).toBeTruthy();
      await act(async () => {
        global.__whisperLive.onText('fallback transcript');
      });
      expect(el.textContent).toContain('fallback transcript');
      await unmount();
    } finally {
      if (previousMediaDevices) Object.defineProperty(navigator, 'mediaDevices', previousMediaDevices);
      else delete navigator.mediaDevices;
      if (previousAudioContext) Object.defineProperty(window, 'AudioContext', previousAudioContext);
      else delete window.AudioContext;
      if (previousSpeechRecognition) Object.defineProperty(window, 'SpeechRecognition', previousSpeechRecognition);
      else delete window.SpeechRecognition;
      if (previousMediaRecorder === undefined) delete global.MediaRecorder;
      else global.MediaRecorder = previousMediaRecorder;
    }
  });

  it('transcribes the stopped audio with Whisper without browser speech recognition', async () => {
    const previousMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    const previousAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext');
    const previousSpeechRecognition = Object.getOwnPropertyDescriptor(window, 'SpeechRecognition');
    const previousMediaRecorder = global.MediaRecorder;
    const previousWebSocket = global.WebSocket;
    const stream = { getTracks: () => [{ stop() {} }] };
    global.__whisperTranscript = 'I like practising English';

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => stream },
    });
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: undefined });
    global.WebSocket = class { static OPEN = 1; static CONNECTING = 0; };
    global.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor() { this.state = 'inactive'; }
      start() {
        this.state = 'recording';
        this.ondataavailable?.({ data: new Blob(['mock audio'], { type: 'audio/webm' }) });
      }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    };

    try {
      const { el, unmount } = await mount('student', '/speaking');
      await act(async () => {
        el.querySelector('.rec-orb').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(el.querySelector('.rec-orb').classList.contains('recording')).toBe(true);
      expect(el.textContent).not.toContain('I like practising English');
      await act(async () => {
        global.__whisperLive.onText('I like practising English');
      });
      expect(el.textContent).toContain('I like practising English');
      await act(async () => {
        [...el.querySelectorAll('button')].find((button) => button.textContent.includes('Stop')).click();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      expect(el.textContent).toContain('I like practising English');
      expect(global.__transcribedBlob?.size).toBeGreaterThan(0);
      await unmount();
    } finally {
      if (previousMediaDevices) Object.defineProperty(navigator, 'mediaDevices', previousMediaDevices);
      else delete navigator.mediaDevices;
      if (previousAudioContext) Object.defineProperty(window, 'AudioContext', previousAudioContext);
      else delete window.AudioContext;
      if (previousSpeechRecognition) Object.defineProperty(window, 'SpeechRecognition', previousSpeechRecognition);
      else delete window.SpeechRecognition;
      if (previousMediaRecorder === undefined) delete global.MediaRecorder;
      else global.MediaRecorder = previousMediaRecorder;
      if (previousWebSocket === undefined) delete global.WebSocket;
      else global.WebSocket = previousWebSocket;
    }
  });

  it('starts audio when waveform setup and preferred MIME types are unavailable', async () => {
    const previousMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    const previousAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext');
    const previousMediaRecorder = global.MediaRecorder;
    const stream = { getTracks: () => [{ stop() {} }] };
    let recorderOptions = 'not-created';

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => stream },
    });
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      value: class { constructor() { throw new Error('waveform unavailable'); } },
    });
    global.MediaRecorder = class {
      static isTypeSupported() { return false; }
      constructor(_stream, options) { recorderOptions = options; this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    };

    try {
      const { el, unmount } = await mount('student', '/speaking');
      await act(async () => {
        el.querySelector('.rec-orb').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(el.querySelector('.rec-orb').classList.contains('recording')).toBe(true);
      expect(recorderOptions).toBeUndefined();
      await unmount();
    } finally {
      if (previousMediaDevices) Object.defineProperty(navigator, 'mediaDevices', previousMediaDevices);
      else delete navigator.mediaDevices;
      if (previousAudioContext) Object.defineProperty(window, 'AudioContext', previousAudioContext);
      else delete window.AudioContext;
      if (previousMediaRecorder === undefined) delete global.MediaRecorder;
      else global.MediaRecorder = previousMediaRecorder;
    }
  });

  it('saves final socket transcription when browser recognition is unavailable', async () => {
    const previousMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    const previousAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext');
    const previousMediaRecorder = global.MediaRecorder;
    const previousWebSocket = global.WebSocket;
    const stream = { getTracks: () => [{ stop() {} }] };

    global.__speechStreaming = true;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => stream },
    });
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
    global.WebSocket = class {
      static OPEN = 1;
      static CONNECTING = 0;
      constructor() { this.readyState = 0; this.listeners = new Set(); this.sent = []; global.__webSocket = this; }
      addEventListener(_type, listener) { this.listeners.add(listener); }
      removeEventListener(_type, listener) { this.listeners.delete(listener); }
      send(data) {
        this.sent.push(data);
        if (typeof data !== 'string') return;
        if (JSON.parse(data).type !== 'finalize') return;
        const event = { data: JSON.stringify({
          type: 'deepgram',
          payload: { is_final: true, speech_final: true, channel: { alternatives: [{ transcript: 'I go to school' }] } },
        }) };
        this.onmessage?.(event);
        this.listeners.forEach((listener) => listener(event));
      }
      open() {
        this.readyState = 1;
        this.onopen?.();
        this.listeners.forEach((listener) => listener({ type: 'open' }));
      }
      close() { this.readyState = 3; }
    };
    global.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor() { this.state = 'inactive'; global.__mediaRecorder = this; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    };

    try {
      const { el, unmount } = await mount('student', '/speaking');
      await act(async () => {
        el.querySelector('.rec-orb').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const audioChunk = new Blob(['recorded audio'], { type: 'audio/webm' });
      global.__mediaRecorder.ondataavailable({ data: audioChunk });
      await act(async () => {
        [...el.querySelectorAll('button')].find((button) => button.textContent.includes('Stop')).click();
        setTimeout(() => global.__webSocket.open(), 0);
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      expect(el.textContent).toContain('I go to school');
      expect(global.__webSocket.sent).toContain(audioChunk);
      await unmount();
    } finally {
      if (previousMediaDevices) Object.defineProperty(navigator, 'mediaDevices', previousMediaDevices);
      else delete navigator.mediaDevices;
      if (previousAudioContext) Object.defineProperty(window, 'AudioContext', previousAudioContext);
      else delete window.AudioContext;
      if (previousMediaRecorder === undefined) delete global.MediaRecorder;
      else global.MediaRecorder = previousMediaRecorder;
      if (previousWebSocket === undefined) delete global.WebSocket;
      else global.WebSocket = previousWebSocket;
    }
  });

  it('falls back to browser transcription when the speech socket fails', async () => {
    const previousMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    const previousAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext');
    const previousSpeechRecognition = Object.getOwnPropertyDescriptor(window, 'SpeechRecognition');
    const previousMediaRecorder = global.MediaRecorder;
    const previousWebSocket = global.WebSocket;
    const stream = { getTracks: () => [{ stop() {} }] };

    global.__speechStreaming = true;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => stream },
    });
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: class {
        start() { global.__recognizer = this; }
        abort() { this.onend?.(); }
      },
    });
    global.WebSocket = class {
      static OPEN = 1;
      static CONNECTING = 0;
      constructor() { this.readyState = 1; global.__webSocket = this; }
      close() { this.readyState = 3; }
      fail() { this.onerror?.(new Error('socket failed')); }
    };
    global.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor() { this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    };

    try {
      const { el, unmount } = await mount('student', '/speaking');
      await act(async () => {
        el.querySelector('.rec-orb').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await act(async () => {
        global.__webSocket.fail();
        await new Promise((resolve) => setTimeout(resolve, 0));
        global.__recognizer.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'fallback words' }, isFinal: true }] });
      });

      expect(el.textContent).toContain('fallback words');
      await unmount();
    } finally {
      if (previousMediaDevices) Object.defineProperty(navigator, 'mediaDevices', previousMediaDevices);
      else delete navigator.mediaDevices;
      if (previousAudioContext) Object.defineProperty(window, 'AudioContext', previousAudioContext);
      else delete window.AudioContext;
      if (previousSpeechRecognition) Object.defineProperty(window, 'SpeechRecognition', previousSpeechRecognition);
      else delete window.SpeechRecognition;
      if (previousMediaRecorder === undefined) delete global.MediaRecorder;
      else global.MediaRecorder = previousMediaRecorder;
      if (previousWebSocket === undefined) delete global.WebSocket;
      else global.WebSocket = previousWebSocket;
    }
  });
});
