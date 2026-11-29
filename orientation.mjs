import { getViaReport } from './transfer.mjs';

const modes = Object.freeze({
  0x1e: { mode: 1, variant: 'default', degrees: 0 },
  0x1f: { mode: 2, variant: null, degrees: 90 },
  0x20: { mode: 3, variant: 'up', degrees: 180 },
  0x21: { mode: 4, variant: 'side', degrees: 270 },
});

export function decodeQmkOrientation(keycode) {
  if (!Number.isInteger(keycode) || !Object.hasOwn(modes, keycode)) {
    throw new Error('保存された向きに未対応です。設定は変更していません。');
  }
  return Object.freeze({ source: 'qmk', keycode, ...modes[keycode] });
}

// MODE_ANGLE2=2はSIDEの反対向き（軸を交換しYを反転）。実機比較は別途必要。
export function planOrientation(snapshot, target) {
  if (!snapshot || snapshot.source !== 'qmk') throw new Error('本体の向きを読み取ってください。');
  const value = decodeQmkOrientation(snapshot.keycode);
  if (target === 'keyboard') return { firmware: 'qmk', modeAngle2Keycode: value.keycode };
  if (target !== 'xinput') throw new Error('出力が不正です。');
  const gp = {
    default: { xPin: 28, yPin: 29, invert: 'xy' },
    up: { xPin: 28, yPin: 29, invert: 'none' },
    side: { xPin: 29, yPin: 28, invert: 'x' },
    null: { xPin: 29, yPin: 28, invert: 'y' },
  }[value.variant];
  if (!gp) throw new Error('この向きのコントローラー出力への変換に対応していません。');
  return { firmware: 'gp2040', ...gp };
}

const reading = new WeakSet();
export const DEFAULT_KEYMAP = Object.freeze([0x52, 0x50, 0x51, 0x4f, 0x27, 0x26, 0x25, 0x24, 0x1e, 0x1e, 0x20, 0x1f, ...Array(36).fill(0)]);
export function matchesKeymap(current, expected, allowBootKeys = false) {
  validateKeymap(current); validateKeymap(expected);
  return current.every((code, index) => code === expected[index] || (allowBootKeys && [4, 16, 28, 40].includes(index) && code === 0x7c00));
}
function exchange(device, reportId, inputId, prefix, { timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const done = (error, bytes) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      device.removeEventListener('inputreport', receive);
      signal?.removeEventListener('abort', aborted);
      error ? reject(error) : resolve(bytes);
    };
    const aborted = () => done(new DOMException('読み取りを中止しました。', 'AbortError'));
    const receive = event => {
      if (event.device && event.device !== device || event.reportId !== inputId) return;
      const data = event.data;
      if (!(data instanceof DataView) || data.byteLength !== 32) return;
      const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
      if (bytes[0] === 0xff) { done(new Error('本体が読み取り命令に対応していません。')); return; }
      if (bytes[0] !== prefix[0]) return;
      if ([0x04, 0x05].includes(prefix[0]) && prefix.some((v, i) => bytes[i] !== v)) return;
      done(null, bytes);
    };
    const timer = setTimeout(() => done(new Error('設定を読み取れませんでした。ボタン設定を変更するアプリやページを閉じて、もう一度接続してください。')), timeoutMs);
    device.addEventListener('inputreport', receive);
    signal?.addEventListener('abort', aborted, { once: true });
    if (signal?.aborted) { aborted(); return; }
    const request = new Uint8Array(32);
    request.set(prefix);
    Promise.resolve().then(() => { if (!finished) return device.sendReport(reportId, request); }).catch(error => done(error));
  });
}

