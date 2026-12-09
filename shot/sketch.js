// ピンチでショット(体験デモ)
// 2本指を置いて広げると、ゴムを引き絞る。指を離すと玉が飛ぶ。
//   指の間隔   … 引き絞る強さ(= 玉が飛ぶ距離)
//   指の真ん中 … 左右の狙い
// 的までの距離に合わせて力加減をして、的に当てる。
// 力の強さはゲージでは出さず、ゴムの伸びと「音」で伝える。
// 音は実験と同じ:指の間隔で周波数が決まる(広げるほど低い)。指が動いている間だけ鳴る。
//
// 画面左下の ⚙ で設定を出す:
//   キャラ … A / B(音の設定だけが違う。どちらが重く感じるかを当ててもらう用)
//   音     … あり / なし
//   響き   … なし / あり(実験2と同じリバーブ)
// PCで確認するとき:マウスを押したまま下に引くと引き絞り、離すと発射(左右で狙い)

// ===== 音の設定(実験の結果に合わせてここを変える) =====
const FREQ_MIN = 200;          // 一番低い音(Hz)。実験と同じ
const CHARA = [
  { label: 'キャラA', fmax: 3200, color: [255, 140, 90] },   // 上限周波数 3200Hz
  { label: 'キャラB', fmax: 400,  color: [110, 150, 255] },  // 上限周波数 400Hz
];
const LEVEL        = 0.3;      // 引き絞るときの音量(実験と同じ)
// 音の高さの向き。true:引き絞るほど高い(ゴムが張っていく感じ)/ false:実験と同じ(広げるほど低い)
const PULL_RAISES_PITCH = true;
const ATTACK_TIME  = 0.01;
const RELEASE_TIME = 0.04;
const MOVE_THRESHOLD = 60;     // 指がこの速さ(px/秒)を超えて動いている間だけ鳴らす(実験と同じ)

// ===== 操作の設定 =====
const D_MIN_PX     = 100;      // これ以下は引き絞りゼロ
const D_MAX_RATIO  = 0.5;      // 画面の対角線に対する割合(片手で無理なく広げられる範囲。実験より小さめ)
const D_MAX_CAP_PX = 450;      // 大きい画面では、ここまでで引き絞り最大
const HIT_RADIUS   = 0.07;     // 的の大きさ(飛距離の最大を1としたとき)

// ===== 状態 =====
let charaIndex = 0;
let soundType = 'rubber';   // 'rubber'(ゴムがきしむ音) / 'sine'(実験と同じ正弦波)
let sineGain, rubGain, rubOsc, rubFilter, rubLfo, rubNoiseBp;
let soundOn = true;
let reverbOn = false;
let started = false;
let usedTouch = false;
let audioCtx, osc, gainNode, wetGain;

let pull = 0;            // 引き絞り 0〜1
let aim = 0;             // 狙い -1(左)〜1(右)
let pulling = false;     // 引き絞っている最中か
let lastPull = 0, lastAim = 0;
let prevD = null, prevMs = null, speed = 0;

