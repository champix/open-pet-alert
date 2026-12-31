// Run by GitHub (see .github/workflows/adapters.yml). Tests the recipes received as issues, and prepares the shared list.
//   test   every waiting issue: run the recipe on the real website, then add it (website already approved) or open a pull request
//   index  put adapters/<country>/*.json together in adapters/<country>.json, the file the app reads
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tryRecipe, visitor } from '../src/adapters.js';
import { validShared } from '../src/shared.js';

const ROOT = process.env.OPA_REPO_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), DIR = path.join(ROOT, 'adapters');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const countries = () => fs.readdirSync(DIR, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
const entries = country => fs.readdirSync(path.join(DIR, country)).filter(f => f.endsWith('.json')).sort().map(f => read(path.join(DIR, country, f)));

export function index() {
  for (const c of countries()) fs.writeFileSync(path.join(DIR, `${c}.json`), `[\n${entries(c).filter(validShared).map(e => JSON.stringify(e)).join(',\n')}\n]\n`);
}
/** Websites a person has already accepted. */
export const approved = () => new Set([...read(path.join(ROOT, 'recipes.json')).map(r => r.name), ...countries().flatMap(entries).map(e => e.recipe.name)]);
/** The recipe written in an issue, or null. */
export function fromIssue(body) {
  try { const e = JSON.parse(String(body).match(/```json\r?\n([^\n]{1,8000}?)\r?\n```/)?.[1]); return validShared(e) ? e : null; } catch { return null; }
}
const clean = (s, most = 150) => String(s).replace(/[`@\r\n]/g, ' ').slice(0, most);
export const fileOf = e => `adapters/${e.country}/${e.recipe.name}_${e.species}_${e.lat}_${e.lng}.json`;

export async function test({ github, git, tools = visitor() }) {
  const issues = (await github('GET', '/issues?state=open&labels=adapter&per_page=100')).filter(i => !i.pull_request && !i.labels.some(l => ['tested', 'failed'].includes(l.name)));
  for (const { number: n, body } of issues.reverse()) {
    const say = (text, label) => Promise.all([github('POST', `/issues/${n}/comments`, { body: text }), label && github('POST', `/issues/${n}/labels`, { labels: [label] })]);
    const entry = fromIssue(body);
    if (!entry) { await say('This is not a valid adapter.'); await github('PATCH', `/issues/${n}`, { state: 'closed' }); continue; }
    const cfg = { species: entry.species, lat: entry.lat, lng: entry.lng, country: entry.country, radiusKm: entry.km };
    let recipe, listings;
    try { ({ recipe, listings } = await tryRecipe(entry.recipe, cfg, tools)); } catch (e) {
      const why = clean(e.message, 600);
      await say(`The test did not pass here. Some websites refuse GitHub's computers, so please have a look before closing it.\n\n\`\`\`\n${why}\n\`\`\``, 'failed'); continue;
    }
    const known = approved().has(recipe.name), file = fileOf(entry), text = `${JSON.stringify({ ...entry, recipe }, null, 1)}\n`;
    const result = `Tested on the real website: ${listings.length} listing(s) on the first page, ${listings.filter(l => l.photo).length} with a photo.\n\n\`\`\`\n${listings.slice(0, 6).map(l => clean([l.title, l.place, l.date].filter(Boolean).join(' | '))).join('\n') || 'none today'}\n\`\`\``;
    const title = `Adapter for ${recipe.name} (${entry.country}, ${entry.species})`;
    if (known) {
      git.save('main', { [file]: text }, title, true);
      await say(`${result}\n\nThis website was already approved: added.`); await github('PATCH', `/issues/${n}`, { state: 'closed' });
    } else {
      const branch = `adapter-${n}`;
      git.save(branch, { [file]: text }, title, false);
      await github('POST', '/pulls', { title, head: branch, base: 'main', body: `${result}\n\n**New website: is ${recipe.name} a genuine website about lost and found animals?** Look at ${recipe.search.replace('{page}', '1')}, then merge.\n\nCloses #${n}` });
      await say(`${result}\n\nNew website: waiting for approval.`, 'tested');
    }
  }
}

const run = (...args) => execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] }).toString();
export const realGit = {
  save(branch, files, message, withIndex) {
    if (branch !== 'main') run('checkout', '-q', '-B', branch, 'main');
    for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(ROOT, f)), { recursive: true }); fs.writeFileSync(path.join(ROOT, f), text); }
    if (withIndex) index();
    run('add', 'adapters');
    if (run('status', '--porcelain', 'adapters').trim()) { run('commit', '-q', '-m', message); run('push', '-q', ...(branch === 'main' ? [] : ['--force']), 'origin', branch); }
    if (branch !== 'main') run('checkout', '-q', 'main');
  },
};

if (import.meta.main) {
  if (process.argv[2] === 'index') index();
  else {
    const github = async (method, route, body) => {
      const r = await fetch(`${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}${route}`, { method, body: body && JSON.stringify(body), headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error(`GitHub HTTP ${r.status} ${method} ${route}`);
      return r.json();
    };
    await test({ github, git: realGit });
  }
  process.exit(0);
}
