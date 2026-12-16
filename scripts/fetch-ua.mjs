// Збирає графіки по областях України з ВІДКРИТИХ джерел і записує один файл data/ua.json.
// Порядок для кожної області: відкриті JSON на GitHub (сайти обленерго й ДТЕК, розібрані їхніми авторами) →
// стрічка svitlo.live → alerts.org.ua (останній запасний варіант; з 27.11.2026 він блокує сервери).
// Запуск: node scripts/fetch-ua.mjs data/ua.json
// Збій однієї області не ламає решту: для неї лишаються попередні дані з позначкою «stale».
// Якщо жодна область не оновилась, файл НЕ перезаписується, а скрипт завершується з помилкою.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const ALERTS = (process.env.ALERTS_BASE || 'https://alerts.org.ua').replace(/\/$/, '');
const SVITLO = process.env.SVITLO_API || 'https://dtek-api.svitlo-proxy.workers.dev/';
const OUT = process.argv[2] || 'data/ua.json';
const PAUSE = Number(process.env.PAUSE_MS ?? 800);
const UA = 'Mozilla/5.0 (compatible; svitlo-map/0.5; +https://svitlomap.com.ua/)';
// alerts.org.ua відповідає 403 на запити з серверів GitHub, тому сторінки джерела беремо через наш Worker
// (SRC_PROXY = https://api.svitlomap.com.ua/src, ключ SRC_PROXY_KEY — у GitHub Secrets). Якщо Worker не відповів — пробуємо напряму.
const PROXY = (process.env.SRC_PROXY || '').replace(/\/$/, ''), PROXY_KEY = process.env.SRC_PROXY_KEY || '';
const viaProxy = url => PROXY && PROXY_KEY && url.startsWith(ALERTS + '/') ? PROXY + url.slice(ALERTS.length) : null;
let proxyOk = 0, directOk = 0, alertsDead = false;

