import { inspectUf2, sha256 } from './transfer.mjs';
import { FLASH_BASE, FLASH_SIZE, changedSectors } from './picoboot.mjs';
import { validateKeymap } from './orientation.mjs';

// Only a verified all-FF read is classified as blank by identifyFlash.
export function requiresBackup(info) { return info?.type !== 'blank'; }

export async function identifyFlash(flash, manifest) {
  if (!(flash instanceof Uint8Array) || flash.length !== FLASH_SIZE) throw new Error('本体の全データを取得できませんでした。');
  if (flash.every(b => b === 255)) return { type: 'blank', version: '未書き込み' };
  for (const image of manifest.images) {
    if (!Number.isInteger(image.codeBytes) || image.codeBytes < 256 || image.codeBytes >= 0x1f0000) throw new Error('配布情報が不正です。');
    if (await sha256(flash.subarray(0, image.codeBytes)) === image.codeSha256) return { ...image, verified: true };
  }
  return { type: 'unknown', version: '未確認のファームウェア' };
}
export function validateFirmwareUf2(uf2) {
  inspectUf2(uf2);
  const view = new DataView(uf2.buffer, uf2.byteOffset, uf2.byteLength);
  for (let offset = 0; offset < uf2.length; offset += 512) {
    const address = view.getUint32(offset + 12, true);
    if (address + 256 > FLASH_BASE + 0x1f0000) throw new Error('ファームウェアが設定領域と重なっています。');
    if (address !== FLASH_BASE + offset / 512 * 256) throw new Error('UF2の配置が連続していません。');
  }
}

// RP2040 bootrom erases whole 4 KiB sectors touched by a UF2. Include every
// block of a selected settings region; never append partial settings sectors.
export function firmwareWithSettings(uf2, { config = null, qmkSettings = null } = {}) {
  validateFirmwareUf2(uf2);
  if (config && qmkSettings) throw new Error('出力設定が重複しています。');
  if (config && (!(config instanceof Uint8Array) || config.length !== 0x8000)) throw new Error('製品設定のサイズが不正です。');
  if (qmkSettings && (!(qmkSettings instanceof Uint8Array) || qmkSettings.length !== 0x2000)) throw new Error('キーボード設定のサイズが不正です。');
  const settings = config ?? (qmkSettings ? (() => {
    const area = new Uint8Array(0x8000).fill(255);
    area.set(qmkSettings, 0x6000);
    return area;
  })() : null);
  if (!settings) return uf2.slice();
  const codeBlocks = uf2.length / 512, total = codeBlocks + settings.length / 256;
  const result = new Uint8Array(total * 512), view = new DataView(result.buffer);
  result.set(uf2);
  for (let i = 0; i < total; i++) {
    const offset = i * 512;
    view.setUint32(offset + 20, i, true);
    view.setUint32(offset + 24, total, true);
    if (i < codeBlocks) continue;
    view.setUint32(offset, 0x0a324655, true);
    view.setUint32(offset + 4, 0x9e5d5157, true);
    view.setUint32(offset + 8, 0x2000, true);
    view.setUint32(offset + 12, FLASH_BASE + 0x1f8000 + (i - codeBlocks) * 256, true);
    view.setUint32(offset + 16, 256, true);
    view.setUint32(offset + 28, 0xe48bff56, true);
    result.set(settings.subarray((i - codeBlocks) * 256, (i - codeBlocks + 1) * 256), offset + 32);
    view.setUint32(offset + 508, 0x0ab16f30, true);
  }
  inspectUf2(result);
  // The only sparse suffix allowed by this entry point is the selected,
  // complete, final 32 KiB settings region.
  for (let i = codeBlocks; i < total; i++) {
    if (view.getUint32(i * 512 + 12, true) !== FLASH_BASE + 0x1f8000 + (i - codeBlocks) * 256) throw new Error('設定領域の配置が不正です。');
  }
  return result;
}
export function applyUf2(before, uf2) {
  validateFirmwareUf2(uf2);
  const after = before.slice(), view = new DataView(uf2.buffer, uf2.byteOffset, uf2.byteLength);
  for (let offset = 0; offset < uf2.length; offset += 512) {
    const address = view.getUint32(offset + 12, true) - FLASH_BASE;
    after.set(uf2.subarray(offset + 32, offset + 288), address);
  }
  return after;
}
export async function makeBackup(flash, info, keys = null) {
  if (flash.length !== FLASH_SIZE) throw new Error('バックアップ対象が不正です。');
  if (keys) validateKeymap(keys);
  let binary = '';
  for (let offset = 0; offset < flash.length; offset += 8192) binary += String.fromCharCode(...flash.subarray(offset, offset + 8192));
  return { format: 'clover-backup-1', created: new Date().toISOString(), board: 'clover-rp2040-2m-gp28-29', info, keys, sha256: await sha256(flash), flash: btoa(binary) };
}
export async function readBackup(text, manifest) {
  if (text.length > 4000000) throw new Error('バックアップのサイズが不正です。');
  const value = JSON.parse(text);
  if (value.format !== 'clover-backup-1' || value.board !== 'clover-rp2040-2m-gp28-29' || typeof value.flash !== 'string') throw new Error('このサイトのバックアップを選んでください。');
  const binary = atob(value.flash), flash = Uint8Array.from(binary, c => c.charCodeAt(0));
  if (flash.length !== FLASH_SIZE || await sha256(flash) !== value.sha256) throw new Error('バックアップの整合性を確認できません。');
  if (value.keys) validateKeymap(value.keys);
  let info = await identifyFlash(flash, manifest);
  if (info.type === 'unknown' && ['gp2040', 'qmk'].includes(value.info?.type)) info = { type: value.info.type, version: '保存された未確認の版', verified: false };
  return { flash, info, keys: value.keys ?? null };
}
export function planFirmware(before, uf2, { config = null, qmkSettings = null, clearSettings = false } = {}) {
  if (config && qmkSettings) throw new Error('出力設定が重複しています。');
  const after = applyUf2(before, uf2);
  // GP UserConfig is the final 32 KiB. It also contains QMK's final 8 KiB.
  // Cross-output changes intentionally initialize only this settings area.
  if (clearSettings) after.fill(255, 0x1f8000);
  if (config) {
    if (!(config instanceof Uint8Array) || config.length !== 0x8000) throw new Error('製品設定のサイズが不正です。');
    after.set(config, 0x1f8000);
  }
  if (qmkSettings) {
    if (!(qmkSettings instanceof Uint8Array) || qmkSettings.length !== 0x2000) throw new Error('キーボード設定のサイズが不正です。');
    after.set(qmkSettings, 0x1fe000);
  }
  return { after, sectors: changedSectors(before, after) };
}
export function flashToUf2(flash) {
  if (!(flash instanceof Uint8Array) || flash.length !== FLASH_SIZE) throw new Error('バックアップサイズが不正です。');
  const count = flash.length / 256, result = new Uint8Array(count * 512), view = new DataView(result.buffer);
  for (let i = 0; i < count; i++) {
    const o = i * 512;
    view.setUint32(o, 0x0a324655, true); view.setUint32(o + 4, 0x9e5d5157, true);
    view.setUint32(o + 8, 0x2000, true); view.setUint32(o + 12, FLASH_BASE + i * 256, true);
    view.setUint32(o + 16, 256, true); view.setUint32(o + 20, i, true); view.setUint32(o + 24, count, true);
    view.setUint32(o + 28, 0xe48bff56, true); result.set(flash.subarray(i * 256, i * 256 + 256), o + 32);
    view.setUint32(o + 508, 0x0ab16f30, true);
  }
  return result;
}
