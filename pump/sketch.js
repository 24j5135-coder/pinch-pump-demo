// ピンチで空気入れ(体験デモ)
// 2本指を近づけると空気入れを押し込み、風船に空気が入る。広げるとハンドルが戻る。
// 音は実験と同じ:指の間隔で周波数が決まる(近づけるほど高い)。指が動いている間だけ鳴る。
// 見た目と空気の入り方はどの設定でも同じで、変えているのは「音の設定」だけ。
//
// 画面左下の ⚙ で設定を出す:
//   音色     … 空気(空気入れらしい「シュッ」という音) / 正弦波(実験と同じ音)
//   モード   … だんだん重く / ポンプA / ポンプB
//   音       … あり / なし
//   響き     … なし / あり(リバーブ)
// PCで確認するとき:マウスを押したまま上下に動かすと、指の間隔の代わりになる(上=広げる、下=近づける)

// ===== 音の設定(実験の結果に合わせてここを変える) =====
const FREQ_MIN = 200;              // 一番低い音(Hz)。実験と同じ
// 「だんだん重く」モード:空気が入るにつれて、上限周波数を START から END へ変える
// ※どちらが重く感じるかは実験の結果で決める。いまは仮に「変化の範囲が狭いほど重い」としている
const HEAVY_FMAX_START = 3200;     // 空のときの上限(Hz)
const HEAVY_FMAX_END   = 400;      // 満タンのときの上限(Hz)
// ポンプA・B の上限周波数(どちらが「重いポンプ」かは画面に出さない。当ててもらう用)
const PUMP_A_FMAX = 3200;
const PUMP_B_FMAX = 400;

// ===== 操作の設定 =====
const D_MIN_PX      = 100;   // これ以下に指を寄せると、押し切った扱い(px)
const D_MAX_RATIO   = 0.8;   // 画面の対角線に対する割合(実験と同じ)
const D_MAX_CAP_PX  = 600;   // ただし大きい画面では、ここまでで広げ切った扱いにする(片手で届くように)
const PUMP_POWER    = 0.1;   // 指を広げ切った状態から閉じ切ったときに入る空気の量(1で満タン)。0.1 なら約10回
const MOVE_THRESHOLD = 60;   // 指がこの速さ(px/秒)を超えて動いている間だけ音を鳴らす(実験と同じ)
const LEVEL         = 0.3;   // 正弦波の音量

// ===== 「空気」の音色 =====
// 実験の 'air' と同じ作り方:ホワイトノイズを帯域フィルタに通し、その中心周波数を指の間隔で動かす。
// 周波数の割り当て(近づけるほど高い、上限はモードで変わる)は正弦波と同じなので、実験との対応は保たれる。
const AIR_RATIO      = 2;    // フィルタの中心周波数 = 上で決めた周波数 × この値(実験の 'air' と同じ)
const AIR_Q          = 3;    // フィルタの鋭さ。大きいほど音の高さがはっきりし、小さいほど「シュー」に近づく
const AIR_PUSH_LEVEL = 0.6;  // 押し込むとき(指を近づける)の音量
const AIR_PULL_LEVEL = 0.2;  // ハンドルを戻すとき(指を広げる)の音量。空気を吸い込む小さい音
const RUBBER_LEVEL   = 0.06; // 風船のゴムが張る「キュー」という音の大きさ(空気が多いほど大きくなる)。0 で消える
const ATTACK_TIME   = 0.01;  // 音の立ち上がり(秒)
const RELEASE_TIME  = 0.04;  // 音の消え方(秒)
const FULL_HOLD_SEC = 1.8;   // 割れてから、次の風船に替わるまでの秒数
const BURST_ON      = true;  // true:満タンで風船が割れる / false:「パンパン！」と出るだけ
const SHAKE_FROM    = 0.85;  // 空気がこの割合を超えると、風船が震えはじめる(割れそうな合図)

// ===== 状態 =====
const MODES = [
  { key: 'heavy', label: 'だんだん重く' },
  { key: 'A',     label: 'ポンプA' },
  { key: 'B',     label: 'ポンプB' },
];
let modeIndex = 0;
let soundType = 'air';   // 'air'(空気) / 'sine'(正弦波)
let soundOn = true;
let reverbOn = false;

