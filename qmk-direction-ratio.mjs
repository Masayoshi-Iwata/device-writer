// MODE_ANGLE3 (base layer, row 2, column 2) in the shipped joy_runtime.c.
// The four boundaries are the approximate angles around the up output.
import { decodeQmkOrientation } from './orientation.mjs';

export const QMK_DIRECTION_RATIOS = Object.freeze([
  { keycode: 0x1e, label: '下側を広く', bounds: [18, 54, 90, 150] },
  { keycode: 0x1f, label: '下側をやや広く', bounds: [20.25, 60.75, 101.25, 153.75] },
  { keycode: 0x20, label: '8方向均等', bounds: [22.5, 67.5, 112.5, 157.5] },
  { keycode: 0x21, label: '上側をやや広く', bounds: [26.25, 78.75, 119.25, 159.75] },
  { keycode: 0x22, label: '上側を広く', bounds: [30, 90, 126, 162] },
]);

export function qmkDirectionRatio(keycode) {
  return QMK_DIRECTION_RATIOS.find(option => option.keycode === keycode) ?? null;
}

export function qmkDirectionRatioKeycode(level) {
  if (!Number.isInteger(level) || level < 1 || level > 5) throw new Error('方向の出力割合は1～5から選んでください。');
  return QMK_DIRECTION_RATIOS[level - 1].keycode;
}

// MODE_RANGE (base layer, row 2, column 3) uses a radius threshold after scaling to 1000.
export const QMK_INPUT_THRESHOLDS = Object.freeze([
  { keycode: 0x1e, label: '中心に近い', radius: 200 },
  { keycode: 0x1f, label: 'やや中心寄り（初期値）', radius: 300 },
  { keycode: 0x20, label: '中間', radius: 400 },
  { keycode: 0x21, label: 'やや外側寄り', radius: 500 },
  { keycode: 0x22, label: '中心から遠い', radius: 600 },
]);

export function qmkInputThreshold(keycode) {
  return QMK_INPUT_THRESHOLDS.find(mode => mode.keycode === keycode) ?? null;
}

export function qmkInputThresholdKeycode(level) {
  if (!Number.isInteger(level) || level < 1 || level > 5) throw new Error('反応する位置は1～5から選んでください。');
  return QMK_INPUT_THRESHOLDS[level - 1].keycode;
}

export function qmkDirectionRatioDisplay(keycode, orientationKeycode, angle, thresholdKeycode = 0x1f) {
  if (!Number.isFinite(angle)) throw new Error('傾きの値を確認できません。');
  const mode = qmkDirectionRatio(keycode) ?? QMK_DIRECTION_RATIOS[2];
  // Unknown MODE_RANGE values use the firmware's default branch: radius 300.
  const threshold = qmkInputThreshold(thresholdKeycode) ?? QMK_INPUT_THRESHOLDS[1];
  const innerRadius = 88 * threshold.radius / 1000;
  // MODE_ANGLE2=1: pushing right gives up. Positive MODE_ANGLE1 turns it counterclockwise.
  const rotation = 90 - decodeQmkOrientation(orientationKeycode).degrees - angle;
  const [a, b, c, d] = mode.bounds;
  const spans = [[-a, a], [a, b], [b, c], [c, d], [d, 360 - d], [360 - d, 360 - c], [360 - c, 360 - b], [360 - b, 360 - a]]
    .map(([from, to]) => [from + rotation, to + rotation]);
  const colors = ['#fdba74', '#fca5a5', '#a3d977', '#93c5d9', '#f6c8d3', '#a8dfc5', '#fff39a', '#cdb5df'];
  const names = ['上', '上＋右', '右', '下＋右', '下', '下＋左', '左', '上＋左'];
  const labelRadius = Math.max(62, (innerRadius + 88) / 2);
  const point = (degree, radius) => {
    const rad = degree * Math.PI / 180;
    return `${(110 + radius * Math.sin(rad)).toFixed(2)} ${(110 - radius * Math.cos(rad)).toFixed(2)}`;
  };
  const svg = `<svg viewBox="0 0 220 220" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">${spans.map(([from, to], index) => {
    const path = `M ${point(from, 88)} A 88 88 0 0 1 ${point(to, 88)} L ${point(to, innerRadius)} A ${innerRadius} ${innerRadius} 0 0 0 ${point(from, innerRadius)} Z`;
    return `<path d="${path}" fill="${colors[index]}" stroke="white" stroke-width="2"/><text x="${(110 + labelRadius * Math.sin((from + to) / 2 * Math.PI / 180)).toFixed(2)}" y="${(110 - labelRadius * Math.cos((from + to) / 2 * Math.PI / 180)).toFixed(2)}" text-anchor="middle" dominant-baseline="central" fill="#213526" font-size="${index % 2 ? 13 : 17}">${names[index]}</text>`;
  }).join('')}<circle cx="110" cy="110" r="${innerRadius}" fill="#eef1eb" stroke="#d6ded2" stroke-width="1.5"/></svg>`;
  return { svg, ariaLabel: `選択中の向きと傾きを反映した方向の出力割合。斜めの位置では上下左右のキーを2つ同時に出力します。${mode.label}。反応する位置は${threshold.label}。中央の灰色部分ではキーを出力しません。` };
}
