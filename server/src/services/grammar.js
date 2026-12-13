import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

/**
 * Curated, plain-language explanations keyed by LanguageTool rule id. These make
 * findings explainable even without an LLM configured. When LLM_BASE_URL and
 * LLM_API_KEY are present, explanations are refined server-side.
 */
const RULE_EXPLANATIONS = {
  BASE_FORM: 'After “I”, “you”, “we”, or “they”, the verb takes its base form.',
  HE_VERB_AGR: 'With “he”, “she”, or “it”, the present-tense verb usually ends in -s.',
  SINGULAR_VERB_AGREEMENT: 'The verb must agree with its subject in number.',
  EN_A_VS_AN: 'Use “an” before a vowel sound and “a” before a consonant sound.',
  EN_A_VS_AN_NEW: 'Use “an” before a vowel sound and “a” before a consonant sound.',
  A_PRECEDES_VOWEL_SOUND: 'Use “an” before a word that starts with a vowel sound.',
  ARTICLE_MISSING: 'An article (“a”, “an”, or “the”) is needed before this noun.',
  EN_ARTICLE_MISSING: 'An article (“a”, “an”, or “the”) is needed before this noun.',
  THE_ARTICLE: 'Check whether the definite article “the” belongs here.',
  PREPOSITION_AFTER_VERB: 'This verb takes a different preposition.',
  PREPOSITION_AFTER_VERB_2: 'This verb takes a different preposition.',
  EN_PREPOSITION: 'This preposition does not fit this phrase.',
  MORFOLOGIK_RULE_EN_US: 'This word looks misspelled.',
  EN_SPELL: 'This word looks misspelled.',
  TO_TOO: '“Too” means “also” or “excessively”; “to” is a preposition or infinitive marker.',
  TOO_TO: '“Too” means “also” or “excessively”; “to” is a preposition or infinitive marker.',
  THERE_IS: 'Use “there is” with singular nouns and “there are” with plural nouns.',
  THERE_IS_AGREEMENT: 'Use “there is” with singular nouns and “there are” with plural nouns.',
  DOUBLE_NEGATION: 'English usually allows only one negative in a clause.',
  EN_DOUBLE_NEGATIVE: 'English usually allows only one negative in a clause.',
  WAS_WERE: 'Use “was” with singular subjects and “were” with plural subjects (except “you”).',
  PAST_TENSE: 'Check the past-tense form of this verb.',
  EN_QUOTES: 'Check the quotation marks.',
  UPPERCASE_SENTENCE_START: 'A sentence starts with a capital letter.',
  EN_COMPOUNDS: 'These words are usually written as one word.',
  PHRASE_REPETITION: 'This phrase is repeated.',
  IT_IS: '“It’s” means “it is”; “its” shows possession.',
  YOUR_YOURE: '“You’re” means “you are”; “your” shows possession.',
  THEIR_IS: '“There” points to a place; “their” shows possession.',
};

const IGNORED_RULES = new Set(['EN_QUOTES', 'WHITESPACE_RULE', 'EN_UNPAIRED_BRACKETS', 'COMMA_PARENTHESIS_WHITESPACE', 'SENTENCE_WHITESPACE', 'UPPERCASE_SENTENCE_START']);
const STYLE_CATEGORIES = new Set(['STYLE', 'TYPOGRAPHY', 'REDUNDANCY', 'PLAIN_ENGLISH']);
const SPELLING_CATEGORIES = new Set(['TYPOS', 'CASING', 'MISC']);

function severityFromMatch(match) {
  const confidence = typeof match.confidence === 'number' ? match.confidence : 0.75;
  if (confidence >= 0.85) return 'high';
  if (confidence >= 0.6) return 'medium';
  return 'low';
}

function categoryFromMatch(match) {
  const issueType = match.rule?.issueType || '';
  const cat = match.rule?.category?.id || '';
  if (issueType === 'misspelling' || SPELLING_CATEGORIES.has(issueType) || cat === 'TYPOS') return 'spelling';
  if (cat === 'PUNCTUATION' || issueType === 'typographical') return 'punctuation';
  if (/AGREEMENT|VERB|TENSE/i.test(match.rule?.id || '')) return 'verb_form';
  if (/ARTICLE|^A_|THE_|AN_/i.test(match.rule?.id || '')) return 'articles';
  if (/PREPOSITION/i.test(match.rule?.id || '')) return 'prepositions';
  if (/WORD_ORDER|ORDER/i.test(match.rule?.id || '')) return 'word_order';
  if (/PLURAL|SINGULAR/i.test(match.rule?.id || '')) return 'plural';
  return 'grammar';
}