let started = false;
let audioCtx, osc, gainNode, wetGain;
let sineGain, airGain, bandpass, rubberOsc, rubberGain, rubberLfo;
let air = 0;            // 0〜1
let t = 1;              // 指の開き具合 0(閉じた)〜1(開いた)。ハンドルの高さになる
let prevT = null;
let prevD = null, prevMs = null;
let speed = 0;
let closeVel = 0;       // 指を近づける速さ(px/秒、なめらか化)。正=近づけている、負=広げている
let fullAt = -1;        // 満タンになった時刻(ms)
let balloonCount = 0;
let bump = 0;           // 空気が入ったときの風船のふくらみの揺れ
let pieces = [];        // 割れたときの破片
let balloonHue = 0;
let hint = 1;           // 最初の説明の表示(だんだん消える)
let usedTouch = false;  // タッチで操作されたら、マウスでの代用を止める

function setup() {
  createCanvas(windowWidth, windowHeight);
  colorMode(HSB, 360, 100, 100, 100);
  balloonHue = random([350, 15, 200, 280, 140]);
  setupPanel();
}

// ---------- 画面下の設定ボタン ----------
function setupPanel() {
  const panel = document.getElementById('panel');
  document.getElementById('gear').onclick = () => panel.classList.toggle('hidden');
  document.getElementById('btnTone').onclick = () => { soundType = soundType === 'air' ? 'sine' : 'air'; updatePanel(); };
  document.getElementById('btnMode').onclick = () => { modeIndex = (modeIndex + 1) % MODES.length; resetBalloon(); updatePanel(); };
  document.getElementById('btnSound').onclick = () => { soundOn = !soundOn; updatePanel(); };
  document.getElementById('btnReverb').onclick = () => { reverbOn = !reverbOn; applyReverb(); updatePanel(); };
  document.getElementById('btnReset').onclick = () => { resetBalloon(); };
  updatePanel();
}

function updatePanel() {
  document.getElementById('btnTone').textContent = soundType === 'air' ? '音色:空気' : '音色:正弦波(実験)';
  document.getElementById('btnMode').textContent = 'モード:' + MODES[modeIndex].label;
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
    // gainNode:全体の音量(指が動いている間だけ開く)
    gainNode = audioCtx.createGain();
    gainNode.gain.value = 0;
    gainNode.connect(audioCtx.destination);

    // 正弦波(実験と同じ音)
    osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = FREQ_MIN;
    sineGain = audioCtx.createGain();
    sineGain.gain.value = 0;
    osc.connect(sineGain);
    sineGain.connect(gainNode);

    // 空気:ノイズ → 帯域フィルタ
    const noiseBuf = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuf;
    noise.loop = true;
    bandpass = audioCtx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.Q.value = AIR_Q;
    airGain = audioCtx.createGain();
    airGain.gain.value = 0;
    noise.connect(bandpass);
    bandpass.connect(airGain);
    airGain.connect(gainNode);
    noise.start();

    // 風船のゴムが張る音:同じ周波数の三角波に、細かい揺れ(ビブラート)をかける
    rubberOsc = audioCtx.createOscillator();
    rubberOsc.type = 'triangle';
    rubberOsc.frequency.value = FREQ_MIN;
    rubberLfo = audioCtx.createOscillator();
    rubberLfo.frequency.value = 23;
    const lfoDepth = audioCtx.createGain();
    lfoDepth.gain.value = 6;
    rubberLfo.connect(lfoDepth);
    lfoDepth.connect(rubberOsc.frequency);
    rubberGain = audioCtx.createGain();
    rubberGain.gain.value = 0;
    rubberOsc.connect(rubberGain);
    rubberGain.connect(gainNode);
    rubberOsc.start();
    rubberLfo.start();
    // リバーブ(実験2と同じ:残響1.2秒、混ぜる量0.35)。wetGain の大きさで あり/なし を切り替える
    const conv = audioCtx.createConvolver();
    conv.buffer = makeReverbBuffer(audioCtx, 1.2, 2.5);
    wetGain = audioCtx.createGain();
    wetGain.gain.value = 0;
    gainNode.connect(conv);
    conv.connect(wetGain);
    wetGain.connect(audioCtx.destination);
    osc.start();
    applyReverb();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  // iPhone対策:無音を一度鳴らして再生を許可させる
  const unlock = audioCtx.createBufferSource();
  unlock.buffer = audioCtx.createBuffer(1, 1, 22050);
  unlock.connect(audioCtx.destination);
  unlock.start(0);
}

