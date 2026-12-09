// ピンチで投げる(体験デモ)
// 2本指を置いて広げると、手元のボール(または輪)が大きくなり、投げる力が溜まる。指を離すと奥へ投げる。
//   手元の円の大きさ … 投げる強さ(= 届く遠さ)
//   指の真ん中の左右 … 左右のねらい
// 奥にいる的までの距離に合わせて力加減して、当てる(輪投げモードでは棒に輪をかける)。
// 強さのゲージは出さず、手元の円の大きさと「音」で伝える。
//
// 音は実験と同じ割り当て:手元の円の大きさで周波数が決まる(円が大きいほど低い)。
// 円は実験と同じく、指の間隔の比で拡大・縮小し、最大と最小で止まる。指が動いている間だけ鳴る。
//
// 画面左下の ⚙ で設定を出す:
//   モード … ボール / 輪投げ
//   道具   … A / B(音の設定だけが違う。どちらが重く感じたかを当ててもらう用)
//   音     … あり / なし
//   響き   … なし / あり(実験2と同じリバーブ)
// PCで確認するとき:マウスを押したまま上に動かすと力が溜まり、離すと投げる(左右でねらい)

// ===== 音の設定(実験の結果に合わせてここを変える) =====
const FREQ_MIN = 200;          // 一番低い音(Hz)。実験と同じ
const TOOLS = [
  { label: 'A', fmax: 3200 },  // 上限周波数 3200Hz
  { label: 'B', fmax: 400 },   // 上限周波数 400Hz
];
const LEVEL          = 0.3;    // 力を溜めるときの音量(実験と同じ)
// 音の高さの向き。true:溜めるほど高い(パワーが上がっていく感じ)/ false:実験と同じ(円が大きいほど低い)
const CHARGE_RAISES_PITCH = true;
const ATTACK_TIME    = 0.01;
const RELEASE_TIME   = 0.04;
const MOVE_THRESHOLD = 60;     // 指がこの速さ(px/秒)を超えて動いている間だけ鳴らす(実験と同じ)

// ===== 操作の設定 =====
// 円の最小 = 最大 × この値。実験は 0.25。デモでは軽めの開閉でも最大まで届くよう少し大きくしている
const CIRCLE_PITCH_RATIO = 0.35;
const HIT_Z = 0.06;            // 奥行きの当たり判定(奥行き全体を1としたとき)
const HIT_X = 0.13;            // 左右の当たり判定(左右の幅全体を2としたとき)

const MODES = [
  { key: 'ball', label: 'ボール' },
  { key: 'ring', label: '輪投げ' },
];
const BALL_COLOR = [235, 80, 80];
const RING_COLOR = [250, 170, 40];

// ===== 状態 =====
let modeIndex = 0, toolIndex = 0;
let soundType = 'charge';   // 'charge'(パワーが溜まる音) / 'sine'(実験と同じ正弦波)
let sineGain, chGain, chOsc1, chOsc2, chFilter, chLfo;
let soundOn = true, reverbOn = false;
let started = false, usedTouch = false;
let audioCtx, osc, gainNode, wetGain, outBus;

let circleSize = 0, circleMin = 0, circleMax = 0;
let holding = false;           // 2本指で溜めている最中か
let power = 0, aim = 0;        // 0〜1 / -1〜1
let lastPower = 0, lastAim = 0;
let prevD = null, prevMs = null, speed = 0;
let mouseAnchorY = null;

let flying = null;             // 投げた物 { t0, power, aim, mode }
let target = null;             // 的 { z: 0〜1(奥行き), x: -1〜1(左右) }
let result = null;             // { text, at, hit, z, x }
let hits = 0, throws = 0;
let hint = 1;

function setup() {
  createCanvas(windowWidth, windowHeight);
  sizeCircle();
  circleSize = circleMin;
  newTarget();
  setupPanel();
}
function sizeCircle() {
  circleMax = min(width, height) * 0.42;
  circleMin = circleMax * CIRCLE_PITCH_RATIO;
  circleSize = constrain(circleSize, circleMin, circleMax);
}
function windowResized() { resizeCanvas(windowWidth, windowHeight); sizeCircle(); }

