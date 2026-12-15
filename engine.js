/* Browser engine for the dating sim: the game rules (ported from the local server, chat.py) plus the AI calls.
   The page keeps calling /api/... as it did with the local server; those calls are answered here, in the browser.
   The AI is the player's own OpenAI or Claude key, kept only in this browser's localStorage and sent only to that provider. */
(() => {
const USER = '주인공';
const CAST = ['seoyeon', 'jiwoo', 'harin'];
const TACTICS = ['칭찬', '도움', '공감', '장난', '약속', '관심', '일상', '무례'];
const EMOTIONS = { 기본: 'neutral', 웃음: 'smile', 쑥스러움: 'shy', 삐짐: 'pout', 놀람: 'surprised', 슬픔: 'sad' };
const MOTIONS = { 가만히: 'none', 끄덕임: 'nod', 갸웃: 'tilt', 도리도리: 'shake', 다가옴: 'lean', 시선피함: 'away', 폴짝: 'hop', 고개숙임: 'droop', 흔들흔들: 'sway' };
const TONES = ['다정', '장난', '설렘'];
const APOLOGY = /미안|죄송|잘못했|사과할게|사과하고|내가 심했|제가 심했/;
const MOODS = {
  토라짐: '서연은 주인공과 크게 다툰 뒤라 아직 마음이 상해 있다. 말수가 적고 차갑게 군다. 웃지 않고 짧게만 대답한다. 주인공이 진심으로 사과해야 풀린다.',
  서먹: '어제 좀 안 좋게 헤어져서 서연은 처음엔 살짝 서먹하게 군다. 주인공이 잘 풀어 주면 금방 풀린다.',
};
const EVENT_NOTE = {
  success: '이번 장면: 주인공이 고백한다. 서연은 기다렸다는 듯 설레며 고백을 받아들인다.',
  rejected: '이번 장면: 주인공이 너무 일찍 고백한다. 서연은 아직 마음의 준비가 안 돼서, 상처 주지 않게 웃으며 거절한다.',
  reconcile: '이번 장면: 다툰 뒤, 주인공이 진심으로 사과한다. 서연은 잠깐 뜸을 들이다가 못 이기는 척 마음을 풀고, 자기도 좀 심했다고 말한다.',
};
const EVENT_EXAMPLES = { success: '고백 성공', rejected: '고백 거절', crossed: '고백 거절' };
const EVENT_CUE = {
  success: '(서연은 잠깐 말을 잃었다가, 얼굴이 빨개진 채 웃으며 고개를 끄덕인다)',
  rejected: '(서연은 당황해서 웃으며 조심스럽게 고개를 젓는다)',
  reconcile: '(서연은 한참 말이 없다가, 작게 한숨을 쉬고 마음을 푼다)',
};
const DATE_BGS = new Set(['sea', 'alley', 'date']);
const WEATHER = { rain: 'rain', night: 'night', closed: 'night' };

const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const int = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
const oneLine = s => String(s || '').split(/\s+/).join(' ').trim();

/* ---------- character data (static files under data/<id>/) ---------- */
const files = {};
async function text(path) {
  if (!(path in files)) { const r = await fetch(path, { cache: 'no-cache' }); files[path] = r.ok ? await r.text() : null; }
  return files[path];
}
const bundles = {};
function bundle(cid) {
  if (!CAST.includes(cid)) cid = CAST[0];
  return bundles[cid] ||= (async () => {
    const d = `data/${cid}/`, base = `data/${CAST[0]}/`;
    const [cfg, story, sheet, examples, stageEx] = await Promise.all([text(d + 'game.json'), text(d + 'story.json'), text(d + 'sheet.txt'), text(d + 'examples.txt'), text(d + 'examples_stages.txt')]);
    const C = { id: cid, cfg: JSON.parse(cfg), story: story ? JSON.parse(story) : null, sheet, examples, stageEx };
    C.npc = C.cfg.meta.name;
    C.tables = {};
    for (const n of ['affection', 'tactic', 'choice', 'memory']) {        // the character's own table, or Seoyeon's with the name swapped
      const own = await text(`${d}${n}_examples.txt`);
      C.tables[n] = (own ?? (await text(`${base}${n}_examples.txt`) || '').replaceAll('서연', C.npc)).trim();
    }
    return C;
  })();
}
const josa = (w, a, b) => w + ((w.charCodeAt(w.length - 1) - 0xAC00) % 28 ? a : b);
function T(C, s) {        // texts are written with 서연: swap in this character's name with the right particles
  if (C.npc === '서연') return s;
  for (const [a, b] of [['이', '가'], ['은', '는'], ['과', '와'], ['을', '를']]) s = s.replace(new RegExp('서연' + a + '(?=[ ,.])', 'g'), josa(C.npc, a, b));
  return s.replaceAll('서연', C.npc);
}
function splitBlocks(t) {       // general text, {stage: block} from "[단계: X]" sections
  const parts = (t || '').split(/^\[단계: *(.+?)\]\s*$/m), out = {};
  for (let i = 1; i < parts.length; i += 2) out[parts[i].trim()] = (parts[i + 1] || '').trim();
  return [parts[0].trim(), out];
}

/* ---------- rules ---------- */
function stageFor(aff, cfg, flags = {}) {
  let name = cfg.stages[0].name, hint = null;
  for (const st of cfg.stages) {
    if (aff < st.min) break;
    if (st.gate && !flags[st.gate]) { hint = st.hint || null; break; }
    name = st.name;
  }
  return [name, hint];
}
function situationFor(s, cfg) {
  if (s.stage === cfg.lover_stage) return cfg.lover_situations[(s.day - 1) % cfg.lover_situations.length];
  if (s.date_today) return cfg.date_situations[Math.floor(s.day / 2) % cfg.date_situations.length];
  return cfg.situations[(s.day - 1) % cfg.situations.length];
}
function pickOutfit(s, cfg, bg, prev) {
  const wardrobe = cfg.meta.outfits || []; if (!wardrobe.length) return null;
  let occ = DATE_BGS.has(bg) ? 'date' : 'work';
  if (s.stage === cfg.lover_stage && occ === 'date') occ = pick(['date', 'casual']);
  const weather = WEATHER[bg] || 'day', mood = s.sulk || s.mood ? 'low' : 'up';
  let pool = wardrobe.filter(o => o.occ.includes(occ)); if (!pool.length) pool = wardrobe.filter(o => o.occ.includes('work'));
  if (prev && pool.length > 1) pool = pool.filter(o => o.id !== prev);
  const w = pool.map(o => 1 + 3 * (o.weather || []).includes(weather) + 2 * (o.mood || []).includes(mood));
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) return pool[i].id; }
  return pool[pool.length - 1].id;
}
function outfitLine(C, s) {
  const o = (C.cfg.meta.outfits || []).find(o => o.id === s.outfit);
  return o && o.desc ? T(C, `오늘 서연의 옷차림: ${o.desc}.`) : null;
}
function normalize(state, C) {
  const cfg = C.cfg, s = { ...(state || {}) };
  s.affection = clamp(int(s.affection, cfg.start_affection), 0, 100);
  s.day = Math.max(1, int(s.day, 1)); s.turn = Math.max(0, int(s.turn)); s.day_gain = Math.max(0, int(s.day_gain)); s.day_net = int(s.day_net);
  s.tactics = (s.tactics || []).filter(t => TACTICS.includes(t)).slice(-30);
  s.flags = Object.fromEntries(Object.entries(s.flags || {}).filter(([k]) => ['listened', 'dated', 'resolved', 'crossed'].includes(k)).map(([k, v]) => [k, !!v]));
  s.memories = (s.memories || []).map(m => String(m).slice(0, 160)).slice(-12);
  s.seen = (s.seen || []).map(e => String(e).slice(0, 12)).slice(0, 40);
  s.keys = Math.max(0, int(s.keys));
  s.story_memo = (s.story_memo || []).map(m => String(m).slice(0, 220)).slice(-10);
  s.arc = String(s.arc || '').slice(0, 400);
  s.event_day = Math.max(0, int(s.event_day));
  s.date_today = !!s.date_today; s.date_next = !!s.date_next;
  s.sulk = clamp(int(s.sulk), 0, 5); s.sulk_day = Math.max(0, int(s.sulk_day));
  s.mood = s.sulk ? '토라짐' : (s.mood in MOODS && s.mood !== '토라짐' ? s.mood : null);
  s.openings = (s.openings || []).map(o => String(o).slice(0, 200)).slice(-4);
  s.stage = s.stage === cfg.lover_stage ? cfg.lover_stage : stageFor(s.affection, cfg, s.flags)[0];
  if (!s.situation) { const sit = situationFor(s, cfg); s.situation = sit.note; s.bg = sit.bg; }
  const ids = (cfg.meta.outfits || []).map(o => o.id);
  if (!ids.includes(s.outfit)) s.outfit = ids[0] || null;
  return s;
}
function endingKind(s, story) {
  if (!story) return 'success';
  return s.keys >= story.good_keys ? 'good' : s.keys >= story.normal_keys ? 'normal' : 'crossed';
}
function pickEvent(s, cfg, story) {
  if (!story || s.stage === cfg.lover_stage || s.flags.crossed || s.sulk) return null;
  const names = cfg.stages.map(st => st.name);
  for (const ev of story.events) {
    const w = ev.when || {};
    if (s.seen.includes(ev.id)) continue;
    if (w.date) { if (s.date_today) return ev; continue; }
    if (s.date_today) continue;
    if (s.day < (w.day || 1) || s.affection < (w.aff || 0)) continue;
    if ((w.after || []).some(a => !s.seen.includes(a)) || (w.flag && !s.flags[w.flag])) continue;
    if (w.stage && names.indexOf(s.stage) < names.indexOf(w.stage)) continue;
    if (s.event_day && s.day - s.event_day < (w.gap ?? 2)) continue;
    return ev;
  }
  return null;
}
const eventView = ev => ev && { id: ev.id, title: ev.title, bg: ev.bg, bgm: ev.bgm || null, sprite: ev.sprite ?? true, lines: ev.lines, choices: ev.choices.map(c => c.text) };

