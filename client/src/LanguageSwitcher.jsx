import { useLanguage, useT, setLanguage, LANGUAGES } from './i18n.jsx';

/**
 * Compact UZ / RU / EN picker. Used in the top bar and on the sign-in page, so
 * the language can be changed before or after logging in.
 */
export default function LanguageSwitcher({ tone = 'default' }) {
  const lang = useLanguage();
  const t = useT();
  return (
    <select
      className={`lang-select ${tone === 'onDark' ? 'lang-select-dark' : ''}`}
      value={lang}
      onChange={(e) => setLanguage(e.target.value)}
      aria-label={t('common.language')}
      title={t('common.language')}
    >
      {LANGUAGES.map((l) => (
        <option key={l.code} value={l.code}>{l.short}</option>
      ))}
    </select>
  );
}
