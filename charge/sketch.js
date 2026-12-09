// ピンチでためて飛ばす(体験デモ)
// 2本指を置いて、空気入れのように「近づける」をくり返すと、力が少しずつ溜まる。指を離すと玉が飛ぶ。
//   ピンチ(指を近づける)1回ごと … 音が決まった音程ずつ上がり、力が溜まる
//   溜まった音程(オクターブ数)… 飛ぶ距離(1オクターブあたり DIST_PER_OCTAVE だけ遠くへ)
//   玉から見た指の位置       … ねらい(モンストのように、玉の中心から指と反対向きに矢印が出て、その向きへ飛ぶ)
// 奥の的までの距離に合わせて力を溜めて当てる。⚙ で、落ちる位置の予測を出す/消すを切り替える。
//
// 画面左下の ⚙ で設定を出す:
//   音色 … ゴム / 正弦波(実験と同じ音)
//   予測 … あり / なし(落ちる位置を画面に出すか。なしにすると音だけで力加減する)
//   音   … あり / なし
//   ステージ … 部屋(響きなし)/ 洞窟(響きあり。実験2と同じリバーブ)
//            背景だけが変わり、的の位置・飛ぶ距離・操作はまったく同じ。響きで「広さ」が変わって感じるかを体験する
// PCで確認するとき:マウスを押したまま上下にくり返し動かすと力が溜まり、離すと発射(玉から見たマウスの位置でねらい)

// ===== 音と飛ぶ距離の設定(研究のパラメータ) =====
const FREQ_MIN            = 200;   // 溜める前の音(Hz)
const MAX_OCTAVES         = 4;     // 溜められる最大の音程。4オクターブ = 200Hz → 3200Hz(実験の最大条件と同じ範囲)
const SEMITONES_PER_PINCH = 6;     // 指を広げきった状態から近づけきったときに上がる音程(半音)。6 = 半オクターブ
const DIST_PER_OCTAVE     = 0.25;  // 1オクターブ上がるごとに飛ぶ距離(奥行き全体を1とする)。0.25 なら4オクターブで一番奥

const LEVEL          = 0.3;        // 溜めるときの音量(実験と同じ)
const ATTACK_TIME    = 0.01;
const RELEASE_TIME   = 0.04;
const MOVE_THRESHOLD = 60;         // 指がこの速さ(px/秒)を超えて動いている間だけ大きく鳴らす

// ===== 操作の設定 =====
const D_MIN_PX     = 80;           // 指をできるだけ近づけたときの間隔の目安(px)
const D_MAX_RATIO  = 0.6;          // 指を広げきったときの間隔 = 画面の短い辺 × この値
const D_MAX_CAP_PX = 350;          // ただし大きい画面ではここまで(px)
const HIT_RADIUS   = 0.07;         // 的の大きさ(届く距離の最大を1としたとき)
const AIM_DEAD_PX  = 30;           // 指の真ん中が玉にこれより近いときは、向きを変えない
const BALL_COLOR   = [255, 140, 90];

// ===== 状態 =====
let soundType = 'rubber';          // 'rubber'(ゴムがきしむ音) / 'sine'(実験と同じ正弦波)
let showPredict = true;            // 落ちる位置の予測を出すか
let sineGain, rubGain, rubOsc, rubFilter, rubLfo, rubNoiseBp;
let soundOn = true;
let reverbOn = false;               // ステージが洞窟のとき true
let stage = 'room';                // 'room'(部屋・響きなし) / 'cave'(洞窟・響きあり)
let rocks = [];                    // 洞窟の岩(見た目だけ)
let started = false;
let usedTouch = false;
let audioCtx, osc, gainNode, wetGain;

let octaves = 0;                   // 溜まった音程(オクターブ)
let fingerT = null;                // 指の開き具合 0(近い)〜1(広い)。前のフレームの値
let aim = null;                    // ねらいの向き(長さ1のベクトル { x, y })
let holding = false;               // 2本指を置いている最中か
let closing = false;               // 指を近づけている(力を溜めている)最中か
let prevD = null, prevMs = null, speed = 0;

let shot = null;                   // 飛んでいる玉 { t0, dist, dir }
let target = null;                 // 的 { dist(0〜1), ang(前方からの角度, ラジアン) }
let result = null;                 // { at, hit, land }

function setup() {
  createCanvas(windowWidth, windowHeight);
  newTarget();
  setupPanel();
}

