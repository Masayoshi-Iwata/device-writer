import { DEFAULT_KEYMAP, decodeQmkOrientation, gpAngleToQmk, validateKeymap } from './orientation.mjs';
import { createGpConfig } from './gp-config.mjs';
import { createQmkSettings } from './qmk-settings.mjs';
import { qmkDirectionRatioKeycode, qmkInputThresholdKeycode } from './qmk-direction-ratio.mjs';

export function planManualSettings({ route, target, keys = null, orientation = null, angleSelection = null, directionRatioSelection = null, inputThresholdSelection = null, gpBackup = null }) {
  if (!['gp2040', 'qmk', 'blank'].includes(route) || !['gp2040', 'qmk'].includes(target?.type)) throw new Error('出力の選択を確認できません。');
  if (angleSelection !== null && (![0, 15, 30, 45, 60, 75].includes(angleSelection))) throw new Error('傾きの選択を確認できません。');
  if (directionRatioSelection !== null && target.type !== 'qmk') throw new Error('方向の出力割合はキーボード出力でのみ変更できます。');
  if (inputThresholdSelection !== null && target.type !== 'qmk') throw new Error('反応する位置はキーボード出力でのみ変更できます。');
  const directionRatioKeycode = directionRatioSelection === null ? null : qmkDirectionRatioKeycode(directionRatioSelection);
  const inputThresholdKeycode = inputThresholdSelection === null ? null : qmkInputThresholdKeycode(inputThresholdSelection);
  if (route === 'qmk') {
    if (!keys) throw new Error('元のキーボード設定を読み取れません。');
    validateKeymap(keys);
    orientation = orientation ? decodeQmkOrientation(orientation.keycode) : decodeQmkOrientation(keys[9]);
  } else if (route === 'gp2040' && target.type === 'qmk') {
    if (!gpBackup) throw new Error('元のコントローラー設定ファイルを選んでください。');
    orientation = orientation ?? gpBackup;
  } else if (route === 'blank') {
    if (!orientation) throw new Error('スティックの向きを選んでください。');
    orientation = decodeQmkOrientation(orientation.keycode);
  }
  if (target.type === 'gp2040') {
    if (route === 'gp2040') {
      if (angleSelection !== null) throw new Error('現在の設定を変更するには、設定を読み取れる接続方法を使ってください。');
      return { config: null, qmkSettings: null, expectedKeys: null, orientation: null, angleNotice: null };
    }
    // KC_7 was retired; older units with that saved key had 75°. KC_6 is
    // interpreted as the current 75° setting when the source build is unknown.
    if (route === 'qmk' && angleSelection === null && (keys[8] < 0x1e || keys[8] > 0x24)) throw new Error('元の傾きが分かりません。スティックの設定で傾きを選んでください。');
    const sourceAngle = route === 'qmk'
      ? keys[8] === 0x24 ? 75 : [0, 15, 30, 45, 60, 75][keys[8] - 0x1e] ?? 0
      : 0;
    const angle = angleSelection ?? sourceAngle;
    if (angle !== 0 && !target.supportsAngleOffset) throw new Error('配布ファームウェアが傾きの設定に対応していません。');
    return { config: createGpConfig(orientation.keycode, angle), qmkSettings: null, expectedKeys: null, orientation, angleNotice: null };
  }
  const gpToQmk = route === 'gp2040' ? gpAngleToQmk(orientation.keycode, angleSelection ?? orientation.angleOffset) : null;
  const keycode = gpToQmk?.mode2Keycode ?? orientation.keycode;
  const angle1Keycode = gpToQmk?.mode1Keycode ?? (angleSelection !== null ? 0x1e + angleSelection / 15 : null);
  const qmk = createQmkSettings(target, {
    keycode, keys: route === 'qmk' ? keys : DEFAULT_KEYMAP,
    migrateLegacyAngle7: route === 'qmk', angle1Keycode, directionRatioKeycode, inputThresholdKeycode,
  });
  const angleNotice = gpToQmk && gpToQmk.degrees !== (angleSelection ?? orientation.angleOffset)
    ? `傾きは${gpToQmk.degrees}°に丸めて書き込みます。` : null;
  return { config: null, qmkSettings: qmk.raw, expectedKeys: qmk.keys, orientation: decodeQmkOrientation(keycode), angleNotice };
}
