import { crc32, fields, GP_SETTINGS_OFFSET, readGpConfig, updateGpOrientation } from './gp-config.mjs';
import { decodeQmkOrientation, validateKeymap } from './orientation.mjs';
import { decodeEeprom, encodeEeprom } from './qmk-settings.mjs';
import { isSelectableKeycode } from './key-capture.mjs';
import { qmkDirectionRatio, qmkInputThreshold } from './qmk-direction-ratio.mjs';

const GP_LENGTH = 0x8000;
const QMK_OFFSET = 0x1fe000;
const QMK_LENGTH = 0x2000;
export const GP_BUTTON_PINS = Object.freeze([27, 26, 25, 24]);
export const GP_BUTTON_ACTIONS = Object.freeze([
  ['A', 5], ['B', 6], ['X', 7], ['Y', 8],
  ['LB', 9], ['RB', 10], ['LT', 11], ['RT', 12],
  ['Back', 13], ['Start', 14], ['Xboxボタン', 15],
  ['L3', 17], ['R3', 18],
]);
const actionSet = new Set(GP_BUTTON_ACTIONS.map(([, action]) => action));

function varint(value) {
  let n = BigInt(value), out = [];
  do { const byte = Number(n & 127n); n >>= 7n; out.push(byte | (n ? 128 : 0)); } while (n);
  return out;
}
function message(id, payload) { return [...varint(id * 8 + 2), ...varint(payload.length), ...payload]; }
function singular(bytes, id, wire, name = 'ボタン設定') {
  let found;
  fields(bytes, field => {
    if (field.id !== id) return;
    if (found || field.wire !== wire) throw new Error(`${name}の形式を確認できません。`);
    found = field;
  });
  if (!found) throw new Error(`${name}を読み取れませんでした。`);
  return found.value;
}
function gpPayload(flash) {
  readGpConfig(flash);
  const raw = flash.subarray(GP_SETTINGS_OFFSET);
  const end = raw.length - 12;
  const size = new DataView(raw.buffer, raw.byteOffset + end, 12).getUint32(0, true);
  return { raw, end, size, payload: raw.slice(end - size, end) };
}
export function readGpDeadzone(flash) {
  const { payload } = gpPayload(flash);
  const addons = singular(payload, 9, 2, 'スティック設定');
  const analog = singular(addons, 3, 2, 'スティック設定');
  const values = new Map();
  fields(analog, field => {
    if (field.id < 101 || field.id > 103) return;
    if (values.has(field.id) || field.wire !== 0 || field.value > 100n) throw new Error('反応位置の設定を確認できません。');
    values.set(field.id, Number(field.value));
  });
  const enabled = values.get(101) ?? 0;
  const inner = values.get(102) ?? 10;
  const outer = values.get(103) ?? 90;
  if (enabled > 1 || inner >= outer) throw new Error('反応位置の設定を確認できません。');
  return { enabled: enabled === 1, inner, outer };
}
function updateGpDeadzone(flash, next) {
  if (typeof next?.enabled !== 'boolean' || !Number.isInteger(next.inner) || !Number.isInteger(next.outer) ||
      next.inner < 0 || next.outer > 100 || next.inner >= next.outer) throw new Error('反応位置は0〜100の整数で、開始位置を終了位置より小さくしてください。');
  const current = readGpDeadzone(flash);
  const { raw, end, size, payload } = gpPayload(flash);
  if (current.enabled === next.enabled && current.inner === next.inner && current.outer === next.outer) return raw.slice();
  const replacements = new Map([[101, next.enabled ? 1 : 0], [102, next.inner], [103, next.outer]]);
  const replaceNested = (bytes, id, transform) => {
    const chunks = []; let seen = false;
    fields(bytes, field => {
      if (field.id !== id) { chunks.push(...field.raw); return; }
      if (seen || field.wire !== 2) throw new Error('スティック設定の形式を確認できません。');
      seen = true; chunks.push(...message(id, transform(field.value)));
    });
    if (!seen) throw new Error('スティック設定を読み取れませんでした。');
    return chunks;
  };
  const changed = replaceNested(payload, 9, addons => replaceNested(addons, 3, analog => {
    const chunks = [], seen = new Set();
    fields(analog, field => {
      if (!replacements.has(field.id)) { chunks.push(...field.raw); return; }
      if (seen.has(field.id) || field.wire !== 0) throw new Error('反応位置の設定を確認できません。');
      seen.add(field.id);
      chunks.push(...varint(field.id * 8), ...varint(replacements.get(field.id)));
    });
    for (const [id, value] of replacements) if (!seen.has(id)) chunks.push(...varint(id * 8), ...varint(value));
    return chunks;
  }));
  if (changed.length > end) throw new Error('反応位置の設定を保存できません。');
  const result = raw.slice();
  result.fill(0, end - Math.max(size, changed.length), end);
  result.set(changed, end - changed.length);
  const footer = new DataView(result.buffer, end, 12);
  footer.setUint32(0, changed.length, true); footer.setUint32(4, crc32(changed), true);
  const check = flash.slice(); check.set(result, GP_SETTINGS_OFFSET);
  const actual = readGpDeadzone(check);
  if (actual.enabled !== next.enabled || actual.inner !== next.inner || actual.outer !== next.outer) throw new Error('反応位置の設定を照合できません。');
  return result;
}
function gpPins(payload) {
  const mapping = singular(payload, 13, 2);
  const pins = [];
  fields(mapping, field => {
    if (field.id !== 1) return;
    if (field.wire !== 2) throw new Error('ボタン設定の形式を確認できません。');
    pins.push(field.value);
  });
  if (pins.length !== 30) throw new Error('ボタン設定のピン数を確認できません。');
  return pins;
}
export function readGpButtons(flash) {
  const { payload } = gpPayload(flash);
  let gamepad;
  fields(payload, field => {
    if (field.id !== 2) return;
    if (gamepad || field.wire !== 2) throw new Error('ボタン設定の形式を確認できません。');
    gamepad = field.value;
  });
  if (gamepad) {
    let profile;
    fields(gamepad, field => {
      if (field.id !== 9) return;
      if (profile !== undefined || field.wire !== 0) throw new Error('ボタン設定の形式を確認できません。');
      profile = Number(field.value);
    });
    if (profile !== undefined && profile !== 1) throw new Error('切替式のボタン設定はこの画面で変更できません。');
  }
  const pins = gpPins(payload);
  return GP_BUTTON_PINS.map(pin => {
    const action = singular(pins[pin], 1, 0);
    const number = Number(BigInt.asIntN(32, action));
    if (!Number.isInteger(number)) throw new Error('ボタン設定を読み取れませんでした。');
    return number;
  });
}
function replaceGpAction(pinInfo, action) {
  const chunks = []; let found = false;
  fields(pinInfo, field => {
    if (field.id === 1) {
      if (found || field.wire !== 0) throw new Error('ボタン設定の形式を確認できません。');
      found = true; chunks.push(...varint(8), ...varint(action));
    } else chunks.push(...field.raw);
  });
  if (!found) throw new Error('ボタン設定を読み取れませんでした。');
  return chunks;
}
export function updateGpSettings(flash, { keycode, angle = null, buttons = null, deadzone = null }) {
  const current = readGpConfig(flash);
  const config = updateGpOrientation(flash, current.legacyWiring ? null : keycode, angle);
  const finish = result => {
    if (deadzone === null) return result;
    const oriented = flash.slice(); oriented.set(result, GP_SETTINGS_OFFSET);
    return updateGpDeadzone(oriented, deadzone);
  };
  if (buttons === null) return finish(config);
  if (current.legacyWiring) throw new Error('旧配線のボタン割当はこの画面で変更できません。');
  if (!Array.isArray(buttons) || buttons.length !== 4 || buttons.some(action => !Number.isInteger(action))) throw new Error('ボタンの割当が不正です。');
  const oriented = flash.slice(); oriented.set(config, GP_SETTINGS_OFFSET);
  const existing = readGpButtons(oriented);
  if (buttons.some((action, index) => action !== existing[index] && !actionSet.has(action))) throw new Error('ボタンの割当が不正です。');
  if (buttons.every((action, index) => action === existing[index])) return finish(config);
  const { raw, end, size, payload } = gpPayload(oriented);
  const chunks = []; let mappingSeen = false;
  fields(payload, field => {
    if (field.id !== 13) { chunks.push(...field.raw); return; }
    if (mappingSeen || field.wire !== 2) throw new Error('ボタン設定の形式を確認できません。');
    mappingSeen = true;
    let index = 0;
    const mapping = [];
    fields(field.value, item => {
      if (item.id !== 1) { mapping.push(...item.raw); return; }
      if (item.wire !== 2 || index >= 30) throw new Error('ボタン設定のピン数を確認できません。');
      const selected = GP_BUTTON_PINS.indexOf(index);
      mapping.push(...(selected < 0 || buttons[selected] === existing[selected]
        ? item.raw : message(1, replaceGpAction(item.value, buttons[selected]))));
      index++;
    });
    if (index !== 30) throw new Error('ボタン設定のピン数を確認できません。');
    chunks.push(...message(13, mapping));
  });
  if (!mappingSeen || chunks.length > end) throw new Error('ボタン設定を保存できません。');
  const result = raw.slice();
  result.fill(0, end - Math.max(size, chunks.length), end);
  result.set(chunks, end - chunks.length);
  const footer = new DataView(result.buffer, end, 12);
  footer.setUint32(0, chunks.length, true); footer.setUint32(4, crc32(chunks), true);
  const check = oriented.slice(); check.set(result, GP_SETTINGS_OFFSET);
  readGpConfig(check);
  if (!readGpButtons(check).every((action, index) => action === buttons[index])) throw new Error('ボタン設定の照合に失敗しました。');
  return finish(result);
}

