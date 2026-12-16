// scopes.js — 4 方式のコンスタレーション表示と実効 SNR 推移グラフの描画
'use strict';
//
// 画面左側の 4 つの小画面（A/B/C/D のコンスタレーション）と、その下の SNR 推移グラフを描く。
// 計算そのものは sim.js / engine.js 側。ここは「貯まった結果を Canvas にどう描くか」だけを担当。

/* ---------- scopes ---------- */
// scopes[s]：方式 s(=A/B/C/D) の画面を構成する DOM とキャンバスをまとめた参照表。
//   bg=背景（格子・理想点）、fg=前景（実際の受信点）、v=BER 値、sn=実効 SNR、
//   fill=メーターの塗り、fec/fecL=HD-FEC しきい線とラベル、size/dpr=描画解像度。
const scopes = {};
$$('.scope').forEach(el => {
  const s = el.dataset.s;
  scopes[s] = { el, scr: el.querySelector('.screen'), bg: el.querySelector('canvas.bg'), fg: el.querySelector('canvas.fg'),
    v: el.querySelector('.ber .v'), sn: el.querySelector('.ber .s'), fill: el.querySelector('.meter i'), fec: el.querySelector('.meter b'), fecL: el.querySelector('.meter span'), size: 0, dpr: 1 };
});
// meterPos：BER(10^-5〜2×10^-1) を 0〜1 のメーター位置へ写像（0=良い, 1=悪い）。
// log10(BER)+5 で下限 10^-5 を 0 に寄せ、幅 4.3 で正規化。
const meterPos = ber => Math.max(0, Math.min(1, (Math.log10(Math.max(ber, 1e-6)) + 5) / 4.3)); // 1e-5 .. 2e-1
// 各メーター上の HD-FEC しきい線（縦棒＋ラベル）を、BER=FEC の位置に置く。
SCH.forEach(s => { const sc = scopes[s], x = meterPos(FEC) * 100; sc.fec.style.left = x + '%'; sc.fecL.style.left = x + '%'; });
// layoutScope：画面サイズが変わったとき、正方形のキャンバスを中央に配置し直して解像度を合わせる。
function layoutScope(s){
  const sc = scopes[s], r = sc.scr.getBoundingClientRect();
  // 幅・高さの小さい方に合わせた正方形（最小 40px）。
  const size = Math.floor(Math.max(40, Math.min(r.width, r.height)));
  const left = Math.floor((r.width - size) / 2), top = Math.floor((r.height - size) / 2);
  for (const cv of [sc.bg, sc.fg]) { sc.dpr = sizeCanvas(cv, size, size); cv.style.left = left + 'px'; cv.style.top = top + 'px'; }
  sc.size = size; drawScopeBg(s);
}
// LV：16QAM の 1 軸あたりの理想振幅レベル（平均電力 1 に正規化：±1/√10, ±3/√10）。
const LV = [-3, -1, 1, 3].map(v => v / Math.sqrt(10));
// drawScopeBg：背景（1 回だけ描けばよい静的な部分）＝黒地・格子・判定境界・理想シンボル位置・軸ラベル。
function drawScopeBg(s){
  // k：複素平面座標→ピクセルの倍率。RANGE は表示範囲の半幅。原点が中心に来るよう (v+RANGE)*k で変換。
  const sc = scopes[s], ctx = sc.bg.getContext('2d'), S = sc.bg.width, k = S / (2 * RANGE), d = sc.dpr;
  ctx.setTransform(1,0,0,1,0,0);
  ctx.fillStyle = T.scopeBg; ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = T.scopeGrid; ctx.lineWidth = 1 * d;
  ctx.setLineDash([3 * d, 4 * d]);
  // 判定境界（±2/√10）の破線。16QAM は各軸この 2 本で 4 レベルを仕切る。
  for (const v of [-2 / Math.sqrt(10), 2 / Math.sqrt(10)]) {
    const x = (v + RANGE) * k; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, x); ctx.lineTo(S, x); ctx.stroke();
  }
  ctx.setLineDash([]);
  // 中心を通る I 軸・Q 軸（実線）。
  const c = RANGE * k; ctx.beginPath(); ctx.moveTo(c, 0); ctx.lineTo(c, S); ctx.moveTo(0, c); ctx.lineTo(S, c); ctx.stroke();
  ctx.strokeStyle = T.scopeIdeal; ctx.lineWidth = 1 * d;
  // 16 個の理想シンボル位置に小さな円（y は画面下向きが正なので RANGE - b で反転）。
  for (const a of LV) for (const b of LV) { const x = (a + RANGE) * k, y = (RANGE - b) * k; ctx.beginPath(); ctx.arc(x, y, 3.2 * d, 0, 7); ctx.stroke(); }
  ctx.fillStyle = T.scopeText; ctx.font = `${11 * d}px "IBM Plex Sans JP", "Hiragino Sans", sans-serif`;
  // 表示しているのは X 偏波のコンスタレーション。
  ctx.fillText('X 偏波', 8 * d, S - 8 * d);
  // 前景キャンバス（受信点）はクリアし、保持している点群があれば描き直す（リサイズ・テーマ変更直後も点が消えないように）。
  const fg = sc.fg.getContext('2d'); fg.setTransform(1,0,0,1,0,0); fg.clearRect(0, 0, S, S);
  renderScopePts(s);
}
// 点群の見せ方は、表示画面の大きさで 2 通りに分ける（iPad などの大画面／QR から開くスマホの小画面）。
//   blocks：同時に表示するブロック数（1 ブロック 1024 シンボル）。増やすほど密になるが、スキュー変更への追従が遅れる。
//   dotFrac：点の直径を表示画面の幅の何分の 1 にするか。minDot：点の直径の下限 [CSS px]。
//   SMALL_SCOPE：表示画面の一辺がこれ [CSS px] 未満ならスマホ向けの設定を使う。
const SCOPE_PROFILE = {
  large: { blocks: 4, dotFrac: 1 / 110, minDot: 2.2 },   // iPad 13 インチ横置きで表示画面は約 490 px
  small: { blocks: 3, dotFrac: 1 / 120, minDot: 1.3 },   // スマホ縦で表示画面は約 150〜180 px
};
const SMALL_SCOPE = 300;
const scopeProfile = sc => (sc.size < SMALL_SCOPE ? SCOPE_PROFILE.small : SCOPE_PROFILE.large);
const PTS_BLOCKS = Math.max(SCOPE_PROFILE.large.blocks, SCOPE_PROFILE.small.blocks); // バッファには多い方だけ貯めておく
// ptsBuf[s]：方式 s の直近 PTS_BLOCKS ブロック分の点群（古い順）。
const ptsBuf = {}; SCH.forEach(s => ptsBuf[s] = []);
// dotSprite：方式色の丸い点を 1 回だけ小さなキャンバスに描いておき、以後は drawImage で貼るだけにする（arc を毎点描くより速い）。
const dotCache = new Map();
function dotSprite(color, dia){
  const key = color + '|' + dia;
  let c = dotCache.get(key); if (c) return c;
  const n = Math.ceil(dia) + 2;
  c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d'); g.fillStyle = color;
  g.beginPath(); g.arc(n / 2, n / 2, dia / 2, 0, 2 * Math.PI); g.fill();
  dotCache.set(key, c); return c;
}
// drawScopePts：新しいブロックが届いたら点群バッファに積み、前景を描き直す。毎ブロック呼ばれる。
function drawScopePts(s){
  const pts = latest[s], buf = ptsBuf[s];
  if (pts && buf[buf.length - 1] !== pts) { buf.push(pts); if (buf.length > PTS_BLOCKS) buf.shift(); }
  renderScopePts(s);
}
// renderScopePts：保持している直近 PTS_BLOCKS ブロックの点を、古いものほど薄く重ねて描く。
function renderScopePts(s){
  const sc = scopes[s], buf = ptsBuf[s]; if (!sc.size || !buf.length) return;
  const ctx = sc.fg.getContext('2d'), S = sc.fg.width, k = S / (2 * RANGE);
  ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0, 0, S, S);
  // 表示画面の大きさで設定を選ぶ（大画面／スマホ）。点の直径は画面幅に比例させ、下限で止める。
  const pf = scopeProfile(sc), n = Math.min(pf.blocks, buf.length), b0 = buf.length - n;
  const dia = Math.max(pf.minDot * sc.dpr, S * pf.dotFrac), spr = dotSprite(T.p[s], dia), o = spr.width / 2;
  ctx.globalCompositeOperation = 'source-over';
  for (let b = b0; b < buf.length; b++) {
    // 新しいブロックほど濃く（最新 0.85、最古 0.45 程度）。
    ctx.globalAlpha = 0.45 + 0.40 * (b - b0 + 1 + pf.blocks - n) / pf.blocks;
    const pts = buf[b];
    // pts は [I0,Q0, I1,Q1, …] の並び。各点を座標変換して打点（y は画面下向きが正なので反転）。
    for (let i = 0; i < pts.length; i += 2) {
      ctx.drawImage(spr, (pts[i] + RANGE) * k - o, (RANGE - pts[i + 1]) * k - o);
    }
  }
  ctx.globalAlpha = 1;
}
let lastText = 0;
// updateReadouts：各画面右上の BER 値・実効 SNR・メーターを、hist（移動窓）の集計から更新。
function updateReadouts(){
  for (const s of SCH) {
    const h = hist[s]; if (!h.length) continue;
    // 窓内の誤り数 e・ビット数 b・MSE 合計 m を足し込む。
    let e = 0, b = 0, m = 0; for (const x of h) { e += x.err; b += x.bits; m += x.mse; }
    const ber = e / b, snr = -10 * Math.log10(m / h.length), sc = scopes[s];
    // 誤りが 1 つも無い間は「< 1/ビット数」と下限表示にする（0 だと BER を出せないため）。
    const shown = e === 0 ? 1 / b : ber;
    sc.v.textContent = (e === 0 ? '< ' : '') + 'BER ' + sci(shown);
    // HD-FEC しきい値を超えたら赤表示。
    sc.v.classList.toggle('bad', ber > FEC);
    sc.sn.textContent = '実効 SNR ' + snr.toFixed(1) + ' dB';
    sc.fill.style.width = (meterPos(shown) * 100) + '%';
  }
}

