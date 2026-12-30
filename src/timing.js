import { read } from './store.js';

const MINUTE = 60_000;
/** The choices offered for the time between two visits of a website. Never less than an hour. */
export const HOURS = [1, 2, 3, 6, 12, 24];
export const hours = () => { const h = read('settings', {}).hours; return HOURS.includes(h) ? h : 1; };

// Only the latest post of a Facebook page can be read, so by default these are visited more often.
const interval = name => (name === 'facebook.com' && hours() === 1 ? 15 : hours() * 60) * MINUTE;

/** When this website should be visited again. */
export const dueAt = (name, site) => Math.max(site.visited ? site.visited + interval(name) : 0, site.pausedUntil ?? 0);

/** The scheduler only comes by every 15 minutes: a little early is better than a quarter late. */
export const isDue = (name, site) => Date.now() >= (site.pausedUntil ?? 0) && Date.now() >= dueAt(name, site) - Math.min(5 * MINUTE, interval(name) / 12);

/** When the next website is due (0: right away), or null before the first check. */
export function nextCheck() {
  const sites = Object.entries(read('state', {}).sites ?? {});
  return sites.length ? Math.min(...sites.map(([name, site]) => dueAt(name, site))) : null;
}
