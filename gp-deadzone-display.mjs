import { decodeQmkOrientation } from './orientation.mjs';

// The radius is the learned travel from center to the wall, expressed as 0–100%.
export function gpDeadzoneDisplay(inner, outer, orientationKeycode, angle) {
  if (!Number.isInteger(inner) || !Number.isInteger(outer) || inner < 0 || outer > 100 || inner >= outer) {
    throw new Error('反応位置は0〜100の整数で、開始位置を終了位置より小さくしてください。');
  }
  if (!Number.isFinite(angle)) throw new Error('傾きの値を確認できません。');
  // Match the keyboard diagram: default/0° points right; positive angles turn the input direction counterclockwise.
  const direction = 90 - decodeQmkOrientation(orientationKeycode).degrees - angle;
  const point = radius => {
    const radians = direction * Math.PI / 180;
    return [(110 + radius * Math.sin(radians)).toFixed(2), (110 - radius * Math.cos(radians)).toFixed(2)];
  };
  const [x1, y1] = point(0), [x2, y2] = point(80);
  const boundary = percent => `<circle cx="110" cy="110" r="${(88 * percent / 100).toFixed(2)}" fill="none" stroke="#111" stroke-width="1" stroke-dasharray="3 3"/>`;
  const svg = `<svg viewBox="0 0 220 220" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="gp-response-gradient" gradientUnits="userSpaceOnUse" cx="110" cy="110" r="88"><stop offset="0%" stop-color="#fff"/><stop offset="${inner}%" stop-color="#fff"/><stop offset="${outer}%" stop-color="#ef5350"/><stop offset="100%" stop-color="#ef5350"/></radialGradient><marker id="gp-forward-arrow" markerUnits="userSpaceOnUse" markerWidth="22" markerHeight="22" refX="20" refY="11" orient="auto"><path d="M1 1 L20 11 L1 21 Z" fill="#213526" stroke="#fff" stroke-width="1.5"/></marker></defs><circle cx="110" cy="110" r="88" fill="url(#gp-response-gradient)" stroke="#d6ded2" stroke-width="1.5"/>${inner > 0 ? boundary(inner) : ''}${boundary(outer)}<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#fff" stroke-width="9" stroke-linecap="round"/><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#213526" stroke-width="5" stroke-linecap="round" marker-end="url(#gp-forward-arrow)"/></svg>`;
  return { svg, ariaLabel: `スティックの反応。中心から${inner}%までは白色で出力なし、${outer}%から外側は赤色で最大出力、その間はグラデーション。矢印は前進方向。` };
}
