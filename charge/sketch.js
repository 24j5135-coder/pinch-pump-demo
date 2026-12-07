// ピンチでためて飛ばす(体験デモ)
// 2本指を置いて、空気入れのように「近づける」をくり返すと、力が少しずつ溜まる。指を離すと玉が飛ぶ。
//   ピンチ(指を近づける)1回ごと … 音が決まった音程ずつ上がり、力が溜まる
//   溜まった音程(オクターブ数)… 飛ぶ距離(1オクターブあたり DIST_PER_OCTAVE だけ遠くへ)
//   指の真ん中の左右         … ねらい(モンストのように、引っ張った側と反対へ飛ぶ)
// 奥の的までの距離に合わせて力を溜めて当てる。⚙ で、落ちる位置の予測を出す/消すを切り替える。
//
// 画面左下の ⚙ で設定を出す:
//   音色 … ゴム / 正弦波(実験と同じ音)
//   予測 … あり / なし(落ちる位置を画面に出すか。なしにすると音だけで力加減する)
//   音   … あり / なし
//   響き … なし / あり(実験2と同じリバーブ)
// PCで確認するとき:マウスを押したまま上下にくり返し動かすと力が溜まり、離すと発射(左右でねらい)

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
const HIT_RADIUS   = 0.07;         // 的の大きさ(奥行き全体を1としたとき)
const BALL_COLOR   = [255, 140, 90];

// ===== 状態 =====
let soundType = 'rubber';          // 'rubber'(ゴムがきしむ音) / 'sine'(実験と同じ正弦波)
let showPredict = true;            // 落ちる位置の予測を出すか
let sineGain, rubGain, rubOsc, rubFilter, rubLfo, rubNoiseBp;
let soundOn = true;
let reverbOn = false;
let started = false;
let usedTouch = false;
let audioCtx, osc, gainNode, wetGain;

let octaves = 0;                   // 溜まった音程(オクターブ)
let fingerT = null;                // 指の開き具合 0(近い)〜1(広い)。前のフレームの値
let aim = 0;                       // ねらい -1(左)〜1(右)
let holding = false;               // 2本指を置いている最中か
let closing = false;               // 指を近づけている(力を溜めている)最中か
let prevD = null, prevMs = null, speed = 0;

let shot = null;                   // 飛んでいる玉 { t0, dist, aim }
let target = null;                 // 的 { dist(0〜1), side(-1〜1) }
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
  document.getElementById('btnReverb').onclick = () => { reverbOn = !reverbOn; applyReverb(); updatePanel(); };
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
  const r = document.getElementById('btnReverb');
  r.textContent = reverbOn ? '響き:あり' : '響き:なし';
  r.classList.toggle('on', reverbOn);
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
function touchStarted() { usedTouch = true; }
function onUserTap(e) {
  if (e && e.target && (e.target.tagName === 'BUTTON' || e.target.tagName === 'A')) return;
  if (!started) startDemo();
  else if (audioCtx && audioCtx.state !== 'running') audioCtx.resume();
}
document.addEventListener('touchend', onUserTap, { passive: true });
document.addEventListener('click', onUserTap);

// ---------- ゲームの進行 ----------
function newTarget() {
  target = { dist: random(0.3, 0.95), side: random(-0.6, 0.6) };
}
// 溜まった音程 → 飛ぶ距離
function distOf(oct) { return min(1, oct * DIST_PER_OCTAVE); }
// 溜まった音程 → 音の高さ(1オクターブで2倍)
function freqOf(oct) { return FREQ_MIN * Math.pow(2, oct); }

function fire() {
  const d = distOf(octaves);
  if (d > 0.03) {                       // ほとんど溜めていなければ撃たない
    shot = { t0: millis(), dist: d, aim };
    playLaunch(octaves / MAX_OCTAVES);
  }
  octaves = 0;
}