export function explain(match, category) {
  if (RULE_EXPLANATIONS[match.rule?.id]) return RULE_EXPLANATIONS[match.rule.id];
  const base = match.message || 'This phrase may not follow standard English usage.';
  return base.endsWith('.') ? base : `${base}.`;
}

function overlaps(a, b) {
  return a.start < b.end && b.start < a.end;
}

/**
 * Deterministic analysis against LanguageTool. Never edits the transcript; returns
 * annotations that reference offsets in the original text.
 */
export async function analyzeWithLanguageTool(text) {
  const body = new URLSearchParams({
    text,
    language: env.LANGUAGETOOL_LANGUAGE,
    enabledOnly: 'false',
    level: 'picky',
  });
  if (env.LANGUAGETOOL_API_KEY) body.set('apiKey', env.LANGUAGETOOL_API_KEY);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  let res;
  try {
    res = await fetch(env.LANGUAGETOOL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        ...(env.LANGUAGETOOL_API_KEY ? { 'x-api-key': env.LANGUAGETOOL_API_KEY } : {}),
      },
      body,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    throw new Error(`LanguageTool responded ${res.status}`);
  }
  const data = await res.json();
  const findings = [];
  for (const match of data.matches || []) {
    if (IGNORED_RULES.has(match.rule?.id)) continue;
    if (STYLE_CATEGORIES.has(match.rule?.category?.id)) continue;
    if (match.rule?.isPremium) continue;
    if (match.offset == null || match.length == null || match.length === 0) continue;
    const original = text.slice(match.offset, match.offset + match.length);
    if (!original.trim()) continue;
    const replacement = match.replacements?.[0]?.value ?? '';
    if (!replacement && match.rule?.issueType === 'style') continue;
    const category = categoryFromMatch(match);
    const severity = severityFromMatch(match);
    // Very uncertain suggestions are kept but flagged low, never presented as fact.
    const confidence = typeof match.confidence === 'number' ? match.confidence : severity === 'high' ? 0.9 : 0.65;
    const span = {
      start: match.offset,
      end: match.offset + match.length,
      original,
      suggestion: replacement,
      explanation: explain(match, category),
      category,
      severity,
      confidence,
      ruleId: match.rule?.id || '',
      source: 'ai',
      provider: 'languagetool',
    };
    if (findings.some((f) => overlaps(f, span))) continue; // keep the first, most relevant span
    findings.push(span);
  }
  findings.sort((a, b) => a.start - b.start);
  return findings;
}

/** Optional contextual pass. Only refines explanations; never adds spans. */
export async function refineExplanations(text, findings) {
  if (!env.llmEnabled || findings.length === 0) return findings;
  try {
    const prompt = [
      'You are an English speaking coach for learners. For each numbered issue from a deterministic grammar checker, write one short, friendly sentence (max 25 words) explaining the correction in context. Do not invent new issues. Return strict JSON: {"explanations":[{"index":0,"explanation":"..."}]}',
      `Transcript: ${text.slice(0, 4000)}`,
      ...findings.map((f, i) => `${i}. "${text.slice(f.start, f.end)}" -> "${f.suggestion}" (${f.explanation})`),
    ].join('\n');
    const res = await fetch(`${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.LLM_API_KEY}` },
      body: JSON.stringify({
        model: env.LLM_MODEL || 'gpt-4o-mini',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`LLM ${res.status}`);
    const data = await res.json();
    const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
    for (const item of parsed.explanations || []) {
      const target = findings[item.index];
      if (target && typeof item.explanation === 'string' && item.explanation.length < 400) {
        target.explanation = item.explanation;
        target.provider = 'languagetool+llm';
      }
    }
  } catch (err) {
    logger.warn({ err }, 'llm_explanation_refinement_failed');
  }
  return findings;
}

/** Full pipeline used by the speaking routes. */
export async function analyzeTranscript(text) {
  if (!text || !text.trim()) return { findings: [], provider: 'languagetool' };
  const base = await analyzeWithLanguageTool(text);
  const refined = await refineExplanations(text, base);
  return { findings: refined, provider: env.llmEnabled ? 'languagetool+llm' : 'languagetool' };
}