// Відкриті JSON (формат outage-data-ua: fact.data[<північ за Києвом, unix>][GPV<черга>][<година 1..24>] = yes|no|first|second|maybe|mfirst|msecond)
const GH = (process.env.GH_RAW || 'https://raw.githubusercontent.com').replace(/\/$/, '');
const OPEN = {
  dtek: { name: 'Baskerville42/outage-data-ua', url: 'https://github.com/Baskerville42/outage-data-ua', raw: f => `${GH}/Baskerville42/outage-data-ua/main/data/${f}.json` },
  oe: { name: 'yaroslav2901/OE_OUTAGE_DATA', url: 'https://github.com/yaroslav2901/OE_OUTAGE_DATA', raw: f => `${GH}/yaroslav2901/OE_OUTAGE_DATA/main/data/${f}.json` },
  if: { name: 'samokisha/outage-data-if', url: 'https://github.com/samokisha/outage-data-if', raw: f => `${GH}/samokisha/outage-data-if/main/data/${f}.json` },
  vin: { name: 'vn-progr/gpv-voe-vinnytsia', url: 'https://github.com/vn-progr/gpv-voe-vinnytsia', raw: f => `${GH}/vn-progr/gpv-voe-vinnytsia/main/data/${f}.json` }
};
const JSON_SRC = {
  'kyiv': [['dtek', 'kyiv', 'ДТЕК Київські електромережі']], 'kyivska-oblast': [['dtek', 'kyiv-region', 'ДТЕК Київські регіональні електромережі']],
  'odeska-oblast': [['dtek', 'odesa', 'ДТЕК Одеські електромережі']], 'dnipropetrovska-oblast': [['dtek', 'dnipro', 'ДТЕК Дніпровські електромережі']],
  'cherkaska-oblast': [['oe', 'Cherkasyoblenergo', 'Черкасиобленерго']], 'chernigivska-oblast': [['oe', 'Chernihivoblenergo', 'Чернігівобленерго']],
  'harkivska-oblast': [['oe', 'Kharkivoblenerho', 'Харківобленерго']], 'hmelnitcka-oblast': [['oe', 'Khmelnytskoblenerho', 'Хмельницькобленерго']],
  'lvivska-oblast': [['oe', 'Lvivoblenerho', 'Львівобленерго']], 'poltavska-oblast': [['oe', 'Poltavaoblenergo', 'Полтаваобленерго']],
  'rivnenska-oblast': [['oe', 'Rivneoblenergo', 'Рівнеобленерго']], 'ternopilska-oblast': [['oe', 'Ternopiloblenerho', 'Тернопільобленерго']],
  'zakarpatska-oblast': [['oe', 'Zakarpattiaoblenerho', 'Закарпаттяобленерго']], 'zaporizka-oblast': [['oe', 'Zaporizhzhiaoblenergo', 'Запоріжжяобленерго']],
  'zhytomyrska-oblast': [['oe', 'Zhytomyroblenergo', 'Житомиробленерго']],
  'ivano-frankivska-oblast': [['oe', 'Prykarpattiaoblenerho', 'Прикарпаттяобленерго'], ['if', 'ivano-frankivsk', 'Прикарпаттяобленерго']],
  'vinnytcka-oblast': [['vin', 'Vinnytsiaoblenerho', 'Вінницяобленерго']]
};
// Області без відкритого машиночитного графіка: пояснення для панелі
const NO_OPEN = {
  'sumska-oblast': { note: 'Графік недоступний', hint: 'На жаль, Сумиобленерго не публікує графік у відкритому вигляді, тож показати його на карті ми не можемо 😔 Актуальний графік дивіться в офіційних джерелах: на сайті Сумиобленерго (Споживачам → Відключення) та в застосунку E-Svitlo.', links: [{ t: 'soe.com.ua', u: 'https://soe.com.ua/' }] },
  'hersonska-oblast': { note: 'Графік недоступний', hint: 'На жаль, Херсонобленерго не публікує погодинний графік у відкритому вигляді, тож показати його на карті ми не можемо 😔 Стежте за офіційними повідомленнями Херсонобленерго та Херсонської МВА.', links: [{ t: 'ksoe.com.ua', u: 'https://ksoe.com.ua/' }, { t: 'Херсонська МВА в Telegram', u: 'https://t.me/kherson_miskrada' }] },
  'volynska-oblast': { note: 'Волиньобленерго публікує графік лише картинкою на своєму сайті' },
  'donetcka-oblast': { note: 'Графік ДТЕК Донецьких електромереж недоступний у відкритому вигляді' }
};
// Джерела з іншим форматом
const TG_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
const tgText = h => h.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&(#39|amp|lt|gt|quot|nbsp);/g, (_, k) => TG_ENT[k]).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
const hm = s => { const m = String(s).match(/^(\d{1,2})(?::(\d{2}))?$/); return m ? Math.min(48, (+m[1]) * 2 + Math.floor((+(m[2] || 0)) / 30)) : null; };
// Пости офіційного каналу Кіровоградобленерго: «На 16.12.2026 … станом на 06:15 16.12.2026:\nЧерга 1.1: 00-02, 08-10, 12-15 …»
function parseKiroeChannel(html) {
  const byDate = {};
  for (const block of html.split('tgme_widget_message_wrap').slice(1)) {
    const tm = block.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/), dt = block.match(/<time[^>]*datetime="([^"]+)"/);
    if (!tm) continue;
    const text = tgText(tm[1]), head = text.slice(0, 200);
    const dm = head.match(/(?:^|На\s+)(\d{2})\.(\d{2})\.(\d{4})/);
    if (!dm || !/графік|ГПВ/i.test(head)) continue;
    const date = `${dm[3]}-${dm[2]}-${dm[1]}`, posted = dt ? Date.parse(dt[1]) : 0;
    const sm = head.match(/станом на\s+(\d{1,2}):(\d{2})\s+(\d{2})\.(\d{2})\.(\d{4})/);
    const upd = sm ? kyivToUtc(+sm[5], +sm[4], +sm[3], +sm[1], +sm[2]).getTime() : posted;
    const groups = {};
    for (const line of text.split('\n')) {
      const qm = line.match(/^\s*Черга\s+(\d+\.\d+)\s*:\s*(.*)$/i);
      if (!qm) continue;
      const sl = Array(48).fill('on'), body = qm[2].trim();
      if (!/^(—|-|немає|відсутн|без відключень)?\s*$/i.test(body)) {
        let bad = false;
        for (const part of body.split(/[,;]/).map(x => x.trim()).filter(Boolean)) {
          const pm = part.match(/^(\d{1,2}(?::\d{2})?)\s*[-–—]\s*(\d{1,2}(?::\d{2})?)$/);
          const a = pm && hm(pm[1]), b = pm && hm(pm[2]);
          if (!pm || a == null || b == null || b <= a) { bad = true; break; }
          for (let k = a; k < b; k++) sl[k] = 'off';
        }
        if (bad) continue;
      }
      groups[qm[1]] = sl;
    }
    if (Object.keys(groups).length < 6) continue;                         // обрізаний або не той пост
    if (!byDate[date] || upd > byDate[date].upd) byDate[date] = { upd, groups };
  }
  const days = Object.entries(byDate).filter(([d]) => d >= TODAY).sort().map(([date, v]) => ({ date, groups: v.groups, upd: v.upd }));
  return { days, updatedAt: days.length ? new Date(Math.max(...days.map(d => d.upd))).toISOString() : null };
}
const CUSTOM = {
  'kirovogradska-oblast': { name: 'Telegram-канал Кіровоградобленерго', url: 'https://t.me/SvitloKropyvnytskyiMisto', operator: 'Кіровоградобленерго', html: true,
    raw: () => process.env.KIROE_TG || 'https://t.me/s/SvitloKropyvnytskyiMisto', parse: parseKiroeChannel },
  // ABovsh/svitlyachok-data (CC BY 4.0): days[дата][група] = 48 символів, 1 світло, 0 відключення, 3 можливе заживлення
  'chernivetcka-oblast': { name: 'ABovsh/svitlyachok-data', url: 'https://github.com/ABovsh/svitlyachok-data', operator: 'Чернівціобленерго', raw: () => `${GH}/ABovsh/svitlyachok-data/main/data/chernivtsi.json`,
    parse: j => {
      const C = { 1: 'on', 0: 'off', 3: 'unk' };
      const days = Object.entries(j.days || {}).filter(([d]) => d >= TODAY).sort().map(([date, g]) => ({ date, groups: Object.fromEntries(Object.entries(g).filter(([, v]) => typeof v === 'string' && v.length === 48).map(([id, v]) => [id, [...v].map(c => C[c] || 'unk')])) })).filter(d => Object.keys(d.groups).length);
      return { days, updatedAt: j.updated ? new Date(j.updated).toISOString() : null };
    } },
  // mrkaktuz/outages-data (гілка data): schedules[черга].intervals[{start, end, kind: off | possible}], поза інтервалами світло є
  'mykolaivska-oblast': { name: 'mrkaktuz/outages-data', url: 'https://github.com/mrkaktuz/outages-data', operator: 'Миколаївобленерго', raw: () => `${GH}/mrkaktuz/outages-data/data/mykolaiv.json`,
    parse: j => {
      if (j.status && j.status.ok === false) throw new Error('джерело: ' + (j.status.message || j.status.code));
      const by = {};
      for (const [id, q] of Object.entries(j.schedules || {})) for (const iv of q.intervals || []) {
        const st = new Date(iv.start), en = new Date(iv.end), date = kyivDate(st);
        if (date < TODAY) continue;
        const g = ((by[date] ||= {})[id] ||= Array(48).fill('on'));
        const k = iv.kind === 'off' ? 'off' : 'unk';
        for (let t = st.getTime(); t < en.getTime(); t += 1800e3) { if (kyivDate(t) !== date) break; const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(t)).split(':'); g[(+p[0]) * 2 + (+p[1] >= 30 ? 1 : 0)] = k; }
      }
      const ids = Object.keys(j.schedules || {});
      const su = String(j.status?.sourceUpdatedAt || '').match(/^(\d{2})\.(\d{2})\.(\d{4})/);
      if (!by[TODAY] && ids.length && j.status?.ok && su && `${su[3]}-${su[2]}-${su[1]}` === TODAY) by[TODAY] = {};                 // відключень сьогодні немає — усі черги зі світлом
      for (const d of Object.values(by)) for (const id of ids) d[id] ||= Array(48).fill('on');
      const days = Object.entries(by).sort().map(([date, groups]) => ({ date, groups }));
      return { days, updatedAt: j.updatedAt ? new Date(j.updatedAt).toISOString() : null };
    } }
};
const kyivDate = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date(t));
const TODAY = kyivDate(Date.now());
const HALF = { yes: ['on', 'on'], no: ['off', 'off'], first: ['off', 'on'], second: ['on', 'off'], mfirst: ['unk', 'on'], msecond: ['on', 'unk'], maybe: ['unk', 'unk'] };
function parseOpen(j) {
  const data = j?.fact?.data;
  if (!data || typeof data !== 'object') throw new Error('немає fact.data');
  const um = String(j.fact.update || '').match(/(\d{2})\.(\d{2})\.(\d{4})\s+(\d{1,2}):(\d{2})/);
  const updatedAt = um ? kyivToUtc(+um[3], +um[2], +um[1], +um[4], +um[5]).toISOString() : (j.lastUpdated || null);
  const days = [];
  for (const [ts, gr] of Object.entries(data)) {
    const date = kyivDate(Number(ts) * 1000 + 6 * 3600e3);        // ключ — північ за Києвом; +6 год, щоб не схибити на переході часу
    if (date < TODAY || !gr || typeof gr !== 'object') continue;
    const groups = {}, odd = new Set();
    for (const [key, hours] of Object.entries(gr)) {
      const id = key.replace(/^GPV/i, '');
      if (!/^\d+(\.\d+)?$/.test(id) || !hours || typeof hours !== 'object') continue;
      const sl = [];
      for (let h = 1; h <= 24; h++) { const v = hours[String(h)]; if (!HALF[v]) odd.add(String(v)); sl.push(...(HALF[v] || ['unk', 'unk'])); }
      if (sl.every(x => x === 'unk')) continue;
      groups[id] = sl;
    }
    if (Object.keys(groups).length) days.push({ date, groups, updatedAt, warn: odd.size ? `невідомі статуси: ${[...odd].join(', ')}` : '' });
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  if (!days.length || days[0].date !== TODAY) throw new NoSchedule('немає графіка на сьогодні');
  // ДТЕК для Києва й Дніпра публікує групи «1.1, 2.1 … 60.1» без «.2»: показуємо їх як «1, 2 … 60» (так само, як раніше було на карті)
  const all = days.flatMap(d => Object.keys(d.groups));
  if (all.length && all.every(id => /\.1$/.test(id))) for (const d of days) d.groups = Object.fromEntries(Object.entries(d.groups).map(([id, v]) => [id.replace(/\.1$/, ''), v]));
  return days;
}

// slug = адреса на alerts.org.ua; fetch:false — дані не публікуються взагалі
const REGIONS = [
  ['cherkaska-oblast', 'Черкаська область'], ['chernigivska-oblast', 'Чернігівська область'], ['chernivetcka-oblast', 'Чернівецька область'],
  ['dnipropetrovska-oblast', 'Дніпропетровська область'], ['ivano-frankivska-oblast', 'Івано-Франківська область'], ['harkivska-oblast', 'Харківська область'],
  ['hersonska-oblast', 'Херсонська область'], ['hmelnitcka-oblast', 'Хмельницька область'], ['kyivska-oblast', 'Київська область'], ['kyiv', 'м. Київ'],
  ['kirovogradska-oblast', 'Кіровоградська область'], ['lvivska-oblast', 'Львівська область'], ['mykolaivska-oblast', 'Миколаївська область'],
  ['odeska-oblast', 'Одеська область'], ['poltavska-oblast', 'Полтавська область'], ['rivnenska-oblast', 'Рівненська область'],
  ['sumska-oblast', 'Сумська область'], ['ternopilska-oblast', 'Тернопільська область'], ['vinnytcka-oblast', 'Вінницька область'],
  ['volynska-oblast', 'Волинська область'], ['zakarpatska-oblast', 'Закарпатська область'], ['zaporizka-oblast', 'Запорізька область'],
  ['zhytomyrska-oblast', 'Житомирська область'],
  ['crimea', 'Автономна Республіка Крим', false, 'Дані недоступні'], ['donetcka-oblast', 'Донецька область'], ['luganska-oblast', 'Луганська область', false, 'Дані недоступні']
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url, json = false, tries = 3) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      const pu = viaProxy(url);
      if (pu) {
        try {
          const pr = await fetch(pu, { headers: { 'x-proxy-key': PROXY_KEY, 'user-agent': UA }, signal: AbortSignal.timeout(35000) });
          if (pr.ok) { proxyOk++; return json ? await pr.json() : await pr.text(); }
          console.error(`  через Worker: HTTP ${pr.status} (джерело ${pr.headers.get('x-upstream-status') || '?'})`);
          if (pr.status === 404 && pr.headers.get('x-upstream-status') === '404') throw new Error('HTTP 404');   // сторінки справді немає — напряму теж не буде
        } catch (e) { if (e.message === 'HTTP 404') throw e; console.error(`  через Worker не вдалося: ${e.message}`); }
      }
      const res = await fetch(url, { headers: { 'user-agent': UA, 'accept': 'text/html,application/json', 'accept-language': 'uk,en;q=0.8' }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) { if (res.status === 429 || res.status >= 500) await sleep(4000); throw new Error(`HTTP ${res.status}`); }
      directOk++;
      return json ? await res.json() : await res.text();
    } catch (e) { last = e; console.error(`  ${url} спроба ${i}/${tries}: ${e.message}`); if (i < tries) await sleep(3000 * i); }
  }
  throw last;
}
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function kyivToUtc(y, mo, d, h, mi) {
  const want = Date.UTC(y, mo - 1, d, h, mi); let t = want;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
    t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  }
  return new Date(t);
}