// ---------- 設定ボタン ----------
function setupPanel() {
  const panel = document.getElementById('panel');
  document.getElementById('gear').onclick = () => panel.classList.toggle('hidden');
  document.getElementById('btnTone').onclick = () => { soundType = soundType === 'sine' ? 'rubber' : 'sine'; updatePanel(); };
  document.getElementById('btnMode').onclick = () => { showPredict = !showPredict; updatePanel(); };
  document.getElementById('btnSound').onclick = () => { soundOn = !soundOn; updatePanel(); };
  document.getElementById('btnStage').onclick = () => { stage = stage === 'room' ? 'cave' : 'room'; reverbOn = stage === 'cave'; applyReverb(); updatePanel(); };
  document.getElementById('btnReset').onclick = () => { shot = null; result = null; octaves = 0; newTarget(); };
  updatePanel();
}
function updatePanel() {
  document.getElementById('btnTone').textContent = soundType === 'sine' ? '音色:正弦波(実験)' : '音色:ゴム';
  const m = document.getElementById('btnMode');
  m.textContent = showPredict ? '予測:あり' : '予測:なし';
  m.classList.toggle('on', showPredict);
  const s = document.getElementById('btnSound');
  s.textContent = soundOn ? '音:あり' : '音:なし';
  s.classList.toggle('on', soundOn);
  const st = document.getElementById('btnStage');
  st.textContent = stage === 'cave' ? 'ステージ:洞窟(響きあり)' : 'ステージ:部屋(響きなし)';
  st.classList.toggle('on', stage === 'cave');
}

// ---------- 音 ----------
function makeReverbBuffer(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}
function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    const out = audioCtx.createGain();          // すべての音をここに集める(響きもここから)
    out.connect(audioCtx.destination);
    const conv = audioCtx.createConvolver();
    conv.buffer = makeReverbBuffer(audioCtx, 1.2, 2.5);
    wetGain = audioCtx.createGain();
    wetGain.gain.value = 0;
    out.connect(conv); conv.connect(wetGain); wetGain.connect(audioCtx.destination);

    osc = audioCtx.createOscillator();          // 引き絞りの音(実験と同じ正弦波)
    osc.type = 'sine';
    osc.frequency.value = FREQ_MIN;
    gainNode = audioCtx.createGain();
    gainNode.gain.value = 0;
    sineGain = audioCtx.createGain(); sineGain.gain.value = 0;
    osc.connect(sineGain); sineGain.connect(gainNode); gainNode.connect(out);
    osc.start();

    // ゴムがきしむ音:のこぎり波を低域フィルタに通し、細かく音量を揺らす(ギギギ…)。こすれるノイズも少し混ぜる
    rubOsc = audioCtx.createOscillator(); rubOsc.type = 'sawtooth'; rubOsc.frequency.value = FREQ_MIN;
    rubFilter = audioCtx.createBiquadFilter(); rubFilter.type = 'lowpass'; rubFilter.Q.value = 6;
    const rubAM = audioCtx.createGain(); rubAM.gain.value = 0.6;
    rubLfo = audioCtx.createOscillator(); rubLfo.type = 'square'; rubLfo.frequency.value = 20;
    const lfoDepth = audioCtx.createGain(); lfoDepth.gain.value = 0.4;
    rubLfo.connect(lfoDepth); lfoDepth.connect(rubAM.gain);
    const nb = audioCtx.createBuffer(1, audioCtx.sampleRate, audioCtx.sampleRate);
    const nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const noise = audioCtx.createBufferSource(); noise.buffer = nb; noise.loop = true;
    rubNoiseBp = audioCtx.createBiquadFilter(); rubNoiseBp.type = 'bandpass'; rubNoiseBp.Q.value = 8;
    const noiseGain = audioCtx.createGain(); noiseGain.gain.value = 0.5;
    rubGain = audioCtx.createGain(); rubGain.gain.value = 0;
    rubOsc.connect(rubFilter); rubFilter.connect(rubAM);
    noise.connect(rubNoiseBp); rubNoiseBp.connect(noiseGain); noiseGain.connect(rubAM);
    rubAM.connect(rubGain); rubGain.connect(gainNode);
    rubOsc.start(); rubLfo.start(); noise.start();
    initAudio.out = out;
    applyReverb();
  }
  if (audioCtx.state !== 'running') audioCtx.resume();
  const unlock = audioCtx.createBufferSource();   // iPhone対策
  unlock.buffer = audioCtx.createBuffer(1, 1, 22050);
  unlock.connect(audioCtx.destination);
  unlock.start(0);
}
function applyReverb() {
  if (wetGain) wetGain.gain.setTargetAtTime(reverbOn ? 0.35 : 0, audioCtx.currentTime, 0.05);
}