// 画面の向きに合わせた配置(縦長:下から上へ撃つ / 横長:左から右へ撃つ)
function layout() {
  const portrait = height > width;
  const s = min(width, height);
  if (portrait) {
    return { portrait, s, base: { x: width / 2, y: height * 0.8 }, fwd: { x: 0, y: -1 }, side: { x: 1, y: 0 },
             range: height * 0.68, sideRange: width * 0.42 };
  }
  return { portrait, s, base: { x: width * 0.14, y: height * 0.55 }, fwd: { x: 1, y: 0 }, side: { x: 0, y: 1 },
           range: width * 0.78, sideRange: height * 0.38 };
}
// 飛距離 f(0〜1)・左右 l(-1〜1)→ 画面の座標
function toScreen(L, f, l) {
  return { x: L.base.x + L.fwd.x * f * L.range + L.side.x * l * L.sideRange,
           y: L.base.y + L.fwd.y * f * L.range + L.side.y * l * L.sideRange };
}

// 指(またはマウス)を読む。2本指:間隔と真ん中の位置を返す
function readInput() {
  if (touches.length === 2) {
    const a = touches[0], b = touches[1];
    return { d: dist(a.x, a.y, b.x, b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
  if (!usedTouch && touches.length === 0 && mouseIsPressed && started) {
    // マウス:押した位置から上に動かすと「広げる」、下に戻すと「近づける」とみなす
    if (readInput.anchorY == null) readInput.anchorY = mouseY;
    return { d: D_MIN_PX + max(0, readInput.anchorY - mouseY) * 1.5, mx: mouseX, my: mouseY };
  }
  readInput.anchorY = null;
  return null;
}

function draw() {
  const L = layout();
  const now = millis();
  const dMax = min(min(width, height) * D_MAX_RATIO, D_MAX_CAP_PX);
  let targetGain = 0;

  const inp = (started && !shot && !result) ? readInput() : null;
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

    // ねらい:モンストのように、指の真ん中が発射台より右なら左へ、左なら右へ飛ぶ
    const off = (inp.mx - L.base.x) * L.side.x + (inp.my - L.base.y) * L.side.y;
    aim = lerp(aim, constrain(-off / (L.sideRange * 0.6), -1, 1), 0.3);

    if (soundOn) {
      if (closing && speed > MOVE_THRESHOLD) targetGain = LEVEL;          // 溜めている間は大きく
      else if (octaves > 0) targetGain = LEVEL * 0.2;                     // 止めている・広げている間は小さく
    }
  } else {
    if (holding) { holding = false; fire(); }   // 指を離した → 溜めた分だけ飛ばす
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

  // 玉の飛行と着地
  if (shot) {
    const dur = 600 + shot.dist * 600;
    if ((now - shot.t0) / dur >= 1) {
      const land = { f: shot.dist, l: shot.aim };
      const hit = dist(land.f * L.range, land.l * L.sideRange, target.dist * L.range, target.side * L.sideRange) < HIT_RADIUS * L.range;
      result = { at: now, hit, land };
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
function drawScene(L, now) {
  background(14, 16, 20);
  const s = L.s;

  // 奥行きの目盛り(遠さの手がかり)。1本 = 1オクターブ分の距離
  noFill();
  stroke(255, 255, 255, 40);
  strokeWeight(2);
  for (let o = 1; o * DIST_PER_OCTAVE <= 1.0001 && o <= 20; o++) {
    const a = toScreen(L, distOf(o), -1), b = toScreen(L, distOf(o), 1);
    line(a.x, a.y, b.x, b.y);
  }

  // 的
  const tp = toScreen(L, target.dist, target.side);
  const tr = HIT_RADIUS * L.range;
  noStroke();
  for (let i = 3; i >= 1; i--) {
    fill(i % 2 ? color(240, 90, 90) : color(235));
    circle(tp.x, tp.y, tr * 2 * i / 3);
  }

  // 結果:当たり=的から光の輪 / はずれ=落ちた場所に印
  if (result) {
    const k = (now - result.at) / 1300;
    if (result.hit) {
      noFill(); stroke(255, 220, 120, 255 * (1 - k)); strokeWeight(s * 0.012);
      circle(tp.x, tp.y, tr * 2 * (1 + k * 2.5));
      noStroke();
    } else {
      const lp = toScreen(L, result.land.f, result.land.l);
      fill(255, 255, 255, 110);
      circle(lp.x, lp.y, s * 0.03);
    }
  }

  // 予測:落ちる位置までの点線と印(⚙ で消せる)
  const power = octaves / MAX_OCTAVES;
  if (showPredict && holding && octaves > 0) {
    const dd = distOf(octaves);
    stroke(255, 255, 255, 110); strokeWeight(max(3, s * 0.008));
    for (let f = 0.05; f < dd; f += 0.04) { const q = toScreen(L, f, aim * f / dd); point(q.x, q.y); }
    const lp = toScreen(L, dd, aim);
    noFill(); stroke(255, 220, 120, 200); strokeWeight(max(2, s * 0.006));
    circle(lp.x, lp.y, s * 0.06);
    noStroke();
  }

  // 発射台(Y字のパチンコ)
  const b = L.base, fw = L.fwd, sd = L.side;
  const armW = s * 0.09, armL = s * 0.09;
  const tipL = { x: b.x + sd.x * armW + fw.x * armL, y: b.y + sd.y * armW + fw.y * armL };
  const tipR = { x: b.x - sd.x * armW + fw.x * armL, y: b.y - sd.y * armW + fw.y * armL };
  stroke(170, 130, 95);
  strokeWeight(s * 0.025);
  line(b.x - fw.x * s * 0.1, b.y - fw.y * s * 0.1, b.x, b.y);
  line(b.x, b.y, tipL.x, tipL.y);
  line(b.x, b.y, tipR.x, tipR.y);

  // ゴムと玉:溜まるほど後ろへ引き絞られ、ねらいと反対側へ寄る
  // 引き絞りの見た目:画面の外に出ないように、最大でも発射台の後ろの余白まで
  const edge = L.portrait ? height - b.y : b.x;
  const back = power * min(s * 0.4, edge - s * 0.05 + armL);
  const pocket = { x: b.x + fw.x * armL - fw.x * back - sd.x * aim * s * 0.06 * power,
                   y: b.y + fw.y * armL - fw.y * back - sd.y * aim * s * 0.06 * power };
  if (!shot) {
    stroke(200, 170, 140);
    strokeWeight(max(3, s * 0.012 * (1 - power * 0.5)));
    line(tipL.x, tipL.y, pocket.x, pocket.y);
    line(tipR.x, tipR.y, pocket.x, pocket.y);
    noStroke();
    // 溜めている間は、玉がわずかに震える
    const jit = closing ? s * 0.003 * (1 + power * 2) : 0;
    fill(BALL_COLOR[0], BALL_COLOR[1], BALL_COLOR[2]);
    circle(pocket.x + random(-jit, jit), pocket.y + random(-jit, jit), s * 0.06);
  } else {
    stroke(200, 170, 140); strokeWeight(max(3, s * 0.012));
    line(tipL.x, tipL.y, tipR.x, tipR.y);
  }

  // 飛んでいる玉(山なりに飛ぶ感じを、玉の大きさで表す)
  if (shot) {
    const dur = 600 + shot.dist * 600;
    const k = constrain((now - shot.t0) / dur, 0, 1);
    const f0 = armL / L.range;
    const q = toScreen(L, f0 + (shot.dist - f0) * k, shot.aim * k);
    const h = sin(k * PI);
    noStroke();
    fill(0, 0, 0, 120);
    circle(q.x, q.y, s * 0.05);
    fill(BALL_COLOR[0], BALL_COLOR[1], BALL_COLOR[2]);
    circle(q.x, q.y - h * s * 0.06, s * (0.06 + h * 0.05));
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
    text('2本指を置いて、空気入れのように\n「近づける」をくり返すと力が溜まる。\n指を離すと飛ぶ。\n的までの距離に合わせて力を溜めよう\n(指の真ん中の位置で左右をねらう)\n\n画面をタップしてスタート',
         width / 2, height * 0.58);
  }
}

function windowResized() { resizeCanvas(windowWidth, windowHeight); }
document.addEventListener('gesturestart', (e) => e.preventDefault());