/* ---------- trace ---------- */
// 画面下の「実効 SNR の推移」グラフ。横軸＝時間（直近 TRACE_LEN ブロック）、縦軸＝SNR[dB]。
const traceCv = $('#trace');
let traceDpr = 1;
function layoutTrace(){ const r = traceCv.parentElement.getBoundingClientRect(); traceDpr = sizeCanvas(traceCv, Math.max(50, r.width), Math.max(40, r.height)); drawTrace(); }
function drawTrace(){
  const ctx = traceCv.getContext('2d'), W = traceCv.width, H = traceCv.height, d = traceDpr;
  ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0, 0, W, H);
  const padL = 34 * d, padR = 6 * d, padT = 6 * d, padB = 6 * d;
  // y：SNR 値[dB]→縦ピクセル。lo..hi(6..20 dB) を描画高さに写像（範囲外はクランプ）。
  const lo = 6, hi = 20, y = v => padT + (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo) * (H - padT - padB);
  ctx.font = `${10.5 * d}px "IBM Plex Sans JP","Hiragino Sans",sans-serif`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  // 8/12/16/20 dB に目盛り線とラベル。
  for (const g of [8, 12, 16, 20]) {
    ctx.strokeStyle = T.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(padL, y(g)); ctx.lineTo(W - padR, y(g)); ctx.stroke();
    ctx.fillStyle = T.text2; ctx.fillText(g + ' dB', padL - 6 * d, y(g));
  }
  // x：バッファ内の i 番目→横ピクセル。n=TRACE_LEN を全幅に割り付ける。
  const n = TRACE_LEN, x = i => padL + (W - padL - padR) * i / (n - 1);
  for (const s of SCH) {
    const t = trace[s]; if (t.length < 2) continue;
    // 提案方式 D だけ太線で強調。off は、まだ満杯でないデータを右詰めで描くためのオフセット。
    ctx.strokeStyle = T.s[s]; ctx.lineWidth = (s === 'D' ? 2.6 : 1.5) * d; ctx.lineJoin = 'round';
    ctx.beginPath(); const off = n - t.length;
    for (let i = 0; i < t.length; i++) { const X = x(i + off), Y = y(t[i]); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }
    ctx.stroke();
  }
}