class NoSchedule extends Error {}
// Сторінка області: <div id="shedule" data-time="ДАТА"> ... data-group-id="r12g1-1" ... data-start/data-end ... class="stts0|stts2"
function parseAlerts(html) {
  const dm = html.match(/id="shedule"[^>]*data-time="(\d{4}-\d{2}-\d{2})"/);
  if (!dm) throw new NoSchedule('немає блоку розкладу');
  const um = html.match(/Оновлено:\s*(\d{2})\.(\d{2})\.(\d{4})\s*о\s*(\d{1,2}):(\d{2})/);
  const updatedAt = um ? kyivToUtc(+um[3], +um[2], +um[1], +um[4], +um[5]).toISOString() : null;
  const op = html.match(/за інформацією\s*<b>([^<]*)<\/b>/); const operator = op ? op[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").trim() : '';
  const body = html.slice(html.indexOf('id="shedule"'));
  const parts = body.split(/data-group-id="r\d+g([\d-]+)"/);
  const groups = {}, STATUS = { 0: 'on', 2: 'off' }, RANK = { on: 1, unk: 2, off: 3 }, unknown = new Map(), skipped = []; let gapTotal = 0;
  const min = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  for (let i = 1; i < parts.length; i += 2) {
    const id = parts[i].replace('-', '.'), chunk = parts[i + 1].split('<div class="stat">')[0];
    const sl = new Array(48).fill(null);
    // Кожен інтервал шукаємо за його ВІДКРИВАЛЬНИМ тегом; підпис беремо від кінця тегу до наступного інтервалу (або до «</div>»).
    // Так сусідні інтервали не «з'їдають» один одного, навіть якщо розмітка між ними нестандартна.
    const tags = [...chunk.matchAll(/<div\b([^>]*\bdata-start="[^"]*"[^>]*)>/g)];
    for (let ti = 0; ti < tags.length; ti++) {
      const tg = tags[ti], from = tg.index + tg[0].length, to = ti + 1 < tags.length ? tags[ti + 1].index : chunk.length;
      const m = [tg[0], tg[1], chunk.slice(from, Math.min(to, from + 300)).split('</div>')[0]];
      const at = m[1], s0 = at.match(/data-start="\s*(\d{1,2}:\d{2})\s*"/), e0 = at.match(/data-end="\s*(\d{1,2}:\d{2})\s*"/);   // на сторінці трапляються пробіли всередині значень: data-end=" 16:00"
      if (!s0 || !e0) continue;
      let st = min(s0[1]), e = min(e0[1]);
      if (e === 0 && st > 0) e = 1440;                       // «22:00 - 00:00» означає кінець доби
      if (e === st || st >= 1440) continue;                  // нульової довжини, напр. «24:00 - 24:00»: на сторінці Черкаської області такі трапляються
      if (e < st || e > 1440) throw new Error(`група ${id}: дивний інтервал ${s0[1]}-${e0[1]}`);
      const cm = at.match(/\bstts(\d)\b/), label = m[2].replace(/<[^>]+>/g, ' ').replace(/\d{1,2}:\d{2}/g, ' ').replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim();
      let code = cm ? STATUS[cm[1]] : undefined;
      if (!code) {                                           // невідомий клас: дивимось на підпис (ON/OFF) всередині інтервалу
        if (/можлив|ймовір/i.test(label)) { unknown.set(cm ? cm[1] : '?', label.slice(0, 30)); code = 'unk'; }   // «можливе відключення» не вважаємо ні світлом, ні відключенням
        else if (/\boff\b|відключ|вимкн/i.test(label)) code = 'off';
        else if (/\bon\b|є світло|світло буде|увімкн/i.test(label)) code = 'on';
        else { unknown.set(cm ? cm[1] : '?', label.slice(0, 30)); code = 'unk'; }
      }
      for (let k = Math.floor(st / 30); k < Math.ceil(e / 30); k++) sl[k] = RANK[code] > (RANK[sl[k]] ?? 0) ? code : sl[k] ?? code;   // відключення має пріоритет над «немає даних» і «є світло»
    }
    const gaps = sl.filter(x => x === null).length;
    if (gaps === 48) { skipped.push(id); continue; }
    if (gaps) { gapTotal += gaps; console.error(`  група ${id}: ${gaps} слотів без даних позначено як «немає даних»`); }
    groups[id] = sl.map(x => x ?? 'unk');
  }
  if (unknown.size) console.error('  невідомі статуси: ' + [...unknown].map(([c, l]) => `stts${c} («${l}»)`).join(', ') + ' позначено як «немає даних»');
  if (!Object.keys(groups).length) throw new NoSchedule(`груп із інтервалами не знайдено (сторінка ${html.length} байт, груп у розмітці: ${(parts.length - 1) / 2})`);
  const warn = [gapTotal ? `слотів без даних: ${gapTotal}` : '', unknown.size ? `невідомі статуси: ${[...unknown].map(([c, l]) => `код ${c}${l ? ' «' + l + '»' : ''}`).join(', ')}` : ''].filter(Boolean).join('; ');
  return { date: dm[1], updatedAt, operator, groups, warn };
}
const enc = a => a.map(s => s === 'on' ? '1' : s === 'off' ? '0' : '?').join('');   // 48 символів на добу

// Стрічка svitlo.live: regions[{cpu, name_ua, emergency, schedule{черга{дата{"ГГ:ХХ": 1 світло | 2 відключення}}}}]
async function svitloFeed() {
  let raw = await get(SVITLO, true);
  if (typeof raw.body === 'string') raw = JSON.parse(raw.body);
  if (!Array.isArray(raw.regions)) throw new Error('немає regions');
  return raw;
}
const firstWord = s => String(s || '').replace(/^м\.\s*/, '').trim().split(/\s+/)[0].toLowerCase().replace(/[’']/g, '');
const SV_CPU = { 'kyiv': ['kyiv'], 'kyivska-oblast': ['kiivska-oblast', 'kyivska-oblast'] };
function svitloRegion(feed, slug, name) {
  if (!feed) return null;
  const want = firstWord(name), cand = feed.regions.filter(r => (SV_CPU[slug] || [slug]).includes(r.cpu) || (!SV_CPU[slug] && firstWord(r.name_ua) === want));
  const CODE = { 1: 'on', 2: 'off' };
  const slots = map => { const o = []; for (let h = 0; h < 24; h++) for (const m of ['00', '30']) o.push(CODE[Number(map?.[`${String(h).padStart(2, '0')}:${m}`] ?? 0)] ?? 'unk'); return o; };
  for (const r of cand) {
    const ids = Object.keys(r.schedule || {});
    const days = [feed.date_today, feed.date_tomorrow].filter(Boolean).map(date => ({ date, groups: Object.fromEntries(ids.map(id => [id, slots(r.schedule[id]?.[date])]).filter(([, a]) => a.some(x => x !== 'unk'))) })).filter(d => Object.keys(d.groups).length);
    if (days.length && days[0].date === TODAY) return { emergency: Boolean(r.emergency), days, name: r.name_ua || r.cpu };
  }
  const em = cand.find(r => r.emergency);
  return em ? { emergency: true, days: [], name: em.name_ua } : null;
}

// ---- історія: скільки годин без світла за ОПУБЛІКОВАНИМИ графіками (не фактичні відключення)
const HIST_PATH = OUT.replace(/[^/\\]*$/, 'history.json');
const BACKFILL = Number(process.env.BACKFILL_DAYS || 0);
function statsFromGroups(groups, u) {
  const q = {};
  for (const [id, arr] of Object.entries(groups)) {
    const known = arr.filter(x => x !== 'unk').length;
    if (known < 24) continue;
    q[id] = Math.round(arr.filter(x => x === 'off').length / 2 * (48 / known) * 10) / 10;
  }
  const v = Object.values(q);
  if (!v.length) return null;
  return { avg: Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10, min: Math.min(...v), max: Math.max(...v), n: v.length, q, u: u || null };
}
const hist = (() => { try { const h = JSON.parse(readFileSync(HIST_PATH, 'utf8')); return h && h.days ? h : { version: 1, days: {} }; } catch { return { version: 1, days: {} }; } })();
const histBatch = [];

// ---- основний потік
const prev = existsSync(OUT) ? (() => { try { return JSON.parse(readFileSync(OUT, 'utf8')); } catch { return null; } })() : null;
const regions = {}, used = new Set(); let okCount = 0;
let feed = null; try { feed = await svitloFeed(); } catch (e) { console.error('svitlo.live:', e.message); }

// alerts.org.ua — лише запасний варіант: одна спроба; після першої відмови 403 більше не стукаємо
async function fromAlerts(slug) {
  if (alertsDead) throw new Error('alerts.org.ua недоступний');
  let html;
  try { html = await get(`${ALERTS}/${slug}/`, false, 1); }
  catch (e) { if (!/HTTP 404/.test(e.message)) alertsDead = true; throw e; }   // будь-яка інша відмова — більше не стукаємо в цьому запуску
  const t = parseAlerts(html), days = [t];
  await sleep(PAUSE);
  try { const tm = addDays(t.date, 1), r2 = parseAlerts(await get(`${ALERTS}/${slug}/${tm}.html`, false, 1)); if (r2.date === tm) days.push(r2); } catch { /* графіка на завтра ще немає */ }
  return { days, operator: t.operator, updatedAt: t.updatedAt, warn: t.warn };
}

for (const [slug, name, doFetch = true, note] of REGIONS) {
  if (!doFetch) { regions[slug] = { name, status: 'nodata', note, queues: [] }; continue; }
  process.stdout.write(`${slug}: `);
  const sv = svitloRegion(feed, slug, name), errs = []; let got = null;
  for (const [src, file, operator] of JSON_SRC[slug] || []) {           // 1) відкриті JSON на GitHub
    try { got = { days: parseOpen(await get(OPEN[src].raw(file), true, 2)), operator, src }; got.updatedAt = got.days[0].updatedAt; got.warn = got.days[0].warn; break; }
    catch (e) { errs.push(`${OPEN[src].name}: ${e.message}`); }
  }
  const cu = CUSTOM[slug];
  if (!got && cu) {
    try { const r = cu.parse(await get(cu.raw(), !cu.html, 2)); if (!r.days.length || r.days[0].date !== TODAY) throw new NoSchedule('немає графіка на сьогодні'); got = { days: r.days, operator: cu.operator, src: 'custom', srcName: cu.name, updatedAt: r.updatedAt }; }
    catch (e) { errs.push(`${cu.name}: ${e.message}`); }
  }
  if (!got && sv?.days.length) got = { days: sv.days, operator: '', src: 'svitlo', updatedAt: null };   // 2) svitlo.live
  if (!got) {                                                             // 3) alerts.org.ua
    try { const a = await fromAlerts(slug); got = { ...a, src: 'alerts' }; }
    catch (e) { console.error(`  alerts.org.ua: ${e.message}`); }   // запасне джерело: його збій не вважаємо помилкою області
  }
  if (got) {
    const days = got.days, ids = [...new Set(days.flatMap(d => Object.keys(d.groups)))].sort((a, b) => a.localeCompare(b, 'uk', { numeric: true }));
    const queues = ids.map(id => ({ id, d: Object.fromEntries(days.filter(d => d.groups[id]).map(d => [d.date, enc(d.groups[id])])) }));
    const srcName = got.srcName || (got.src === 'svitlo' ? 'svitlo.live' : got.src === 'alerts' ? 'alerts.org.ua' : OPEN[got.src].name);
    const reg = { name, status: 'ok', operator: got.operator || srcName, source: srcName, updatedAt: got.updatedAt || null, emergency: Boolean(sv?.emergency), queues };
    if (got.warn) reg.warn = got.warn;
    if (got.src !== 'svitlo' && sv?.days.length) {                       // звірка з другим джерелом на сьогодні
      const a = days.find(d => d.date === TODAY), b = sv.days.find(d => d.date === TODAY);
      if (a && b) { const diff = ids.filter(id => a.groups[id] && b.groups[id] && b.groups[id].some(x => x !== 'unk') && b.groups[id].join() !== a.groups[id].join()); reg.check = { with: 'svitlo.live', match: diff.length === 0, diff }; }
    }
    regions[slug] = reg; okCount++; used.add(srcName);
    histBatch.push(...days.map(d => ({ slug, date: d.date, groups: d.groups, u: got.updatedAt })));
    console.log(`OK (${srcName}), груп ${ids.length}, днів ${days.length}${reg.check ? (reg.check.match ? ', звірка збіг' : ', розбіжності ' + reg.check.diff.join(',')) : ''}`);
  } else {
    const old = prev?.regions?.[slug], why = errs.join('; ').slice(0, 200);
    const noSched = feed && (!errs.length || errs.every(x => /немає графіка|не опубл/.test(x)));   // без стрічки svitlo.live не можемо сказати, що графіка немає
    if (old && old.queues?.length && old.queues.some(q => Object.keys(q.d || {}).some(d => d >= TODAY)) && !noSched) { regions[slug] = { ...old, status: 'stale', note: 'Не вдалося оновити, показано попередні дані', error: why }; console.log('ПОМИЛКА, лишаю попередні дані:', why); }
    else if (noSched) { regions[slug] = { name, status: 'nodata', note: sv?.emergency ? 'Екстрені відключення, графік не діє' : (NO_OPEN[slug]?.note || 'Графік не опублікований'), ...(NO_OPEN[slug]?.hint ? { hint: NO_OPEN[slug].hint, links: NO_OPEN[slug].links } : {}), emergency: Boolean(sv?.emergency), queues: [] }; console.log('немає графіка:', why || 'жодне джерело не має даних'); }
    else { regions[slug] = { name, status: 'nodata', note: 'Дані тимчасово недоступні', emergency: Boolean(sv?.emergency), error: why || 'svitlo.live недоступний', queues: [] }; console.log('ПОМИЛКА:', why || 'svitlo.live недоступний'); }
  }
  await sleep(Math.min(PAUSE, 300));
}

if (!okCount) throw new Error('Жодну область не вдалося оновити');

// одноразове заповнення історії за минулі дні (BACKFILL_DAYS=6): корисно при першому запуску
if (BACKFILL > 0 && !alertsDead) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());
  console.log(`Заповнюю історію за ${BACKFILL} днів…`);
  for (const [slug, , doFetch] of REGIONS) {
    if (doFetch === false) continue;
    for (let k = 1; k <= BACKFILL; k++) {
      const dt = addDays(today, -k);
      if (hist.days[dt]?.[slug]) continue;
      try {
        const r = parseAlerts(await get(`${ALERTS}/${slug}/${dt}.html`, false, 1));
        if (r.date === dt) histBatch.push({ slug, date: dt, groups: r.groups, u: r.updatedAt });
      } catch { /* для цього дня даних немає */ }
      await sleep(PAUSE);
    }
  }
}
for (const { slug, date, groups, u } of histBatch) {
  const st = statsFromGroups(groups, u);
  if (st) (hist.days[date] ||= {})[slug] = st;
}
const cutoff = addDays(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date()), -120);
for (const d of Object.keys(hist.days)) if (d < cutoff) delete hist.days[d];
writeFileSync(HIST_PATH, JSON.stringify(hist));
if (PROXY) console.log(`Сторінок через Worker: ${proxyOk}, напряму: ${directOk}`);
writeFileSync(OUT, JSON.stringify({
  fetchedAt: new Date().toISOString(),
  parser: 'v8-open',                                     // версія розбору: за цим полем у ua.json видно, який скрипт створив дані
  source: { name: 'Відкриті дані', url: 'https://github.com/valdemarpiguet/svitlo-map#джерела-даних', list: [...used].map(n => ({ name: n, url: n === 'svitlo.live' ? 'https://svitlo.live/' : n === 'alerts.org.ua' ? 'https://alerts.org.ua/' : [...Object.values(OPEN), ...Object.values(CUSTOM)].find(o => o.name === n)?.url })) },
  regions
}));
console.log(`Готово: областей з даними ${okCount} з ${REGIONS.filter(r => r[2] !== false).length}`);