// ---------- 設定ボタン ----------
function setupPanel() {
  const panel = document.getElementById('panel');
  document.getElementById('gear').onclick = () => panel.classList.toggle('hidden');
  document.getElementById('btnTone').onclick = () => { soundType = soundType === 'sine' ? 'charge' : 'sine'; updatePanel(); };
  document.getElementById('btnMode').onclick = () => { modeIndex = (modeIndex + 1) % MODES.length; result = null; newTarget(); updatePanel(); };
  document.getElementById('btnTool').onclick = () => { toolIndex = (toolIndex + 1) % TOOLS.length; updatePanel(); };
  document.getElementById('btnSound').onclick = () => { soundOn = !soundOn; updatePanel(); };
  document.getElementById('btnReverb').onclick = () => { reverbOn = !reverbOn; applyReverb(); updatePanel(); };
  document.getElementById('btnReset').onclick = () => { hits = 0; throws = 0; flying = null; result = null; newTarget(); };
  updatePanel();
}
function updatePanel() {
  document.getElementById('btnTone').textContent = soundType === 'sine' ? '音色:正弦波(実験)' : '音色:チャージ';
  document.getElementById('btnMode').textContent = 'モード:' + MODES[modeIndex].label;
  document.getElementById('btnTool').textContent = '道具:' + TOOLS[toolIndex].label;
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
    outBus = audioCtx.createGain();            // すべての音をここに集める(響きもここから)
    outBus.connect(audioCtx.destination);
    const conv = audioCtx.createConvolver();
    conv.buffer = makeReverbBuffer(audioCtx, 1.2, 2.5);   // 実験2と同じ
    wetGain = audioCtx.createGain();
    wetGain.gain.value = 0;
    outBus.connect(conv); conv.connect(wetGain); wetGain.connect(audioCtx.destination);

    osc = audioCtx.createOscillator();          // 力を溜める音(実験と同じ正弦波)
    osc.type = 'sine';
    osc.frequency.value = FREQ_MIN;
    gainNode = audioCtx.createGain();
    gainNode.gain.value = 0;
    sineGain = audioCtx.createGain(); sineGain.gain.value = 0;
    osc.connect(sineGain); sineGain.connect(gainNode); gainNode.connect(outBus);
    osc.start();

    // パワーが溜まる音:少しずらした2つののこぎり波(うなり)を低域フィルタに通し、うねらせる(ウィーン…)
    chOsc1 = audioCtx.createOscillator(); chOsc1.type = 'sawtooth'; chOsc1.frequency.value = FREQ_MIN;
    chOsc2 = audioCtx.createOscillator(); chOsc2.type = 'sawtooth'; chOsc2.frequency.value = FREQ_MIN; chOsc2.detune.value = 12;
    chFilter = audioCtx.createBiquadFilter(); chFilter.type = 'lowpass'; chFilter.Q.value = 8;
    const trem = audioCtx.createGain(); trem.gain.value = 0.7;
    chLfo = audioCtx.createOscillator(); chLfo.type = 'sine'; chLfo.frequency.value = 4;
    const lfoDepth = audioCtx.createGain(); lfoDepth.gain.value = 0.3;
    chLfo.connect(lfoDepth); lfoDepth.connect(trem.gain);
    chGain = audioCtx.createGain(); chGain.gain.value = 0;
    chOsc1.connect(chFilter); chOsc2.connect(chFilter); chFilter.connect(trem); trem.connect(chGain); chGain.connect(gainNode);
    chOsc1.start(); chOsc2.start(); chLfo.start();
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
function noiseBurst(len) {
  const buf = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * len), audioCtx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  return src;
}
// 投げる音「ヒュッ」:強さに応じて高さと長さが変わる
function playThrow(p) {
  if (!audioCtx || !soundOn) return;
  const now = audioCtx.currentTime, len = 0.25 + p * 0.3;
  const src = noiseBurst(len);
  const bp = audioCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
  bp.frequency.setValueAtTime(900 + p * 1800, now);
  bp.frequency.exponentialRampToValueAtTime(300, now + len);
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(0.35 + p * 0.35, now + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, now + len);
  src.connect(bp); bp.connect(g); g.connect(outBus);
  src.start(now); src.stop(now + len);
}
function tone(f, t0, dur, vol, type) {
  const o = audioCtx.createOscillator();
  o.type = type; o.frequency.value = f;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(outBus);
  o.start(t0); o.stop(t0 + dur + 0.05);
}
// 結果の音:当たり=明るい和音(輪投げは「カラン」付き)/ はずれ=低い「ポスッ」
function playResult(hit, mode) {
  if (!audioCtx || !soundOn) return;
  const now = audioCtx.currentTime;
  if (!hit) { tone(140, now, 0.25, 0.4, 'sine'); return; }
  if (mode === 'ring') { tone(1320, now, 0.15, 0.18, 'triangle'); tone(1760, now + 0.08, 0.2, 0.15, 'triangle'); }
  const off = mode === 'ring' ? 0.18 : 0;
  [660, 830, 990].forEach((f, i) => tone(f, now + off + i * 0.07, 0.6, 0.22, 'triangle'));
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

// ---------- 奥行きの表現 ----------
// 世界の位置(z: 0=手前〜1=奥, x: -1〜1, h: 高さ)→ 画面の位置と縮尺
function proj(z, x, h) {
  const horizon = height * 0.3, near = height * 0.92;
  const p = 1 / (1 + 2.2 * z);                 // 奥ほど小さく
  const k = (1 - p) / (1 - 1 / 3.2);           // 0(手前)〜1(奥)
  return { x: width / 2 + x * width * 0.42 * p,
           y: near + (horizon - near) * k - (h || 0) * height * 0.35 * p,
           s: p };
}

// ---------- ゲームの進行 ----------
function newTarget() { target = { z: random(0.3, 0.95), x: random(-0.6, 0.6) }; }

function throwIt(p, a) {
  circleSize = circleMin;
  if (p < 0.03) return;                         // ほとんど溜めていなければ投げない
  throws++;
  flying = { t0: millis(), power: p, aim: a, mode: MODES[modeIndex].key };
  playThrow(p);
  hint = 0;
}

// 2本指の間隔と真ん中の位置。PCではマウスで代用
function readInput() {
  if (touches.length === 2) {
    const a = touches[0], b = touches[1];
    return { d: dist(a.x, a.y, b.x, b.y), mx: (a.x + b.x) / 2 };
  }
  if (!usedTouch && touches.length === 0 && mouseIsPressed && started) {
    if (mouseAnchorY === null) mouseAnchorY = mouseY;
    return { d: 100 + max(0, mouseAnchorY - mouseY) * 1.5, mx: mouseX };
  }
  mouseAnchorY = null;
  return null;
}

function draw() {
  const now = millis();
  let targetGain = 0, freq = FREQ_MIN;

  const inp = (started && !flying && !result) ? readInput() : null;
  if (inp) {
    if (!holding) {                             // 2本指で触れた瞬間:小さい円から溜め始める
      holding = true;
      circleSize = circleMin;
      speed = 0;
    } else if (prevD > 0 && now > prevMs) {
      // 円:指の間隔の比で拡大・縮小し、最小と最大で止まる(実験と同じ)
      circleSize = constrain(circleSize * (inp.d / prevD), circleMin, circleMax);
      speed = lerp(speed, abs(inp.d - prevD) / ((now - prevMs) / 1000), 0.6);
    }
    prevD = inp.d; prevMs = now;
    power = (circleSize - circleMin) / (circleMax - circleMin);
    aim = constrain((inp.mx - width / 2) / (width * 0.4), -1, 1);
    lastPower = power; lastAim = aim;
    // 音の高さ:CHARGE_RAISES_PITCH で向きを決める。上限は道具で変わる
    const r = CHARGE_RAISES_PITCH ? power : 1 - power;
    freq = FREQ_MIN + r * (TOOLS[toolIndex].fmax - FREQ_MIN);
    if (soundType === 'charge') {
      // チャージの音は、指を置いている間ずっと鳴り、溜まるほど大きくなる
      if (soundOn) targetGain = LEVEL * (0.35 + power * 0.65);
    } else if (soundOn && speed > MOVE_THRESHOLD) targetGain = LEVEL;
  } else {
    if (holding) { holding = false; throwIt(lastPower, lastAim); }
    prevD = null; prevMs = null; speed = 0;
  }
  if (audioCtx) {
    const t0 = audioCtx.currentTime, charge = soundType === 'charge';
    osc.frequency.setTargetAtTime(freq, t0, 0.01);
    chOsc1.frequency.setTargetAtTime(freq * 0.5, t0, 0.02);
    chOsc2.frequency.setTargetAtTime(freq * 0.5, t0, 0.02);
    chFilter.frequency.setTargetAtTime(300 + power * 4000, t0, 0.05);   // 溜まるほど明るく
    chLfo.frequency.setTargetAtTime(3 + power * 15, t0, 0.05);          // 溜まるほど速くうねる
    sineGain.gain.setTargetAtTime(charge ? 0 : 1, t0, 0.02);
    chGain.gain.setTargetAtTime(charge ? 0.8 : 0, t0, 0.02);
    gainNode.gain.setTargetAtTime(targetGain, t0, targetGain > 0 ? ATTACK_TIME : RELEASE_TIME);
  }

  // 着地
  if (flying) {
    const dur = 700 + flying.power * 500;
    if ((now - flying.t0) / dur >= 1) {
      const z = flying.power, x = flying.aim;
      const hit = abs(z - target.z) < HIT_Z && abs(x - target.x) < HIT_X;
      let text = 'ナイス！';
      if (!hit) {
        if (abs(z - target.z) >= HIT_Z) text = z < target.z ? 'ちょっと弱い' : 'ちょっと強い';
        else text = x < target.x ? 'ちょっと左' : 'ちょっと右';
      }
      if (hit) hits++;
      result = { text, at: now, hit, z, x, mode: flying.mode };
      playResult(hit, flying.mode);
      flying = null;
    }
  }
  if (result && now - result.at > 1300) {
    if (result.hit) newTarget();
    result = null;
  }

  drawScene(now);
}

// ---------- 描画 ----------
function drawScene(now) {
  const s = min(width, height);
  const mode = MODES[modeIndex].key;
  const horizon = height * 0.3;

  // 空と地面
  noStroke();
  fill(8, 9, 12); rect(0, 0, width, horizon);
  fill(22, 25, 31); rect(0, horizon, width, height - horizon);
  // 奥行きの目盛り(遠さの手がかり)
  stroke(255, 255, 255, 40); strokeWeight(2);
  for (let z = 0.25; z <= 1.0; z += 0.25) {
    const a = proj(z, -1.4), b = proj(z, 1.4);
    line(a.x, a.y, b.x, b.y);
  }

  // 的
  drawTarget(mode, now);

  // ねらいの線(左右の向きだけ。強さ=遠さは出さない)
  if (holding) {
    stroke(255, 255, 255, 120); strokeWeight(max(4, s * 0.01));
    for (let z = 0.1; z <= 1.0; z += 0.05) { const q = proj(z, aim); point(q.x, q.y); }
  }

  // はずれた場所に印を残す / 当たりは的から光の輪が広がる(文字は出さない)
  if (result && !result.hit) {
    const q = proj(result.z, result.x);
    noStroke(); fill(255, 255, 255, 90);
    ellipse(q.x, q.y, s * 0.06 * q.s * 2, s * 0.02 * q.s * 2);
  }
  if (result && result.hit) {
    const g = proj(target.z, target.x), k = (now - result.at) / 1300;
    noFill(); stroke(255, 220, 120, 255 * (1 - k)); strokeWeight(max(2, s * 0.01 * g.s));
    ellipse(g.x, g.y, s * 0.25 * g.s * (1 + k * 2.5), s * 0.08 * g.s * (1 + k * 2.5));
    noStroke();
  }

  // 飛んでいる物
  if (flying) {
    const dur = 700 + flying.power * 500;
    const k = constrain((now - flying.t0) / dur, 0, 1);
    const z = flying.power * k, x = flying.aim * k;
    const h = 4 * (0.25 + flying.power * 0.5) * k * (1 - k);    // 山なり
    const g = proj(z, x), q = proj(z, x, h);
    noStroke(); fill(0, 0, 0, 140);
    ellipse(g.x, g.y, s * 0.08 * g.s, s * 0.025 * g.s);          // 影
    drawObject(flying.mode, q.x, q.y, s * 0.12 * q.s, now * 0.02);
  }

  // 手元(溜めている物)。大きさ = 力の溜まり具合。投げている間は出さない
  if (!flying && !result) {
    const cx = width / 2 + (holding ? aim : 0) * width * 0.12;
    const cy = height - circleMax * 0.62;
    drawObject(mode, cx, cy, circleSize, 0);
  }


  // 説明
  if (!started) {
    noStroke();
    fill(14, 16, 20, 235); rect(0, 0, width, height);
    fill(235); textAlign(CENTER, CENTER);
    textSize(s * 0.06);
    text('ピンチで投げる', width / 2, height * 0.36);
    textSize(s * 0.035);
    text('2本指を置いて広げると、手元のボール(輪)が大きくなり\n投げる力が溜まる。指を離すと投げる。\n奥の的までの距離に合わせて力加減しよう\n(指の真ん中の位置で左右をねらう)\n\n画面をタップしてスタート',
         width / 2, height * 0.56);
  }
}

// 的:ボールモード=まるい生き物 / 輪投げ=棒
function drawTarget(mode, now) {
  const s = min(width, height);
  const g = proj(target.z, target.x);
  const u = s * 0.16 * g.s;
  noStroke(); fill(0, 0, 0, 150);
  ellipse(g.x, g.y, u * 1.3, u * 0.35);                          // 影
  if (mode === 'ball') {
    const bob = sin(now * 0.004) * u * 0.05;
    fill(120, 200, 140); ellipse(g.x, g.y - u * 0.45 + bob, u * 1.1, u * 0.95);   // 体
    fill(255); ellipse(g.x - u * 0.2, g.y - u * 0.55 + bob, u * 0.26, u * 0.3);
    ellipse(g.x + u * 0.2, g.y - u * 0.55 + bob, u * 0.26, u * 0.3);             // 目
    fill(40); ellipse(g.x - u * 0.18, g.y - u * 0.53 + bob, u * 0.12, u * 0.15);
    ellipse(g.x + u * 0.22, g.y - u * 0.53 + bob, u * 0.12, u * 0.15);
  } else {
    fill(190, 150, 110); rect(g.x - u * 0.07, g.y - u * 1.2, u * 0.14, u * 1.2, u * 0.05);   // 棒
    fill(120, 85, 55); ellipse(g.x, g.y, u * 0.5, u * 0.15);                                  // 台
    if (result && result.hit && result.mode === 'ring') {                                    // かかった輪
      noFill(); stroke(RING_COLOR[0], RING_COLOR[1], RING_COLOR[2]); strokeWeight(u * 0.12);
      ellipse(g.x, g.y - u * 0.1, u * 0.9, u * 0.3);
      noStroke();
    }
  }
}

// 投げる物:ボール=赤いボール / 輪=オレンジの輪
function drawObject(mode, x, y, d, spin) {
  if (mode === 'ball') {
    noStroke();
    fill(BALL_COLOR[0], BALL_COLOR[1], BALL_COLOR[2]); circle(x, y, d);
    fill(255, 255, 255, 110); ellipse(x - d * 0.18, y - d * 0.2, d * 0.3, d * 0.22);   // 光
  } else {
    noFill();
    stroke(RING_COLOR[0], RING_COLOR[1], RING_COLOR[2]);
    strokeWeight(max(3, d * 0.14));
    const squash = spin ? 0.45 + 0.25 * sin(spin) : 1;     // 飛んでいる間は回って見える
    ellipse(x, y, d * 0.86, d * 0.86 * squash);
    noStroke();
  }
}

document.addEventListener('gesturestart', (e) => e.preventDefault());