/* ---------- AI provider (the player's own key) ---------- */
const AI = {
  get() { try { return JSON.parse(localStorage.getItem('vn-ai') || '{}'); } catch { return {}; } },
  set(v) { localStorage.setItem('vn-ai', JSON.stringify(v)); },
  ready() { const a = this.get(); return !!(a.provider && a.key && a.model); },
};
const ANTHROPIC = 'https://api.anthropic.com/v1/', OPENAI = 'https://api.openai.com/v1/';
const aHeaders = key => ({ 'x-api-key': key, 'anthropic-version': '2026-10-21', 'content-type': 'application/json', 'anthropic-dangerous-direct-browser-access': 'true' });
const oHeaders = key => ({ Authorization: 'Bearer ' + key, 'content-type': 'application/json' });

async function listModels(provider, key) {
  if (provider === 'claude') {
    const r = await fetch(ANTHROPIC + 'models?limit=100', { headers: aHeaders(key) });
    if (!r.ok) throw new Error(await errText(r));
    return (await r.json()).data.map(m => ({ id: m.id, name: m.display_name || m.id }));
  }
  const r = await fetch(OPENAI + 'models', { headers: oHeaders(key) });
  if (!r.ok) throw new Error(await errText(r));
  return (await r.json()).data.map(m => m.id)
    .filter(id => /^(gpt-|o\d|chatgpt-)/.test(id) && !/audio|realtime|live|transcribe|tts|image|search|embedding|instruct|codex|moderation|-\d{4}-\d{2}-\d{2}$/.test(id))
    .sort().reverse().map(id => ({ id, name: id }));
}
async function errText(r) {
  let msg = ''; try { const j = await r.json(); msg = (j.error && (j.error.message || j.error.type)) || ''; } catch {}
  if (r.status === 401) return '키가 올바르지 않아요 (401)';
  if (r.status === 429) return '요청이 너무 많거나 크레딧이 부족해요 (429) ' + msg;
  return `AI 요청 실패 (${r.status}) ${msg}`.trim();
}

