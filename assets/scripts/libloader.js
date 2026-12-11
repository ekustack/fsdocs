
'use strict';
/* lib page: fscss.devtem.org/lib?id=<name>
   Shows one library from the FSCSS registry: README, package.json schema and checks, distribution,
   expected behavior, tooling, repository facts.
   Safety: README text is untrusted. It is parsed into nodes and built with createElement and textContent.
   innerHTML is never used. Links allow http, https and mailto only. Images only from GitHub owned hosts.
   Only libraries listed in the official libs.json can be opened. */

const URLS = {
  libs: 'https://raw.githubusercontent.com/fscss-ttr/FSCSS/refs/heads/main/assets/scripts/libs.json',
  cmd: 'https://raw.githubusercontent.com/fscss-ttr/FSCSS/refs/heads/main/xfcmds/cmd.json',
  fscssLatest: 'https://registry.npmjs.org/fscss/latest',
  site: 'https://fscss.devtem.org'
};
const FALLBACK_REMOTES = ['https://github.com/fscss-ttr/st-core.fscss', 'https://github.com/Figsh/Circle-progress.fscss', 'https://github.com/Figsh/counterx.fscss'];
const TABS = ['overview', 'package', 'distribution', 'behavior', 'tooling', 'repository'];
const IMG_HOSTS = new Set(['raw.githubusercontent.com', 'github.com', 'user-images.githubusercontent.com', 'private-user-images.githubusercontent.com', 'camo.githubusercontent.com', 'avatars.githubusercontent.com', 'img.shields.io', 'fscss.devtem.org']);
const MAX_README = 300000, MAX_MODULE = 1500000, MAX_DEPTH = 10, MAX_LINE = 6000;

/* ============================================================ helpers */
const $ = id => document.getElementById(id);

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (/^on/i.test(k)) throw new Error('inline handlers are not allowed');
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    e.append(typeof kid === 'object' && kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}
const fmtBytes = n => n == null ? 'n/a' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
const fmtNum = n => n == null ? 'n/a' : n >= 100000 ? Math.round(n / 1000) + 'k' : n >= 10000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
function ago(iso) {
  const t = Date.parse(iso); if (!t) return 'unknown';
  const d = Math.floor((Date.now() - t) / 864e5);
  if (d < 1) return 'today'; if (d < 31) return d + ' day' + (d === 1 ? '' : 's') + ' ago';
  if (d < 365) { const m = Math.floor(d / 30); return m + ' month' + (m === 1 ? '' : 's') + ' ago'; }
  const y = Math.floor(d / 365); return y + ' year' + (y === 1 ? '' : 's') + ' ago';
}
const parseGH = u => { const m = String(u).trim().match(/github\.com\/([^\/]+)\/([^\/\s]+?)(?:\.git)?\/?$/i); return m ? { owner: m[1], repo: m[2] } : null; };
const stripFscss = s => String(s).toLowerCase().replace(/\.fscss$/, '');
const slug = t => String(t).toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');

/* ============================================================ network with cache and timeout */
async function timed(url, opts = {}, ms = 9000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}
const mem = new Map();
function cacheGet(k, ttl) {
  try { const v = JSON.parse(sessionStorage.getItem('lib:' + k)); if (v && Date.now() - v.t < ttl) return v.d; } catch { /* no storage */ }
  const m = mem.get(k); return m && Date.now() - m.t < ttl ? m.d : undefined;
}
function cacheSet(k, d) { mem.set(k, { t: Date.now(), d }); try { sessionStorage.setItem('lib:' + k, JSON.stringify({ t: Date.now(), d })); } catch { /* quota or private mode */ } }
async function getJSON(url, { ttl = 600000, headers } = {}) {
  const c = cacheGet(url, ttl); if (c !== undefined) return c;
  const r = await timed(url, headers ? { headers } : {});
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, rate: r.status === 403 || r.status === 429 });
  const d = await r.json(); cacheSet(url, d); return d;
}
async function getText(url, { ttl = 600000, max = MAX_README } = {}) {
  const c = cacheGet('t:' + url, ttl); if (c !== undefined) return c;
  const r = await timed(url);
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  let t = await r.text(), truncated = false;
  if (t.length > max) { t = t.slice(0, max); truncated = true; }
  const d = { text: t, truncated }; cacheSet('t:' + url, d); return d;
}
const gh = path => getJSON('https://api.github.com' + path, { ttl: 1800000, headers: { Accept: 'application/vnd.github+json' } });