function applyReverb() {
  if (wetGain) wetGain.gain.setTargetAtTime(reverbOn ? 0.35 : 0, audioCtx.currentTime, 0.05);
}

// いまのモードでの上限周波数
function currentFreqMax() {
  const m = MODES[modeIndex].key;
  if (m === 'A') return PUMP_A_FMAX;
  if (m === 'B') return PUMP_B_FMAX;
  return lerp(HEAVY_FMAX_START, HEAVY_FMAX_END, air);
}

// ---------- 操作 ----------
// 風船が割れる:破片を作り、「パン！」と鳴らす
function burst() {
  pieces = [];
  for (let i = 0; i < 18; i++) {
    pieces.push({ a: random(TWO_PI), v: random(0.6, 1.6), rot: random(TWO_PI), spin: random(-0.3, 0.3), w: random(0.5, 1.2) });
  }
  playPop();
}
function playPop() {
  if (!audioCtx || !soundOn) return;
  const now = audioCtx.currentTime;
  // 「パン」:ごく短いノイズ(高めの音を強く)
  const len = 0.18;
  const buf = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * len), audioCtx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 6);
  const src = audioCtx.createBufferSource(); src.buffer = buf;
  const hp = audioCtx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 400;
  const g = audioCtx.createGain(); g.gain.value = 1.2;
  src.connect(hp); hp.connect(g); g.connect(audioCtx.destination);
  src.start(now);
  // 低い「ボン」:空気が抜ける重さ
  const o = audioCtx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(160, now); o.frequency.exponentialRampToValueAtTime(50, now + 0.15);
  const og = audioCtx.createGain();
  og.gain.setValueAtTime(0.6, now); og.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
  o.connect(og); og.connect(audioCtx.destination);
  o.start(now); o.stop(now + 0.25);
}

function resetBalloon() {
  air = 0;
  fullAt = -1;
  bump = 0;
  pieces = [];
  balloonHue = (balloonHue + random(60, 160)) % 360;
}

function startDemo() {
  initAudio();
  started = true;
  // 全画面にする(対応していない端末では何もしない)
  try {
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req && !document.fullscreenElement) {
      const r = req.call(el);
      if (r && r.catch) r.catch(() => {});   // 全画面にできない端末では何もしない
    }
  } catch (e) {}
}

// 画面をタップして開始(ボタンの上は除く)
// iPhoneでは、指を「離したとき」(touchend)か click の中でないと音の再生が許可されないので、
// 開始と音の許可は touchend / click で行う(touchstart では行わない)
function touchStarted(e) {
  usedTouch = true;
}
function onUserTap(e) {
  if (e && e.target && (e.target.tagName === 'BUTTON' || e.target.tagName === 'A')) return;
  if (!started) startDemo();
  else if (audioCtx && audioCtx.state !== 'running') audioCtx.resume();  // 途中で止まったときの復帰
}
document.addEventListener('touchend', onUserTap, { passive: true });
document.addEventListener('click', onUserTap);

// 指の間隔 d(px)を得る。2本指がなければ null。PCではマウスの上下で代用
function readDistance(maxD) {
  if (touches.length === 2) return dist(touches[0].x, touches[0].y, touches[1].x, touches[1].y);
  if (!usedTouch && touches.length === 0 && mouseIsPressed && started) {
    return map(mouseY, height * 0.85, height * 0.15, D_MIN_PX, maxD, true);
  }
  return null;
}

