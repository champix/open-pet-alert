// The AI account the user may connect. OpenCode talks to it like to any other; without one, its own free models are tried.
import { read, write } from './store.js';

// Models that read photos. "paidIn": where the provider's terms ask apps to use its paid plan (Gemini: EEA, United Kingdom, Switzerland).
const EUROPE = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH GP MQ GF RE YT MF'.split(' ');
export const PROVIDERS = {
  openrouter: { name: 'OpenRouter', env: 'OPENROUTER_API_KEY', models: ['openrouter/google/gemma-4-31b-it:free', 'openrouter/nvidia/nemotron-3.5-super-vl:free', 'openrouter/google/gemma-4-26b-a4b-it:free'], keys: 'https://openrouter.ai/settings/keys', check: { url: 'https://openrouter.ai/api/v1/key', header: 'Authorization', prefix: 'Bearer ' }, paidIn: [] },
  google: { name: 'Google Gemini', env: 'GEMINI_API_KEY', models: ['google/gemini-3.5-flash-lite', 'google/gemini-3.8-flash'], keys: 'https://aistudio.google.com/apikey', check: { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', header: 'x-goog-api-key' }, paidIn: EUROPE },
};

export const validKey = k => typeof k === 'string' && /^[\w.:-]{16,300}$/.test(k);
/** The connected account: { provider, key, at, name, env, models }, or null. */
export function account() {
  const a = read('ai', null);
  return a && Object.hasOwn(PROVIDERS, a.provider) && validKey(a.key) ? { ...PROVIDERS[a.provider], ...a } : null;
}
export const connect = (provider, key) => write('ai', { provider, key, at: Date.now() });
export const disconnect = () => write('ai', null);

/** A pause asked by one AI says nothing about another. */
const who = () => { const a = account(); return a ? `${a.provider}:${a.at}` : 'opencode'; };
export const pausedUntil = state => ((state.aiWith ?? 'opencode') === who() ? state.aiRetryAt ?? 0 : 0);
export const pause = (state, { retryAfterMs, busy }) => Object.assign(state, { aiRetryAt: Date.now() + retryAfterMs, aiWith: who(), aiBusy: !!busy });

/** For the page: never the key. */
export function aiInfo(country) {
  const a = account();
  return { connected: a?.name, providers: Object.entries(PROVIDERS).map(([id, { name, keys, paidIn }]) => ({ id, name, keys, paid: paidIn.includes(country) })) };
}