/* ============================================================ registry and package.json */
async function loadRemotes() {
  try { const j = await getJSON(URLS.libs); if (Array.isArray(j.remotes) && j.remotes.length) return j.remotes.filter(u => parseGH(u)); } catch { /* use fallback */ }
  return FALLBACK_REMOTES;
}
async function fetchPkg(repoUrl) {
  const p = parseGH(repoUrl);
  if (!p) throw new Error('Not a GitHub repository URL');
  for (const br of ['main', 'master']) {
    try {
      const pkg = await getJSON(`https://raw.githubusercontent.com/${p.owner}/${p.repo}/${br}/package.json`);
      return { repoUrl, owner: p.owner, repo: p.repo, branch: br, pkg };
    } catch (e) { if (e.status !== 404) throw e; }
  }
  throw new Error('No package.json on main or master');
}
function validId(id) { return typeof id === 'string' && /^[\w.@\/-]{1,80}$/.test(id) && !id.includes('..'); }
async function findRepo(id, remotes) {
  const key = stripFscss(id).replace(/@.*$/, '');
  const byRepo = remotes.find(u => { const p = parseGH(u); return p && stripFscss(p.repo) === key; });
  if (byRepo) return byRepo;
  const byOwner = remotes.find(u => { const p = parseGH(u); return p && (p.owner + '/' + stripFscss(p.repo)).toLowerCase() === key; });
  if (byOwner) return byOwner;
  const names = await Promise.all(remotes.map(async u => { try { return [u, (await fetchPkg(u)).pkg.name]; } catch { return [u, null]; } }));
  const hit = names.find(([, n]) => n && stripFscss(n) === key);
  return hit ? hit[0] : null;
}
function normPkg(v) {
  const k = v.pkg || {}, f = k.file || {}, u = f.usage || {};
  const str = x => typeof x === 'string' ? x : x && (x.name || x.url) || '';
  const mods = Array.isArray(f.modules) ? f.modules.map(String) : [];
  if (f.remote && !mods.includes(String(f.remote))) mods.push(String(f.remote));
  const raw = Array.isArray(u.helpers) ? u.helpers.map(String) : [];
  const main = f.remote ? String(f.remote) : mods[0] || '';
  return {
    name: String(k.name || v.repo), version: String(k.version ?? '?'), description: String(k.description || ''),
    author: str(k.author) || v.owner, license: String(k.license || ''), repo: str(k.repository) || v.repoUrl, bugs: str(k.bugs),
    keywords: Array.isArray(k.keywords) ? k.keywords.map(String) : [], extension: String(k.extension || ''), fscssRange: String(k.fscss_version || ''),
    blocked: Array.isArray(k.blocked_methods) ? k.blocked_methods.map(String) : [], directive: String(u.directive || ''),
    helperRaw: raw, helpers: raw.map(x => x.split('(')[0].trim()), modules: mods, main,
    imp: main ? main.split('/').pop().replace(/\.x?fscss$/, '') : String(k.name || v.repo), xfcmd: k.xfcmd || f.xfcmd || null
  };
}
async function fetchReadme(v) {
  for (const n of ['README.md', 'readme.md', 'Readme.md']) {
    try { const r = await getText(`https://raw.githubusercontent.com/${v.owner}/${v.repo}/${v.branch}/${n}`); return { ...r, name: n }; }
    catch (e) { if (e.status !== 404) throw e; }
  }
  return null;
}
async function gzipSize(text) {
  try {
    const cs = new CompressionStream('gzip'), w = cs.writable.getWriter();
    w.write(new TextEncoder().encode(text)); w.close();
    return (await new Response(cs.readable).arrayBuffer()).byteLength;
  } catch { return null; }
}
async function fetchModule(v, path) {
  const url = `https://raw.githubusercontent.com/${v.owner}/${v.repo}/${v.branch}/` + encodeURI(String(path).replace(/^\.\//, ''));
  const m = { path, url, ok: false };
  try {
    const r = await getText(url, { max: MAX_MODULE });
    m.ok = true; m.text = r.text; m.truncated = r.truncated;
    m.bytes = new TextEncoder().encode(r.text).length; m.lines = r.text.split('\n').length; m.gz = await gzipSize(r.text);
  } catch (e) { m.status = e.status || 0; m.err = e.message; }
  return m;
}

/* ============================================================ markdown: parse to nodes, never to HTML */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', '#39': "'", '#x27': "'", copy: '\u00a9', reg: '\u00ae', trade: '\u2122', hellip: '\u2026', mdash: '\u2014', ndash: '\u2013' };
const decodeEnt = s => s.replace(/&(amp|lt|gt|quot|apos|nbsp|#39|#x27|copy|reg|trade|hellip|mdash|ndash);/gi, (m, e) => ENT[e.toLowerCase()] ?? m);

function mdLink(u, ctx) {
  u = String(u || '').trim(); if (!u) return null;
  if (u[0] === '#') { let f = u.slice(1); try { f = decodeURIComponent(f); } catch { /* keep */ } return { href: '#md-' + slug(f), internal: true }; }
  let url; try { url = new URL(u, `https://github.com/${ctx.owner}/${ctx.repo}/blob/${ctx.branch}/`); } catch { return null; }
  return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? { href: url.href, internal: false } : null;
}
function mdImage(u, ctx) {
  u = String(u || '').trim(); if (!u) return null;
  let url; try { url = new URL(u, `https://raw.githubusercontent.com/${ctx.owner}/${ctx.repo}/${ctx.branch}/`); } catch { return null; }
  return url.protocol === 'https:' && IMG_HOSTS.has(url.hostname) ? url.href : null;
}

/* ---- inline ---- */
function findRun(s, from, n) { // next run of exactly n backticks at or after from
  for (let i = from; i < s.length; i++) {
    if (s[i] !== '`') continue;
    let j = i; while (s[j] === '`') j++;
    if (j - i === n) return i;
    i = j - 1;
  }
  return -1;
}
function readBracket(s, i) { // s[i] === '[': returns { text, end } with end just after the matching ]
  let d = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '`') { const n = (s.slice(j).match(/^`+/) || [''])[0].length, e = findRun(s, j + n, n); if (e > 0) { j = e + n - 1; continue; } }
    if (c === '[') d++;
    else if (c === ']' && --d === 0) return { text: s.slice(i + 1, j), end: j + 1 };
  }
  return null;
}
function readDest(s, i) { // s[i] === '(': returns { url, title, end }
  let j = i + 1; while (s[j] === ' ') j++;
  let url = '';
  if (s[j] === '<') { const e = s.indexOf('>', j); if (e < 0) return null; url = s.slice(j + 1, e); j = e + 1; }
  else { let d = 0, k = j; for (; k < s.length; k++) { const c = s[k]; if (c === '\\') { k++; continue; } if (/\s/.test(c)) break; if (c === '(') d++; else if (c === ')') { if (d === 0) break; d--; } } url = s.slice(j, k); j = k; }
  while (s[j] === ' ') j++;
  let title = '';
  const q = s[j];
  if (q === '"' || q === "'" || q === '(') { const close = q === '(' ? ')' : q, e = s.indexOf(close, j + 1); if (e < 0) return null; title = s.slice(j + 1, e); j = e + 1; while (s[j] === ' ') j++; }
  return s[j] === ')' ? { url, title, end: j + 1 } : null;
}
const INLINE_TAGS = { b: 'strong', strong: 'strong', i: 'em', em: 'em', code: 'code', kbd: 'kbd', sub: 'sub', sup: 'sup', del: 'del', s: 'del' };
function readTag(s, i) {
  const m = /^<(\/?)([a-zA-Z][\w-]*)((?:\s[^<>]*)?)(\/?)>/.exec(s.slice(i, i + 800));
  if (!m) return null;
  const attrs = {}; for (const a of m[3].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4];
  return { close: !!m[1], name: m[2].toLowerCase(), attrs, self: !!m[4], len: m[0].length };
}
function parseInline(s, refs, depth = 0) {
  if (depth > 6 || s.length > 20000) return [{ t: 'text', v: decodeEnt(s.slice(0, 20000)) }];
  const out = []; let buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', v: decodeEnt(buf) }); buf = ''; } };
  const word = c => c && /[\p{L}\p{N}]/u.test(c);
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      if (s[i + 1] === '\n') { flush(); out.push({ t: 'br' }); i += 2; continue; }
      if (/[\\`*_{}\[\]()#+\-.!|<>~&]/.test(s[i + 1])) { buf += s[i + 1]; i += 2; continue; }
    }
    if (c === '\n') { if (/ {2,}$/.test(buf)) { buf = buf.replace(/ +$/, ''); flush(); out.push({ t: 'br' }); } else { buf = buf.replace(/ +$/, '') + ' '; } i++; while (s[i] === ' ') i++; continue; }
    if (c === '`') {
      const n = (s.slice(i).match(/^`+/) || [''])[0].length, e = findRun(s, i + n, n);
      if (e > 0) { flush(); out.push({ t: 'code', v: s.slice(i + n, e).replace(/\n/g, ' ').replace(/^ (.*[^ ].*) $/, '$1') }); i = e + n; continue; }
      buf += s.slice(i, i + n); i += n; continue;
    }
    if (c === '!' && s[i + 1] === '[') {
      const b = readBracket(s, i + 1);
      if (b) {
        let d = s[b.end] === '(' ? readDest(s, b.end) : null, src, title = '', end;
        if (d) { src = d.url; title = d.title; end = d.end; }
        else if (s[b.end] === '[' || refs) { const r = s[b.end] === '[' ? readBracket(s, b.end) : null, key = (r ? (r.text || b.text) : b.text).toLowerCase(); if (refs && refs[key]) { src = refs[key]; end = r ? r.end : b.end; } }
        if (src != null) { flush(); out.push({ t: 'img', src, alt: b.text.replace(/[*_`\[\]]/g, ''), title }); i = end; continue; }
      }
    }
    if (c === '[') {
      const b = readBracket(s, i);
      if (b) {
        let href, title = '', end;
        const d = s[b.end] === '(' ? readDest(s, b.end) : null;
        if (d) { href = d.url; title = d.title; end = d.end; }
        else if (refs) { const r = s[b.end] === '[' ? readBracket(s, b.end) : null, key = (r ? (r.text || b.text) : b.text).toLowerCase(); if (refs[key]) { href = refs[key]; end = r ? r.end : b.end; } }
        if (href != null) { flush(); out.push({ t: 'link', href, title, c: parseInline(b.text, refs, depth + 1) }); i = end; continue; }
      }
    }
    if (c === '<') {
      const a = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(s.slice(i, i + 600));
      if (a) { flush(); out.push({ t: 'link', href: a[1], title: '', c: [{ t: 'text', v: a[1] }] }); i += a[0].length; continue; }
      const tag = readTag(s, i);
      if (tag) {
        flush();
        if (tag.name === 'br') { out.push({ t: 'br' }); i += tag.len; continue; }
        if (tag.name === 'img' && !tag.close) { out.push({ t: 'img', src: tag.attrs.src || '', alt: decodeEnt(tag.attrs.alt || ''), title: '' }); i += tag.len; continue; }
        if (!tag.close && !tag.self && (tag.name === 'a' || INLINE_TAGS[tag.name])) {
          const closeRe = new RegExp('</' + tag.name + '\\s*>', 'i'), rest = s.slice(i + tag.len), m = closeRe.exec(rest);
          if (m) {
            const inner = parseInline(rest.slice(0, m.index), refs, depth + 1);
            out.push(tag.name === 'a' ? { t: 'link', href: tag.attrs.href || '', title: '', c: inner } : { t: INLINE_TAGS[tag.name] === 'code' ? 'code' : 'tag', name: INLINE_TAGS[tag.name], v: INLINE_TAGS[tag.name] === 'code' ? rest.slice(0, m.index) : undefined, c: inner });
            i += tag.len + m.index + m[0].length; continue;
          }
        }
        i += tag.len; continue; // any other tag is dropped, its text stays
      }
    }
    if ((c === '*' || c === '_') && s[i + 1] === c && !/\s/.test(s[i + 2] || ' ')) {
      let e = i + 2;
      while ((e = s.indexOf(c + c, e)) > 0 && /\s/.test(s[e - 1])) e += 2;
      if (e > 0 && e > i + 2 && !(c === '_' && (word(s[i - 1]) || word(s[e + 2])))) { flush(); out.push({ t: 'strong', c: parseInline(s.slice(i + 2, e), refs, depth + 1) }); i = e + 2; continue; }
    }
    if ((c === '*' || c === '_') && s[i + 1] !== c && !/\s/.test(s[i + 1] || ' ')) {
      let e = i + 1;
      while (e < s.length) { e = s.indexOf(c, e); if (e < 0) break; if (s[e + 1] === c) { e += 2; continue; } if (/\s/.test(s[e - 1])) { e++; continue; } break; }
      if (e > i + 1 && !(c === '_' && (word(s[i - 1]) || word(s[e + 1])))) { flush(); out.push({ t: 'em', c: parseInline(s.slice(i + 1, e), refs, depth + 1) }); i = e + 1; continue; }
    }
    if (c === '~' && s[i + 1] === '~' && !/\s/.test(s[i + 2] || ' ')) {
      const e = s.indexOf('~~', i + 2);
      if (e > i + 2) { flush(); out.push({ t: 'del', c: parseInline(s.slice(i + 2, e), refs, depth + 1) }); i = e + 2; continue; }
    }
    if (c === 'h' && !word(s[i - 1]) && /^https?:\/\//i.test(s.slice(i, i + 8))) {
      const m = /^https?:\/\/[^\s<>\]]+/i.exec(s.slice(i, i + 2000));
      if (m) {
        let u = m[0]; while (/[.,;:!?'"]$/.test(u) || (u.endsWith(')') && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length)) u = u.slice(0, -1);
        flush(); out.push({ t: 'link', href: u, title: '', c: [{ t: 'text', v: u }] }); i += u.length; continue;
      }
    }
    buf += c; i++;
  }
  flush();
  return out;
}
const inlineText = nodes => nodes.map(n => n.t === 'text' || n.t === 'code' ? n.v : n.c ? inlineText(n.c) : n.t === 'img' ? n.alt : '').join('');

