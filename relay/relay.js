// The one-click door for people without a GitHub account: receives a recipe, opens a GitHub issue with it. It keeps nothing.
// Only standard web functions, so it runs as it is on Cloudflare Workers, Deno Deploy, or a small machine with Bun (see README.md).
// Settings: GITHUB_TOKEN (allowed to open issues on REPO, and nothing else), REPO ("owner/name").
const MOST_BYTES = 6000, PER_HOUR = 5, MOST_WAITING = 60;
const seen = new Map();

/** A few per sender and per hour. Only in memory: no address is ever written down. */
function tooMany(who, now) {
  if (seen.size > 5000) seen.clear();
  const times = (seen.get(who) ?? []).filter(t => now - t < 3_600_000);
  seen.set(who, [...times, now]);
  return times.length >= PER_HOUR;
}

const NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
/** A first look only. The real test is done on GitHub, by running the recipe. */
function check(e) {
  const r = e?.recipe;
  return e?.v === 1 && /^[A-Z]{2}$/.test(e.country) && ['cat', 'dog', 'other'].includes(e.species) && [e.lat, e.lng, e.km].every(Number.isFinite)
    && Object.keys(e).length === 7 && r && typeof r === 'object' && NAME.test(r.name) && r.name.length < 100
    && typeof r.search === 'string' && r.search.startsWith('https://') && typeof r.item === 'string' && !!r.fields?.url;
}

async function handle(request, env, { call = fetch, now = Date.now(), who = request.headers.get('cf-connecting-ip') ?? '' } = {}) {
  const say = (status, message) => new Response(JSON.stringify({ message }), { status, headers: { 'Content-Type': 'application/json' } });
  if (request.method !== 'POST') return say(200, 'Open Pet Alert: recipes are sent here with POST.');
  if (Number(request.headers.get('content-length')) > MOST_BYTES) return say(413, 'too large');
  const text = await request.text();
  if (text.length > MOST_BYTES) return say(413, 'too large');
  let entry;
  try { entry = JSON.parse(text); } catch { return say(400, 'not JSON'); }
  if (!check(entry)) return say(400, 'not a recipe');
  if (tooMany(who, now)) return say(429, 'too many, try again later');
  const github = (path, body) => call(`https://api.github.com/repos/${env.REPO}/issues${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'open-pet-alert-relay', 'Content-Type': 'application/json' } });
  const title = `Adapter: ${entry.recipe.name}, ${entry.species}, ${entry.country} ${entry.lat} ${entry.lng}`;
  const open = await github('?state=open&labels=adapter&per_page=100');
  if (!open.ok) return say(502, 'GitHub does not answer');
  const waiting = await open.json();
  if (waiting.some(i => i.title === title)) return say(200, 'already received');
  if (waiting.length >= MOST_WAITING) return say(503, 'too many are waiting, try again later');
  // JSON.stringify on one line and no backtick: the text cannot leave its block.
  const body = `Sent from the app by a volunteer. It is tested automatically.\n\n\`\`\`json\n${JSON.stringify(entry).replaceAll('`', '\\u0060')}\n\`\`\`\n`;
  const made = await github('', { title, body, labels: ['adapter'] });
  return made.ok ? say(201, 'thank you') : say(502, 'GitHub refused it');
}

// The last argument is for other hosts ("who": the sender's address) and for the tests.
export default { fetch: (request, env, context, options) => handle(request, env, options) };