// VIA edits only the dynamic keymap; ordinary keyboard reports cannot invoke this.
export async function withVia(device, work, { timeoutMs = 2500, signal } = {}) {
  if (reading.has(device)) throw new Error('本体と通信中です。');
  const output = getViaReport(device);
  const collection = device.collections.find(c => c.usagePage === 0xff60 && c.usage === 0x61);
  const input = collection.inputReports?.find(r => (r.items ?? []).reduce((n, i) => n + i.reportSize * i.reportCount, 0) === 256);
  if (!input) throw new Error('設定の受信口を確認できません。');
  reading.add(device);
  const own = !device.opened;
  try {
    if (own) await device.open();
    const send = prefix => exchange(device, output, input.reportId, prefix, { timeoutMs, signal });
    const version = await send([1]);
    if ((version[1] << 8 | version[2]) !== 12) throw new Error('この本体の設定形式には未対応です。');
    return await work(send);
  } finally {
    reading.delete(device);
    if (own && device.opened) { try { await device.close(); } catch { /* detached */ } }
  }
}
export async function readKeymap(device) {
  return withVia(device, async send => {
    const count = await send([0x11]);
    if (count[1] !== 4) throw new Error('この本体のキー配置には未対応です。');
    const keys = [];
    for (let layer = 0; layer < 4; layer++) for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) {
      const response = await send([4, layer, row, col]);
      keys.push(response[4] << 8 | response[5]);
    }
    decodeQmkOrientation(keys[9]);
    return keys;
  });
}
export function validateKeymap(keys) {
  if (!Array.isArray(keys) || keys.length !== 48 || keys.some(v => !Number.isInteger(v) || v < 0 || v > 65535)) throw new Error('保存されたキー設定が不正です。');
  decodeQmkOrientation(keys[9]);
  return keys;
}
export function qmkAngleOffset(keys, corrected = false) {
  validateKeymap(keys);
  // The old build maps KC_6 to 67.5 and KC_7 to 75 degrees. The new build
  // maps KC_6 to 75 and leaves the retired KC_7 at the switch default (zero).
  return (corrected ? [0, 15, 30, 45, 60, 75, 0] : [0, 15, 30, 45, 60, 68, 75])[keys[8] - 0x1e] ?? 0;
}
export function gpAngleToQmk(keycode, angleOffset) {
  const base = decodeQmkOrientation(keycode);
  if (!Number.isFinite(angleOffset) || angleOffset < -180 || angleOffset > 180) throw new Error('保存された角度設定を確認できません。');
  // MODE_ANGLE2 supplies quarter turns; MODE_ANGLE1 supplies 0..75 degrees.
  // Together they cover the circle in 15-degree steps without changing the
  // physical direction that produces the up output.
  const steps = Math.round(angleOffset / 15);
  const absolute = (((base.mode - 1) * 6 + steps) % 24 + 24) % 24;
  return {
    mode1Keycode: 0x1e + absolute % 6,
    mode2Keycode: 0x1e + Math.floor(absolute / 6),
    degrees: steps * 15,
  };
}
export function recoverOriginalKeys(current, saved) {
  validateKeymap(current);
  const temporary = new Set([4, 16, 28, 40]);
  if (!current.some((key, index) => temporary.has(index) && key === 0x7c00)) return current;
  validateKeymap(saved);
  if (current.some((key, index) => key !== saved[index] && !(temporary.has(index) && key === 0x7c00))) throw new Error('保存されたボタン設定と一致しません。対象の本体を確認してください。');
  return saved;
}
export async function writeKeys(device, entries) {
  return withVia(device, async send => {
    for (const [index, code] of entries) {
      if (!Number.isInteger(index) || index < 0 || index >= 48 || !Number.isInteger(code) || code < 0 || code > 65535) throw new Error('キー設定が不正です。');
      const layer = Math.floor(index / 12), row = Math.floor(index % 12 / 4), col = index % 4;
      await send([5, layer, row, col, code >> 8, code & 255]);
      const check = await send([4, layer, row, col]);
      if ((check[4] << 8 | check[5]) !== code) throw new Error('キー設定を保存できませんでした。');
    }
  });
}
export async function restoreKeymap(device, keys) {
  validateKeymap(keys);
  return writeKeys(device, keys.map((code, index) => [index, code]));
}
export async function armKeyboardBoot(device, keys) {
  validateKeymap(keys);
  try { await writeKeys(device, [4, 16, 28, 40].map(index => [index, 0x7c00])); }
  catch (error) {
    try { await writeKeys(device, [4, 16, 28, 40].map(index => [index, keys[index]])); }
    catch { throw new Error('接続が切れました。保存済みのキー設定で「ボタンを元に戻す」を実行してください。'); }
    throw error;
  }
}

export async function readQmkOrientation(device, { timeoutMs = 2500, signal } = {}) {
  if (reading.has(device)) throw new Error('設定を読み取り中です。');
  const reportId = getViaReport(device);
  const collection = device.collections.find(c => c.usagePage === 0xff60 && c.usage === 0x61);
  const input = collection.inputReports?.find(r => (r.items ?? []).reduce((sum, item) => sum + item.reportSize * item.reportCount, 0) === 256);
  if (!input) throw new Error('設定の受信口を確認できません。');
  reading.add(device);
  const ownConnection = !device.opened;
  try {
    if (signal?.aborted) throw new DOMException('読み取りを中止しました。', 'AbortError');
    if (ownConnection) await device.open();
    const options = { timeoutMs, signal };
    const version = await exchange(device, reportId, input.reportId, [0x01], options);
    if ((version[1] << 8 | version[2]) !== 0x000c) throw new Error('この本体の設定形式には未対応です。');
    const response = await exchange(device, reportId, input.reportId, [0x04, 0, 2, 1], options);
    return decodeQmkOrientation(response[4] << 8 | response[5]);
  } finally {
    reading.delete(device);
    if (ownConnection && device.opened) { try { await device.close(); } catch { /* 抜線済み */ } }
  }
}