/* ---- blocks ---- */
const LIST_RE = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const HR_RE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const TABLE_DELIM = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const indentOf = l => l.match(/^ */)[0].length;
const tagsOnly = l => /^\s*(?:<\/?[a-zA-Z][^>]*>\s*)+$/.test(l) && !/<(?:img|a)[\s>]/i.test(l);
function splitRow(l) {
  let t = l.trim(); if (t.startsWith('|')) t = t.slice(1); if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  const cells = []; let cur = '';
  for (let i = 0; i < t.length; i++) { if (t[i] === '\\' && t[i + 1] === '|') { cur += '|'; i++; } else if (t[i] === '|') { cells.push(cur.trim()); cur = ''; } else cur += t[i]; }
  cells.push(cur.trim()); return cells;
}
function isBlockStart(l) {
  return FENCE_RE.test(l) || /^ {0,3}#{1,6}(\s|$)/.test(l) || HR_RE.test(l) || /^ {0,3}>/.test(l) || (LIST_RE.test(l) && l.replace(LIST_RE, '$4').trim() !== '');
}
function parseBlocks(lines, depth, refs) {
  if (depth > MAX_DEPTH) return [{ t: 'p', c: [{ t: 'text', v: lines.join(' ').trim().slice(0, 2000) }] }];
  const out = []; let i = 0;
  while (i < lines.length) {
    let line = lines[i].length > MAX_LINE ? lines[i].slice(0, MAX_LINE) : lines[i], m;
    if (!line.trim()) { i++; continue; }
    if ((m = FENCE_RE.exec(line))) {
      const ch = m[1][0], len = m[1].length, ind = indentOf(line), body = []; i++;
      const close = new RegExp('^ {0,3}' + (ch === '`' ? '`' : '~') + '{' + len + ',}\\s*$');
      while (i < lines.length && !close.test(lines[i])) { body.push(lines[i].slice(Math.min(ind, indentOf(lines[i])))); i++; }
      i++; out.push({ t: 'code', lang: (m[2] || '').slice(0, 20), v: body.join('\n') }); continue;
    }
    if ((m = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*$/.exec(line))) { out.push({ t: 'h', n: m[1].length, c: parseInline((m[2] || '').replace(/\s+#+\s*$/, ''), refs) }); i++; continue; }
    if (HR_RE.test(line)) { out.push({ t: 'hr' }); i++; continue; }
    if (/^ {0,3}>/.test(line)) {
      const q = []; while (i < lines.length && /^ {0,3}>/.test(lines[i])) { q.push(lines[i].replace(/^ {0,3}> ?/, '')); i++; }
      out.push({ t: 'quote', c: parseBlocks(q, depth + 1, refs) }); continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_DELIM.test(lines[i + 1]) && lines[i + 1].includes('-') && splitRow(lines[i + 1]).length === splitRow(line).length) {
      const head = splitRow(line), align = splitRow(lines[i + 1]).map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '');
      i += 2; const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { const r = splitRow(lines[i]); while (r.length < head.length) r.push(''); rows.push(r.slice(0, head.length).map(x => parseInline(x, refs))); i++; if (rows.length > 500) break; }
      out.push({ t: 'table', align, head: head.map(x => parseInline(x, refs)), rows }); continue;
    }
    if ((m = LIST_RE.exec(line)) && !HR_RE.test(line)) {
      const base = m[1].length, ordered = /\d/.test(m[2]), start = ordered ? parseInt(m[2]) : 1, items = [];
      while (i < lines.length) {
        const lm = LIST_RE.exec(lines[i]);
        if (!lm || Math.abs(lm[1].length - base) > 1 || /\d/.test(lm[2]) !== ordered || HR_RE.test(lines[i])) break;
        const contentIndent = lm[1].length + lm[2].length + (lm[3].length || 1), body = [lm[4]]; i++;
        while (i < lines.length) {
          const l = lines[i];
          if (!l.trim()) { let k = i; while (k < lines.length && !lines[k].trim()) k++; if (k < lines.length && indentOf(lines[k]) > base + 1 && !(LIST_RE.test(lines[k]) && indentOf(lines[k]) <= base + 1)) { body.push(''); i++; continue; } break; }
          if (indentOf(l) > base + 1) { body.push(l.slice(Math.min(contentIndent, indentOf(l)))); i++; continue; }
          if (!LIST_RE.test(l) && !isBlockStart(l) && body[body.length - 1].trim()) { body.push(l.trim()); i++; continue; }
          break;
        }
        let task = null, first = body[0]; const t = /^\[( |x|X)\]\s+/.exec(first);
        if (t) { task = t[1] !== ' '; body[0] = first.slice(t[0].length); }
        items.push({ task, c: parseBlocks(body, depth + 1, refs) });
        if (items.length > 400) break;
      }
      out.push({ t: ordered ? 'ol' : 'ul', start, items }); continue;
    }
    if (tagsOnly(line)) { i++; continue; }
    const para = [line]; i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i]) && !tagsOnly(lines[i])) {
      if (/^ {0,3}(=+|-+)\s*$/.test(lines[i])) { const lv = lines[i].trim()[0] === '=' ? 1 : 2; out.push({ t: 'h', n: lv, c: parseInline(para.join('\n').trim(), refs) }); i++; para.length = 0; break; }
      if (lines[i].includes('|') && lines[i + 1] && TABLE_DELIM.test(lines[i + 1]) && lines[i + 1].includes('-')) break;
      para.push(lines[i].length > MAX_LINE ? lines[i].slice(0, MAX_LINE) : lines[i]); i++;
    }
    if (para.length) out.push({ t: 'p', c: parseInline(para.join('\n').trim(), refs) });
  }
  return out;
}
function parseMarkdown(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').replace(new RegExp('<!' + '--[\\s\\S]*?--' + '>', 'g'), '').split('\n'), refs = {}, kept = [];
  let fence = null;
  for (const l of lines) {
    const f = FENCE_RE.exec(l);
    if (f && (!fence || (f[1][0] === fence[0] && f[1].length >= fence.length && !f[2]))) { fence = fence ? null : f[1]; kept.push(l); continue; }
    const d = !fence && /^ {0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s+["'(].*)?\s*$/.exec(l);
    if (d) { refs[d[1].toLowerCase()] = d[2]; continue; }
    kept.push(l);
  }
  return { blocks: parseBlocks(kept, 0, refs), refs };
}

/* ---- render nodes to DOM ---- */
function renderInline(nodes, ctx) {
  const frag = document.createDocumentFragment();
  for (const n of nodes) {
    if (n.t === 'text') frag.append(document.createTextNode(n.v));
    else if (n.t === 'code') frag.append(h('code', { text: n.v }));
    else if (n.t === 'br') frag.append(h('br'));
    else if (n.t === 'strong' || n.t === 'em' || n.t === 'del') frag.append(h(n.t, null, renderInline(n.c, ctx)));
    else if (n.t === 'tag') frag.append(h(n.name, null, renderInline(n.c, ctx)));
    else if (n.t === 'img') {
      const src = mdImage(n.src, ctx);
      frag.append(src ? h('img', { src, alt: n.alt, title: n.title || null, loading: 'lazy', referrerpolicy: 'no-referrer', class: 'md-img' }) : h('span', { class: 'md-blocked', text: '[image: ' + (n.alt || 'blocked') + ']' }));
    } else if (n.t === 'link') {
      const l = mdLink(n.href, ctx), kids = renderInline(n.c, ctx);
      frag.append(l ? h('a', { href: l.href, title: n.title || null, ...(l.internal ? { 'data-md-anchor': '1' } : { target: '_blank', rel: 'noopener noreferrer nofollow ugc' }) }, kids) : kids);
    }
  }
  return frag;
}
function renderBlocks(blocks, ctx, hs) {
  const frag = document.createDocumentFragment();
  for (const b of blocks) {
    if (b.t === 'p') frag.append(h('p', null, renderInline(b.c, ctx)));
    else if (b.t === 'h') {
      let id = 'md-' + (slug(inlineText(b.c)) || 'section'); const base = id; let k = 1; while (hs.ids.has(id)) id = base + '-' + k++;
      hs.ids.add(id); hs.list.push({ n: b.n, id, text: inlineText(b.c) });
      frag.append(h('h' + b.n, { id }, renderInline(b.c, ctx)));
    }
    else if (b.t === 'code') frag.append(h('div', { class: 'md-code' }, h('div', { class: 'md-code-bar' }, h('span', { text: b.lang || 'text' }), h('button', { type: 'button', class: 'copy-btn', 'data-copy-code': '1', text: 'Copy' })), h('pre', null, h('code', { text: b.v }))));
    else if (b.t === 'quote') frag.append(h('blockquote', null, renderBlocks(b.c, ctx, hs)));
    else if (b.t === 'hr') frag.append(h('hr'));
    else if (b.t === 'ul' || b.t === 'ol') {
      frag.append(h(b.t, { start: b.t === 'ol' && b.start !== 1 ? b.start : null }, b.items.map(it => {
        const tight = it.c.length === 1 && it.c[0].t === 'p';
        return h('li', { class: it.task === null ? null : 'task' }, it.task === null ? null : h('input', { type: 'checkbox', disabled: true, checked: it.task || null }), tight ? renderInline(it.c[0].c, ctx) : renderBlocks(it.c, ctx, hs));
      })));
    }
    else if (b.t === 'table') {
      const cell = (tag, c, i) => h(tag, { style: b.align[i] ? 'text-align:' + b.align[i] : null }, renderInline(c, ctx));
      frag.append(h('div', { class: 'md-table' }, h('table', null, h('thead', null, h('tr', null, b.head.map((c, i) => cell('th', c, i)))), h('tbody', null, b.rows.map(r => h('tr', null, r.map((c, i) => cell('td', c, i))))))));
    }
  }
  return frag;
}
function renderMarkdown(src, ctx) {
  const { blocks } = parseMarkdown(src), hs = { ids: new Set(), list: [] };
  return { frag: renderBlocks(blocks, ctx, hs), headings: hs.list };
}

/* ============================================================ source analysis */
const stripComments = s => String(s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\n)[ \t]*\/\/[^\n]*/g, '$1');
function splitTop(s) { // split on commas that are not inside parentheses
  const out = []; let d = 0, cur = '';
  for (const c of s) { if (c === '(') d++; else if (c === ')') d--; if (c === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += c; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const parseParam = p => { const i = p.indexOf(':'); return i < 0 ? { name: p.trim(), def: null } : { name: p.slice(0, i).trim(), def: p.slice(i + 1).trim() }; };
const FEATURES = [
  ['define', 'Mixins', '@define declares a reusable block, called as @name(...)', /@define\s+[\w-]+/g],
  ['use', 'Parameters', '@use(param) inserts the value a caller passed in', /@use\(/g],
  ['arr', 'Arrays', 'Data arrays declared with @arr and read with @arr.name', /@arr\s+[\w-]+|@arr\./g],
  ['obj', 'Objects', 'Key and value objects declared with @obj', /@obj\s+[\w-]+|@obj\./g],
  ['event', 'Events', 'Conditional logic written as @event with if and return', /@event\s+[\w-]+|@event\./g],
  ['fun', 'Functions', 'Reusable calculations declared with @fun', /@fun\s*\(/g],
  ['random', 'Random values', '@random picks a value when the CSS is compiled, so builds can differ', /@random\s*\(/g],
  ['pattern', 'Pattern matching', 'pattern() and @match turn plain sentences into declarations', /\bpattern\s*\(|@match\s*\(/g],
  ['import', 'Imports', 'Pulls in other FSCSS modules with @import', /@import\s*\(/g],
  ['exec', 'exec()', 'exec() runs a built in action while compiling', /\bexec\s*\(/g],
  ['num', 'Math', 'num() evaluates arithmetic at compile time', /\bnum\s*\(/g],
  ['count', 'Loops and counts', 'count() and similar helpers generate repeated rules', /\bcount\s*\(/g],
  ['inline', 'String building', 'inline() builds CSS text from parts', /\binline\s*\(/g],
  ['vars', 'Variables', '$name: value; declares a variable, $name! reads it', /\$[a-zA-Z_][\w-]*\s*:/g],
  ['prefix', 'Vendor prefix shorthand', '-*-property adds vendor prefixed copies', /-\*-[\w-]+\s*:/g],
  ['multi', 'Multi property shorthand', '%n(a, b [: value]) sets several properties at once', /%\d+\s*\(/g],
  ['keyframes', 'Multi element keyframes', '$(@keyframes ...) animates several elements together', /\$\(\s*@keyframes/g],
  ['props', 'CSS custom properties', 'Declares --custom-properties you can override', /--[\w-]+\s*:/g],
  ['media', 'Media queries', 'Responsive rules with @media', /@media\b/g],
  ['css-keyframes', 'CSS keyframes', 'Plain CSS @keyframes animations', /@keyframes\b/g],
  ['calc', 'calc(), clamp(), min(), max()', 'CSS math functions in the output', /\b(?:calc|clamp|min|max)\s*\(/g]
];
function analyzeSource(text) {
  const code = stripComments(text), defines = [];
  for (const m of code.matchAll(/@define\s+([\w-]+)\s*(?:\(([^)]*)\))?/g)) defines.push({ name: m[1], params: splitTop(m[2] || '').map(parseParam) });
  const features = [];
  for (const [key, label, desc, re] of FEATURES) { const n = (code.match(re) || []).length; if (n) features.push({ key, label, desc, count: n }); }
  const propNames = [...new Set([...code.matchAll(/--([\w-]+)\s*:/g)].map(m => m[1]))];
  const imports = [...code.matchAll(/@import\s*\(([^\n]*?)\)\s*(?=\n|$|[;@.#a-zA-Z])/g)].map(m => (/from\s+(\S+?)\s*\)?$/.exec(m[1]) || /exec\(\s*["']?([^"')\s]+)/.exec(m[1]) || [])[1]).filter(Boolean);
  const req = /requires?\s+fscss\s*(?:>=|\u2265|v)?\s*(\d+(?:\.\d+){1,2})/i.exec(String(text).slice(0, 3000));
  return { defines, features, propNames, imports, requires: req ? req[1] : null, random: features.some(f => f.key === 'random'), lines: String(text).split('\n').length };
}
function mergeAnalysis(list) {
  const a = { defines: [], features: [], propNames: [], imports: [], requires: null, random: false, lines: 0 }, by = new Map();
  for (const x of list) {
    a.defines.push(...x.defines); a.imports.push(...x.imports); a.lines += x.lines; a.random = a.random || x.random; a.requires = a.requires || x.requires;
    for (const p of x.propNames) if (!a.propNames.includes(p)) a.propNames.push(p);
    for (const f of x.features) { const e = by.get(f.key); if (e) e.count += f.count; else by.set(f.key, { ...f }); }
  }
  a.features = [...by.values()];
  return a;
}
function propGroups(names) {
  const g = new Map();
  for (const n of names) { const k = '--' + n.split('-').slice(0, 2).join('-'); g.set(k, (g.get(k) || 0) + 1); }
  return [...g.entries()].sort((x, y) => y[1] - x[1]);
}

/* ============================================================ semver, snippets, checks */
const pv = s => String(s).replace(/^[^\d]*/, '').split('.').map(n => parseInt(n) || 0);
const cmp = (a, b) => { a = pv(a); b = pv(b); for (let i = 0; i < 3; i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };
function satisfies(v, range) {
  range = String(range || '').trim();
  if (!range || range === '*') return true;
  return range.split('||').some(part => part.trim().split(/\s+/).every(c => {
    const m = c.match(/^(>=|<=|>|<|\^|~|=)?v?(\d[\w.\-]*)$/); if (!m) return true;
    const op = m[1] || '=', r = m[2], rv = pv(r);
    if (op === '^') { const hi = rv[0] > 0 ? [rv[0] + 1, 0, 0] : rv[1] > 0 ? [0, rv[1] + 1, 0] : [0, 0, rv[2] + 1]; return cmp(v, r) >= 0 && cmp(v, hi.join('.')) < 0; }
    if (op === '~') return cmp(v, r) >= 0 && cmp(v, [rv[0], rv[1] + 1, 0].join('.')) < 0;
    const d = cmp(v, r); return op === '>=' ? d >= 0 : op === '<=' ? d <= 0 : op === '>' ? d > 0 : op === '<' ? d < 0 : d === 0;
  }));
}
const rangeMin = r => { const m = /\d+(?:\.\d+){0,2}/.exec(String(r || '')); return m ? m[0] : null; };
function helperBody(raw) { // same rule the xfcmd CLI uses for snippets
  const m = String(raw).trim().match(/^([\w-]+)\s*(?:\((.*)\))?$/); if (!m) return null;
  const ps = (m[2] || '').split(',').map(s => s.trim()).filter(Boolean);
  const ph = ps.map((p, i) => { const [n, ...d] = p.split(':'), def = (d.join(':').trim() || n.trim()).replace(/[\\$}]/g, '\\$&'); return '${' + (i + 1) + ':' + def + '}'; });
  return { name: m[1], body: '@' + m[1] + '(' + (ph.length ? ph.join(', ') : '$0') + ')' };
}
function runChecks(S) {
  const { info, mods, an, latest } = S, L = [], add = (lvl, msg) => L.push({ lvl, msg });
  S.v.pkg.name ? add('ok', 'name: ' + info.name) : add('warn', 'package.json has no name, using the repository name');
  S.v.pkg.version != null ? add('ok', 'version: ' + info.version) : add('warn', 'package.json has no version');
  info.description ? add('ok', 'description present') : add('warn', 'no description');
  info.extension === 'fscss' ? add('ok', 'extension: fscss') : add('warn', 'extension should be "fscss"' + (info.extension ? ', found "' + info.extension + '"' : ''));
  if (info.fscssRange) {
    const cv = latest || '1.2.6';
    satisfies(cv, info.fscssRange) ? add('ok', 'works with fscss ' + cv + ' (needs ' + info.fscssRange + ')') : add('warn', 'needs fscss ' + info.fscssRange + ' but the latest is ' + cv);
  } else add('warn', 'no fscss_version range');
  if (info.directive) {
    const pre = info.directive.replace('*', ''), bad = info.helpers.filter(x => !x.startsWith(pre));
    bad.length ? add('warn', 'helpers outside directive ' + info.directive + ': ' + bad.join(', ')) : add('ok', 'directive ' + info.directive + ' matches every helper');
  }
  if (!info.modules.length) add('fail', 'file.modules and file.remote are missing');
  for (const m of mods) m.ok ? add('ok', 'module ' + m.path + ' loads (' + fmtBytes(m.bytes) + ')') : add('fail', 'module ' + m.path + ': ' + (m.status ? 'HTTP ' + m.status : m.err || 'could not load'));
  if (an && mods.some(m => m.ok)) {
    const defined = new Set(an.defines.map(d => d.name)), listed = new Set(info.helpers);
    const notDefined = info.helpers.filter(x => !defined.has(x)), notListed = [...defined].filter(x => !listed.has(x));
    if (info.helpers.length) notDefined.length ? add('warn', 'listed in package.json but not defined in the source: ' + notDefined.join(', ')) : add('ok', 'all ' + info.helpers.length + ' listed helpers are defined in the source');
    else add('warn', 'no helpers listed in file.usage.helpers');
    if (notListed.length) add('warn', notListed.length + ' helper' + (notListed.length === 1 ? ' is' : 's are') + ' defined in the source but missing from package.json: ' + notListed.join(', '));
    const min = rangeMin(info.fscssRange);
    if (an.requires && min && cmp(min, an.requires) < 0) add('warn', 'package.json allows fscss ' + min + ' but the module header says it needs ' + an.requires);
    const used = info.blocked.filter(b => new RegExp('(^|[^\\w-])' + b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\(').test(S.code || ''));
    if (used.length) add('warn', 'uses blocked methods: ' + used.join(', '));
  }
  info.xfcmd ? add('ok', 'ships xfcmd enable and disable scripts') : add('warn', 'no xfcmd field, enabling uses the default script');
  return L;
}

/* ============================================================ expected behavior, derived from the source */
function deriveBehavior(S) {
  const { info, an, mods } = S, L = [], add = (lvl, text) => L.push({ lvl, text });
  if (!an || !mods.some(m => m.ok)) { add('warn', 'The module source could not be loaded, so behavior cannot be derived.'); return L; }
  const n = an.defines.length;
  add('info', n + ' helper' + (n === 1 ? '' : 's') + ' defined. Each one is a mixin: call it as @name(args) inside a rule or at the top level, and it expands to CSS when compiled.');
  const selectorArgs = an.defines.filter(d => d.params.some(p => p.def && /^[.#:\[]|^(body|html)$/.test(p.def)));
  if (selectorArgs.length) add('info', selectorArgs.length + ' helper' + (selectorArgs.length === 1 ? ' takes' : 's take') + ' a selector argument with a default (for example ' + selectorArgs[0].name + '(' + selectorArgs[0].params.map(p => p.def ? p.name + ':' + p.def : p.name).join(', ') + ')). You pick the class names, or keep the defaults.');
  const arrays = an.features.find(f => f.key === 'arr');
  if (arrays) add('info', 'It reads arrays you declare with @arr name[...] and passes the name to a helper. The helpers do not take raw lists.');
  if (an.propNames.length) { const g = propGroups(an.propNames).slice(0, 4).map(x => x[0] + ' (' + x[1] + ')').join(', '); add('info', 'It sets ' + an.propNames.length + ' CSS custom properties: ' + g + '. Override them after the import to theme it.'); }
  if (an.random) add('warn', 'It uses @random. The compiled CSS can be different on every compile, so do not rely on identical output between builds.');
  else add('ok', 'No random values detected. The same input compiles to the same CSS.');
  if (an.imports.length) add('info', 'It imports other modules: ' + [...new Set(an.imports)].join(', ') + '. Those load as well.');
  else add('ok', 'No imports detected. It is self contained.');
  if (an.requires) add('info', 'The module header asks for FSCSS ' + an.requires + ' or newer.');
  if (info.blocked.length) add('info', 'Methods blocked by the package: ' + info.blocked.join(', ') + '.');
  const total = mods.filter(m => m.ok).reduce((a, m) => a + m.bytes, 0), gz = mods.filter(m => m.ok && m.gz != null).reduce((a, m) => a + m.gz, 0);
  add('info', 'Source size is ' + fmtBytes(total) + (gz ? ' (' + fmtBytes(gz) + ' gzipped)' : '') + '. This is the FSCSS source, not the compiled output. Only the helpers you call end up in your CSS.');
  return L;
}

/* ============================================================ page state and small UI helpers */
const S = { id: null, repoUrl: null, v: null, info: null, readme: null, readmeErr: null, mods: [], modsLoaded: false, an: null, code: '', api: null, apiErr: null, release: null, latest: null, cmd: null };
const SCHEMA = [
  ['name', 'required', 'Library name. This page and the registry look libraries up by it.'],
  ['version', 'required', 'Library version, shown on cards and in xfcmd libs.'],
  ['description', 'recommended', 'One line summary used in search.'],
  ['extension', 'recommended', 'Should be "fscss".'],
  ['fscss_version', 'recommended', 'FSCSS versions the module supports, as a semver range.'],
  ['blocked_methods', 'optional', 'Methods the module must not use.'],
  ['repository', 'recommended', 'Source repository, as a string or { url }.'],
  ['bugs', 'optional', 'Issue tracker, as a string or { url }.'],
  ['author', 'recommended', 'Author name, as a string or { name }.'],
  ['license', 'recommended', 'SPDX license id such as MIT.'],
  ['keywords', 'recommended', 'Search keywords.'],
  ['file.usage.directive', 'recommended', 'Prefix every helper starts with, for example st-*.'],
  ['file.usage.helpers', 'recommended', 'Helper signatures. Defaults in a signature become snippet placeholders.'],
  ['file.modules', 'required', 'FSCSS files that make up the library, relative to the repository root.'],
  ['file.remote', 'required', 'Main module. Its file name without the extension is the import name.'],
  ['xfcmd', 'optional', 'Enable and disable scripts for the xfcmd CLI and the IDE.']
];
const getPath = (o, p) => p.split('.').reduce((a, k) => a == null ? undefined : a[k], o);
const rawUrl = (v, path) => `https://raw.githubusercontent.com/${v.owner}/${v.repo}/${v.branch}/` + encodeURI(String(path).replace(/^\.\//, ''));
const icon = n => h('i', { class: 'fas ' + n, 'aria-hidden': 'true' });
const note = (cls, ...k) => h('p', { class: 'note ' + (cls || '') }, ...k);
const loading = text => h('p', { class: 'muted', text: text || 'Loading...' });
const panel = n => $('tab-' + n);
const fill = (el, ...kids) => { el.replaceChildren(...kids.flat(Infinity).filter(x => x != null && x !== false)); };
const section = (title, ...kids) => h('section', { class: 'block' }, h('h2', { text: title }), ...kids);
const importLine = (info, sel) => `@import((${sel || '*'}) from ${info.imp})`;
const ideUrl = info => URLS.site + '/ide#code=' + encodeURIComponent(importLine(info) + '\n');
const copyRow = (label, value) => h('div', { class: 'copy-row' }, label ? h('span', { class: 'copy-label', text: label }) : null, h('code', { text: value }), h('button', { type: 'button', class: 'copy-btn', 'data-copy': value, text: 'Copy' }));

let toastTimer;
function toast(msg) { const t = $('toast'); if (!t) return; t.textContent = msg; t.className = 'toast show'; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast'; }, 1800); }
async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); if (btn) { const o = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = o; }, 1200); } else toast('Copied'); }
  catch { toast('Copy is blocked by the browser'); }
}

/* ============================================================ meta tags and structured data */
function setMeta(info) {
  const url = URLS.site + '/lib?id=' + encodeURIComponent(S.id), title = info.name + ' | FSCSS Library', desc = (info.description || info.name + ' is an FSCSS library.') + ' Package details, README, distribution and tooling on FSCSS.';
  document.title = title;
  const set = (id, attr, val) => { const e = $(id); if (e) e.setAttribute(attr, val); };
  set('metaDesc', 'content', desc.slice(0, 300)); set('canon', 'href', url); set('ogTitle', 'content', title); set('ogDesc', 'content', desc.slice(0, 300)); set('ogUrl', 'content', url);
  set('metaRobots', 'content', 'index, follow');
  const ld = $('ld');
  if (ld) ld.textContent = JSON.stringify({ '@context': 'https://schema.org', '@type': 'SoftwareSourceCode', name: info.name, description: info.description, version: info.version, codeRepository: S.repoUrl, programmingLanguage: 'FSCSS', license: info.license || undefined, author: { '@type': 'Person', name: info.author }, keywords: info.keywords.join(', ') || undefined, url }).replace(/</g, '\\u003c');
}

/* ============================================================ header */
function pill(ic, text, cls) { return h('span', { class: 'pill ' + (cls || '') }, icon(ic), ' ', text); }
function renderHead() {
  const { info, api } = S, el = $('libHead'); if (!info || !el) return;
  const lic = api && api.license && api.license.spdx_id && api.license.spdx_id !== 'NOASSERTION' ? api.license.spdx_id : info.license || 'no license';
  const issues = info.bugs || S.repoUrl + '/issues', first = info.modules[0] && S.v ? rawUrl(S.v, info.main || info.modules[0]) : null;
  fill(el,
    h('div', { class: 'lib-title' }, icon('fa-cube'), h('h1', { text: info.name }), info.version !== '?' ? h('span', { class: 'pill pill-ver', text: 'v' + info.version }) : null),
    h('p', { class: 'lib-desc', text: info.description || 'No description in package.json.' }),
    h('div', { class: 'pills' },
      api ? [pill('fa-star', fmtNum(api.stargazers_count) + ' stars'), pill('fa-code-branch', fmtNum(api.forks_count) + ' forks')] : null,
      pill('fa-scale-balanced', lic), api ? pill('fa-clock', 'updated ' + ago(api.pushed_at)) : null,
      info.fscssRange ? pill('fa-puzzle-piece', 'fscss ' + info.fscssRange) : null, pill('fa-user', info.author)),
    h('div', { class: 'actions' },
      h('a', { class: 'btn-sm', href: S.repoUrl, target: '_blank', rel: 'noopener' }, icon('fab fa-github'), ' Source'),
      h('a', { class: 'btn-sm', href: issues, target: '_blank', rel: 'noopener' }, icon('fa-comment-dots'), ' Feedback'),
      first ? h('a', { class: 'btn-sm', href: first, target: '_blank', rel: 'noopener' }, icon('fa-file-code'), ' Raw module') : null,
      h('a', { class: 'btn-sm', href: ideUrl(info), target: '_blank', rel: 'noopener' }, icon('fa-play'), ' Open in IDE'),
      h('button', { type: 'button', class: 'btn-sm', 'data-copy': importLine(info) }, icon('fa-copy'), ' Copy import')));
}

/* ============================================================ overview: README */
function renderOverview() {
  const el = panel('overview'); if (!el || !S.info) return;
  if (S.readme === null && !S.readmeErr && !S.readmeDone) { fill(el, loading('Loading README...')); return; }
  if (!S.readme) { fill(el, note('warn', S.readmeErr ? 'The README could not be loaded: ' + S.readmeErr + '. ' : 'This repository has no README.md. ', h('a', { href: S.repoUrl, target: '_blank', rel: 'noopener', text: 'Open the repository' }), '.')); return; }
  const { frag, headings } = renderMarkdown(S.readme.text, { owner: S.v.owner, repo: S.v.repo, branch: S.v.branch });
  const toc = headings.filter(x => x.n <= 3), skipFirst = toc.length > 1 && toc[0].n === 1 ? 1 : 0;
  fill(el, h('div', { class: 'ov-grid' },
    h('article', { class: 'md' }, S.readme.truncated ? note('warn', 'The README is longer than ' + fmtBytes(MAX_README) + ' and was cut here. ', h('a', { href: S.repoUrl + '#readme', target: '_blank', rel: 'noopener', text: 'Read the rest on GitHub' }), '.') : null, frag),
    toc.length > skipFirst ? h('aside', { class: 'toc' }, h('h3', { text: 'On this page' }), h('ul', null, toc.slice(skipFirst).map(x => h('li', { class: 'lv' + x.n }, h('a', { href: '#' + x.id, 'data-md-anchor': '1', text: x.text }))))) : null));
}

/* ============================================================ package: checks, schema, helpers, json */
function jsonTree(key, val, path) {
  const doc = SCHEMA.find(s => s[0] === path.filter(p => typeof p !== 'number').join('.')), tip = doc ? h('span', { class: 'tree-doc', text: doc[2] }) : null;
  if (val && typeof val === 'object') {
    const entries = (Array.isArray(val) ? val.map((x, i) => [i, x]) : Object.entries(val)).slice(0, 200);
    return h('details', { class: 'tree', open: path.length < 2 }, h('summary', null, h('span', { class: 'k', text: String(key) }), h('span', { class: 't', text: Array.isArray(val) ? '[' + val.length + ']' : '{' + entries.length + '}' }), tip),
      h('div', { class: 'tree-kids' }, entries.map(([k, v]) => jsonTree(k, v, [...path, k]))));
  }
  return h('div', { class: 'tree-leaf' }, h('span', { class: 'k', text: String(key) }), h('span', { class: 'v ' + typeof val, text: JSON.stringify(val) }), tip);
}
function renderPackage() {
  const el = panel('package'); if (!el || !S.info) return;
  const { info } = S, checks = S.modsLoaded ? runChecks(S) : null;
  const count = l => checks.filter(c => c.lvl === l).length;
  fill(el,
    section('Checks', checks ? [h('p', { class: 'muted', text: count('ok') + ' passed, ' + count('warn') + ' warnings, ' + count('fail') + ' failed. These are the same checks xfcmd libck runs, plus a comparison with the module source.' }),
      h('ul', { class: 'checks' }, checks.map(c => h('li', { class: c.lvl }, h('span', { class: 'ck', text: c.lvl === 'ok' ? 'ok' : c.lvl === 'warn' ? 'warn' : 'fail' }), ' ', c.msg)))] : loading('Loading module source for the checks...')),
    section('Schema reference', h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Field', 'Status', 'Value', 'Meaning'].map(x => h('th', { text: x })))),
      h('tbody', null, SCHEMA.map(([f, lvl, desc]) => { const v = getPath(S.v.pkg, f), has = v !== undefined && !(Array.isArray(v) && !v.length); const shown = !has ? 'not set' : typeof v === 'object' ? (Array.isArray(v) ? v.length + ' item' + (v.length === 1 ? '' : 's') : 'object') : String(v);
        return h('tr', null, h('td', null, h('code', { text: f })), h('td', null, h('span', { class: 'tag ' + (has ? 'ok' : lvl === 'required' ? 'fail' : 'muted'), text: has ? 'set' : lvl })), h('td', { class: 'wrap', text: shown.slice(0, 120) }), h('td', { text: desc })); }))))),
    section('Helpers (' + info.helperRaw.length + ')', info.helperRaw.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Helper', 'Arguments', 'Defined in source'].map(x => h('th', { text: x })))),
      h('tbody', null, info.helperRaw.map(raw => { const m = /^([\w-]+)\s*(?:\((.*)\))?$/.exec(raw.trim()), name = m ? m[1] : raw, params = m ? splitTop(m[2] || '').map(parseParam) : [], def = S.an ? S.an.defines.some(d => d.name === name) : null;
        return h('tr', null, h('td', null, h('code', { text: '@' + name + '()' })), h('td', null, params.length ? params.map(p => h('span', { class: 'arg' }, h('code', { text: p.name }), p.def ? [' = ', h('code', { text: p.def })] : null)) : h('span', { class: 'muted', text: 'none' })), h('td', null, def == null ? h('span', { class: 'muted', text: 'checking' }) : h('span', { class: 'tag ' + (def ? 'ok' : 'warn'), text: def ? 'yes' : 'not found' }))); })))) : note('warn', 'package.json lists no helpers.')),
    section('package.json', h('div', { class: 'tree-root' }, jsonTree('package.json', S.v.pkg, []))));
}

/* ============================================================ distribution */
function renderDistribution() {
  const el = panel('distribution'); if (!el || !S.info) return;
  const { info, v } = S, ok = S.mods.filter(m => m.ok), total = ok.reduce((a, m) => a + m.bytes, 0), gz = ok.reduce((a, m) => a + (m.gz || 0), 0);
  const helpers = info.helpers.slice(0, 2);
  fill(el,
    section('Import it', copyRow('All helpers', importLine(info)), helpers.length ? copyRow('Selected helpers', importLine(info, helpers.join(', '))) : null,
      h('p', { class: 'muted', text: 'The import name "' + info.imp + '" comes from the main module file name' + (info.main ? ' (' + info.main.split('/').pop() + ')' : '') + '. When the file name carries a version, such as st-core@v2, so does the import.' })),
    section('Where it lives', copyRow('Repository', S.repoUrl), info.main ? copyRow('Raw module', rawUrl(v, info.main)) : null,
      info.main ? copyRow('jsDelivr', `https://cdn.jsdelivr.net/gh/${v.owner}/${v.repo}@${v.branch}/` + String(info.main).replace(/^\.\//, '')) : null,
      note('', 'Links pinned to a branch follow its latest commit. Pin a release tag or a commit when you need a fixed version.')),
    section('Source files', S.modsLoaded ? [h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['File', 'Size', 'Gzipped', 'Lines', 'Helpers'].map(x => h('th', { text: x })))),
      h('tbody', null, S.mods.map(m => { const defs = m.ok ? analyzeSource(m.text).defines.length : null; return h('tr', null, h('td', null, h('code', { text: m.path })), h('td', { text: m.ok ? fmtBytes(m.bytes) : 'failed' }), h('td', { text: m.ok ? fmtBytes(m.gz) : '' }), h('td', { text: m.ok ? String(m.lines) : '' }), h('td', { text: defs == null ? '' : String(defs) })); }),
        ok.length > 1 ? h('tr', { class: 'sum' }, h('td', { text: 'Total' }), h('td', { text: fmtBytes(total) }), h('td', { text: fmtBytes(gz) }), h('td'), h('td')) : null))),
      note('', 'Source size is the FSCSS source. The compiled CSS only contains the helpers you call.'), S.mods.some(m => m.truncated) ? note('warn', 'A module is larger than ' + fmtBytes(MAX_MODULE) + ' and was cut for analysis.') : null] : loading('Measuring module source...')),
    section('License', h('p', { text: (S.api && S.api.license && S.api.license.name) || info.license || 'No license declared in package.json.' })));
}

/* ============================================================ expected behavior and features */
function renderBehavior() {
  const el = panel('behavior'); if (!el || !S.info) return;
  if (!S.modsLoaded) { fill(el, loading('Reading module source...')); return; }
  const list = deriveBehavior(S), an = S.an;
  fill(el,
    section('Expected behavior', h('ul', { class: 'checks beh' }, list.map(b => h('li', { class: b.lvl === 'ok' ? 'ok' : b.lvl === 'warn' ? 'warn' : 'info' }, h('span', { class: 'ck', text: b.lvl === 'ok' ? 'ok' : b.lvl === 'warn' ? 'note' : 'info' }), ' ', b.text))),
      note('', 'Derived by reading the source. It describes what the code appears to do and is not a guarantee. Run the library in the IDE to confirm.')),
    an ? section('FSCSS features used', an.features.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Feature', 'Uses', 'What it does'].map(x => h('th', { text: x })))),
      h('tbody', null, an.features.map(f => h('tr', null, h('td', { text: f.label }), h('td', { text: String(f.count) }), h('td', { text: f.desc })))))) : note('', 'No FSCSS specific features detected.')) : null,
    an && an.propNames.length ? section('CSS custom properties (' + an.propNames.length + ')', h('div', { class: 'chips' }, propGroups(an.propNames).slice(0, 12).map(([k, n]) => h('span', { class: 'chip', text: k + ' x' + n }))),
      h('details', { class: 'more' }, h('summary', { text: 'Show names' }), h('p', { class: 'wrap' }, an.propNames.slice(0, 120).map(n => h('code', { class: 'prop', text: '--' + n }))))) : null);
}

/* ============================================================ tooling */
async function loadScript(url, pre) {
  pre.textContent = 'Loading...';
  try { pre.textContent = (await getText(url, { max: 20000 })).text; } catch (e) { pre.textContent = 'Could not load the script (' + e.message + ').'; }
}
function renderTooling() {
  const el = panel('tooling'); if (!el || !S.info) return;
  const { info, v } = S, id = info.name, scripts = [];
  const add = (label, path, from) => { if (path) scripts.push({ label, url: /^https?:/.test(path) ? null : rawUrl(v, path), path, from }); };
  if (info.xfcmd) { if (typeof info.xfcmd === 'string') add('enable', info.xfcmd, 'package.json'); else { add('enable', info.xfcmd.enable, 'package.json'); add('disable', info.xfcmd.disable, 'package.json'); } }
  const reg = S.cmd && S.cmd.packages && S.cmd.packages[info.name];
  if (reg && !info.xfcmd) { if (reg.enable) scripts.push({ label: 'enable', url: 'https://raw.githubusercontent.com/fscss-ttr/FSCSS/refs/heads/main/xfcmds/' + encodeURI(reg.enable), path: reg.enable, from: 'FSCSS registry' }); if (reg.disable) scripts.push({ label: 'disable', url: 'https://raw.githubusercontent.com/fscss-ttr/FSCSS/refs/heads/main/xfcmds/' + encodeURI(reg.disable), path: reg.disable, from: 'FSCSS registry' }); }
  const snippets = info.helperRaw.map(helperBody).filter(Boolean);
  fill(el,
    section('xfcmd CLI', h('p', { class: 'muted', text: 'Check, enable and disable this library from the terminal. Install the CLI once with npm install -g xfcmd, or use npx.' }),
      copyRow('Check', 'npx xfcmd libck ' + id), copyRow('Enable', 'npx xfcmd libon ' + id), copyRow('Disable', 'npx xfcmd liboff ' + id)),
    section('FSCSS IDE', h('p', null, h('a', { class: 'btn-sm', href: ideUrl(info), target: '_blank', rel: 'noopener' }, icon('fa-play'), ' Open the IDE with the import ready'), ' In the IDE terminal, run ', h('code', { text: 'libck ' + id }), ' then ', h('code', { text: 'yes' }), '.')),
    section('Enable and disable scripts', scripts.length ? scripts.map(s => { const pre = h('pre', { class: 'script', text: 'Not loaded yet.' }); return h('details', { class: 'more' }, h('summary', { text: s.label + ': ' + s.path + ' (' + s.from + ')' }), s.url ? h('button', { type: 'button', class: 'copy-btn', 'data-load-script': s.url, text: 'Load script' }) : null, pre); }) : note('', S.cmd === null ? 'Looking up scripts...' : 'No scripts found. Enabling uses the default script: it adds helper snippets and shows the import line.'),
      note('', 'Scripts are plain sentences that xfcmd checks before anything runs. Read them before you enable a library.')),
    section('Editor snippets (' + snippets.length + ')', snippets.length ? [h('p', { class: 'muted', text: 'Enabling writes one snippet per helper to .vscode/xfcmd.code-snippets, so VS Code offers them while you type. In the IDE they appear in the snippet list and autocomplete.' }),
      h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Type', 'Inserts'].map(x => h('th', { text: x })))), h('tbody', null, snippets.slice(0, 60).map(s => h('tr', null, h('td', null, h('code', { text: s.name })), h('td', null, h('code', { text: s.body })))))))] : note('', 'No helper signatures in package.json, so no snippets are generated.')));
}

/* ============================================================ repository */
function stat(label, value, sub) { return h('div', { class: 'stat' }, h('div', { class: 'stat-v', text: value }), h('div', { class: 'stat-l', text: label }), sub ? h('div', { class: 'stat-s', text: sub }) : null); }
function renderRepository() {
  const el = panel('repository'); if (!el || !S.info) return;
  const a = S.api, r = S.release;
  if (!a) { fill(el, S.apiErr ? note('warn', S.apiErr.rate ? 'GitHub is limiting requests from your network right now, so repository numbers are not available. Try again in a few minutes, or ' : 'GitHub details could not be loaded (' + S.apiErr.message + '). ', h('a', { href: S.repoUrl, target: '_blank', rel: 'noopener', text: 'open the repository' }), '.') : loading('Loading repository details...')); return; }
  fill(el,
    a.archived ? note('warn', 'This repository is archived. It is read only and no longer maintained.') : null,
    section('Repository', h('div', { class: 'stat-grid' },
      stat('Stars', fmtNum(a.stargazers_count)), stat('Forks', fmtNum(a.forks_count)), stat('Watching', fmtNum(a.subscribers_count)),
      stat('Open issues', fmtNum(a.open_issues_count), 'includes pull requests'), stat('Repository size', fmtBytes((a.size || 0) * 1024), 'including history'),
      stat('Default branch', a.default_branch || 'n/a'), stat('Created', a.created_at ? a.created_at.slice(0, 10) : 'n/a', a.created_at ? ago(a.created_at) : ''), stat('Last push', a.pushed_at ? a.pushed_at.slice(0, 10) : 'n/a', a.pushed_at ? ago(a.pushed_at) : ''),
      stat('License', (a.license && a.license.spdx_id) || 'none'), stat('Language', a.language || 'n/a'))),
    a.topics && a.topics.length ? section('Topics', h('div', { class: 'chips' }, a.topics.map(t => h('span', { class: 'chip', text: t })))) : null,
    section('Latest release', r ? h('p', null, h('strong', { text: r.tag_name || r.name }), ' published ' + ago(r.published_at) + (r.assets ? ', ' + r.assets.length + ' asset' + (r.assets.length === 1 ? '' : 's') : ''), ' ', h('a', { href: S.repoUrl + '/releases', target: '_blank', rel: 'noopener', text: 'All releases' })) : note('', 'No GitHub releases. Versions are tracked in package.json only.')),
    a.homepage && /^https?:\/\//i.test(a.homepage) ? section('Homepage', h('p', null, h('a', { href: a.homepage, target: '_blank', rel: 'noopener nofollow', text: a.homepage }))) : null);
}

/* ============================================================ tabs, clicks, error states */
function setTab(name, push) {
  if (!TABS.includes(name)) name = 'overview';
  for (const t of TABS) { const p = panel(t), b = $('tabbtn-' + t); if (p) p.hidden = t !== name; if (b) { b.setAttribute('aria-selected', t === name ? 'true' : 'false'); b.className = 'tab' + (t === name ? ' on' : ''); } }
  if (push) { try { history.replaceState(null, '', location.pathname + location.search + (name === 'overview' ? '' : '#' + name)); } catch { /* ignore */ } }
}
function onClick(e) {
  const t = e.target, up = sel => t && t.closest ? t.closest(sel) : null;
  let el;
  if ((el = up('[data-copy]'))) { copyText(el.getAttribute('data-copy'), el); return; }
  if ((el = up('[data-copy-code]'))) { const pre = el.parentNode && el.parentNode.parentNode && el.parentNode.parentNode.lastChild; copyText(pre ? pre.textContent : '', el); return; }
  if ((el = up('[data-md-anchor]'))) { e.preventDefault(); const target = $((el.getAttribute('href') || '').slice(1)); if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  if ((el = up('[data-load-script]'))) { const pre = el.nextSibling; if (pre) loadScript(el.getAttribute('data-load-script'), pre); }
}
function showTabs(on) { const t = $('tabs'); if (t) t.hidden = !on; for (const n of TABS) { const p = panel(n); if (p && !on) p.hidden = true; } }
function listLinks(remotes) {
  return h('ul', { class: 'lib-list' }, remotes.map(u => { const p = parseGH(u), id = p ? stripFscss(p.repo) : u; return h('li', null, h('a', { href: '/lib?id=' + encodeURIComponent(id), text: id }), ' ', h('span', { class: 'muted', text: p ? p.owner + '/' + p.repo : '' })); }));
}
async function renderIndex(remotes, message) {
  showTabs(false); const head = $('libHead'), ov = panel('overview');
  fill(head, h('div', { class: 'lib-title' }, icon('fa-cubes'), h('h1', { text: 'FSCSS libraries' })), h('p', { class: 'lib-desc', text: message || 'Pick a library to see its README, package details, distribution and tooling.' }));
  ov.hidden = false; fill(ov, listLinks(remotes), h('p', null, h('a', { href: '/libraries', text: 'Back to the library search' })));
  const r = $('metaRobots'); if (r) r.setAttribute('content', 'noindex, follow');
  document.title = 'FSCSS Libraries';
}

/* ============================================================ loading */
async function loadReadme() { try { S.readme = await fetchReadme(S.v); } catch (e) { S.readme = null; S.readmeErr = e.message; } S.readmeDone = true; renderOverview(); }
async function loadModules() {
  S.mods = await Promise.all(S.info.modules.map(p => fetchModule(S.v, p)));
  const ok = S.mods.filter(m => m.ok);
  S.code = ok.map(m => stripComments(m.text)).join('\n'); S.an = ok.length ? mergeAnalysis(ok.map(m => analyzeSource(m.text))) : null; S.modsLoaded = true;
  renderPackage(); renderDistribution(); renderBehavior(); renderTooling();
}
async function loadApi() {
  try { S.api = await gh(`/repos/${S.v.owner}/${S.v.repo}`); } catch (e) { S.apiErr = e; }
  renderHead(); renderRepository();
  if (S.api) { try { S.release = await gh(`/repos/${S.v.owner}/${S.v.repo}/releases/latest`); } catch { S.release = null; } renderRepository(); }
}
async function loadLatest() { try { S.latest = (await getJSON(URLS.fscssLatest, { ttl: 3600000 })).version; } catch { /* keep the default */ } if (S.modsLoaded) renderPackage(); }
async function loadCmd() { try { S.cmd = await getJSON(URLS.cmd); } catch { S.cmd = {}; } renderTooling(); }

async function init() {
  /* const nav = $('nav-toggle'), menu = $('nav-menu');
  if (nav && menu) nav.addEventListener('click', () => { menu.classList.toggle('active'); nav.classList.toggle('active'); }); */
  document.addEventListener('click', onClick);
  for (const t of TABS) { const b = $('tabbtn-' + t); if (b) b.addEventListener('click', () => setTab(t, true)); }
  window.addEventListener('hashchange', () => { if (S.info) setTab(location.hash.slice(1), false); });
  const id = new URLSearchParams(location.search).get('id');
  const remotes = await loadRemotes();
  if (!id) return renderIndex(remotes);
  if (!validId(id)) return renderIndex(remotes, 'That library id is not valid. Pick one from the list.');
  S.id = id;
  let repoUrl = null; try { repoUrl = await findRepo(id, remotes); } catch { /* handled below */ }
  if (!repoUrl) return renderIndex(remotes, '"' + id + '" is not in the FSCSS registry. Pick one from the list.');
  S.repoUrl = repoUrl;
  try { S.v = await fetchPkg(repoUrl); } catch (e) { return renderIndex(remotes, 'Could not load package.json for "' + id + '" (' + e.message + ').'); }
  S.info = normPkg(S.v); setMeta(S.info); renderHead();
  for (const t of TABS) { const p = panel(t); if (p) fill(p, loading()); }
  showTabs(true); setTab(location.hash.slice(1), false);
  await Promise.allSettled([loadReadme(), loadModules(), loadApi(), loadLatest(), loadCmd()]);
}
const ready = init();
  