function draw() {
  background(32, 8, 99);
  const now = millis();
  const maxD = min(dist(0, 0, width, height) * D_MAX_RATIO, D_MAX_CAP_PX);
  let targetGain = 0;
  let freq = FREQ_MIN;
  let pushing = false;     // 指を近づけている(押し込んでいる)か

  const d = started ? readDistance(maxD) : null;
  if (d !== null) {
    // 指の速さ(px/秒)
    if (prevD !== null && prevMs !== null && now > prevMs) {
      const sv = (prevD - d) / ((now - prevMs) / 1000);
      closeVel = lerp(closeVel, sv, 0.4);
      speed = lerp(speed, abs(sv), 0.6);
    }
    prevD = d; prevMs = now;
    pushing = closeVel > 0;

    // 指の間隔 → 0〜1(実験と同じ割り当て)
    t = constrain((d - D_MIN_PX) / (maxD - D_MIN_PX), 0, 1);

    // 近づけた分だけ空気が入る(満タン後の待ち時間中は入らない)
    if (prevT !== null && fullAt < 0) {
      const push = max(0, prevT - t);
      if (push > 0) {
        air = min(1, air + push * PUMP_POWER);
        bump = min(1, bump + push * 2);
        if (air >= 1) { fullAt = now; balloonCount++; if (BURST_ON) burst(); }
      }
    }
    prevT = t;

    // 音:近づけるほど高い。周波数の範囲はモードで変わる
    const ratio = 1 - t;
    freq = FREQ_MIN + ratio * (currentFreqMax() - FREQ_MIN);
    if (soundOn && speed > MOVE_THRESHOLD && fullAt < 0) targetGain = 1;
    hint = max(0, hint - 0.01);
  } else {
    prevD = null; prevMs = null; prevT = null; speed = 0; closeVel = 0;
    t = lerp(t, 1, 0.15);   // 指を離すとハンドルが上に戻る
  }

  if (audioCtx) {
    const now_ = audioCtx.currentTime;
    osc.frequency.setTargetAtTime(freq, now_, 0.01);
    bandpass.frequency.setTargetAtTime(freq * AIR_RATIO, now_, 0.01);
    rubberOsc.frequency.setTargetAtTime(freq, now_, 0.01);
    // 音色ごとの音量
    const isAir = soundType === 'air';
    sineGain.gain.setTargetAtTime(isAir ? 0 : LEVEL, now_, 0.02);
    airGain.gain.setTargetAtTime(isAir ? (pushing ? AIR_PUSH_LEVEL : AIR_PULL_LEVEL) : 0, now_, 0.03);
    rubberGain.gain.setTargetAtTime(isAir && pushing ? RUBBER_LEVEL * air : 0, now_, 0.03);
    gainNode.gain.setTargetAtTime(targetGain, now_, targetGain > 0 ? ATTACK_TIME : RELEASE_TIME);
  }

  // 満タンから一定時間たったら次の風船
  if (fullAt >= 0 && now - fullAt > FULL_HOLD_SEC * 1000) resetBalloon();
  bump *= 0.9;

  drawScene(now);
}

