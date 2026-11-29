import { decodeQmkOrientation } from './orientation.mjs';

// Web Config's Data Backup and Restoration exports the getAddonsOptions
// response under "addons". Only these fields are used; no JSON is sent to
// the device, and unsupported/legacy wiring is never inferred.
export function readGpWebBackup(text) {
  if (typeof text !== 'string' || text.length < 20 || text.length > 2_000_000) throw new Error('設定ファイルのサイズを確認できません。');
  for (const key of ['addons', 'AnalogInputEnabled', 'analogAdc1PinX', 'analogAdc1PinY', 'analogAdc1Mode', 'analogAdc1Invert']) {
    if ([...text.matchAll(new RegExp(`"${key}"\\s*:`, 'g'))].length !== 1) throw new Error('設定ファイルのスティック項目を確認できません。');
  }
  if ([...text.matchAll(/"analogAngleOffset"\s*:/g)].length > 1) throw new Error('設定ファイルの角度が重複しています。');
  let value;
  try { value = JSON.parse(text); } catch { throw new Error('設定ファイルを読み取れません。'); }
  const addons = value?.addons;
  if (!addons || typeof addons !== 'object' || Array.isArray(addons)) throw new Error('GP2040の設定ファイルを選んでください。');
  const integer = name => {
    if (!Number.isInteger(addons[name])) throw new Error('設定ファイルのスティック項目を確認できません。');
    return addons[name];
  };
  const enabled = integer('AnalogInputEnabled'), mode = integer('analogAdc1Mode');
  const x = integer('analogAdc1PinX'), y = integer('analogAdc1PinY'), invert = integer('analogAdc1Invert');
  if (enabled !== 1 || mode !== 1) throw new Error('左スティックの設定ではありません。');
  const keycode = { '28,29,3': 30, '29,28,2': 31, '28,29,0': 32, '29,28,1': 33 }[`${x},${y},${invert}`];
  if (!keycode) throw new Error('この配線と向きはキーボード出力へ変換できません。');
  const angle = addons.analogAngleOffset ?? 0;
  if (typeof angle !== 'number' || !Number.isFinite(angle) || angle < -180 || angle > 180) throw new Error('設定ファイルの角度を確認できません。');
  return { ...decodeQmkOrientation(keycode), source: 'gp2040', angleOffset: angle };
}