/* One request to the chosen model. With onText, the reply streams in and onText gets the text so far. */
async function ask({ system, user, max = 800, onText = null, light = true }) {
  const a = AI.get();
  if (!AI.ready()) throw new Error('AI 설정에서 키와 모델을 먼저 정해 주세요');
  const stream = !!onText;
  for (let attempt = 0; attempt < 2; attempt++) {
    const extras = attempt === 0;       // effort / reasoning settings: dropped on a retry if the model refuses them
    let url, body, headers;
    if (a.provider === 'claude') {
      url = ANTHROPIC + 'messages'; headers = aHeaders(a.key);
      body = { model: a.model, max_tokens: max + 1500, system, messages: [{ role: 'user', content: user }], stream };
      if (extras && light && /opus|sonnet-5|haiku-5|fable|mythos/.test(a.model)) body.output_config = { effort: 'low' };
    } else {
      url = OPENAI + 'chat/completions'; headers = oHeaders(a.key);
      body = { model: a.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], stream };
      if (extras && light && /^(gpt-[5-9]|o\d)/.test(a.model)) body.reasoning_effort = 'low';
    }
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (r.status === 400 && extras) continue;
    if (!r.ok) throw new Error(await errText(r));
    if (!stream) {
      const j = await r.json();
      return a.provider === 'claude' ? (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('') : (j.choices?.[0]?.message?.content || '');
    }
    const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '', out = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); const lines = buf.split('\n'); buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim(); if (!data || data === '[DONE]') continue;
        let j; try { j = JSON.parse(data); } catch { continue; }
        if (j.type === 'error') throw new Error('AI 오류: ' + (j.error?.message || ''));
        const piece = a.provider === 'claude' ? (j.type === 'content_block_delta' && j.delta?.type === 'text_delta' ? j.delta.text : '') : (j.choices?.[0]?.delta?.content || '');
        if (piece) { out += piece; onText(out); }
      }
    }
    return out;
  }
}
const jsonOf = t => { const m = String(t).match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch { return null; } };

