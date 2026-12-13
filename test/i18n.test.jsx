import { describe, expect, it } from 'vitest';
import { translate } from '../client/src/i18n.jsx';

// Guards the three-language layer: a missing or broken key would surface here
// instead of showing a raw key to a learner.
const KEYS = [
  'nav.home', 'nav.speaking', 'nav.chats', 'nav.settings',
  'auth.signInTitle', 'auth.username', 'auth.password',
  'home.welcome', 'home.start', 'speaking.yourWords', 'speaking.toTeacher',
  'chats.choose', 'settings.language', 'status.submitted', 'history.play',
];

describe('interface languages', () => {
  it('resolves every core key in Uzbek, Russian and English', () => {
    for (const lang of ['uz', 'ru', 'en']) {
      for (const key of KEYS) {
        const value = translate(lang, key);
        expect(value, `${lang} ${key}`).toBeTruthy();
        expect(value, `${lang} ${key}`).not.toBe(key);
      }
    }
  });

  it('keeps navigation distinct per language', () => {
    expect(translate('uz', 'nav.home')).toBe('Bosh sahifa');
    expect(translate('ru', 'nav.home')).toBe('Главная');
    expect(translate('en', 'nav.home')).toBe('Home');
    expect(translate('uz', 'nav.chats')).toBe('Suhbatlar');
    expect(translate('ru', 'nav.chats')).toBe('Чаты');
  });

  it('fills placeholders', () => {
    expect(translate('en', 'home.welcome', { name: 'Oquvchi1' })).toBe('Welcome, Oquvchi1!');
    expect(translate('uz', 'home.welcome', { name: 'Oquvchi1' })).toContain('Oquvchi1');
    expect(translate('ru', 'home.welcome', { name: 'Oquvchi1' })).toContain('Oquvchi1');
    expect(translate('en', 'history.page', { page: 2, pages: 5 })).toBe('Page 2 of 5');
  });

  it('falls back to English for an unknown language', () => {
    expect(translate('de', 'nav.home')).toBe('Home');
  });
});