// 発射音「ヒュッ」:短いノイズを、強さに応じた高さで鳴らす
function playLaunch(power) {
  if (!audioCtx || !soundOn) return;
  const now = audioCtx.currentTime;
  const len = 0.25 + power * 0.25;
  const buf = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * len), audioCtx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = audioCtx.createBufferSource(); src.buffer = buf;
  const bp = audioCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
  bp.frequency.setValueAtTime(800 + power * 2000, now);
  bp.frequency.exponentialRampToValueAtTime(300, now + len);
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(0.4 + power * 0.4, now + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, now + len);
  src.connect(bp); bp.connect(g); g.connect(initAudio.out);
  src.start(now); src.stop(now + len);
}
// 結果の音:当たり=明るい和音 / はずれ=低い「ポスッ」
function playResult(hit) {
  if (!audioCtx || !soundOn) return;
  const now = audioCtx.currentTime;
  const notes = hit ? [660, 830, 990] : [140];
  notes.forEach((f, i) => {
    const o = audioCtx.createOscillator();
    o.type = hit ? 'triangle' : 'sine';
    o.frequency.value = f;
    const g = audioCtx.createGain();
    const t0 = now + (hit ? i * 0.07 : 0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(hit ? 0.25 : 0.4, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + (hit ? 0.6 : 0.25));
    o.connect(g); g.connect(initAudio.out);
    o.start(t0); o.stop(t0 + 0.7);
  });
}

// ---------- 開始(指を離したとき / クリックで音を許可する。iPhone対策) ----------
function startDemo() {
  initAudio();
  started = true;
  try {
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req && !document.fullscreenElement) { const r = req.call(el); if (r && r.catch) r.catch(() => {}); }
  } catch (e) {}
}
function touchStarted() { if (touches.length > 0) usedTouch = true; }  // マウスでも呼ばれるので、指のときだけ
function onUserTap(e) {
  if (e && e.target && (e.target.tagName === 'BUTTON' || e.target.tagName === 'A')) return;
  if (!started) startDemo();
  else if (audioCtx && audioCtx.state !== 'running') audioCtx.resume();
}
document.addEventListener('touchend', onUserTap, { passive: true });
document.addEventListener('click', onUserTap);

// ---------- ゲームの進行 ----------
// 画面の向きに合わせた配置(縦長:玉は下、前は上 / 横長:玉は左、前は右)
function layout() {
  const portrait = height > width;
  const s = min(width, height);
  if (portrait) return { portrait, s, ball: { x: width / 2, y: height * 0.78 }, fwdAng: -HALF_PI, range: height * 0.68 };
  return { portrait, s, ball: { x: width * 0.15, y: height * 0.5 }, fwdAng: 0, range: width * 0.75 };
}
// 玉からの距離 f(0〜1)と向き(ベクトル)→ 画面の座標
function toScreen(L, f, dir) { return { x: L.ball.x + dir.x * f * L.range, y: L.ball.y + dir.y * f * L.range }; }
function fwdDir(L) { return { x: cos(L.fwdAng), y: sin(L.fwdAng) }; }
function targetDir(L) { const a = L.fwdAng + target.ang; return { x: cos(a), y: sin(a) }; }

function newTarget() {
  const L = layout();
  const m = L.s * 0.08;
  for (let i = 0; i < 50; i++) {        // 画面の中に収まる位置が出るまで選び直す
    target = { dist: random(0.3, 0.95), ang: random(-0.6, 0.6) };
    const p = toScreen(L, target.dist, targetDir(L));
    if (p.x > m && p.x < width - m && p.y > m && p.y < height - m) return;
  }
}
// 溜まった音程 → 飛ぶ距離
function distOf(oct) { return min(1, oct * DIST_PER_OCTAVE); }
// 溜まった音程 → 音の高さ(1オクターブで2倍)
function freqOf(oct) { return FREQ_MIN * Math.pow(2, oct); }

function fire(L) {
  const d = distOf(octaves);
  if (d > 0.03) {                       // ほとんど溜めていなければ撃たない
    shot = { t0: millis(), dist: d, dir: aim || fwdDir(L) };
    playLaunch(octaves / MAX_OCTAVES);
  }
  octaves = 0;
  aim = null;
}