/* ---------- prompts ---------- */
const SAFETY = '등장인물은 모두 성인이다. 플러팅, 설렘, 가벼운 스킨십 암시까지만 쓰고 노골적인 성적 표현은 절대 쓰지 않는다.';
function persona(C, { stage, affection, event, day, arc, mood, memories }) {
  const NPC = C.npc, [general, rules] = splitBlocks((C.sheet || '').replace('[캐릭터 시트]\n', ''));
  const L = [`너는 연애 시뮬레이션 게임 《${C.cfg.meta.title}》에서 ${NPC}의 대사를 쓰는 작가다. 주인공(플레이어)의 말에 ${NPC}가 할 대사 한 줄만 쓴다.`,
    '규칙:', `- ${NPC}의 성격과 말투(아래 예시)를 그대로 지킨다. 한국어 구어체로 1~2문장, 70자 안팎.`,
    `- 지문, 괄호, 따옴표, 이름표("${NPC}:") 없이 대사만 쓴다. 주인공의 말이나 행동을 대신 쓰지 않는다.`,
    `- ${SAFETY}`, '- 앞에서 한 말을 되풀이하지 않는다.',
    '- 생각, 분석, 계획, 번호 목록, 설명은 쓰지 않는다. 첫 글자부터 바로 대사다.',
    `출력 형식: 첫 줄에 대사, 둘째 줄에 "#표정 <${Object.keys(EMOTIONS).join('|')}> #동작 <${Object.keys(MOTIONS).join('|')}>" 한 줄.`,
    '', `[${NPC} 프로필]`, general];
  if (stage) L.push('', `지금 관계: ${stage}` + (affection != null ? ` (호감도 ${affection}/100)` : ''), rules[stage] || '');
  if (day) L.push(`오늘: 다시 만나기 시작한 지 ${day}일째.`);
  if (arc) L.push(arc);
  if (mood) L.push(mood);
  if (memories && memories.length) L.push(T(C, '서연이 기억하는 지난 일:'), ...memories.slice(-8).map(m => '- ' + m));
  let note = EVENT_NOTE[event] ? T(C, EVENT_NOTE[event]) : null;
  if ((event === 'notyet' || event === 'crossed') && C.story) note = C.story[event].note;
  if (note) L.push(note);
  const ex = (C.examples || '').split('\n').filter(l => l.trim() && !l.startsWith('['));
  const blocks = splitBlocks(C.stageEx || '')[1];
  for (const k of [stage, EVENT_EXAMPLES[event]]) if (k && blocks[k]) ex.push(...blocks[k].split('\n').filter(l => l.trim()));
  L.push('', '[말투 예시]', ...ex);
  return L.join('\n');
}
function scene(C, { history, message, day, situation, cue, eventCue, start, avoid }) {
  const NPC = C.npc, L = [];
  if (day && situation) L.push(`(${day}일째. ${situation})`);
  L.push('대화 내용:');
  for (const t of (history || []).slice(-30)) { const s = oneLine(t.text); if (s) L.push(`${t.who === NPC ? NPC : USER}: ${s}`); }
  if (message) L.push(`${USER}: ${oneLine(message)}`);
  if (eventCue) L.push(eventCue);
  if (cue) L.push(cue);
  if (avoid && avoid.length) L.push('', `최근 첫마디(비슷하게 쓰지 말 것): ${avoid.join(' / ')}`);
  if (start) L.push('', `대사는 반드시 "${start}"로 시작한다.`);
  L.push('', `${NPC}의 다음 대사:`);
  return L.join('\n');
}
// Models sometimes write a line of planning ("1. 서연은 정색해야 한다") before the line itself: skip lines like that.
function isNote(C, x) {
  return /^(\d+[.)]|[-*•]|\*\*)\s*/.test(x) || /(해야 한다|해야겠다|해야 함|써야|대사[는를가]|출력|형식|상황[:：]|분석)/.test(x)
    || new RegExp(`^${C.npc}(은|는|이|가)\\s`).test(x);
}
function clean(C, t) {
  const lines = String(t || '').split('\n').map(x => x.trim()).filter(Boolean), tag = lines.findIndex(x => x.startsWith('#'));
  const body = (tag >= 0 ? lines.slice(0, tag) : lines).filter(x => !x.startsWith('#'));
  const good = body.filter(x => !isNote(C, x));
  let s = (tag >= 0 ? good[good.length - 1] : good[0]) || '';
  s = s.replace(new RegExp(`^(${C.npc}|${USER})\\s*[:：]\\s*`), '');
  s = s.replace(/\([^()\n]{0,60}\)\s*/g, '').replace(/\([^()\n]*$/, '').replace(/#.*$/, '');
  return s.trim().replace(/^["'“”]+|["'“”]+$/g, '').trim();
}
function tags(t) {
  const e = String(t).match(/#표정\s*<?([가-힣]+)/), m = String(t).match(/#동작\s*<?([가-힣]+)/);
  return { emotion: EMOTIONS[e && e[1]] || 'neutral', motion: MOTIONS[m && m[1]] || 'none' };
}
function extras(C, s) {
  const wear = outfitLine(C, s);
  return { day: s.day, situation: s.situation + (wear ? ' ' + wear : ''), memories: [...s.story_memo.slice(-4), ...s.memories.slice(-4)],
           mood: s.mood ? T(C, MOODS[s.mood]) : null, arc: s.arc || null };
}

async function judge(C, stage, message) {
  const msg = oneLine(message).replaceAll('|', '/');
  const user = `${C.tables.affection}\n\n${C.tables.tactic}\n\n이번 말\n단계: ${stage} | ${USER}: ${msg}\n\n위 두 기록의 기준 그대로, 이번 말의 호감도 변화(-3~+3 정수)와 종류(${TACTICS.join(', ')} 중 하나)를 판정한다. {"변화": 정수, "종류": "..."} JSON 하나만 출력한다.`;
  const j = jsonOf(await ask({ system: '너는 연애 시뮬레이션 게임의 판정기다. 판정 결과 JSON만 출력한다.', user, max: 120 })) || {};
  const rating = clamp(int(String(j['변화'] ?? 0).replace('+', '')), -3, 3), kind = TACTICS.includes(j['종류']) ? j['종류'] : '일상';
  return [rating, kind];
}

/* ---------- endpoints ---------- */
async function gameStep(C, state, message) {
  const cfg = C.cfg, lover = cfg.lover_stage, s = normalize(state, C), story = C.story;
  let stage = s.stage, aff = s.affection;
  let [rating, kind] = await judge(C, stage, message);
  if (kind === '장난' && rating >= -1) rating = Math.max(rating, 1);
  let event = null, promptStage = stage, capped = false, repeated = false, dateSet = false, ending = null, note = null, delta = 0;
  const hate = (cfg.dislikes || []).find(d => rating <= (d.max_rating ?? 0) && new RegExp(d.pattern).test(message));
  if (s.sulk && APOLOGY.test(message) && rating >= -1) {
    if (s.day > s.sulk_day) { event = 'reconcile'; delta = 3; s.sulk = 0; s.mood = null; note = '💞 화해했다'; }
    else { delta = 0; note = '아직 화가 안 풀렸다. 시간이 좀 필요하다'; }
    s.tactics.push(kind);
  } else if (stage !== lover && new RegExp(cfg.confession_pattern).test(message)) {
    const ready = aff >= cfg.confess_min_affection && stage === cfg.stages[cfg.stages.length - 1].name && !s.flags.crossed && !s.sulk;
    if (ready && story && !s.flags.resolved) { event = 'notyet'; delta = 0; }
    else if (ready) {
      ending = endingKind(s, story);
      if (ending === 'crossed') { event = 'crossed'; delta = 0; s.flags.crossed = true; } else { event = 'success'; delta = 10; }
      if (story) s.story_memo = [...s.story_memo, `${s.day}일째: ${story.confession[ending].memory}`].slice(-10);
    } else { event = 'rejected'; delta = -cfg.rejected_penalty; }
  } else if (hate) {
    delta = -(hate.penalty || 4); note = '💢 ' + hate.toast; kind = '무례'; s.tactics.push(kind);
  } else {
    delta = cfg.points[String(rating)] || 0;
    if (delta > 0 && s.sulk) { delta = s.day_gain < 2 ? Math.min(delta, 1) : 0; note = '냉전 중이라 말이 잘 닿지 않는다. 사과가 먼저다'; s.day_gain += delta; }
    else if (delta > 0) {
      const seen = kind !== '일상' ? s.tactics.filter(t => t === kind).length : 0;
      if (seen) { delta = seen === 1 ? delta - 1 : 0; repeated = true; }
      const room = cfg.day_cap - s.day_gain;
      if (delta > room) { delta = Math.max(room, 0); capped = true; }
      s.day_gain += delta;
    }
    if (rating > 0) {
      if (kind === '공감' && !story) s.flags.listened = true;
      if (kind === '약속' && stage !== cfg.stages[0].name && stage !== lover && !s.flags.dated && !s.date_today && !s.date_next) s.date_next = dateSet = true;
    }
    s.tactics.push(kind);
  }
  aff = clamp(aff + delta, 0, 100); s.day_net += delta;
  let hint = null;
  if (event === 'success') stage = promptStage = lover;
  else if (stage !== lover) { [stage, hint] = stageFor(aff, cfg, s.flags); promptStage = stage; }
  if (event === null && aff === 0 && stage !== lover) event = 'distant';
  s.affection = aff; s.stage = stage; s.turn += 1;
  return { affection: aff, stage, delta, rating, kind, event, ending, prompt_stage: promptStage, capped, repeated, date_set: dateSet, hint, toast: note,
           day_end: s.turn >= cfg.turns_per_day, turns: cfg.turns_per_day, state: s };
}

async function chat(C, req, emit) {
  const message = String(req.message || '').trim().slice(0, 1000);
  const game = await gameStep(C, req.state || {}, message);
  emit({ game });
  const s = game.state, meta = C.cfg.meta, ev = game.event, x = extras(C, s);
  const start = ev === 'success' ? pick(meta.success_start || ['']) : ev === 'notyet' ? pick(C.story.notyet.start) : ev === 'reconcile' ? pick(meta.reconcile_start || ['']) : '';
  let eventCue = EVENT_CUE[ev] ? T(C, EVENT_CUE[ev]) : null;
  if ((ev === 'notyet' || ev === 'crossed') && C.story) eventCue = C.story[ev].cue;
  const cue = s.sulk && !ev ? meta.sulk_cue : null;
  const system = persona(C, { stage: game.prompt_stage, affection: game.affection, event: ev, day: x.day, arc: x.arc, mood: x.mood, memories: x.memories });
  const user = scene(C, { history: req.history, message, day: x.day, situation: x.situation, cue, eventCue, start });
  let full = await ask({ system, user, max: 300, onText: t => emit({ text: clean(C, t) }) });
  let final = clean(C, full);
  if (!final) { full = await ask({ system, user: user + '\n(설명 없이 대사 한 줄과 #표정 줄만 쓴다.)', max: 300 }); final = clean(C, full); }   // the reply was only planning: ask once more
  if (!final) final = '…';
  emit({ text: final, done: true, ...tags(full) });
}

async function choices(C, req) {
  const NPC = C.npc, h = req.history || [];
  const last = oneLine([...h].reverse().find(t => t.who === NPC)?.text || C.cfg.meta.fallback_opening).replaceAll('|', '/');
  const recent = h.slice(-6).map(t => `${t.who === NPC ? NPC : USER}: ${oneLine(t.text)}`).join('\n');
  const user = `${C.tables.choice}\n\n최근 대화:\n${recent}\n\n${NPC}: ${last}\n\n위 대본 형식대로, 이 말에 주인공이 할 수 있는 대답을 태도별로 하나씩 쓴다(각 40자 안팎, 대사만). ${SAFETY}\n{"다정": "...", "장난": "...", "설렘": "..."} JSON 하나만 출력한다.`;
  const j = jsonOf(await ask({ system: '너는 연애 시뮬레이션 게임의 선택지 작가다. JSON만 출력한다.', user, max: 300 })) || {};
  return { choices: TONES.map(tone => ({ tone, text: clean(C, j[tone] || '') })).filter(c => c.text.length >= 4 && c.text.length <= 80) };
}

async function remember(C, history) {
  const NPC = C.npc, turns = (history || []).slice(-14).filter(t => t.text).map(t => `${t.who === NPC ? NPC : USER}: ${oneLine(t.text)}`);
  if (turns.length < 2) return null;
  const user = `${C.tables.memory}\n\n대화: ${turns.join(' / ').replaceAll('|', '/')}\n\n위 형식대로 ${NPC}의 메모를 한두 문장으로만 쓴다. "메모:" 없이 문장만.`;
  const t = (await ask({ system: `너는 ${NPC}의 일기 메모를 쓴다. 메모 문장만 출력한다.`, user, max: 160 })).replace(/^메모\s*[:：]\s*/, '').split('\n')[0].trim();
  return t ? t.slice(0, 150) : null;
}

async function nextDay(C, req) {
  const cfg = C.cfg, story = C.story, s = normalize(req.state || {}, C);
  let memo = null; try { memo = await remember(C, req.history); } catch (e) { console.warn('memo', e); }
  const summary = { day: s.day, net: s.day_net, affection: s.affection, stage: s.stage, memory: memo, dated: false };
  if (memo) s.memories = [...s.memories, `${s.day}일째: ${memo}`].slice(-12);
  if (story) summary.dated = !!(s.date_today && s.flags.dated);
  else if (s.date_today && s.day_net > 0 && !s.flags.dated) s.flags.dated = summary.dated = true;
  const notes = [], lover = s.stage === cfg.lover_stage;
  s.mood = s.day_net < 0 ? '서먹' : null;
  if (s.sulk) { s.sulk -= 1; s.affection = Math.max(0, s.affection - 2); notes.push(T(C, s.sulk ? '서연은 아직 화가 나 있다 (−2). 진심으로 사과해 보자.' : '시간이 지나 서연의 화가 조금 가라앉았다 (−2).')); }
  else if (s.day_net <= -6 && !lover) { s.sulk = 2; s.sulk_day = s.day; notes.push(T(C, '서연이 단단히 토라졌다. 내일 진심으로 사과해 보자.')); }
  else if (s.day_net >= 0 && s.day_net <= 1 && !lover) { const cool = 2 - s.day_net; s.affection = Math.max(0, s.affection - cool); notes.push(T(C, `성의 없는 하루였다. 서연의 마음이 조금 식었다 (−${cool}).`)); }
  if (s.sulk) s.mood = '토라짐';
  summary.affection = s.affection; summary.note = notes.join(' ');
  s.day += 1; s.turn = s.day_gain = s.day_net = 0; s.tactics = [];
  s.date_today = s.date_next; s.date_next = false;
  if (s.stage !== cfg.lover_stage) [s.stage, summary.hint] = stageFor(s.affection, cfg, s.flags);
  summary.stage_after = s.stage; summary.date_today = s.date_today;
  const sit = situationFor(s, cfg); s.situation = sit.note; s.bg = sit.bg;
  const ev = pickEvent(s, cfg, story);
  s.outfit = (ev && ev.outfit) || pickOutfit(s, cfg, ev ? ev.bg : s.bg, s.outfit);
  if (ev) return { state: s, summary, opening: null, event: eventView(ev), emotion: 'neutral', motion: 'none' };
  const cue = T(C, s.date_today && s.stage !== cfg.lover_stage ? '(약속한 날, 약속 장소에 먼저 와 있던 서연이 주인공을 보고 말한다)' : '(다음 날, 주인공이 다시 찾아오자 서연이 먼저 말을 건넨다)');
  const starts = sit.open || [''];
  const start = s.sulk ? pick(cfg.meta.sulk_open || ['']) : s.mood ? '' : starts[Math.floor(s.day / Math.max(1, cfg.situations.length)) % starts.length];
  const x = extras(C, s);
  const system = persona(C, { stage: s.stage, affection: s.affection, day: x.day, arc: x.arc, mood: x.mood, memories: x.memories });
  const user = scene(C, { history: [], day: x.day, situation: x.situation, cue: cue + ` (반갑다고 "또 왔어?"라고 하지 말 것)`, start, avoid: s.openings });
  let full = '', opening = '';
  try { full = await ask({ system, user, max: 300 }); opening = clean(C, full); if (!opening) { full = await ask({ system, user: user + '\n(설명 없이 대사 한 줄과 #표정 줄만 쓴다.)', max: 300 }); opening = clean(C, full); } } catch (e) { console.warn('opening', e); }
  opening = opening || cfg.meta.fallback_opening;
  s.openings = [...s.openings, opening].slice(-4);
  const t = tags(full);
  return { state: s, summary, opening, emotion: t.emotion, motion: t.motion };
}

function applyEvent(C, state, eid, choice) {
  const cfg = C.cfg, story = C.story, NPC = C.npc, s = normalize(state, C);
  const ev = ((story || {}).events || []).find(e => e.id === eid);
  if (!ev || s.seen.includes(eid)) return { state: s, lines: [], delta: 0, ending: null, today: [], stage_changed: false };
  const ch = ev.choices[clamp(int(choice), 0, ev.choices.length - 1)];
  let lines = [...(ch.lines || [])], delta = int(ch.aff), memo = ch.memory || ev.memory, arc = ev.arc, ending = null; const before = s.stage;
  if (ch.key) s.keys += 1;
  for (const t of ev.tail || []) if (s.keys >= (t.keys || 0)) { lines = [...lines, ...t.lines]; memo = t.memory ?? memo; arc = t.arc ?? arc; break; }
  if (ch.confess) {
    ending = endingKind(s, story); lines = [...lines, ...story.confession[ending].lines]; memo = story.confession[ending].memory;
    if (ending === 'crossed') s.flags.crossed = true; else { delta = 10; s.stage = cfg.lover_stage; }
  }
  if (ch.sulk) { s.sulk = int(ch.sulk); s.sulk_day = s.day; s.mood = '토라짐'; }
  s.affection = clamp(s.affection + delta, 0, 100); s.day_net += delta;
  s.seen.push(eid); s.event_day = s.day;
  for (const f of ev.sets || []) s.flags[f] = true;
  if (memo) s.story_memo = [...s.story_memo, `${s.day}일째: ${memo}`].slice(-10);
  if (arc) s.arc = arc;
  if (s.stage !== cfg.lover_stage) s.stage = stageFor(s.affection, cfg, s.flags)[0];
  s.situation = ev.after || s.situation; s.bg = ev.after_bg || ev.bg;
  const spoken = [...ev.lines, ['나', ch.text], ...lines].filter(l => l[0] === NPC || l[0] === '나');
  const today = spoken.map(l => ({ who: l[0] === NPC ? NPC : USER, text: l[1] })).slice(-8);
  return { state: s, lines, delta, ending, today, stage_changed: before !== s.stage, key: !!ch.key, sulk: !!ch.sulk };
}

async function cast() {
  const out = [];
  for (const id of CAST) { const C = await bundle(id); out.push({ id, ...C.cfg.meta }); }
  return out.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
}
async function gameInfo(cid) {
  const C = await bundle(cid), fresh = normalize({}, C), st = C.story;
  const extra = st ? { first_event: eventView(pickEvent(fresh, C.cfg, st)), story_total: st.events.length, story_title: st.title, notyet_toast: st.notyet.toast } : {};
  return { ...C.cfg, fresh, ...extra };
}

/* ---------- answer the page's /api/... calls here ---------- */
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const m = url.match(/^\/?api\/([a-z_]+)(\?c=([a-z0-9_]+))?$/);
  if (!m) return realFetch(input, init);
  const name = m[1], body = init.body ? JSON.parse(init.body) : {};
  try {
    if (name === 'cast') return json(await cast());
    if (name === 'game') return json(await gameInfo(m[3]));
    const C = await bundle(body.char);
    if (name === 'event') return json(applyEvent(C, body.state, String(body.id || ''), body.choice || 0));
    if (name === 'next_day') return json(await nextDay(C, body));
    if (name === 'choices') return json(await choices(C, body));
    if (name === 'chat') {
      const enc = new TextEncoder();
      const stream = new ReadableStream({ async start(ctrl) {
        const emit = o => ctrl.enqueue(enc.encode('data: ' + JSON.stringify(o) + '\n\n'));
        try { await chat(C, body, emit); } catch (e) { emit({ text: '', error: e.message, done: true }); window.dispatchEvent(new CustomEvent('ai-error', { detail: e.message })); }
        ctrl.close();
      } });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    window.dispatchEvent(new CustomEvent('ai-error', { detail: e.message }));
    throw e;
  }
};
window.VNAI = { AI, listModels, ask };
})();
