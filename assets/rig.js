/* Layered character rig (one rig file per character): WebGL mesh-warp renderer for the parts listed in rig.json.
   Canvas space is the 1024x1536 sprite; the GL view adds a margin so a tilted head is not clipped. */
(() => {
const VIEW = { x: -64, y: -96, w: 1152, h: 1632 };
const DEPTH = { hair_back: -0.5, face_base: 1, blush: 1.2, eye: 1.35, mouth: 1.3, brow: 1.42, glasses: 1.5, hair_front: 1.15 };
const PRESETS = {
  neutral:   { eyes: 'neutral', brows: 'neutral', mouth: 'neutral', talk: 'blink' },
  smile:     { eyes: 'happy', brows: 'happy', mouth: 'neutral', talk: 'happy', eyesHold: 2.6, blush: 0.25 },
  shy:       { eyes: 'sad', brows: 'neutral', mouth: 'neutral', talk: 'blink', talkScale: 0.7, blush: 1, az: 0.035, ay: 0.35 },
  pout:      { eyes: 'pout', brows: 'pout', mouth: 'pout', talk: 'blink', talkScale: 0.65, blush: 0.3 },
  surprised: { eyes: 'neutral', brows: 'neutral', mouth: 'blink', talk: 'blink', eyeScale: 1.15, browY: -10, mouthScale: 0.8 },
  sad:       { eyes: 'sad', brows: 'sad', mouth: 'sad', talk: 'blink', talkScale: 0.6, ay: 0.5 },
};
const ease = t => t * t * (3 - 2 * t);
const env = (t, d, a = 0.25) => t < 0 || t > d ? 0 : ease(Math.min(1, t / a, (d - t) / a));   // fade in / hold / fade out
const MOTIONS = {      // each returns offsets added on top of the idle pose
  nod:   { d: 1.0, f: t => ({ ay: 1.1 * Math.abs(Math.sin(Math.PI * 2 * t / 1.0)) * env(t, 1.0, 0.1) }) },
  tilt:  { d: 1.8, f: t => ({ az: 0.11 * env(t, 1.8, 0.35), ax: 0.25 * env(t, 1.8, 0.35) }) },
  shake: { d: 1.1, f: t => ({ ax: 0.95 * Math.sin(Math.PI * 2 * t / 0.42) * env(t, 1.1, 0.2) }) },
  lean:  { d: 2.2, f: t => ({ scale: 0.04 * env(t, 2.2, 0.4), ay: 0.3 * env(t, 2.2, 0.4), by: 6 * env(t, 2.2, 0.4) }) },
  away:  { d: 2.4, f: t => ({ ax: -0.95 * env(t, 2.4, 0.4), ay: 0.3 * env(t, 2.4, 0.4), az: -0.03 * env(t, 2.4, 0.4) }) },
  hop:   { d: 0.7, f: t => ({ by: -24 * Math.abs(Math.sin(Math.PI * t / 0.35)) * env(t, 0.7, 0.05) }) },
  droop: { d: 2.6, f: t => ({ ay: 1.1 * env(t, 2.6, 0.5), az: 0.04 * env(t, 2.6, 0.5) }) },
  sway:  { d: 2.4, f: t => ({ br: 0.016 * Math.sin(Math.PI * 2 * t / 1.2) * env(t, 2.4, 0.3), az: 0.03 * Math.sin(Math.PI * 2 * t / 1.2) * env(t, 2.4, 0.3) }) },
  flinch: { d: 0.45, f: t => ({ bx: 7 * Math.sin(Math.PI * 2 * t / 0.15) * env(t, 0.45, 0.08) }) },
};
const VS = 'attribute vec2 p; attribute vec2 t; varying vec2 v; void main(){ v=t; gl_Position=vec4(p,0.,1.); }';
const FS = 'precision mediump float; varying vec2 v; uniform sampler2D s; uniform float a; void main(){ gl_FragColor=texture2D(s,v)*a; }';

class Spring { constructor(k, c) { this.k = k; this.c = c; this.x = 0; this.v = 0; }
  step(target, dt) { this.v += ((target - this.x) * this.k - this.v * this.c) * dt; this.x += this.v * dt; return this.x; } }

async function create(canvas, base = '/assets/', file = 'rig.json') {
  const rig = await (await fetch(base + file)).json();
  // where hair starts to swing and where the neck bends; a rig file may give its own (measured from its face)
  const HF = rig.hairF || [110, 330], HB = rig.hairB || [230, 240, 590], NECKY = rig.neckY || 470, LONG = !!rig.longHair;
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: true }) || canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true });
  if (!gl) throw new Error('no webgl');
  const isGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog); gl.useProgram(prog);
  const aP = gl.getAttribLocation(prog, 'p'), aT = gl.getAttribLocation(prog, 't'), uA = gl.getUniformLocation(prog, 'a');
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  const texOf = src => { const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (isGL2) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
    else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return tx; };
  const mesh = (p, n, m) => {             // n columns x m rows grid over the part's rectangle
    const base = [], uv = [], idx = [];
    for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) { base.push(p.x + p.w * i / n, p.y + p.h * j / m); uv.push(i / n, j / m); }
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    const vb = gl.createBuffer(), tb = gl.createBuffer(), ib = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, tb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    return { base, out: new Float32Array(base.length), vb, tb, ib, count: idx.length };
  };
  const parts = {};
  await Promise.all(rig.parts.map(p => new Promise((ok, no) => { const im = new Image();
    im.onload = () => { const big = p.group === 'hair' || p.group === 'body';
      parts[p.id] = { ...p, tex: texOf(im), mesh: mesh(p, big ? 14 : 4, p.group === 'body' ? 44 : big ? 24 : 4) }; ok(); };
    im.onerror = no; im.src = base + p.src + '?v=' + (rig.version || 0); })));
  { // soft pink blush, drawn procedurally
    const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d');
    for (const cx of [32, 96]) { const gr = g.createRadialGradient(cx, 32, 2, cx, 32, 30); gr.addColorStop(0, 'rgba(255,110,120,.75)'); gr.addColorStop(1, 'rgba(255,110,120,0)');
      g.save(); g.translate(cx, 32); g.scale(1, 0.6); g.translate(-cx, -32); g.fillStyle = gr; g.fillRect(cx - 32, -20, 64, 104); g.restore(); }
    const [lx, ly] = rig.eyeL, [rx, ry] = rig.eyeR; const mk = (id, x, y, u0) => { const p = { id, group: 'blush', x: x - 48, y: y - 28, w: 96, h: 56 };
      const m = mesh(p, 2, 2); gl.bindBuffer(gl.ARRAY_BUFFER, m.tb); const uv = []; for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) uv.push(u0 + 0.5 * i / 2, j / 2);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW); return { ...p, mesh: m }; };
    const tex = texOf(c); parts.blushL = { ...mk('blushL', lx - 8, ly + 46, 0), tex }; parts.blushR = { ...mk('blushR', rx + 10, ry + 48, 0.5), tex };
  }

  const S = { ax: new Spring(90, 14), ay: new Spring(90, 14), az: new Spring(70, 13), br: new Spring(60, 12), bx: new Spring(300, 22), by: new Spring(260, 20),
              scale: new Spring(60, 13), hairF: new Spring(55, 5.5), hairB: new Spring(38, 4.2), blush: new Spring(40, 12), browY: new Spring(120, 18), eyeScale: new Spring(120, 18) };
  const st = { preset: PRESETS.neutral, name: 'neutral', since: 0, talking: false, mouthOpen: 0, eyeOpen: 1, nextBlink: 2, blinkT: -1, motions: [], t: 0,
               slots: { eyes: { cur: 'neutral', prev: 'neutral', t: 1 }, brows: { cur: 'neutral', prev: 'neutral', t: 1 }, mouth: { cur: 'neutral', prev: 'neutral', t: 1 } } };
  const setSlot = (k, v) => { const s = st.slots[k]; if (s.cur !== v) { s.prev = s.cur; s.cur = v; s.t = 0; } };
  let pose = {};                         // values used by deform() for the current frame

  function deform(p, x, y, local) {
    const head = p.group !== 'body', [nx, ny] = rig.neck, y0 = y;
    if (local) { x = local.cx + (x - local.cx) * local.sx; y = local.cy + (y - local.cy) * local.sy + local.dy; }
    // How much of the head's motion a point takes, by its height: all of it above the chin, none below the collar, and a smooth
    // bend through the neck in between. Head and body layers use the same curve, so the chin and the neck never come apart.
    // Long hair lying on the shoulders takes a longer curve, so it hangs from the head and settles on the body.
    const top = ny - 10, end = p.group === 'hair' && LONG ? ny + 140 : NECKY + 25;
    const t = Math.min(1, Math.max(0, (y0 - top) / (end - top))), w = 1 - t * t * (3 - 2 * t);
    if (p.id === 'hair_front') { const u = Math.min(1, Math.max(0, (y0 - HF[0]) / HF[1])); x += pose.hairF * u * u * (LONG ? 0.5 + 0.5 * w : 1); }
    if (p.id === 'hair_back') { const u = Math.min(1, Math.max(0, (y0 - HB[0]) / HB[1])); x += pose.hairB * (LONG ? 0.6 : 1) * u * u * (x > HB[2] ? 1.5 : 0.8); y += Math.abs(pose.hairB) * 0.15 * u * u; }
    if (w > 0) {
      const d = head ? 1 + ((DEPTH[p.id] ?? DEPTH[p.group] ?? 1) - 1) * w : 1;      // parallax of the face parts, fading out toward the neck
      x += pose.ax * 20 * d * w; y += pose.ay * 14 * d * w;
      const c = Math.cos(pose.az * w), s = Math.sin(pose.az * w), dx = x - nx, dy = y - ny;
      x = nx + dx * c - dy * s; y = ny + dx * s + dy * c;
    }
    y -= pose.breath * 2.6 * Math.min(1, Math.max(0, (1050 - y0) / 650));
    const ox = 512, oy = 1536, c = Math.cos(pose.br), s = Math.sin(pose.br), dx = (x - ox) * pose.scale, dy = (y - oy) * pose.scale;
    return [ox + dx * c - dy * s + pose.bx, oy + dx * s + dy * c + pose.by];
  }
  function draw(id, alpha = 1, local = null) {
    const p = parts[id]; if (!p || alpha <= 0.003) return;
    const m = p.mesh, b = m.base, o = m.out;
    for (let i = 0; i < b.length; i += 2) { const [x, y] = deform(p, b[i], b[i + 1], local); o[i] = (x - VIEW.x) / VIEW.w * 2 - 1; o[i + 1] = 1 - (y - VIEW.y) / VIEW.h * 2; }
    gl.bindBuffer(gl.ARRAY_BUFFER, m.vb); gl.bufferData(gl.ARRAY_BUFFER, o, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.tb); gl.enableVertexAttribArray(aT); gl.vertexAttribPointer(aT, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib); gl.bindTexture(gl.TEXTURE_2D, p.tex); gl.uniform1f(uA, alpha); gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
  }
  const slotDraw = (k, fn) => { const s = st.slots[k]; if (s.t < 1) fn(s.prev, 1 - ease(s.t)); fn(s.cur, s.t < 1 ? ease(s.t) : 1); };

  let last = performance.now(), raf = 0, alive = true;
  function frame(now) {
    if (!alive) return; raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now; st.t += dt; const t = st.t, P = st.preset;
    const w = canvas.clientWidth * devicePixelRatio | 0, h = canvas.clientHeight * devicePixelRatio | 0;
    if (!w || !h) return; if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    // targets: idle drift + expression pose + motions
    const tg = { ax: 0.22 * Math.sin(t * 0.41) + 0.1 * Math.sin(t * 0.97 + 1), ay: 0.15 * Math.sin(t * 0.33 + 2) + (P.ay || 0), az: 0.012 * Math.sin(t * 0.52) + (P.az || 0),
                 br: 0.004 * Math.sin(t * 0.37), bx: 0, by: 0, scale: 0 };
    if (st.talking) { tg.ay += 0.12 * Math.sin(t * 7.3); tg.az += 0.006 * Math.sin(t * 4.1); }
    st.motions = st.motions.filter(m => t - m.t0 < m.def.d);
    for (const m of st.motions) { const o = m.def.f(t - m.t0); for (const k in o) tg[k] += o[k]; }
    const prevTop = pose.top ?? 0;
    pose = { ax: S.ax.step(tg.ax, dt), ay: S.ay.step(tg.ay, dt), az: S.az.step(tg.az, dt), br: S.br.step(tg.br, dt), bx: S.bx.step(tg.bx, dt), by: S.by.step(tg.by, dt),
             scale: 1 + S.scale.step(tg.scale, dt), breath: (Math.sin(t * 1.7) + 1) / 2 };
    pose.top = pose.ax * 22 - Math.sin(pose.az) * 380 - Math.sin(pose.br) * 1400 + pose.bx;      // where the top of the head is, sideways
    const lagF = S.hairF.step(pose.top, dt), lagB = S.hairB.step(pose.top, dt);
    pose.hairF = Math.max(-26, Math.min(26, (lagF - pose.top) * 1.5)) + 1.2 * Math.sin(t * 1.3); pose.hairB = Math.max(-34, Math.min(34, (lagB - pose.top) * 1.9)) + 1.8 * Math.sin(t * 1.1 + 1);
    // expression slots
    const eyesWanted = P.eyesHold && !st.talking && t - st.since > P.eyesHold ? 'neutral' : P.eyes;
    setSlot('eyes', eyesWanted); setSlot('brows', P.brows); setSlot('mouth', P.mouth);
    for (const k in st.slots) st.slots[k].t = Math.min(1, st.slots[k].t + dt / 0.16);
    const blush = S.blush.step(P.blush || 0, dt), browY = S.browY.step(P.browY || 0, dt), eyeScale = 1 + S.eyeScale.step((P.eyeScale || 1) - 1, dt);
    // blink
    if (st.blinkT < 0 && t > st.nextBlink) st.blinkT = 0;
    if (st.blinkT >= 0) { st.blinkT += dt; const b = st.blinkT / 0.17; st.eyeOpen = b < 0.4 ? 1 - b / 0.4 : b < 0.6 ? 0 : Math.min(1, (b - 0.6) / 0.4);
      if (b >= 1) { st.blinkT = -1; st.eyeOpen = 1; st.nextBlink = t + (Math.random() < 0.15 ? 0.25 : 2.2 + Math.random() * 3.5); } }
    // mouth while speaking
    const mo = st.talking ? Math.max(0, Math.sin(t * 2 * Math.PI * 4.6) * (0.55 + 0.45 * Math.sin(t * 2.7 + 1))) : 0; st.mouthOpen += (mo - st.mouthOpen) * Math.min(1, dt * 30);

    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    draw('hair_back'); draw('body'); draw('face_base'); draw('blushL', blush * 0.42); draw('blushR', blush * 0.42);
    const [lx, ly] = rig.eyeL, [rx, ry] = rig.eyeR, [mx, my] = rig.mouth;
    slotDraw('eyes', (set, a) => { const closedSet = set === 'happy' || set === 'blink';
      for (const [sd, cx, cy] of [['L', lx, ly], ['R', rx, ry]]) {
        if (closedSet || st.eyeOpen > 0.45) draw(`eye${sd}_${set}`, a, { cx, cy, sx: closedSet ? 1 : eyeScale, sy: closedSet ? 1 : eyeScale * (0.35 + 0.65 * st.eyeOpen), dy: 0 });
        else draw(`eye${sd}_blink`, a, { cx, cy, sx: 1, sy: 1, dy: 2 }); } });
    const open = st.mouthOpen > 0.22;
    slotDraw('mouth', (set, a) => { if (open && set !== 'happy') return; const sc = set === P.mouth ? (P.mouthScale || 1) : 1;
      draw(`mouth_${set}`, a, { cx: mx, cy: my, sx: sc, sy: sc * (set === 'happy' ? 0.75 + 0.25 * st.mouthOpen : 1), dy: 0 }); });
    if (open && st.slots.mouth.cur !== 'happy') { const k = P.talkScale || 1; draw(`mouth_${P.talk}`, 1, { cx: mx, cy: my, sx: k * (0.85 + 0.15 * st.mouthOpen), sy: k * (0.45 + 0.6 * st.mouthOpen), dy: 0 }); }
    slotDraw('brows', (set, a) => { draw(`browL_${set}`, a, { cx: lx, cy: ly, sx: 1, sy: 1, dy: browY }); draw(`browR_${set}`, a, { cx: rx, cy: ry, sx: 1, sy: 1, dy: browY }); });
    draw('glasses'); draw('hair_front');
  }
  raf = requestAnimationFrame(frame);

  return {
    rig, presets: Object.keys(PRESETS), motions: Object.keys(MOTIONS),
    setExpression(name) { if (!PRESETS[name]) name = 'neutral'; st.preset = PRESETS[name]; st.name = name; st.since = st.t; },
    play(name) { const def = MOTIONS[name]; if (def) st.motions.push({ def, t0: st.t }); },
    setTalking(on) { if (on && !st.talking) st.since = st.t; st.talking = !!on; },
    // swap the clothes: o = {src, x, y, w, h} in canvas space (null = the rig's own body layer)
    setOutfit(o) {
      const def = o || rig.parts.find(p => p.id === 'body');
      if (parts.body && parts.body.src === def.src) return Promise.resolve();
      return new Promise((ok, no) => { const im = new Image();
        im.onload = () => { if (!alive) return ok(); const old = parts.body;
          parts.body = { ...def, id: 'body', group: 'body', tex: texOf(im), mesh: mesh(def, 14, 44) };
          if (old && old.tex) gl.deleteTexture(old.tex); ok(); };
        im.onerror = no; im.src = base + def.src + '?v=' + (rig.version || 0); });
    },
    destroy() { alive = false; cancelAnimationFrame(raf); },
  };
}
window.CharRig = window.SeoyeonRig = { create };
})();