// 指(またはマウス)を読む。2本指:間隔と真ん中の位置を返す
function readInput() {
  if (touches.length === 2) {
    const a = touches[0], b = touches[1];
    return { d: dist(a.x, a.y, b.x, b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, pts: [a, b] };
  }
  if (!usedTouch && touches.length === 0 && mouseIsPressed && started) {
    // マウス:押した位置から上に動かすと「広げる」、下に戻すと「近づける」とみなす
    if (readInput.anchorY == null) readInput.anchorY = mouseY;
    return { d: D_MIN_PX + max(0, readInput.anchorY - mouseY) * 1.5, mx: mouseX, my: mouseY, pts: [] };
  }
  readInput.anchorY = null;
  return null;
}

let lastInput = null;
function draw() {
  const L = layout();
  const now = millis();
  const dMax = min(min(width, height) * D_MAX_RATIO, D_MAX_CAP_PX);
  let targetGain = 0;

  const inp = (started && !shot && !result) ? readInput() : null;
  lastInput = inp;
  if (inp) {
    if (!holding) { holding = true; fingerT = null; speed = 0; }
    if (prevD !== null && now > prevMs) speed = lerp(speed, abs(inp.d - prevD) / ((now - prevMs) / 1000), 0.6);
    prevD = inp.d; prevMs = now;

    // 指を近づけた分だけ、音程(=力)が溜まる。広げるときは溜まらない(空気入れと同じ)
    const t = constrain((inp.d - D_MIN_PX) / (dMax - D_MIN_PX), 0, 1);
    closing = false;
    if (fingerT !== null && t < fingerT) {
      octaves = min(MAX_OCTAVES, octaves + (fingerT - t) * SEMITONES_PER_PINCH / 12);
      closing = true;
    }
    fingerT = t;

    // ねらい:モンストのように、玉の中心から「指の真ん中と反対向き」に矢印が出る
    const vx = L.ball.x - inp.mx, vy = L.ball.y - inp.my;
    const len = Math.hypot(vx, vy);
    if (len > AIM_DEAD_PX) {
      const nd = { x: vx / len, y: vy / len };
      if (!aim) aim = nd;
      else {
        const ax = lerp(aim.x, nd.x, 0.3), ay = lerp(aim.y, nd.y, 0.3), al = Math.hypot(ax, ay) || 1;
        aim = { x: ax / al, y: ay / al };
      }
    }

    if (soundOn) {
      if (closing && speed > MOVE_THRESHOLD) targetGain = LEVEL;          // 溜めている間は大きく
      else if (octaves > 0) targetGain = LEVEL * 0.2;                     // 止めている・広げている間は小さく
    }
  } else {
    if (holding) { holding = false; fire(L); }   // 指を離した → 溜めた分だけ飛ばす
    prevD = null; prevMs = null; speed = 0; fingerT = null; closing = false;
  }
  if (audioCtx) {
    const t0 = audioCtx.currentTime, rubber = soundType === 'rubber';
    const f = freqOf(octaves);
    osc.frequency.setTargetAtTime(f, t0, 0.01);
    rubOsc.frequency.setTargetAtTime(f * 0.5, t0, 0.01);
    rubFilter.frequency.setTargetAtTime(f * 2.5, t0, 0.02);
    rubNoiseBp.frequency.setTargetAtTime(f * 2, t0, 0.02);
    rubLfo.frequency.setTargetAtTime(12 + (octaves / MAX_OCTAVES) * 30, t0, 0.05);
    sineGain.gain.setTargetAtTime(rubber ? 0 : 1, t0, 0.02);
    rubGain.gain.setTargetAtTime(rubber ? 0.9 : 0, t0, 0.02);
    gainNode.gain.setTargetAtTime(targetGain, t0, targetGain > 0 ? ATTACK_TIME : RELEASE_TIME);
  }

  // 玉の移動と停止
  if (shot) {
    const dur = 500 + shot.dist * 700;
    if ((now - shot.t0) / dur >= 1) {
      const land = toScreen(L, shot.dist, shot.dir);
      const tp = toScreen(L, target.dist, targetDir(L));
      const hit = dist(land.x, land.y, tp.x, tp.y) < HIT_RADIUS * L.range;
      result = { at: now, hit, land: { dist: shot.dist, dir: shot.dir } };
      playResult(hit);
      shot = null;
    }
  }
  if (result && now - result.at > 1300) {
    if (result.hit) newTarget();
    result = null;
  }

  drawScene(L, now);
}

// ---------- 描画 ----------
// 太い矢印(玉の中心から dir の向きに、長さ len)
function drawArrow(x, y, dir, len, w, col) {
  const nx = -dir.y, ny = dir.x;
  const head = w * 2.2;
  const bodyLen = max(0, len - head);
  const ex = x + dir.x * bodyLen, ey = y + dir.y * bodyLen;
  noStroke();
  fill(col);
  beginShape();
  vertex(x + nx * w * 0.5, y + ny * w * 0.5);
  vertex(ex + nx * w * 0.5, ey + ny * w * 0.5);
  vertex(ex + nx * w * 1.2, ey + ny * w * 1.2);
  vertex(x + dir.x * len, y + dir.y * len);
  vertex(ex - nx * w * 1.2, ey - ny * w * 1.2);
  vertex(ex - nx * w * 0.5, ey - ny * w * 0.5);
  vertex(x - nx * w * 0.5, y - ny * w * 0.5);
  endShape(CLOSE);
}

// ---------- ステージの背景(見た目だけ。遊ぶ範囲は同じ) ----------
function makeRocks() {
  randomSeed(7);
  rocks = [];
  for (let i = 0; i < 70; i++) {
    // 画面の縁に沿って岩を並べる(位置は画面に対する割合)
    const side = i % 4, u = random();
    const x = side === 0 ? u : side === 1 ? u : side === 2 ? random(-0.03, 0.06) : random(0.94, 1.03);
    const y = side === 0 ? random(-0.03, 0.06) : side === 1 ? random(0.94, 1.03) : u;
    rocks.push({ x, y, r: random(0.04, 0.12), c: random(18, 34) });
  }
  for (let i = 0; i < 40; i++) rocks.push({ x: random(), y: random(), r: random(0.003, 0.008), c: -1 }); // 小石
  randomSeed(millis());
}
function drawStage(L, now) {
  const s = L.s;
  if (stage === 'room') {
    // 部屋:木の床と、すぐそばに壁(狭い)
    background(52, 42, 34);
    stroke(66, 54, 44); strokeWeight(2);
    const plank = s * 0.11;
    for (let y = 0; y < height; y += plank) line(0, y, width, y);
    for (let y = 0, k = 0; y < height; y += plank, k++)
      for (let x = (k % 2) * plank * 1.5; x < width; x += plank * 3) line(x, y, x, y + plank);
    noFill(); stroke(30, 24, 20); strokeWeight(s * 0.05);
    rect(0, 0, width, height);
    noStroke();
  } else {
    // 洞窟:暗く、縁に岩、ほこりがただよう(広い)
    background(10, 12, 18);
    if (!rocks.length) makeRocks();
    noStroke();
    for (const r of rocks) {
      if (r.c < 0) { fill(60, 64, 76, 120); circle(r.x * width, r.y * height, r.r * s); }
      else { fill(r.c, r.c + 2, r.c + 8); circle(r.x * width, r.y * height, r.r * s * 2); }
    }
    for (let i = 0; i < 25; i++) {
      const x = (noise(i * 10, now * 0.00005) * 1.4 - 0.2) * width;
      const y = (noise(i * 10 + 5, now * 0.00005) * 1.4 - 0.2) * height;
      fill(160, 170, 200, 35); circle(x, y, s * 0.006);
    }
  }
}

function drawScene(L, now) {
  drawStage(L, now);
  const s = L.s;
  const ball = L.ball;

  // 距離の目盛り:玉を中心にした輪。1本 = 1オクターブ分の距離
  noFill();
  stroke(255, 255, 255, 35);
  strokeWeight(2);
  for (let o = 1; o * DIST_PER_OCTAVE <= 1.0001 && o <= 20; o++) {
    circle(ball.x, ball.y, distOf(o) * L.range * 2);
  }

  // 的
  const tp = toScreen(L, target.dist, targetDir(L));
  const tr = HIT_RADIUS * L.range;
  noStroke();
  for (let i = 3; i >= 1; i--) {
    fill(i % 2 ? color(240, 90, 90) : color(235));
    circle(tp.x, tp.y, tr * 2 * i / 3);
  }

  // 結果:当たり=的から光の輪 / はずれ=止まった場所に印
  if (result) {
    const k = (now - result.at) / 1300;
    if (result.hit) {
      noFill(); stroke(255, 220, 120, 255 * (1 - k)); strokeWeight(s * 0.012);
      circle(tp.x, tp.y, tr * 2 * (1 + k * 2.5));
      noStroke();
    } else {
      const lp = toScreen(L, result.land.dist, result.land.dir);
      fill(255, 255, 255, 110);
      circle(lp.x, lp.y, s * 0.03);
    }
  }

  const power = octaves / MAX_OCTAVES;
  const dir = aim || fwdDir(L);

  // 指の位置(うすく)と、玉への「引っ張り」の線
  if (holding && lastInput) {
    noStroke(); fill(255, 255, 255, 30);
    for (const p of lastInput.pts) circle(p.x, p.y, s * 0.1);
    stroke(255, 255, 255, 50); strokeWeight(2);
    line(lastInput.mx, lastInput.my, ball.x, ball.y);
  }

  // 予測:止まる位置の印(⚙ で消せる)
  if (showPredict && holding && octaves > 0) {
    const lp = toScreen(L, distOf(octaves), dir);
    stroke(255, 255, 255, 90); strokeWeight(max(3, s * 0.007));
    const dd = distOf(octaves);
    for (let f = 0.04; f < dd; f += 0.035) { const q = toScreen(L, f, dir); point(q.x, q.y); }
    noFill(); stroke(255, 220, 120, 200); strokeWeight(max(2, s * 0.006));
    circle(lp.x, lp.y, s * 0.06);
    noStroke();
  }

  // 矢印:玉の中心から、溜まるほど長く太く、色も黄色→赤へ
  if (holding && !shot) {
    const len = s * 0.12 + power * s * 0.33;
    const w = s * (0.03 + power * 0.025);
    const col = lerpColor(color(255, 225, 110), color(255, 80, 60), power);
    col.setAlpha(230);
    drawArrow(ball.x, ball.y, dir, len, w, col);
  }

  // 玉:溜まるほどまわりの光の輪が大きくなり、溜めている間は震える
  if (!shot) {
    if (octaves > 0) {
      noFill();
      stroke(BALL_COLOR[0], BALL_COLOR[1], BALL_COLOR[2], 120);
      strokeWeight(max(2, s * 0.006));
      circle(ball.x, ball.y, s * (0.09 + power * 0.08) + sin(now * 0.02) * s * 0.005 * power);
    }
    const jit = closing ? s * 0.003 * (1 + power * 2) : 0;
    noStroke();
    fill(BALL_COLOR[0], BALL_COLOR[1], BALL_COLOR[2]);
    circle(ball.x + random(-jit, jit), ball.y + random(-jit, jit), s * 0.07);
  } else {
    // 飛んでいる玉:床をすべるように、だんだん遅くなって止まる
    const dur = 500 + shot.dist * 700;
    const k = constrain((now - shot.t0) / dur, 0, 1);
    const e = 1 - Math.pow(1 - k, 3);
    noStroke();
    for (let i = 4; i >= 1; i--) {            // 残像
      const ke = 1 - Math.pow(1 - max(0, k - i * 0.03), 3);
      const q = toScreen(L, shot.dist * ke, shot.dir);
      fill(BALL_COLOR[0], BALL_COLOR[1], BALL_COLOR[2], 40);
      circle(q.x, q.y, s * 0.07);
    }
    const q = toScreen(L, shot.dist * e, shot.dir);
    fill(BALL_COLOR[0], BALL_COLOR[1], BALL_COLOR[2]);
    circle(q.x, q.y, s * 0.07);
    // 発射位置(うすく)
    fill(255, 255, 255, 25);
    circle(ball.x, ball.y, s * 0.07);
  }

  // 説明(最初だけ)
  if (!started) {
    noStroke();
    fill(14, 16, 20, 235);
    rect(0, 0, width, height);
    fill(235);
    textAlign(CENTER, CENTER);
    textSize(s * 0.06);
    text('ピンチでためて飛ばす', width / 2, height * 0.36);
    textSize(s * 0.035);
    text('玉の後ろに2本指を置いて、空気入れのように\n「近づける」をくり返すと力が溜まる。\n矢印は指と反対の向きに出る。\n指を離すと矢印の向きに飛ぶ。\n的までの距離に合わせて力を溜めよう\n\n画面をタップしてスタート',
         width / 2, height * 0.58);
  }
}

function windowResized() { resizeCanvas(windowWidth, windowHeight); }  // 岩は画面に対する割合なので作り直し不要
document.addEventListener('gesturestart', (e) => e.preventDefault());
