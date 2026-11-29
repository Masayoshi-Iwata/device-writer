// GP2040-CE v0.7.11/v0.7.12 Config protobuf and FlashPROM footer.
// Field numbers: upstream proto/config.proto; layout: src/FlashPROM.cpp.
import { decodeQmkOrientation } from './orientation.mjs';
export const GP_SETTINGS_OFFSET = 0x1f8000;
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
export function fields(bytes, visit) {
  let offset = 0;
  const result = new Map();
  const integer = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (offset >= bytes.length) throw new Error('本体の設定データが途中で切れています。');
      const b = bytes[offset++]; value |= BigInt(b & 127) << shift;
      if (!(b & 128)) { if (value > 0xffffffffffffffffn) throw new Error('設定値が不正です。'); return value; }
    }
    throw new Error('設定値が不正です。');
  };
  while (offset < bytes.length) {
    const start = offset;
    const tag = Number(integer()), id = Math.floor(tag / 8), wire = tag % 8;
    if (!id || id > 0x1fffffff) throw new Error('本体の設定形式が不正です。');
    let value;
    if (wire === 0) value = integer();
    else {
      const length = wire === 2 ? Number(integer()) : wire === 5 ? 4 : wire === 1 ? 8 : -1;
      if (length < 0 || !Number.isSafeInteger(length) || offset + length > bytes.length) throw new Error('本体の設定形式が不正です。');
      value = bytes.slice(offset, offset + length); offset += length;
    }
    result.set(id, value);
    visit?.({ id, wire, value, raw: bytes.slice(start, offset) });
  }
  return result;
}
function child(map, id, visit) { const bytes = map.get(id); if (!(bytes instanceof Uint8Array)) throw new Error('保存されたスティック設定を確認できません。'); return fields(bytes, visit); }
function number(map, id) { const value = map.get(id); if (typeof value !== 'bigint') throw new Error('保存されたスティック設定が不足しています。'); return Number(BigInt.asIntN(32, value)); }
export function readGpConfig(flash) {
  const bytes = flash.subarray(GP_SETTINGS_OFFSET);
  if (bytes.length !== 0x8000) throw new Error('設定領域を取得できませんでした。');
  const footer = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 12, 12);
  const size = footer.getUint32(0, true);
  if (footer.getUint32(8, true) !== 0xd2f1e365 || !size || size > bytes.length - 12) throw new Error('保存設定を確認できません。向きを推測せず処理を止めました。');
  const payload = bytes.slice(bytes.length - 12 - size, bytes.length - 12);
  if (crc32(payload) !== footer.getUint32(4, true)) throw new Error('保存設定の整合性を確認できませんでした。');
  const root = fields(payload);
  let angleSeen = false;
  const analog = child(child(root, 9), 3, field => {
    if (field.id !== 100) return;
    if (angleSeen || field.wire !== 5) throw new Error('保存された角度設定を確認できません。');
    angleSeen = true;
  });
  if (number(analog, 1) !== 1 || number(analog, 8) !== 1) throw new Error('対応する左スティックの設定ではありません。');
  const x = number(analog, 2), y = number(analog, 3), invert = number(analog, 10);
  const savedAngle = analog.get(100);
  if (savedAngle !== undefined && (!(savedAngle instanceof Uint8Array) || savedAngle.length !== 4)) throw new Error('保存された角度設定を確認できません。');
  const angleOffset = savedAngle === undefined ? 0 : new DataView(savedAngle.buffer, savedAngle.byteOffset, 4).getFloat32(0, true);
  if (!Number.isFinite(angleOffset) || angleOffset < -180 || angleOffset > 180) throw new Error('保存された角度設定を確認できません。');
  if (x < 26 || x > 29 || y < 26 || y > 29 || x === y) throw new Error('アナログ配線の設定が不正です。');
  if (![28, 29].includes(x) || ![28, 29].includes(y)) return { source: 'gp2040', xPin: x, yPin: y, invert, keycode: null, angleOffset, legacyWiring: true };
  const keycode = { '28,29,3': 0x1e, '29,28,2': 0x1f, '28,29,0': 0x20, '29,28,1': 0x21 }[`${x},${y},${invert}`];
  if (!keycode) throw new Error('保存された向きは自動変換に対応していません。');
  return { ...decodeQmkOrientation(keycode), source: 'gp2040', xPin: x, yPin: y, invert, angleOffset };
}
function varint(value) {
  let v = BigInt(value); const bytes = [];
  do { const b = Number(v & 127n); v >>= 7n; bytes.push(b | (v ? 128 : 0)); } while (v);
  return bytes;
}
const scalar = (id, value) => [...varint(id * 8), ...varint(value)];
const message = (id, value) => [...varint(id * 8 + 2), ...varint(value.length), ...value];
export function gpOrientation(keycode) {
  decodeQmkOrientation(keycode);
  // Mode 2 is a quarter turn opposite SIDE: swap axes and invert Y.
  return { 30: [28, 29, 3], 31: [29, 28, 2], 32: [28, 29, 0], 33: [29, 28, 1] }[keycode];
}
export function createGpConfig(keycode, angleOffset = 0) {
  if (!Number.isFinite(angleOffset) || angleOffset < -180 || angleOffset > 180) throw new Error('Angle Offsetは-180〜180度で指定してください。');
  const [x, y, invert] = gpOrientation(keycode);
  const analog = [...scalar(1, 1), ...scalar(2, x), ...scalar(3, y), ...scalar(8, 1), ...scalar(10, invert)];
  if (angleOffset !== 0) {
    // Product AnalogOptions extension 100: protobuf float (little-endian fixed32).
    const value = new Uint8Array(4); new DataView(value.buffer).setFloat32(0, angleOffset, true);
    analog.push(...varint(100 * 8 + 5), ...value);
  }
  // Product AnalogOptions extension: new writes use the stroke-based mode.
  // Keep the legacy Inner/Outer fields unset so existing firmware defaults remain available when switched off.
  analog.push(...scalar(101, 1), ...scalar(102, 10), ...scalar(103, 90));
  // Other unset properties are initialized by the pinned Clover build's defaults.
  const payload = Uint8Array.from(message(9, message(3, analog)));
  const result = new Uint8Array(0x8000);
  result.set(payload, result.length - 12 - payload.length);
  const footer = new DataView(result.buffer, result.length - 12, 12);
  footer.setUint32(0, payload.length, true); footer.setUint32(4, crc32(payload), true); footer.setUint32(8, 0xd2f1e365, true);
  return result;
}