// ---------- 描画 ----------
function drawScene(now) {
  const portrait = height > width;
  const s = min(width, height);
  // 空気入れと風船の位置(縦長なら上下、横長なら左右に並べる)
  const pump = portrait ? { x: width * 0.3, y: height * 0.84 } : { x: width * 0.28, y: height * 0.82 };
  const ball = portrait ? { x: width * 0.6, y: height * 0.36 } : { x: width * 0.66, y: height * 0.5 };
  const pumpH = s * (portrait ? 0.55 : 0.45);
  const pumpW = pumpH * 0.28;

  // 床
  noStroke();
  fill(32, 14, 93);
  rect(0, pump.y, width, height - pump.y);

  // ホース(空気入れの根元 → 風船の口)
  const rMin = s * 0.06, rMax = s * (portrait ? 0.26 : 0.3);
  const r = rMin + (rMax - rMin) * pow(air, 0.8) + bump * s * 0.01;
  const mouth = { x: ball.x, y: ball.y + r * 1.12 + s * 0.03 };
  noFill();
  stroke(20, 20, 35);
  strokeWeight(max(4, s * 0.012));
  const hx = pump.x + pumpW * 0.5;
  bezier(hx, pump.y - s * 0.02, hx + s * 0.25, pump.y, mouth.x + s * 0.1, mouth.y + s * 0.3, mouth.x, mouth.y);

  // 風船(割れたあとは破片)
  const burstNow = BURST_ON && fullAt >= 0;
  if (!burstNow) {
    const shake = air > SHAKE_FROM ? (air - SHAKE_FROM) / (1 - SHAKE_FROM) * s * 0.012 : 0;
    drawBalloon(ball.x + random(-shake, shake), ball.y + random(-shake, shake), r, mouth, now);
  } else {
    drawBurst(ball.x, ball.y, rMax, now - fullAt);
  }

  // 空気入れ(筒・棒・ハンドル)。ハンドルの高さ = 指の開き具合 t
  const topY = pump.y - pumpH;
  noStroke();
  fill(20, 10, 30);
  rect(pump.x - pumpW * 1.3, pump.y - s * 0.02, pumpW * 2.6, s * 0.025, 6);     // 足
  fill(200, 35, 70);
  rect(pump.x - pumpW / 2, topY + pumpH * 0.25, pumpW, pumpH * 0.75, 8);          // 筒
  fill(200, 20, 90, 60);
  rect(pump.x - pumpW / 2 + pumpW * 0.15, topY + pumpH * 0.3, pumpW * 0.18, pumpH * 0.6, 4); // 筒の光
  const handleY = topY + pumpH * 0.25 - (pumpH * 0.05 + pumpH * 0.45 * t);
  fill(0, 0, 60);
  rect(pump.x - pumpW * 0.08, handleY, pumpW * 0.16, topY + pumpH * 0.25 - handleY + 4); // 棒
  fill(20, 10, 25);
  rect(pump.x - pumpW * 1.1, handleY - s * 0.025, pumpW * 2.2, s * 0.035, 10);    // ハンドル

  // 空気の量のゲージ
  const gw = s * 0.5, gh = s * 0.022;
  const gx = width / 2 - gw / 2, gy = s * 0.05;
  noStroke();
  fill(32, 10, 88);
  rect(gx, gy, gw, gh, gh);
  fill(balloonHue, 55, 90);
  rect(gx, gy, gw * air, gh, gh);

  // 満タン
  if (fullAt >= 0 && !BURST_ON) {      // 割れる設定のときは文字を出さない
    const label = 'パンパン！';
    fill(0, 0, 100);
    stroke(balloonHue, 70, 55);
    strokeWeight(s * 0.012);
    strokeJoin(ROUND);
    textSize(s * 0.09);
    textAlign(CENTER, CENTER);
    text(label, ball.x, ball.y);
    noStroke();
  }

  // 説明
  if (!started) {
    fill(0, 0, 100, 85);
    rect(0, 0, width, height);
    fill(20, 20, 25);
    textAlign(CENTER, CENTER);
    textSize(s * 0.06);
    text('ピンチで空気入れ', width / 2, height * 0.4);
    textSize(s * 0.035);
    text('人差し指と親指を 近づける・広げる で\n空気を入れてみよう\n\n画面をタップしてスタート', width / 2, height * 0.55);
  }
}

// 割れた瞬間の光と、飛び散る破片
function drawBurst(x, y, r, ms) {
  const k = ms / 1000;                       // 割れてからの秒数
  push();
  noStroke();
  if (k < 0.15) {                            // 一瞬の光
    fill(0, 0, 100, (1 - k / 0.15) * 90);
    circle(x, y, r * 2.6 * (1 + k * 4));
  }
  const alpha = max(0, 100 * (1 - k / 1.2));
  fill(balloonHue, 65, 92, alpha);
  for (const p of pieces) {
    const dist_ = r * (0.4 + p.v * (1 - Math.exp(-k * 5)) * 1.6);
    const px = x + cos(p.a) * dist_;
    const py = y + sin(p.a) * dist_ + k * k * r * 1.5;   // 少しずつ落ちる
    push();
    translate(px, py);
    rotate(p.rot + p.spin * ms * 0.05);
    ellipse(0, 0, r * 0.28 * p.w, r * 0.12 * p.w);
    pop();
  }
  pop();
}

function drawBalloon(x, y, r, mouth, now) {
  const wob = sin(now * 0.003) * r * 0.02;
  push();
  noStroke();
  // ひも
  stroke(20, 10, 40);
  strokeWeight(2);
  line(x, y + r * 1.12, mouth.x, mouth.y);
  noStroke();
  // 本体
  fill(balloonHue, 65, 92);
  ellipse(x + wob, y, r * 2, r * 2.24);
  // 結び目
  fill(balloonHue, 70, 80);
  triangle(x - r * 0.1, y + r * 1.18, x + r * 0.1, y + r * 1.18, x, y + r * 1.06);
  // 光
  fill(0, 0, 100, 45);
  ellipse(x - r * 0.38 + wob, y - r * 0.42, r * 0.38, r * 0.6);
  pop();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}

// iPhoneのピンチで画面が拡大されるのを防ぐ
document.addEventListener('gesturestart', (e) => e.preventDefault());
