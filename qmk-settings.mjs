// QMK 7098252252ad17e14118d06da14d7fe62d807f83, verified Clover build only.
// Independent format implementation; see docs/update-design.md for source references.
import { validateKeymap, decodeQmkOrientation, DEFAULT_KEYMAP } from './orientation.mjs';
import { qmkDirectionRatio, qmkInputThreshold } from './qmk-direction-ratio.mjs';
const OFFSET = 0x1fe000, LOGICAL = 4096, KEYMAP = 41;
// Bound to the shipped UF2, not to the browser's date or the QMK version string.
// Source and disassembly evidence: docs/qmk-settings.md.
const IMAGE_SHA = '5e692c26ea55599ac573031b30477db0f5e0b2745547d10d25edf7e53958dcae';
const CODE_SHA = '1ef541a5f56eab64858113ceda7070f89a230212fc5ad4b0554839ad0e6ee6f0';
const VIA_MAGIC = [0x26, 0x09, 0x23];
export function assertQmkSettingsImage(image) {
  if (image?.type !== 'qmk' || image.sha256 !== IMAGE_SHA || image.codeSha256 !== CODE_SHA) throw new Error('このキーボード版の設定形式は未確認です。書き込みを中止しました。');
}
export function createQmkSettings(image, { keycode, keys = null, preserved = null, migrateLegacyAngle7 = false, angle1Keycode = null, directionRatioKeycode = null, inputThresholdKeycode = null }) {
  assertQmkSettingsImage(image);
  decodeQmkOrientation(keycode);
  const finalKeys = [...(keys ?? DEFAULT_KEYMAP)]; validateKeymap(finalKeys); finalKeys[9] = keycode;
  if (migrateLegacyAngle7 && finalKeys[8] === 0x24) finalKeys[8] = 0x23;
  if (angle1Keycode !== null) {
    if (!Number.isInteger(angle1Keycode) || angle1Keycode < 0x1e || angle1Keycode > 0x23) throw new Error('キーボード出力の角度設定が不正です。');
    finalKeys[8] = angle1Keycode;
  }
  if (directionRatioKeycode !== null) {
    if (!qmkDirectionRatio(directionRatioKeycode)) throw new Error('キーボード出力の方向割合が不正です。');
    finalKeys[10] = directionRatioKeycode;
  }
  if (inputThresholdKeycode !== null) {
    if (!qmkInputThreshold(inputThresholdKeycode)) throw new Error('キーボード出力の反応する位置が不正です。');
    finalKeys[11] = inputThresholdKeycode;
  }
  let cache;
  if (preserved) {
    cache = decodeEeprom(preserved);
    if (cache[0] !== 0xe3 || cache[1] !== 0xfe || VIA_MAGIC.some((value, index) => cache[37 + index] !== value)) throw new Error('保存されたキーボード設定の有効性を確認できませんでした。');
  } else {
    // eeconfig_init_quantum in the pinned binary: magic, debug, default layer,
    // keymap flags (oneshot + autocorrect enabled), layout 0, empty macro storage.
    cache = new Uint8Array(LOGICAL);
    cache.set([0xe3, 0xfe, 0, 1, 0, 0x14]);
    cache.set(VIA_MAGIC, 37);
  }
  finalKeys.forEach((code, i) => { cache[KEYMAP + i * 2] = code >> 8; cache[KEYMAP + i * 2 + 1] = code & 255; });
  return { raw: encodeEeprom(cache), keys: finalKeys };
}
export function fnv64(bytes) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash;
}
export function decodeEeprom(raw) {
  if (raw.length !== 8192) throw new Error('キーボードの保存領域のサイズが不正です。');
  const bytes = raw.map(b => b ^ 255), cache = bytes.slice(0, LOGICAL);
  const checksum = new DataView(bytes.buffer).getBigUint64(LOGICAL, true);
  if (checksum !== fnv64(cache) && !(checksum === 0n && cache.every(b => b === 0))) throw new Error('キーボードの保存設定を検証できませんでした。');
  for (let offset = LOGICAL + 8; offset < bytes.length;) {
    const first = bytes[offset], second = bytes[offset + 1];
    if (first === 0 && second === 0) {
      if (bytes.subarray(offset).some(b => b !== 0)) throw new Error('キーボードの保存ログが不正です。');
      break;
    }
    const type = first >> 6;
    if (type === 0) {
      const count = first >> 3 & 7, address = (first & 7) * 65536 + second * 256 + bytes[offset + 2];
      const length = Math.ceil((3 + count) / 2) * 2;
      if (count < 1 || count > 5 || address + count > LOGICAL || offset + length > bytes.length) throw new Error('キーボードの保存ログが不正です。');
      cache.set(bytes.subarray(offset + 3, offset + 3 + count), address); offset += length;
    } else if (type === 1) { cache[first & 63] = second; offset += 2; }
    else if (type === 2) {
      const address = (first & 31) * 512 + second * 2;
      if (address + 1 >= LOGICAL) throw new Error('キーボードの保存ログが不正です。');
      cache[address] = first >> 5 & 1; cache[address + 1] = 0; offset += 2;
    } else throw new Error('キーボードの保存ログが不正です。');
  }
  return cache;
}
export function encodeEeprom(cache) {
  if (cache.length !== LOGICAL) throw new Error('キーボードの設定サイズが不正です。');
  const raw = new Uint8Array(8192).fill(255);
  raw.set(cache.map(b => b ^ 255));
  const checksum = new Uint8Array(8); new DataView(checksum.buffer).setBigUint64(0, fnv64(cache), true);
  raw.set(checksum.map(b => b ^ 255), LOGICAL); return raw;
}
export function originalQmkFlash(flash, originalKeys = null) {
  const cache = decodeEeprom(flash.subarray(OFFSET));
  const keys = Array.from({ length: 48 }, (_, i) => cache[KEYMAP + i * 2] * 256 + cache[KEYMAP + i * 2 + 1]);
  validateKeymap(keys);
  if (originalKeys) {
    validateKeymap(originalKeys);
    const temporary = new Set([4, 16, 28, 40]);
    if (keys.some((key, index) => key !== originalKeys[index] && !(temporary.has(index) && key === 0x7c00))) throw new Error('読み出した本体が先ほどの本体と一致しません。');
    originalKeys.forEach((code, i) => { cache[KEYMAP + i * 2] = code >> 8; cache[KEYMAP + i * 2 + 1] = code & 255; });
  }
  const result = flash.slice(); result.set(encodeEeprom(cache), OFFSET);
  return { flash: result, keys: originalKeys ?? keys };
}