export function qmkAngleKeycode(degrees, info) {
  if (!Number.isInteger(degrees) || degrees < 0 || degrees > 75 || degrees % 15) throw new Error('角度は0〜75度を15度刻みで選んでください。');
  return degrees === 75 && !info.angle1Step15 ? 0x24 : 0x1e + degrees / 15;
}
export function updateQmkUserSettings(flash, info, originalKeys, editedKeys) {
  if (info?.type !== 'qmk' || !info.verified) throw new Error('このキーボード出力の設定形式は確認できません。');
  validateKeymap(originalKeys); validateKeymap(editedKeys);
  decodeQmkOrientation(editedKeys[9]);
  if (editedKeys.some((code, index) => index < 8 && code !== originalKeys[index] && !isSelectableKeycode(code))) throw new Error('キーの割当が不正です。');
  if (editedKeys[8] !== originalKeys[8] && ![0, 15, 30, 45, 60, 75].some(angle => qmkAngleKeycode(angle, info) === editedKeys[8])) throw new Error('角度の割当が不正です。');
  if (editedKeys[10] !== originalKeys[10] && !qmkDirectionRatio(editedKeys[10])) throw new Error('方向の出力割合が不正です。');
  if (editedKeys[11] !== originalKeys[11] && !qmkInputThreshold(editedKeys[11])) throw new Error('反応する位置が不正です。');
  if (originalKeys.some((code, index) => index > 11 && code !== editedKeys[index])) throw new Error('通常時以外のキー設定は変更できません。');
  const cache = decodeEeprom(flash.subarray(QMK_OFFSET, QMK_OFFSET + QMK_LENGTH));
  const expectedMagic = info.angle1Step15 ? [0x26, 0x09, 0x23] : [0x26, 0x09, 0x18];
  if (cache[0] !== 0xe3 || cache[1] !== 0xfe || expectedMagic.some((byte, index) => cache[37 + index] !== byte)) throw new Error('キーボード設定の版を確認できません。');
  for (let index = 0; index < 48; index++) {
    if ((cache[41 + index * 2] << 8 | cache[42 + index * 2]) !== originalKeys[index]) throw new Error('読み取ったキー設定と本体の内容が一致しません。');
  }
  editedKeys.forEach((code, index) => {
    if (index > 11 || code === originalKeys[index]) return;
    cache[41 + index * 2] = code >> 8;
    cache[42 + index * 2] = code & 255;
  });
  return encodeEeprom(cache);
}