function replaceAnalogAngle(bytes, angleOffset) {
  const chunks = []; let seen = false;
  const value = new Uint8Array(4);
  new DataView(value.buffer).setFloat32(0, angleOffset, true);
  const replacement = [...varint(100 * 8 + 5), ...value];
  fields(bytes, field => {
    if (field.id !== 100) { chunks.push(...field.raw); return; }
    if (seen || field.wire !== 5) throw new Error('保存された角度設定を確認できません。');
    seen = true;
    if (angleOffset !== 0) chunks.push(...replacement);
  });
  if (!seen && angleOffset !== 0) chunks.push(...replacement);
  return Uint8Array.from(chunks);
}

// Preserve unknown/repeated unrelated protobuf fields verbatim while replacing
// only the singular path to the analog axes. Refuse ambiguous target fields.
function replaceFields(bytes, replacements) {
  const chunks = [], seen = new Set();
  fields(bytes, field => {
    const replace = replacements.get(field.id);
    if (!replace) { chunks.push(...field.raw); return; }
    if (seen.has(field.id)) throw new Error('向きの設定が重複しています。変更を中止しました。');
    seen.add(field.id);
    chunks.push(...replace(field));
  });
  if (seen.size !== replacements.size) throw new Error('向きの設定が不足しています。');
  return Uint8Array.from(chunks);
}
export function updateGpOrientation(flash, keycode, angleOffset = null) {
  const current = readGpConfig(flash);
  if (current.legacyWiring && keycode !== null) throw new Error('旧配線の本体は、現在の向きを保持して更新してください。');
  if (angleOffset !== null && (!Number.isInteger(angleOffset) || angleOffset < 0 || angleOffset > 75 || angleOffset % 15 !== 0)) throw new Error('角度は0〜75度を15度刻みで選んでください。');
  const axes = current.legacyWiring ? null : gpOrientation(keycode);
  const raw = flash.slice(GP_SETTINGS_OFFSET);
  if (current.keycode === keycode && (angleOffset === null || current.angleOffset === angleOffset)) return raw;
  const footer = new DataView(raw.buffer, raw.byteOffset + raw.length - 12, 12);
  const size = footer.getUint32(0, true), end = raw.length - 12;
  const nested = (id, transform) => field => {
    if (field.wire !== 2) throw new Error('向きの設定形式が不正です。');
    return message(id, transform(field.value));
  };
  const payload = replaceFields(raw.slice(end - size, end), new Map([[9, nested(9, addons =>
    replaceFields(addons, new Map([[3, nested(3, analog => {
      const oriented = axes && current.keycode !== keycode ? replaceFields(analog,
        new Map([2, 3, 10].map((id, i) => [id, field => {
          if (field.wire !== 0) throw new Error('向きの設定形式が不正です。');
          return scalar(id, axes[i]);
        }]))) : analog;
      return angleOffset === null ? oriented : replaceAnalogAngle(oriented, angleOffset);
    })]]))
  )]]));
  if (payload.length > end) throw new Error('設定領域に収まりません。');
  raw.fill(0, end - Math.max(size, payload.length), end);
  raw.set(payload, end - payload.length);
  footer.setUint32(0, payload.length, true); footer.setUint32(4, crc32(payload), true);
  return raw;
}