let shot = null;         // 飛んでいる玉 { t0, power, aim }
let target = null;       // 的 { dist(0〜1), side(-1〜1) }
let result = null;       // { text, at, hit }
let hits = 0, shots = 0;
let hint = 1;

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
  document.getElementById('btnMode').onclick = () => { charaIndex = (charaIndex + 1) % CHARA.length; updatePanel(); };
  document.getElementById('btnSound').onclick = () => { soundOn = !soundOn; updatePanel(); };
  document.getElementById('btnReverb').onclick = () => { reverbOn = !reverbOn; applyReverb(); updatePanel(); };
  document.getElementById('btnReset').onclick = () => { hits = 0; shots = 0; shot = null; result = null; newTarget(); };
  updatePanel();
}
function updatePanel() {
  document.getElementById('btnTone').textContent = soundType === 'sine' ? '音色:正弦波(実験)' : '音色:ゴム';
  document.getElementById('btnMode').textContent = 'キャラ:' + CHARA[charaIndex].label.replace('キャラ', '');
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
function touchStarted() { if (touches.length > 0) usedTouch = true; }  // マウスでも呼ばれるので、指のときだけ
function onUserTap(e) {
  if (e && e.target && (e.target.tagName === 'BUTTON' || e.target.tagName === 'A')) return;
  if (!started) startDemo();
  else if (audioCtx && audioCtx.state !== 'running') audioCtx.resume();
}
document.addEventListener('touchend', onUserTap, { passive: true });
document.addEventListener('click', onUserTap);

// ---------- ゲームの進行 ----------
function newTarget() {
  target = { dist: random(0.3, 0.92), side: random(-0.6, 0.6) };
}
function fire(power, aimV) {
  if (power < 0.05) return;            // ほとんど引いていなければ撃たない
  shots++;
  shot = { t0: millis(), power, aim: aimV };
  playLaunch(power);
  hint = 0;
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
// 着地点:飛距離 = 引き絞りの強さ、左右 = 狙い(指の真ん中の位置)
function landing(power, aimV) {
  return { f: power, l: aimV };
}

// 指(またはマウス)を読む。2本指:間隔と真ん中の位置を返す
function readInput(maxD) {
  if (touches.length === 2) {
    const a = touches[0], b = touches[1];
    return { d: dist(a.x, a.y, b.x, b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
  if (!usedTouch && touches.length === 0 && mouseIsPressed && started) {
    const L = layout();
    // マウス:押した位置から、撃つ向きと反対へ引いた距離を「間隔」とみなす
    if (!readInput.anchor) readInput.anchor = { x: mouseX, y: mouseY };
    const back = -((mouseX - readInput.anchor.x) * L.fwd.x + (mouseY - readInput.anchor.y) * L.fwd.y);
    return { d: D_MIN_PX + max(0, back) * 1.5, mx: mouseX, my: mouseY };
  }
  readInput.anchor = null;
  return null;
}

function draw() {
  const L = layout();
  const now = millis();
  const maxD = min(dist(0, 0, width, height) * D_MAX_RATIO, D_MAX_CAP_PX);
  let targetGain = 0, freq = FREQ_MIN;

  const inp = (started && !shot) ? readInput(maxD) : null;
  if (inp) {
    if (prevD !== null && now > prevMs) speed = lerp(speed, abs(inp.d - prevD) / ((now - prevMs) / 1000), 0.6);
    prevD = inp.d; prevMs = now;
    pull = constrain((inp.d - D_MIN_PX) / (maxD - D_MIN_PX), 0, 1);
    // 狙い:指の真ん中が、発射台から左右にどれだけずれているか
    const off = (inp.mx - L.base.x) * L.side.x + (inp.my - L.base.y) * L.side.y;
    aim = constrain(off / L.sideRange, -1, 1);
    pulling = true;
    lastPull = pull; lastAim = aim;
    // 音の高さ:PULL_RAISES_PITCH で向きを決める。上限はキャラで変わる
    const r = PULL_RAISES_PITCH ? pull : 1 - pull;
    freq = FREQ_MIN + r * (CHARA[charaIndex].fmax - FREQ_MIN);
    if (soundOn && speed > MOVE_THRESHOLD) targetGain = LEVEL;
    // ゴムの音は、止めて引き絞ったままでも小さく張りつめた音を残す
    else if (soundOn && soundType === 'rubber') targetGain = LEVEL * 0.25 * pull;
  } else {
    if (pulling) {           // 指を離した → 直前の引き絞りで発射
      pulling = false;
      fire(lastPull, lastAim);
    }
    prevD = null; prevMs = null; speed = 0;
    pull = lerp(pull, 0, 0.3);
  }
  if (audioCtx) {
    const t0 = audioCtx.currentTime, rubber = soundType === 'rubber';
    osc.frequency.setTargetAtTime(freq, t0, 0.01);
    rubOsc.frequency.setTargetAtTime(freq * 0.5, t0, 0.01);
    rubFilter.frequency.setTargetAtTime(freq * 2.5, t0, 0.02);
    rubNoiseBp.frequency.setTargetAtTime(freq * 2, t0, 0.02);
    rubLfo.frequency.setTargetAtTime(12 + pull * 30, t0, 0.05);     // 引き絞るほど細かくきしむ
    sineGain.gain.setTargetAtTime(rubber ? 0 : 1, t0, 0.02);
    rubGain.gain.setTargetAtTime(rubber ? 0.9 : 0, t0, 0.02);
    gainNode.gain.setTargetAtTime(targetGain, t0, targetGain > 0 ? ATTACK_TIME : RELEASE_TIME);
  }

  // 玉の飛行と着地
  if (shot) {
    const dur = 600 + shot.power * 500;
    const k = (now - shot.t0) / dur;
    if (k >= 1) {
      const p = landing(shot.power, shot.aim);
      const hit = dist(p.f * L.range, p.l * L.sideRange, target.dist * L.range, target.side * L.sideRange) < HIT_RADIUS * L.range;
      if (hit) hits++;
      const diff = p.f - target.dist;
      result = { at: now, hit, text: hit ? 'ヒット！' : (diff < 0 ? 'ちょっと弱い' : 'ちょっと強い'),
                 land: p };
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
  const col = CHARA[charaIndex].color;

  // 地面の目盛り(遠さの手がかり)
  noFill();
  stroke(255, 255, 255, 40);
  strokeWeight(2);
  for (let f = 0.25; f <= 1.0; f += 0.25) {
    const a = toScreen(L, f, -1), b = toScreen(L, f, 1);
    line(a.x, a.y, b.x, b.y);
  }

  // 的
  const tp = toScreen(L, target.dist, target.side);
  const tr = HIT_RADIUS * L.range;
  noStroke();
  for (let i = 3; i >= 1; i--) {
    fill(i % 2 ? color(240, 90, 90) : color(235));
    circle(tp.x, tp.y, tr * 2 * i / 3 * 1.0);
  }

  // 着地点の表示
  if (result) {
    const lp = toScreen(L, result.land.f, result.land.l);
    const k = (millis() - result.at) / 1300;
    if (result.hit) {                       // 当たり:的から光の輪が広がる(文字は出さない)
      noFill();
      stroke(255, 220, 120, 255 * (1 - k));
      strokeWeight(s * 0.012);
      circle(tp.x, tp.y, tr * 2 * (1 + k * 2.5));
      noStroke();
    } else {                                // はずれ:落ちた場所に印を残す
      fill(255, 255, 255, 110);
      circle(lp.x, lp.y, s * 0.03);
    }
  }

  // 発射台(Y字のパチンコ)
  const b = L.base;
  const fw = L.fwd, sd = L.side;
  const armW = s * 0.09, armL = s * 0.09;
  const tipL = { x: b.x + sd.x * armW + fw.x * armL, y: b.y + sd.y * armW + fw.y * armL };
  const tipR = { x: b.x - sd.x * armW + fw.x * armL, y: b.y - sd.y * armW + fw.y * armL };
  stroke(170, 130, 95);
  strokeWeight(s * 0.025);
  line(b.x - fw.x * s * 0.1, b.y - fw.y * s * 0.1, b.x, b.y);
  line(b.x, b.y, tipL.x, tipL.y);
  line(b.x, b.y, tipR.x, tipR.y);

  // ゴムと玉(引き絞るほど後ろへ。狙いで少し左右に)
  const back = pull * s * 0.3;
  const pocket = { x: b.x + fw.x * armL - fw.x * back + sd.x * aim * s * 0.05,
                   y: b.y + fw.y * armL - fw.y * back + sd.y * aim * s * 0.05 };
  stroke(200, 170, 140);
  strokeWeight(max(3, s * 0.012 * (1 - pull * 0.5)));
  if (!shot) {
    line(tipL.x, tipL.y, pocket.x, pocket.y);
    line(tipR.x, tipR.y, pocket.x, pocket.y);
    noStroke();
    fill(col[0], col[1], col[2]);
    circle(pocket.x, pocket.y, s * 0.06);
  } else {
    line(tipL.x, tipL.y, tipR.x, tipR.y);
  }

  // 狙いの線(左右の位置だけを示す。強さ=飛距離は出さない)
  if (pulling) {
    stroke(255, 255, 255, 120);
    strokeWeight(max(4, s * 0.01));
    for (let f = 0.2; f <= 1.0; f += 0.05) {
      const q = toScreen(L, f, aim);
      point(q.x, q.y);
    }
  }

  // 飛んでいる玉(放物線のように少し大きくなってから小さく)
  if (shot) {
    const dur = 600 + shot.power * 500;
    const k = constrain((millis() - shot.t0) / dur, 0, 1);
    const p = landing(shot.power, shot.aim);
    const f0 = armL / L.range;
    const q = toScreen(L, f0 + (p.f - f0) * k, p.l * k);
    const h = sin(k * PI);                 // 山なりに飛ぶ感じを、玉の大きさで表す
    noStroke();
    fill(0, 0, 0, 120);
    circle(q.x, q.y, s * 0.05);            // 影
    fill(col[0], col[1], col[2]);
    circle(q.x, q.y - h * s * 0.06, s * (0.06 + h * 0.05));
  }

  // 説明
  if (!started) {
    noStroke();
    fill(14, 16, 20, 235);
    rect(0, 0, width, height);
    fill(235);
    textAlign(CENTER, CENTER);
    textSize(s * 0.06);
    text('ピンチでショット', width / 2, height * 0.38);
    textSize(s * 0.035);
    text('2本指を置いて 広げると引き絞り、\n指を離すと発射。\n的までの距離に合わせて力加減しよう\n(指の真ん中の位置で左右をねらう)\n\n画面をタップしてスタート',
         width / 2, height * 0.56);
  }
}

function windowResized() { resizeCanvas(windowWidth, windowHeight); }
document.addEventListener('gesturestart', (e) => e.preventDefault());
