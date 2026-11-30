import { VIA_FILTER, fetchFirmware } from './transfer.mjs';
import { DEFAULT_KEYMAP, decodeQmkOrientation, qmkAngleOffset, gpAngleToQmk, readKeymap, restoreKeymap, writeKeys, armKeyboardBoot, recoverOriginalKeys, matchesKeymap } from './orientation.mjs';
import { keyboardTestMapping, keyboardTestPosition } from './keyboard-test.mjs';
import { Picoboot, BOOT_FILTER, FLASH_BASE, FLASH_SIZE, changedSectors } from './picoboot.mjs';
import { identifyFlash, requiresBackup, makeBackup, planFirmware, flashToUf2, firmwareWithSettings } from './firmware.mjs';
import { backupFilename, packBackup, readBackupFile } from './backup-file.mjs';
import { readGpConfig, createGpConfig, updateGpOrientation } from './gp-config.mjs';
import { originalQmkFlash, createQmkSettings } from './qmk-settings.mjs';
import { readGpWebBackup } from './gp-backup.mjs';
import { planManualSettings } from './manual-update.mjs';
import { GP_BUTTON_ACTIONS, readGpButtons, readGpDeadzone, updateGpSettings, qmkAngleKeycode, updateQmkUserSettings } from './settings-edit.mjs';
import { keycodeForCode, keyLabel } from './key-capture.mjs';
import { QMK_DIRECTION_RATIOS, qmkDirectionRatio, qmkDirectionRatioKeycode, qmkDirectionRatioDisplay, QMK_INPUT_THRESHOLDS, qmkInputThreshold, qmkInputThresholdKeycode } from './qmk-direction-ratio.mjs';
import { gpDeadzoneDisplay } from './gp-deadzone-display.mjs';
import { renderStartMenu } from './start-menu.mjs';
import { createConnectionGuides } from './connection-guides.mjs';
import { renderWriteConfirmation } from './write-confirmation.mjs';

const app = document.querySelector('#app');
const labels = { gp2040: 'コントローラー出力', qmk: 'キーボード出力', blank: '未書き込みの本体', unknown: '未確認の本体' };
const orientationOptions = [['デフォルト', 30], ['上向きに倒したら前進', 31], ['UP STICK', 32], ['SIDE STICK', 33]];
const angleOptions = [0, 15, 30, 45, 60, 75];
let manufacturingVisible = false;
const state = { route: null, intent: null, stage: 'start', busy: false, boot: null, alternateBoot: false, flash: null, info: null, keys: null, orientation: null, angleSelection: null, directionRatioSelection: null, inputThresholdSelection: null, target: null, backup: null, restored: null, saved: false, backupDownload: null, armed: false, eraseRequested: false, gpBackup: null, manualSettingsIncluded: false, settingsDraft: null };
let manifest, manifestRequest, testTimer, keyCaptureCleanup;
const pendingKey = 'clover-pending-keys-v1';
const pendingTargetKey = 'clover-pending-target-v1';
const { controllerGuide, keyboardGuide, keyboardPress, blankGuide, updaterGuide, connectionHelp, restoreBootGuide } = createConnectionGuides({
  app, page, paragraph, button, details, photo, el, add, setAssetSource,
  cloneBootInstructions: () => document.querySelector('#boot-help-content').content.cloneNode(true),
}, {
  connectionGuideBack, bootGuide, prepareUpdater, prepareKeyboardBoot, rollbackKeys, start, connectBoot,
  canCopyFirmwareOnly, manualFirmwareSettingsNotice, manualFirmwareOnly, canManualRestore, manualRestore, restoreConnectionGuide,
});
function el(tag, text, className) { const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; return node; }
function add(node) { app.append(node); return node; }
function page(title, stage = 'guide') {
  clearInterval(testTimer); keyCaptureCleanup?.(); keyCaptureCleanup = null; state.stage = stage; app.replaceChildren();
  const steps = ['接続', '確認', '書き換え', '動作確認'], progress = el('ol', '', 'progress');
  const selected = stage === 'confirm' || stage === 'target' ? 1 : stage === 'writing' ? 2 : ['test', 'done', 'finish-qmk'].includes(stage) ? 3 : 0;
  steps.forEach((label, index) => { const li = el('li', String(index + 1)); li.title = label; if (index === selected) li.setAttribute('aria-current', 'step'); progress.append(li); });
  progress.setAttribute('aria-label', '進行状況'); add(progress);
  const heading = add(el('h1', title)); heading.tabIndex = -1; heading.focus({ preventScroll: true });
}
function paragraph(text, className = 'quiet') { return add(el('p', text, className)); }
function button(text, action, className = 'primary') {
  const node = add(el('button', text, className));
  node.addEventListener('click', () => run(action)); return node;
}
async function run(action) {
  if (state.busy) return;
  app.querySelector('.operation-error')?.remove();
  state.busy = true;
  app.querySelectorAll('button').forEach(b => { b.dataset.wasDisabled = String(b.disabled); b.disabled = true; });
  try { await action(); }
  catch (error) { showError(error); }
  finally { state.busy = false; app.querySelectorAll('button[data-was-disabled]').forEach(b => { b.disabled = b.dataset.wasDisabled === 'true'; delete b.dataset.wasDisabled; }); }
}
function showError(error) {
  app.querySelector('.operation-error')?.remove();
  console.warn('Clover operation failed', error.code || error.name, error.cause?.name || '');
  const errorBox = add(el('div', '', 'operation-error'));
  const p = el('p', error instanceof DOMException ? '処理を完了できませんでした。もう一度お試しください。' : error.message, 'message'); p.setAttribute('role', 'alert'); errorBox.append(p);
  if (state.writingAttempted) {
    errorBox.append(button('復旧へ', recovery, 'back'));
  } else if (state.stage === 'writing') {
    errorBox.append(button('書き込みをやり直す', executeUpdate, 'back'));
  } else if (app.querySelector('progress')) {
    errorBox.append(button('接続し直す', connectBoot, 'back'));
  }
}
const assetCache = new Map();
function cachedAsset(file) {
  if (!assetCache.has(file)) {
    const path = `./assets/${file}`;
    assetCache.set(file, fetch(path).then(response => {
      if (!response.ok) throw new Error(`画像を読み込めませんでした: ${file}`);
      return response.blob();
    }).then(blob => URL.createObjectURL(blob)).catch(() => path));
  }
  return assetCache.get(file);
}
function setAssetSource(image, file, svg = false) {
  const closedPanel = image.closest('details:not([open])');
  if (closedPanel) {
    const onOpen = () => {
      if (!closedPanel.open) return;
      closedPanel.removeEventListener('toggle', onOpen);
      if (image.isConnected) setAssetSource(image, file, svg);
    };
    closedPanel.addEventListener('toggle', onOpen);
    return;
  }
  void cachedAsset(file).then(url => {
    if (svg) image.setAttribute('href', url);
    else image.src = url;
  });
}
function photo(name, alt, parent = app) {
  const image = el('img', '', 'device-photo');
  image.alt = alt; image.width = 1024; image.height = 576;
  parent.append(image);
  setAssetSource(image, `${name}-display.jpg`);
  return image;
}
function details(title, paragraphs) {
  const node = el('details', '', 'compatibility'); node.append(el('summary', title)); paragraphs.forEach(p => node.append(el('p', p))); return add(node);
}
function download(name, value, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([value], { type })); const a = el('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function saveKeys(keys) { localStorage.setItem(pendingKey, JSON.stringify(keys)); }
function cachedKeys() { try { const keys = JSON.parse(localStorage.getItem(pendingKey)); return Array.isArray(keys) && keys.length === 48 && keys.every(k => Number.isInteger(k) && k >= 0 && k <= 65535) ? keys : null; } catch { return null; } }
async function start() {
  state.writingAttempted = false; state.gpBackup = null; state.manualSettingsIncluded = false; state.backupDownload = null;
  await state.boot?.close(); state.boot = null; state.alternateBoot = false; state.flash = null; state.originalFlash = null; state.info = null; state.target = null; state.backup = null; state.saved = false; state.orientation = null; state.angleSelection = null; state.directionRatioSelection = null; state.inputThresholdSelection = null; state.keys = null; state.expectedPostKeys = null; state.restored = null; state.eraseRequested = false; state.intent = null; state.settingsDraft = null; state.route = null;
  renderStartMenu({
    ui: { page, button, manufacturingButton, details, photo, paragraph, el },
    actions: {
      beginFirmware, beginSettings, beginErase, chooseRestore,
      getRollbackAction: () => cachedKeys() ? rollbackKeys : null,
      getRecoveryAction() {
        try { return localStorage.getItem(pendingTargetKey) ? recovery : null; }
        catch { return null; }
      },
    },
    showBrowserNotice: !navigator.hid || !window.isSecureContext,
    cloneLicenseContent: () => document.querySelector('#license-content').content.cloneNode(true),
    requestManifest: manifest ? null : requestManifest,
  });
}
function requestManifest() {
  manifestRequest ??= (async () => {
    const response = await fetch('./firmware/manifest.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('配布情報を取得できませんでした。');
    const data = await response.json();
    if (data?.format !== 1 || !Array.isArray(data.images)) throw new Error('配布情報が不正です。');
    manifest = data;
  })().finally(() => { manifestRequest = null; });
  return manifestRequest;
}
function beginFirmware(source, target) {
  state.intent = 'firmware'; state.route = source; state.eraseRequested = false;
  state.target = manifest.images.find(image => image.latest && image.type === target);
  if (!state.target) throw new Error('配布ファームウェアが見つかりません。');
  if (source === 'blank') blankGuide();
  else if (source === 'qmk') keyboardGuide();
  else controllerGuide();
}
function beginSettings(source) {
  state.intent = 'settings'; state.route = source; state.target = null; state.eraseRequested = false;
  if (source === 'qmk') keyboardGuide(); else controllerGuide();
}
function beginErase() {
  state.intent = 'erase'; state.eraseRequested = true; state.target = null;
  sourcePage();
}
function sourcePage() {
  page(state.eraseRequested ? '現在の出力を選んでください' : '現在の状態を選んでください');
  if (!state.eraseRequested && state.target) paragraph(`書き換え後：${labels[state.target.type]}`);
  button('コントローラー出力', () => { state.route = 'gp2040'; controllerGuide(); }, 'secondary');
  button('キーボード出力', () => { state.route = 'qmk'; keyboardGuide(); }, 'secondary');
  if (!state.eraseRequested) manufacturingButton('未書き込みの本体', () => {
    state.route = 'blank';
    blankGuide();
  });
  button('戻る', start, 'back');
}
function manufacturingButton(text, action) {
  const node = button(text, action, 'secondary');
  node.dataset.manufacturing = 'true'; node.hidden = !manufacturingVisible;
  return node;
}
document.querySelector('#logo-toggle').addEventListener('click', () => {
  if (state.busy) return;
  manufacturingVisible = !manufacturingVisible;
  document.querySelector('#logo-toggle').setAttribute('aria-pressed', String(manufacturingVisible));
  app.querySelectorAll('[data-manufacturing]').forEach(node => { node.hidden = !manufacturingVisible; });
});
function connectionGuideBack() {
  return state.route === 'recovery' ? restoreConnectionGuide : state.eraseRequested ? sourcePage : start;
}
async function prepareKeyboardBoot() {
  const device = await chooseKeyboard(); const keys = recoverOriginalKeys(await readKeymap(device), cachedKeys());
  saveKeys(keys); state.keys = keys; state.orientation = decodeQmkOrientation(keys[9]);
  await armKeyboardBoot(device, keys); state.armed = true; keyboardPress();
}
async function chooseKeyboard() {
  if (!navigator.hid) throw new Error('ChromeまたはEdgeで開いてください。');
  const [device] = await navigator.hid.requestDevice({ filters: [VIA_FILTER] });
  if (!device) throw new DOMException('選択をキャンセルしました。', 'NotFoundError');
  return device;
}
async function rollbackKeys() {
  const keys = state.keys ?? cachedKeys(); if (!keys) throw new Error('元のボタン設定が見つかりません。');
  const device = await chooseKeyboard(); const current = await readKeymap(device);
  const original = recoverOriginalKeys(current, keys);
  if (original !== keys && current.some((code, index) => code !== keys[index])) throw new Error('対象の本体の設定と一致しません。');
  await restoreKeymap(device, keys); localStorage.removeItem(pendingKey); state.armed = false;
  page('ボタンを元に戻しました'); button('最初に戻る', start);
}
function bootGuide() {
  prepareUpdater(state.route === 'recovery' ? restoreConnectionGuide : controllerGuide);
}
function prepareUpdater(back = bootGuide) {
  state.updaterBack = back;
  updaterGuide(back);
}
function manualFirmwareSettingsNotice() {
  if (state.route === 'gp2040' && state.target.type === 'gp2040') return '現在の設定を残したまま書き込めます。';
  if (state.route === 'gp2040') return '元のスティック設定ファイルを使って書き込みます。';
  if (state.route === 'blank') return 'スティックの向きと傾きを選んで書き込みます。';
  if (state.target.type === 'gp2040') return '読み取ったスティックの向きと傾きを引き継ぎます。';
  return '読み取ったスティックとボタンの設定を含めて書き込みます。';
}
function canCopyFirmwareOnly() {
  return !state.restored && !state.eraseRequested && !state.writingAttempted
    && ['gp2040', 'qmk', 'blank'].includes(state.route)
    && ['gp2040', 'qmk'].includes(state.target?.type);
}
function manualCopyInstructions(filename) {
  paragraph(`コピーするファイル：${filename}`, 'manual-copy-filename');
  const figure = add(el('div', '', 'manual-copy-figure'));
  const diagram = el('img', '', 'manual-copy-diagram');
  diagram.src = './assets/manual-copy.svg';
  diagram.alt = `ChromeかEdgeでCtrl+Jを押し、保存した「${filename}」のフォルダーを表示します。開いたフォルダーから「RPI-RP2」の中へコピーする画面例`;
  diagram.width = 560; diagram.height = 538;
  figure.append(diagram);
  const shownFilename = el('span', filename, 'manual-copy-example-filename');
  shownFilename.setAttribute('aria-hidden', 'true');
  figure.append(shownFilename);
}
function manualFirmwareOnly() {
  if (!canCopyFirmwareOnly()) throw new Error('この方法ではファームウェアを保存できません。');
  page('USBドライブから書き込む', 'confirm');
  paragraph(`書き換え後：${labels[state.target.type]}`);
  paragraph(manualFirmwareSettingsNotice());
  if (state.route === 'gp2040' && state.target.type === 'qmk' && !state.gpBackup) {
    paragraph('先に元のスティック設定を選んでください。');
    const help = details('設定ファイルを保存する方法', []);
    const steps = el('ol', '', 'manual-export-steps');
    help.append(steps);
    steps.append(el('li', 'USBを抜き、スティックを押し込むか背面の2つの穴をつないで接続'));
    const open = el('li');
    const link = el('a', '設定画面を開く', 'secondary'); link.href = 'http://192.168.7.1/'; link.target = '_blank'; link.rel = 'noopener';
    open.append(link); steps.append(open);
    steps.append(el('li', '設定画面の「設定のバックアップ保存と復元」でファイルを保存'));
    for (const [label, file, width, height] of [
      ['Rebootを押す', 'reboot-menu.png', 329, 83],
      ['USB (BOOTSEL)を押す', 'reboot-usb.png', 499, 190],
    ]) {
      const step = el('li'); step.append(el('p', label));
      const image = el('img'); image.alt = label; image.width = width; image.height = height;
      step.append(image); steps.append(step);
      setAssetSource(image, file);
    }
    button('保存した設定ファイルを選ぶ', chooseGpBackup, 'secondary');
    button('接続し直す', () => prepareUpdater(state.updaterBack ?? bootGuide), 'back');
    return;
  }
  if (!state.info) state.info = { type: state.route };
  if (state.route === 'gp2040' && state.gpBackup) state.orientation ??= state.gpBackup;
  let save;
  if (state.route !== 'gp2040' || state.target.type === 'qmk') stickSettingsControls(() => {
    if (save && state.route === 'blank') {
      save.disabled = !state.orientation;
      if (save.dataset.wasDisabled !== undefined) save.dataset.wasDisabled = String(save.disabled);
    }
  });
  if (state.route === 'qmk' && !state.keys) paragraph('元のキーボード設定を読み取れません。接続方法からやり直してください。', 'message');
  if (state.route === 'qmk' && state.target.type === 'qmk') paragraph('マクロなど、読み取れない設定は初期化されます。');
  paragraph('この方法では、本体全体のバックアップと書き込み後の自動照合はできません。');
  save = button(state.route === 'gp2040' && state.target.type === 'gp2040' ? 'ファームウェアを保存' : '設定を含むファイルを保存', async () => {
    const plan = planManualSettings({ route: state.route, target: state.target, keys: state.keys, orientation: state.orientation, angleSelection: state.angleSelection, directionRatioSelection: state.directionRatioSelection, inputThresholdSelection: state.inputThresholdSelection, gpBackup: state.gpBackup });
    const base = await fetchFirmware(state.target);
    const uf2 = firmwareWithSettings(base, { config: plan.config, qmkSettings: plan.qmkSettings });
    state.expectedPostKeys = plan.expectedKeys;
    state.manualSettingsIncluded = Boolean(plan.config || plan.qmkSettings);
    localStorage.setItem(pendingTargetKey, JSON.stringify({ type: state.target.type, keycode: plan.orientation?.keycode ?? null, expected: plan.expectedKeys }));
    const filename = `keyboard_joystick_${state.target.type === 'qmk' ? 'keyboard' : 'controller'}_firmware.uf2`;
    download(filename, uf2);
    page('ファイルをコピーしてください', 'writing');
    if (plan.angleNotice) paragraph(plan.angleNotice, 'message');
    manualCopyInstructions(filename);
    button('コピーして再起動しました', () => { state.writingAttempted = true; testPage(); });
    button('戻る', manualFirmwareOnly, 'back');
  });
  if (state.route === 'blank' || state.route === 'qmk') save.disabled = state.route === 'blank' ? !state.orientation : !state.keys;
  if (state.route === 'qmk' && !state.keys) button('キーボード出力を接続し直す', keyboardGuide, 'back');
  button('接続し直す', () => prepareUpdater(state.updaterBack ?? bootGuide), 'back');
}
function chooseGpBackup() {
  const input = el('input'); input.type = 'file'; input.accept = '.gp2040,application/json';
  input.addEventListener('change', () => run(async () => {
    const file = input.files[0]; if (!file) return;
    if (!file.name.toLowerCase().endsWith('.gp2040') || file.size > 2_000_000) throw new Error('設定画面で保存したファイルを選んでください。');
    const orientation = readGpWebBackup(await file.text());
    state.gpBackup = orientation; state.orientation = orientation;
    manualFirmwareOnly();
  }));
  input.click();
}
function manualRestoreFlash() {
  const saved = state.restored;
  if (!saved || !['gp2040', 'qmk'].includes(saved.info.type)) throw new Error('このバックアップはUSBドライブから復元できません。');
  if (saved.info.type === 'gp2040') return saved.flash;
  if (!saved.keys) throw new Error('押し込みボタンの元の設定を確認できないため、USBドライブから復元できません。');
  return originalQmkFlash(saved.flash, saved.keys).flash;
}
function canManualRestore() {
  try { manualRestoreFlash(); return true; } catch { return false; }
}
function manualRestore() {
  if (!state.restored) throw new Error('バックアップを選んでください。');
  page('USBドライブから復元');
  paragraph('バックアップを取った本体だけに使ってください。');
  button('復元ファイルを保存', () => {
    const flash = manualRestoreFlash();
    const filename = backupFilename('uf2');
    download(filename, flashToUf2(flash));
    page('ファイルをコピーしてください');
    manualCopyInstructions(filename);
    button('コピーして再起動しました', () => {
      state.writingAttempted = true; state.info = state.restored.info; state.target = state.restored.info;
      state.keys = state.restored.keys; state.expectedPostKeys = state.restored.keys;
      testPage();
    });
    button('戻る', manualRestore, 'back');
  });
  button('接続し直す', () => prepareUpdater(state.updaterBack ?? restoreConnectionGuide), 'back');
}
function progressPage(title, stage = 'guide') {
  page(title, stage); const meter = add(el('progress')); meter.max = 100; meter.value = 0; meter.setAttribute('aria-label', title);
  const text = paragraph('0%'); return value => { meter.value = value; text.textContent = `${value}%`; };
}
async function chooseUpdaterDevice(api, filter, timeoutMs = 45000) {
  let timer;
  try {
    return await Promise.race([
      api.requestDevice({ filters: [filter] }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('デバイスの選択が完了しませんでした。')), timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}
async function connectBoot() {
  if (!navigator.usb) throw new Error('ChromeまたはEdgeで開いてください。');
  state.alternateBoot = false;
  let device;
  try {
    device = await chooseUpdaterDevice(navigator.usb, BOOT_FILTER);
  } catch (error) {
    const failure = new Error('本体を選べませんでした。接続方法を確認してください。', { cause: error });
    connectionHelp(state.updaterBack ?? bootGuide, failure);
    return;
  }
  if (!device) throw new Error('デバイスが選択されていません。');
  const connecting = paragraph('本体に接続しています。');
  try {
    const previous = state.boot; state.boot = null;
    await previous?.close();
    try { state.boot = await openBootWithRetry(device); }
    catch (error) {
      state.boot = await openOnlyOtherGrantedBoot(device, navigator.usb, error);
      state.alternateBoot = true;
    }
  } catch (error) {
    console.warn('PICOBOOT connection failed', error.stage || 'previous connection', error.cause?.name || error.name);
    connectionHelp(state.updaterBack ?? bootGuide, error);
    return;
  } finally { connecting.remove(); }
  if (state.alternateBoot) {
    page('接続する本体を確認');
    paragraph('選んだ候補には接続できませんでした。別の候補が1台だけ応答しています。');
    button('この本体の内容を確認する', inspectBootFlash);
    button('接続し直す', connectBoot, 'back');
    return;
  }
  await inspectBootFlash();
}
async function inspectBootFlash() {
  const progress = progressPage('本体を確認しています'); state.flash = await state.boot.readFlash(progress);
  state.info = await identifyFlash(state.flash, manifest);
  state.angleSelection = null;
  state.directionRatioSelection = null;
  state.inputThresholdSelection = null;
  state.originalFlash = state.flash;
  state.normalizedBackup = false;
  if (state.restored) { restoreConfirm(); return; }
  if (state.eraseRequested && state.info.type === 'blank') {
    page('すでに未書き込みです', 'done'); button('最初に戻る', start); return;
  }
  if (state.route === 'blank' && state.info.type !== 'blank') throw new Error('未書き込みの本体ではありません。書き込みを止めました。');
  if ((state.route === 'qmk' && ['gp2040', 'blank'].includes(state.info.type)) || (state.route === 'gp2040' && ['qmk', 'blank'].includes(state.info.type))) throw new Error('最初に接続した本体と種類が異なります。本体を差し替えずに接続してください。');
  if (state.info.type === 'unknown' && state.route === 'gp2040') {
    readGpConfig(state.flash);
    state.info = { type: 'gp2040', version: '未確認の版（保存設定を読取済み）', verified: false };
  } else if (state.info.type === 'unknown' && state.route === 'qmk' && state.keys) {
    state.info = { type: 'qmk', version: '未確認の版（保存設定を読取済み）', verified: false };
  }
  if (state.info.type === 'gp2040' && !state.eraseRequested) state.orientation = readGpConfig(state.flash);
  else if (state.info.type === 'qmk') {
    if (state.info.verified) {
      const original = originalQmkFlash(state.flash, state.keys);
      state.originalFlash = original.flash; state.keys = original.keys; state.normalizedBackup = true;
    } else {
      // Accept a compatible EEPROM layout only after CRC/layout/keymap consistency checks.
      try { const original = originalQmkFlash(state.flash, state.keys); state.originalFlash = original.flash; state.normalizedBackup = true; }
      catch { /* Unknown EEPROM layouts are restored with the saved VIA keymap, not rewritten offline. */ }
    }
    state.orientation = decodeQmkOrientation(state.keys[9]);
  } else if (state.info.type === 'blank') { state.keys = null; state.orientation = null; }
  state.backup = requiresBackup(state.info) ? await makeBackup(state.originalFlash, state.info, state.keys) : null; state.saved = false;
  state.backupDownload = null;
  if (state.info.type === 'unknown') { unknownDevice(); return; }
  if (state.eraseRequested) { eraseConfirm(); return; }
  if (state.intent === 'settings') {
    if (settingsUpdateAvailable(state.info)) settingsUpgradePage(); else settingsPage();
    return;
  }
  if (state.target) selectTarget(state.target.type);
  else targetPage();
}
function retryableBootError(error) {
  if (!['open', 'interface', 'response'].includes(error.stage) || error.cause?.code === 'USB_TIMEOUT') return false;
  // The response stage only performs reset, exclusive access and EXIT_XIP.
  // Reopening the selected device cannot change Flash contents.
  if (error.stage === 'response') return true;
  const cause = error.cause;
  return ['SecurityError', 'NetworkError', 'NotFoundError', 'InvalidStateError'].includes(cause?.name)
    || /access denied|device (?:not found|disconnected)/i.test(cause?.message ?? '');
}
async function openBootWithRetry(device, pause = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const boot = new Picoboot(device);
    try { await boot.open(); return boot; }
    catch (error) {
      try { await boot.close?.(); } catch { /* Preserve the original connection failure. */ }
      if (attempt === 2 || !retryableBootError(error)) throw error;
      await pause(400);
    }
  }
}
async function openOnlyOtherGrantedBoot(selected, api, originalError) {
  if (!['open', 'interface', 'response'].includes(originalError.stage) || originalError.cause?.code === 'USB_TIMEOUT' || !api.getDevices) throw originalError;
  let devices;
  try { devices = await api.getDevices(); } catch { throw originalError; }
  const candidates = devices.filter(d => d !== selected && d.vendorId === BOOT_FILTER.vendorId && d.productId === BOOT_FILTER.productId);
  if (candidates.length > 6) throw new Error('書き込み用の候補が多すぎます。USBを接続し直してください。');
  const opened = [];
  for (const candidate of candidates) {
    try { opened.push(await new Picoboot(candidate, { timeoutMs: 5000 }).open()); }
    catch { /* A previously permitted entry may no longer be connected. */ }
    if (opened.length > 1) break;
  }
  if (opened.length === 1) return opened[0];
  for (const boot of opened) await boot.close();
  if (opened.length > 1) throw new Error('書き込み用の本体が複数応答しました。接続先を1台にしてください。');
  throw originalError;
}
async function qmkNeedsRead() {
  state.backup = await makeBackup(state.flash, state.info);
  page('向きを読み取るため通常起動します');
  button('通常起動して続ける', async () => { await state.boot.reboot(); state.boot = null; keyboardGuide(); });
  button('バックアップを保存', downloadBackup, 'secondary'); button('バックアップから復元', chooseRestore, 'back');
}
function unknownDevice() {
  page('対応を確認できませんでした');
  paragraph('微修正版や旧配線の可能性があります。未確認のため、現在は書き換えを止めています。', 'message');
  button('現在の内容をバックアップ', downloadBackup); button('バックアップから復元', chooseRestore, 'secondary');
  button('元の状態で起動', async () => { await state.boot.reboot(); state.boot = null; await start(); }, 'back');
}
function targetPage() {
  page('書き換え後の出力を選んでください', 'target');
  if (state.info) paragraph(`現在：${labels[state.info.type]}`);
  button('コントローラー出力', () => selectTarget('gp2040'), 'secondary');
  button('キーボード出力', () => selectTarget('qmk'), 'secondary');
}
function eraseConfirm() {
  if (!state.eraseRequested || !state.boot?.ready || !state.flash || !state.backup) throw new Error('本体の内容を確認できませんでした。');
  page('未書き込みの状態に戻す', 'confirm');
  paragraph('プログラムと設定をすべて消去します。');
  backupSaveControls('先にバックアップを保存してください。', eraseConfirm);
  const erase = button('消去を実行する', executeErase); erase.disabled = !state.saved;
  button('中止して本体を戻す', cancelErase, 'back');
}
async function cancelErase() {
  if (!state.boot?.ready) throw new Error('本体との接続が切れました。接続し直してから中止してください。');
  const keyboard = state.info?.type === 'qmk';
  const needsKeyboardRestore = keyboard && !state.normalizedBackup;
  if (keyboard && !needsKeyboardRestore && state.originalFlash && state.flash) {
    const restore = changedSectors(state.flash, state.originalFlash);
    if (restore.length) await state.boot.program(restore);
  }
  await state.boot.reboot(); state.boot = null;
  if (needsKeyboardRestore) {
    page('ボタンを元に戻す');
    button('デバイスに接続', rollbackKeys);
    return;
  }
  if (keyboard) localStorage.removeItem(pendingKey);
  state.armed = false;
  await start();
}
async function executeErase() {
  if (!state.eraseRequested || !state.boot?.ready || !state.flash || !state.backup || !state.saved || state.info?.type === 'blank') throw new Error('バックアップを保存してから本体を接続してください。');
  const sectors = changedSectors(state.flash, new Uint8Array(FLASH_SIZE).fill(255));
  const progress = progressPage('消去・照合中', 'writing'); paragraph('USBを抜かないでください。');
  state.writingAttempted = true;
  if (sectors.length) await state.boot.program(sectors, progress); else progress(100);
  await state.boot.reboot(); state.boot = null;
  localStorage.removeItem(pendingKey); localStorage.removeItem(pendingTargetKey);
  state.armed = false; state.info = { type: 'blank' };
  page('未書き込みの状態に戻しました', 'done'); button('最初に戻る', start);
}
function selectTarget(type) {
  if (type === 'qmk' && state.orientation?.legacyWiring) throw new Error('旧配線のコントローラーです。コントローラー出力への更新は設定を保持できますが、キーボード出力には配線に合う専用ファームが必要です。');
  state.target = manifest.images.find(image => image.latest && image.type === type);
  if (!state.target) throw new Error('配布ファームウェアが見つかりません。');
  if (!state.info) { sourcePage(); return; }
  confirmPage();
}
function orientationControls(panel, onChange = () => {}) {
  const current = state.orientation;
  if (current?.legacyWiring) {
    panel.append(el('p', '向き：旧配線のため現在の設定を引き継ぐ')); return;
  }
  const selectedName = orientationOptions.find(([, keycode]) => keycode === current?.keycode)?.[0];
  const selected = el('p', `向き：${selectedName ?? '選んでください'}`);
  panel.append(selected);
  const buttons = [];
  for (const [name, keycode] of orientationOptions) {
    const choice = button(name, () => {
      state.orientation = { ...current, ...decodeQmkOrientation(keycode) };
      for (const item of buttons) item.node.setAttribute('aria-pressed', String(item.keycode === keycode));
      selected.textContent = `向き：${name}`;
      onChange();
    }, 'secondary');
    choice.setAttribute('aria-pressed', String(current?.keycode === keycode));
    panel.append(choice); buttons.push({ node: choice, keycode });
  }
}
function angleControls(panel, onChange = () => {}) {
  const blank = state.info.type === 'blank';
  const label = () => {
    const value = state.angleSelection === null ? blank ? '0°' : '現在の設定を引き継ぐ' : `${state.angleSelection}°`;
    return `傾き：${value}`;
  };
  const selected = el('p', label());
  panel.append(selected);
  const options = el('div', '', 'angle-options'), choices = [];
  const choose = angle => {
    state.angleSelection = angle;
    selected.textContent = label(); onChange();
    for (const item of choices) item.node.setAttribute('aria-pressed', String(item.angle === angle));
  };
  if (!blank) {
    const keep = button('現在の設定を引き継ぐ', () => choose(null), 'secondary');
    keep.setAttribute('aria-pressed', String(state.angleSelection === null));
    panel.append(keep); choices.push({ node: keep, angle: null });
  }
  for (const angle of angleOptions) {
    const choice = button(`${angle}°`, () => choose(angle), 'secondary');
    choice.setAttribute('aria-pressed', String(state.angleSelection === angle || blank && state.angleSelection === null && angle === 0));
    options.append(choice); choices.push({ node: choice, angle });
  }
  panel.append(options);
}
function directionRatioWheel(parent) {
  const figure = el('figure', '', 'direction-ratio-figure');
  figure.setAttribute('role', 'img');
  const wheel = el('div', '', 'direction-ratio-wheel');
  figure.append(wheel); parent.append(figure);
  return (selected, orientationKeycode, angle, thresholdKeycode) => {
    figure.hidden = orientationKeycode == null;
    if (figure.hidden) return;
    const display = qmkDirectionRatioDisplay(selected, orientationKeycode, angle, thresholdKeycode);
    wheel.innerHTML = display.svg;
    figure.setAttribute('aria-label', display.ariaLabel);
  };
}
function directionRatioControls(parent, selection, sourceKeycode, thresholdSelection, sourceThresholdKeycode, preserve, onRatioChange, onThresholdChange, preview) {
  const original = qmkDirectionRatio(sourceKeycode) ?? QMK_DIRECTION_RATIOS[2];
  const originalThreshold = qmkInputThreshold(sourceThresholdKeycode) ?? QMK_INPUT_THRESHOLDS[1];
  const options = [
    ...(preserve ? [['現在のまま', 'keep']] : []),
    ...QMK_DIRECTION_RATIOS.map((mode, index) => [`${index + 1}：${mode.label}`, index + 1]),
  ];
  let selected = selection ?? (preserve ? 'keep' : 3);
  let selectedThreshold = thresholdSelection ?? (preserve ? 'keep' : 2);
  let updateWheel = () => {};
  settingSelect('方向の出力割合', options, selection ?? (preserve ? 'keep' : 3), value => {
    const level = value === 'keep' ? null : Number(value);
    selected = value;
    onRatioChange(level);
    updateWheel();
  }, parent);
  const thresholdOptions = [
    ...(preserve ? [['現在のまま', 'keep']] : []),
    ...QMK_INPUT_THRESHOLDS.map((mode, index) => [`${index + 1}：${mode.label}`, index + 1]),
  ];
  settingSelect('反応する位置', thresholdOptions, selectedThreshold, value => {
    selectedThreshold = value;
    onThresholdChange(value === 'keep' ? null : Number(value));
    updateWheel();
  }, parent);
  const render = directionRatioWheel(parent);
  updateWheel = () => {
    const position = preview();
    render(selected === 'keep' ? original.keycode : qmkDirectionRatioKeycode(Number(selected)), position?.keycode, position?.angle ?? 0,
      selectedThreshold === 'keep' ? originalThreshold.keycode : qmkInputThresholdKeycode(Number(selectedThreshold)));
  };
  updateWheel();
  return updateWheel;
}
function stickSettingsControls(onChange = () => {}) {
  const panel = details('スティックの設定', []);
  const blank = state.info.type === 'blank';
  if (blank) state.orientation ??= decodeQmkOrientation(DEFAULT_KEYMAP[9]);
  const summary = panel.querySelector('summary');
  let updateRatio = () => {};
  const updateSummary = () => {
    if (blank) {
      const direction = orientationOptions.find(([, keycode]) => keycode === state.orientation?.keycode)?.[0] ?? '向きを選んでください';
      const ratio = state.directionRatioSelection == null ? '' : `／${qmkDirectionRatio(qmkDirectionRatioKeycode(state.directionRatioSelection)).label}`;
      const threshold = state.inputThresholdSelection == null ? '' : `／反応 ${qmkInputThreshold(qmkInputThresholdKeycode(state.inputThresholdSelection)).label}`;
      summary.textContent = `スティックの設定：${direction}／${state.angleSelection ?? 0}°${ratio}${threshold}`;
    } else {
      const changes = [state.angleSelection === null ? null : `${state.angleSelection}°`, state.directionRatioSelection == null ? null : qmkDirectionRatio(qmkDirectionRatioKeycode(state.directionRatioSelection)).label,
        state.inputThresholdSelection == null ? null : `反応 ${qmkInputThreshold(qmkInputThresholdKeycode(state.inputThresholdSelection)).label}`];
      summary.textContent = changes.every(value => value === null) ? 'スティックの設定'
        : `スティックの設定：${changes.filter(value => value !== null).join('／')}`;
    }
    onChange();
  };
  panel.open = blank;
  if (blank) photo('controller', 'デフォルトの向きの本体', panel);
  const updatePosition = () => { updateSummary(); updateRatio(); };
  orientationControls(panel, updatePosition);
  angleControls(panel, updatePosition);
  if (state.target?.type === 'qmk') updateRatio = directionRatioControls(panel, state.directionRatioSelection, state.info.type === 'qmk' ? state.keys?.[10] : null,
    state.inputThresholdSelection, state.info.type === 'qmk' ? state.keys?.[11] : null, state.info.type === 'qmk', value => {
    state.directionRatioSelection = value; updateSummary();
  }, value => {
    state.inputThresholdSelection = value; updateSummary();
  }, () => {
    if (!state.orientation?.keycode) return null;
    if (state.angleSelection !== null) return { keycode: state.orientation.keycode, angle: state.angleSelection };
    if (state.info.type === 'qmk') return { keycode: state.orientation.keycode, angle: qmkAngleOffset(state.keys, state.info.angle1Step15 === true) };
    if (state.info.type === 'gp2040') {
      const mapped = gpAngleToQmk(state.orientation.keycode, state.orientation.angleOffset ?? 0);
      return { keycode: mapped.mode2Keycode, angle: (mapped.mode1Keycode - 0x1e) * 15 };
    }
    return { keycode: state.orientation.keycode, angle: 0 };
  });
  updateSummary();
}
function settingSelect(labelText, options, value, onChange, parent = app) {
  const row = el('label', '', 'setting-row'); parent.append(row);
  row.append(el('span', labelText));
  const select = el('select', '', 'setting-select');
  for (const [label, code] of options) {
    const option = el('option', label); option.value = String(code); select.append(option);
  }
  select.value = String(value);
  select.addEventListener('change', () => onChange(select.value));
  row.append(select);
  return select;
}
function settingPercentInput(labelText, value, onInput) {
  const row = add(el('label', '', 'setting-row'));
  row.append(el('span', labelText));
  const input = el('input', '', 'setting-select');
  input.type = 'text'; input.inputMode = 'numeric'; input.maxLength = 3;
  input.value = String(value ?? '');
  input.dataset.lastValue = input.value;
  input.addEventListener('input', () => {
    if (!/^\d{0,3}$/.test(input.value)) { input.value = input.dataset.lastValue; return; }
    input.dataset.lastValue = input.value;
    onInput(input.value === '' ? null : Number(input.value));
  });
  row.append(input);
  return input;
}
function beginKeyCapture(index, control, status) {
  keyCaptureCleanup?.();
  status.textContent = `${control.dataset.label}に割り当てるキーを押してください。`;
  const receive = event => {
    event.preventDefault(); event.stopPropagation();
    const code = keycodeForCode(event.code);
    if (code === null) { status.textContent = 'このキーは選べません。別のキーを押してください。'; return; }
    state.settingsDraft.keys[index] = code;
    control.textContent = keyLabel(code);
    control.setAttribute('aria-label', `${control.dataset.label}：${keyLabel(code)}`);
    status.textContent = `${control.dataset.label}を変更しました。`;
    keyCaptureCleanup?.(); keyCaptureCleanup = null;
  };
  window.addEventListener('keydown', receive, true);
  keyCaptureCleanup = () => window.removeEventListener('keydown', receive, true);
}
function settingKeyButton(labelText, keycode, onClick) {
  const row = add(el('div', '', 'setting-row'));
  row.append(el('span', labelText));
  const control = el('button', keyLabel(keycode), 'setting-value-button');
  control.type = 'button';
  control.dataset.label = labelText;
  control.setAttribute('aria-label', `${labelText}：${keyLabel(keycode)}`);
  control.addEventListener('click', () => run(() => onClick(control)));
  row.append(control);
  return control;
}
function settingsUpdateAvailable(info) {
  if (!info?.verified || !['gp2040', 'qmk'].includes(info.type)) return false;
  const latest = manifest.images.find(image => image.latest && image.type === info.type);
  return Boolean(latest && info.codeSha256 !== latest.codeSha256);
}
function settingsDeadzoneAvailable(info) {
  return info?.type === 'gp2040' && info.verified && info.latest === true && info.supportsCustomDeadzone === true;
}
function settingsUpgradePage() {
  const type = state.info.type;
  page('新しいファームウェアがあります', 'confirm');
  button('ファームウェアを更新する', () => {
    state.intent = 'firmware';
    selectTarget(type);
  }, 'secondary');
  button('今のまま設定を変える', settingsPage, 'secondary');
  button('中止して本体を戻す', cancelErase, 'back');
}
function settingsPage() {
  if (!state.boot?.ready || !state.flash || !state.backup || !['gp2040', 'qmk'].includes(state.info?.type)) throw new Error('本体の設定を確認できませんでした。');
  const qmk = state.info.type === 'qmk';
  if (!state.settingsDraft) {
    let buttons = null, buttonError = null;
    if (!qmk && !state.orientation.legacyWiring) {
      try { buttons = readGpButtons(state.flash); } catch (error) { buttonError = error.message; }
    }
    state.settingsDraft = { keycode: state.orientation.keycode, angle: null, directionRatio: null, inputThreshold: null, buttons, buttonError,
      deadzone: settingsDeadzoneAvailable(state.info) ? readGpDeadzone(state.flash) : null, keys: qmk ? [...state.keys] : null };
  }
  const draft = state.settingsDraft;
  page(`${labels[state.info.type]}の設定を変える`, 'confirm');
  if (!state.info.verified) {
    paragraph('この本体の設定形式を確認できないため、変更を止めています。', 'message');
    button('バックアップを保存', downloadBackup, 'secondary');
    button('中止して本体を戻す', cancelErase, 'back');
    return;
  }
  let updateRatio = () => {};
  if (state.orientation.legacyWiring) paragraph('旧配線のため、スティックの向きとボタン割当は変更できません。');
  else settingSelect('スティックの向き', orientationOptions, draft.keycode, value => {
    draft.keycode = Number(value);
    if (qmk) draft.keys[9] = draft.keycode;
    updateRatio();
  });
  const currentAngle = qmk ? qmkAngleOffset(state.keys, state.info.angle1Step15 === true) : state.orientation.angleOffset;
  if (qmk || state.info.supportsAngleOffset) {
    const angleChoices = [[`現在のまま（${currentAngle}°）`, 'keep'], ...angleOptions.map(angle => [`${angle}°`, angle])];
    settingSelect('上出力になる傾き', angleChoices, draft.angle === null ? 'keep' : draft.angle, value => {
      draft.angle = value === 'keep' ? null : Number(value);
      if (qmk) draft.keys[8] = draft.angle === null ? state.keys[8] : qmkAngleKeycode(draft.angle, state.info);
      updateRatio();
    });
  } else paragraph('この版は角度の変更に対応していません。');
  let save, refreshDeadzone = () => true;
  if (settingsDeadzoneAvailable(state.info) && draft.deadzone?.enabled) {
    const inner = settingPercentInput('反応し始める位置（%）', draft.deadzone.inner, value => {
      draft.deadzone.inner = value; refreshDeadzone();
    });
    const outer = settingPercentInput('反応し終わる位置（%）', draft.deadzone.outer, value => {
      draft.deadzone.outer = value; refreshDeadzone();
    });
    const figure = el('figure', '', 'direction-ratio-figure');
    figure.setAttribute('role', 'img');
    const wheel = el('div', '', 'direction-ratio-wheel');
    figure.append(wheel); add(figure);
    const error = paragraph('0〜100の整数で、開始位置を終了位置より小さくしてください。', 'message');
    refreshDeadzone = () => {
      const valid = Number.isInteger(draft.deadzone.inner) && Number.isInteger(draft.deadzone.outer) &&
        draft.deadzone.inner >= 0 && draft.deadzone.outer <= 100 && draft.deadzone.inner < draft.deadzone.outer;
      error.hidden = valid;
      figure.hidden = !valid || draft.keycode === null;
      if (!figure.hidden) {
        const display = gpDeadzoneDisplay(draft.deadzone.inner, draft.deadzone.outer, draft.keycode, draft.angle ?? currentAngle);
        wheel.innerHTML = display.svg;
        figure.setAttribute('aria-label', display.ariaLabel);
      }
      if (save) save.disabled = !state.saved || !valid;
      return valid;
    };
    updateRatio = refreshDeadzone;
    refreshDeadzone();
  } else if (settingsDeadzoneAvailable(state.info) && draft.deadzone) paragraph('反応位置は本体の設定画面で変更してください。');
  if (qmk) {
    updateRatio = directionRatioControls(app, draft.directionRatio, state.keys[10], draft.inputThreshold, state.keys[11], true, value => {
      draft.directionRatio = value;
      draft.keys[10] = value === null ? state.keys[10] : qmkDirectionRatioKeycode(value);
    }, value => {
      draft.inputThreshold = value;
      draft.keys[11] = value === null ? state.keys[11] : qmkInputThresholdKeycode(value);
    }, () => ({ keycode: draft.keycode, angle: draft.angle ?? currentAngle }));
    add(el('h2', 'キーの割当', 'settings-heading'));
    const status = paragraph('右のキー表示を押し、割り当てたいPCのキーを押してください。');
    const names = ['上', '左', '下', '右', 'スティック押し込み', 'オプションボタン1', 'オプションボタン2', 'オプションボタン3'];
    names.forEach((name, index) => {
      settingKeyButton(name, draft.keys[index], control => beginKeyCapture(index, control, status));
    });
  } else if (draft.buttons) {
    add(el('h2', 'ボタンの割当', 'settings-heading'));
    const names = ['スティック押し込み', 'オプションボタン1', 'オプションボタン2', 'オプションボタン3'];
    names.forEach((name, index) => {
      const current = draft.buttons[index];
      const options = GP_BUTTON_ACTIONS.some(([, action]) => action === current)
        ? GP_BUTTON_ACTIONS : [[current === 16 ? 'A2（現在の割当）' : `現在の割当（コード ${current}）`, current], ...GP_BUTTON_ACTIONS];
      settingSelect(name, options, current, value => { draft.buttons[index] = Number(value); });
    });
  } else if (draft.buttonError) paragraph('ボタンの設定を読み取れないため、ボタンの割当は変更できません。', 'message');
  backupSaveControls('設定を保存する前にバックアップを保存してください。', settingsPage);
  save = button('設定を保存', executeSettings);
  save.disabled = !state.saved || !refreshDeadzone();
  button('中止して本体を戻す', cancelErase, 'back');
}
async function executeSettings() {
  if (state.intent !== 'settings' || !state.info?.verified || !state.saved || !state.boot?.ready || !state.flash || !state.settingsDraft) throw new Error('設定を保存する準備ができていません。');
  const type = state.info.type, draft = state.settingsDraft;
  const after = state.flash.slice();
  if (type === 'gp2040') {
    if (draft.angle !== null && !state.info.supportsAngleOffset) throw new Error('この版は角度の変更に対応していません。');
    if (draft.deadzone && !settingsDeadzoneAvailable(state.info)) throw new Error('この版は反応位置の設定に対応していません。');
    after.set(updateGpSettings(state.flash, { keycode: draft.keycode, angle: draft.angle, buttons: draft.buttons, deadzone: draft.deadzone }), 0x1f8000);
    readGpConfig(after);
    if (draft.deadzone) {
      const saved = readGpDeadzone(after);
      if (saved.enabled !== draft.deadzone.enabled || saved.inner !== draft.deadzone.inner || saved.outer !== draft.deadzone.outer) throw new Error('反応位置の設定を確認できませんでした。');
    }
    if (draft.buttons && !readGpButtons(after).every((action, index) => action === draft.buttons[index])) throw new Error('ボタンの割当を確認できませんでした。');
  } else if (type === 'qmk') {
    if (draft.angle !== null) draft.keys[8] = qmkAngleKeycode(draft.angle, state.info);
    draft.keys[9] = draft.keycode;
    after.set(updateQmkUserSettings(state.originalFlash, state.info, state.keys, draft.keys), 0x1fe000);
    state.expectedPostKeys = [...draft.keys];
  } else throw new Error('出力の種類を確認できませんでした。');
  const sectors = changedSectors(state.flash, after);
  const first = FLASH_BASE + (type === 'qmk' ? 0x1fe000 : 0x1f8000);
  if (sectors.some(({ address }) => address < first || address >= FLASH_BASE + FLASH_SIZE) || sectors.length > (type === 'qmk' ? 2 : 8)) throw new Error('設定領域以外の変更を検出したため中止しました。');
  const progress = progressPage('設定を保存・照合中', 'writing'); paragraph('USBを抜かないでください。');
  state.writingAttempted = true;
  if (sectors.length) await state.boot.program(sectors, progress); else progress(100);
  const offset = type === 'qmk' ? 0x1fe000 : 0x1f8000;
  const length = type === 'qmk' ? 0x2000 : 0x8000;
  const verified = await state.boot.read(FLASH_BASE + offset, length);
  if (!verified.every((byte, index) => byte === after[offset + index])) throw new Error('設定の読戻し照合に失敗しました。');
  await state.boot.reboot(); state.boot = null;
  state.target = { type }; state.armed = false; localStorage.removeItem(pendingKey);
  testPage();
}
async function downloadBackup() {
  if (!state.backup) throw new Error('バックアップがまだありません。');
  const bytes = await packBackup(state.backup);
  download(backupFilename(), bytes);
}
async function saveBackup() {
  const { backup, boot, backupDownload } = state;
  if (!backup) throw new Error('バックアップがまだありません。');
  if (!backupConnectionReady(backup, boot)) return false;
  const name = backupFilename();
  let handle;
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      handle = await window.showSaveFilePicker({ suggestedName: name, startIn: 'downloads', excludeAcceptAllOption: true,
        types: [{ description: 'バックアップファイル', accept: { 'application/octet-stream': ['.backup'] } }],
      });
    } catch (error) {
      if (error.name === 'AbortError') { backupConnectionReady(backup, boot); return false; }
      if (error.name !== 'SecurityError') throw error;
    }
  }
  const bytes = backupDownload?.bytes ?? await packBackup(backup);
  if (handle) {
    const writable = await handle.createWritable();
    try {
      await writable.write(bytes);
      await writable.close();
    } catch (error) {
      try { await writable.abort(); } catch { /* Preserve the original save failure. */ }
      throw error;
    }
  }
  if (!backupConnectionReady(backup, boot)) return false;
  if (handle) {
    state.saved = true;
    state.backupDownload = null;
  } else {
    download(name, bytes);
    if (!state.saved) state.backupDownload = { backup, boot, bytes };
  }
  return true;
}
function backupConnectionReady(backup, boot) {
  if (state.backup !== backup || state.boot !== boot) return false;
  if (boot?.ready) return true;
  if (boot) showBootDisconnect();
  return false;
}
function chooseSavedBackup(review) {
  const pending = state.backupDownload;
  if (!pending) return;
  const input = el('input'); input.type = 'file'; input.accept = '.backup';
  input.addEventListener('change', () => run(async () => {
    const file = input.files[0];
    if (!file || state.backupDownload !== pending || !backupConnectionReady(pending.backup, pending.boot)) return;
    const bytes = file.size === pending.bytes.length ? new Uint8Array(await file.arrayBuffer()) : null;
    if (state.backupDownload !== pending || !backupConnectionReady(pending.backup, pending.boot)) return;
    if (bytes?.length !== pending.bytes.length || !bytes.every((byte, index) => byte === pending.bytes[index])) {
      throw new Error('バックアップの内容が一致しません。今回保存した .backup ファイルを選んでください。');
    }
    state.saved = true;
    state.backupDownload = null;
    review();
  })); input.click();
}
function backupSaveControls(message, review) {
  const downloaded = Boolean(state.backupDownload);
  if (!state.saved) paragraph(downloaded ? 'ダウンロードした .backup ファイルを選んでください。' : message);
  if (downloaded) button('保存したファイルを選ぶ', () => chooseSavedBackup(review), 'secondary');
  button(state.saved || downloaded ? 'バックアップをもう一度保存' : 'バックアップを保存', async () => {
    if (await saveBackup()) review();
  }, 'secondary');
}
function confirmPage() {
  renderWriteConfirmation({
    ui: { page, add, el, paragraph, button, details, stickSettingsControls, backupSaveControls },
    model: {
      sourceType: state.info.type, targetType: state.target.type, verified: state.info.verified,
      labels, orientationOptions, backupRequired: requiresBackup(state.info),
      canSaveRecoveryFile: state.info.type !== 'qmk' || state.normalizedBackup,
      getOrientation: () => state.orientation,
      hasSavedBackup: () => state.saved,
    },
    actions: {
      executeUpdate, cancel: state.intent === 'firmware' ? cancelErase : targetPage,
      acceptUnknown: checked => { state.acceptedUnknown = checked; },
      reviewAfterBackup: () => {
        if (state.restored) restoreConfirm();
        else confirmPage();
      },
      saveRecoveryFile: () => download(backupFilename('uf2'), flashToUf2(state.originalFlash)),
    },
  });
}
async function executeUpdate() {
  if ((requiresBackup(state.info) && !state.saved) || !state.boot?.ready || !state.orientation || !state.target || !state.flash) throw new Error('本体に接続し、内容を確認してください。');
  if (state.info.type !== 'blank' && !state.info.verified && !state.acceptedUnknown) throw new Error('未確認の版について注意を確認してください。');
  const selectedAngle = state.angleSelection ?? null;
  if (selectedAngle !== null && !angleOptions.includes(selectedAngle)) throw new Error('角度は0〜75度を15度刻みで選んでください。');
  const directionRatioKeycode = state.directionRatioSelection == null ? null : qmkDirectionRatioKeycode(state.directionRatioSelection);
  if (directionRatioKeycode !== null && state.target.type !== 'qmk') throw new Error('方向の出力割合はキーボード出力でのみ変更できます。');
  const inputThresholdKeycode = state.inputThresholdSelection == null ? null : qmkInputThresholdKeycode(state.inputThresholdSelection);
  if (inputThresholdKeycode !== null && state.target.type !== 'qmk') throw new Error('反応する位置はキーボード出力でのみ変更できます。');
  const angleOffset = selectedAngle ?? (state.info.type === 'qmk' && state.target.type === 'gp2040' ? qmkAngleOffset(state.keys, state.info.angle1Step15 === true) : 0);
  const gpToQmk = selectedAngle === null && state.info.type === 'gp2040' && state.target.type === 'qmk' ? gpAngleToQmk(state.orientation.keycode, state.orientation.angleOffset ?? 0) : null;
  if (state.target.type === 'gp2040' && angleOffset !== 0 && !state.target.supportsAngleOffset) throw new Error('配布ファームウェアが角度の引継ぎに対応していません。ページを読み込み直してください。');
  const progress = progressPage('書き込み・照合中', 'writing'); paragraph('USBを抜かないでください。');
  const uf2 = await fetchFirmware(state.target);
  const same = state.info.type === state.target.type;
  const config = state.target.type === 'gp2040'
    ? same ? state.orientation.legacyWiring && selectedAngle === null ? null : updateGpOrientation(state.flash, state.orientation.legacyWiring ? null : state.orientation.keycode, selectedAngle)
      : createGpConfig(state.orientation.keycode, angleOffset)
    : null;
  const keepQmk = same && state.target.type === 'qmk' && state.info.verified && state.info.codeSha256 === state.target.codeSha256;
  const qmk = state.target.type === 'qmk' ? createQmkSettings(state.target, {
    keycode: gpToQmk?.mode2Keycode ?? state.orientation.keycode, keys: same ? state.keys : null,
    preserved: keepQmk ? state.originalFlash.subarray(0x1fe000) : null,
    migrateLegacyAngle7: same && state.info.angle1Step15 !== true,
    angle1Keycode: selectedAngle === null ? gpToQmk?.mode1Keycode ?? null : 0x1e + selectedAngle / 15,
    directionRatioKeycode, inputThresholdKeycode,
  }) : null;
  const plan = planFirmware(state.flash, uf2, { config, qmkSettings: qmk?.raw, clearSettings: !same || (qmk && !keepQmk) });
  state.expectedPostKeys = qmk?.keys ?? null;
  localStorage.setItem(pendingTargetKey, JSON.stringify({ type: state.target.type, keycode: qmk?.keys?.[9] ?? state.orientation.keycode, keys: state.info.type === 'qmk' && same ? state.keys : null, expected: state.expectedPostKeys }));
  state.writingAttempted = true;
  if (plan.sectors.length) await state.boot.program(plan.sectors, progress); else progress(100);
  await state.boot.reboot(); state.boot = null;
  localStorage.removeItem(pendingKey); state.armed = false; testPage();
}
function finishQmk() {
  page('キーボード出力へ再接続', 'finish-qmk'); paragraph('本体を差し替えずに接続してください。向きの設定を仕上げます。');
  button('デバイスに接続', async () => {
    const device = await chooseKeyboard();
    const current = await readKeymap(device);
    if (!matchesKeymap(current, state.expectedPostKeys, Boolean(state.restored))) throw new Error('書き換えた本体の設定と一致しません。対象の本体を選び直してください。');
    if (state.keys && state.info.type === 'qmk') await restoreKeymap(device, state.keys);
    else await writeKeys(device, [[9, state.orientation.keycode]]);
    const keys = await readKeymap(device);
    if (keys[9] !== state.orientation.keycode) throw new Error('向きの設定を確認できませんでした。');
    localStorage.removeItem(pendingKey); state.armed = false; testPage();
  });
}
function testPage() {
  page('スティックとボタンを確認', 'test');
  const isKeyboard = (state.target?.type ?? state.restored?.info.type) === 'qmk';
  paragraph('本体が再接続されるまで少しお待ちください。');
  paragraph(isKeyboard ? 'PCのキーボードには触れず、本体のスティックを動かして押し込み、付いているボタンを1つずつ押してください。'
    : 'スティックを動かして押し込み、付いているボタンを1つずつ押してください。');
  function inputMonitor() {
    const indicators = new Map();
    const inputs = el('div', '', 'input-checks'); inputs.setAttribute('aria-label', '受信した入力');
    function indicate(key, label, pressed) {
      let item = indicators.get(key);
      if (!item) {
        const node = el('div', '', 'input-check'); const name = el('span', label); const status = el('span');
        node.append(name, status); inputs.append(node); item = { node, status, seen: false }; indicators.set(key, item);
      }
      item.seen ||= pressed;
      item.node.className = `input-check${pressed ? ' pressed' : item.seen ? ' seen' : ''}`;
      item.status.textContent = pressed ? '押しています' : item.seen ? '✓ 入力あり' : '';
    }
    return { inputs, indicators, indicate };
  }
  let updateController;
  if (isKeyboard) {
    const { inputs, indicate } = inputMonitor();
    const box = add(el('div', '', 'key-test gamepad-monitor')); box.tabIndex = 0;
    box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'キーボード入力の確認');
    const hint = el('p', 'ここをクリックすると、入力の確認を再開できます。', 'quiet'); hint.style.visibility = 'hidden';
    const pad = el('div', '', 'stick-test'), dot = el('span', '', 'stick-dot'); pad.append(dot); box.append(pad, inputs, hint);
    const mapping = keyboardTestMapping(state.expectedPostKeys ?? state.keys ?? DEFAULT_KEYMAP), held = new Set();
    const names = ['スティック押し込み', 'オプションボタン1', 'オプションボタン2', 'オプションボタン3'];
    const detail = details('入力の詳細', ['キーボード出力は、スティックを倒した量を取得できません。']);
    if (mapping.some(code => !code)) detail.append(el('p', '同じキーの割り当てや特殊な設定は、操作位置を区別して表示できません。'));
    const received = el('p'); detail.append(received);
    function render() {
      const { x, y } = keyboardTestPosition(mapping, held);
      dot.style.left = `${(x + 1) * 50}%`; dot.style.top = `${(y + 1) * 50}%`;
      names.forEach((name, i) => indicate(i, name, Boolean(mapping[i + 4] && held.has(mapping[i + 4]))));
    }
    render();
    box.addEventListener('focus', () => { hint.style.visibility = 'hidden'; });
    box.addEventListener('keydown', event => {
      if (event.key !== 'Tab') event.preventDefault(); // Tab still leaves the test area.
      held.add(event.code); received.textContent = `入力：${event.key}`; render();
    });
    box.addEventListener('keyup', event => {
      if (event.key !== 'Tab') event.preventDefault();
      held.delete(event.code); render();
    });
    box.addEventListener('blur', () => {
      held.clear(); render(); hint.style.visibility = 'visible';
    });
    box.focus({ preventScroll: true });
  } else {
    const monitors = add(el('div', '', 'gamepad-monitors'));
    const standardButtons = [[10, 'スティック押し込み'], [0, 'オプションボタン1'], [1, 'オプションボタン2'], [2, 'オプションボタン3']];
    paragraph('ボタンがない本体は、スティック押し込みだけ確認してください。');
    const status = paragraph('本体が表示されない場合は、スティックを一度押し込んでください。');
    const cards = new Map();
    updateController = () => {
      const pads = [...(navigator.getGamepads?.() ?? [])].filter(p => p?.connected);
      const identities = new Set(pads.map(p => JSON.stringify([p.index, p.id, p.mapping])));
      for (const [identity, card] of cards) {
        if (!identities.has(identity)) { card.node.remove(); cards.delete(identity); }
      }
      const waitingForController = pads.length === 0;
      if (complete.hidden !== waitingForController) {
        complete.hidden = waitingForController;
        status.hidden = !waitingForController;
      }
      for (const gamepad of pads) {
        const identity = JSON.stringify([gamepad.index, gamepad.id, gamepad.mapping]);
        let card = cards.get(identity);
        if (!card) {
          const node = el('section', '', 'gamepad-monitor');
          node.append(el('h2', `${gamepad.index + 1}：${gamepad.id}`));
          const pad = el('div', '', 'stick-test'), dot = el('span', '', 'stick-dot'); pad.append(dot); node.append(pad);
          const monitor = inputMonitor(); node.append(monitor.inputs);
          const coordinates = el('p', '', 'quiet'); node.append(coordinates); monitors.append(node);
          card = { node, dot, coordinates, ...monitor }; cards.set(identity, card);
        }
        const named = gamepad.mapping === 'standard';
        if (named) for (const [index, name] of standardButtons) card.indicate(index, name, Boolean(gamepad.buttons[index]?.pressed));
        for (let index = 0; index < gamepad.buttons.length; index++) {
          if (named && standardButtons.some(([i]) => i === index)) continue;
          if (gamepad.buttons[index].pressed || card.indicators.has(index)) card.indicate(index, `入力 ${index + 1}`, gamepad.buttons[index].pressed);
        }
        const x = gamepad.axes[0] ?? 0, y = gamepad.axes[1] ?? 0;
        card.dot.style.left = `${(Math.max(-1, Math.min(1, x)) + 1) * 50}%`;
        card.dot.style.top = `${(Math.max(-1, Math.min(1, y)) + 1) * 50}%`;
        card.coordinates.textContent = `X ${x.toFixed(2)} / Y ${y.toFixed(2)}`;
      }
    };
  }
  const complete = button('操作を確認できました', () => {
    localStorage.removeItem(pendingTargetKey);
    if (state.manualSettingsIncluded && state.route === 'qmk') {
      localStorage.removeItem(pendingKey); state.armed = false; state.manualSettingsIncluded = false;
    }
    if (state.route === 'qmk' && state.target?.type === 'gp2040') {
      localStorage.removeItem(pendingKey); state.armed = false;
    }
    page(state.intent === 'settings' ? '設定を保存しました' : '書き換えが完了しました', 'done'); button('最初に戻る', start);
  });
  complete.hidden = !isKeyboard;
  button('操作できない・元に戻す', recovery, 'back');
  if (updateController) testTimer = setInterval(updateController, 16);
}
async function recovery() {
  const type = state.eraseRequested ? 'blank' : state.writingAttempted ? state.target?.type : state.info?.type ?? state.route;
  const keyboardPossible = !['gp2040', 'blank'].includes(type);
  let pending;
  try { pending = JSON.parse(localStorage.getItem(pendingTargetKey) ?? 'null'); } catch { /* Ignore an unreadable saved state. */ }
  await state.boot?.close(); state.boot = null; state.route = 'recovery';
  page('復旧する');
  if (state.restored) button('接続方法を選ぶ', restoreConnectionGuide);
  button(state.restored ? '別のバックアップを選ぶ' : 'バックアップを選ぶ', chooseRestore, state.restored ? 'back' : 'primary');
  if (keyboardPossible && pending?.type === 'qmk') button('キーボードの設定を仕上げる', resumeKeyboard, 'back');
  if (keyboardPossible && (state.keys ?? cachedKeys())) button('ボタンを元に戻す', rollbackKeys, 'back');
  button('戻る', start, 'back');
}
function restoreConnectionGuide() {
  if (!state.restored) throw new Error('バックアップを選んでください。');
  page('今の本体の状態を選んでください');
  button('コントローラー出力で起動する', controllerGuide, 'secondary');
  button('キーボード出力で起動する', keyboardGuide, 'secondary');
  button('起動しない・分からない', restoreBootGuide, 'secondary');
  button('戻る', recovery, 'back');
}
function chooseRestore() {
  const input = el('input'); input.type = 'file'; input.accept = '.backup,.json,application/json';
  input.addEventListener('change', () => run(async () => {
    const file = input.files[0]; if (!file) return;
    state.restored = await readBackupFile(file, manifest);
    state.route = 'recovery';
    if (state.boot?.ready && state.flash) restoreConfirm();
    else restoreConnectionGuide();
  })); input.click();
}
function restoreConfirm() {
  page('元の内容に戻します', 'confirm'); paragraph(`保存された内容：${labels[state.restored.info.type]}`);
  paragraph('バックアップを取った本体であることを確認してください。');
  button('バックアップを復元', async () => {
    const progress = progressPage('復元・照合中', 'writing'); paragraph('USBを抜かないでください。');
    state.writingAttempted = true;
    const plan = changedSectors(state.flash, state.restored.flash);
    if (plan.length) await state.boot.program(plan, progress);
    state.keys = state.restored.keys; state.info = state.restored.info; state.target = state.restored.info;
    state.expectedPostKeys = state.keys;
    await state.boot.reboot(); state.boot = null;
    if (state.info.type === 'qmk' && state.keys) { state.orientation = decodeQmkOrientation(state.keys[9]); finishQmk(); }
    else if (state.info.type === 'blank') { page('未書き込みの状態に戻しました', 'done'); button('最初に戻る', start); }
    else testPage();
  });
}
function resumeKeyboard() {
  const pending = JSON.parse(localStorage.getItem(pendingTargetKey) ?? 'null');
  if (!pending || pending.type !== 'qmk') throw new Error('中断した設定が見つかりません。バックアップから復元してください。');
  state.orientation = decodeQmkOrientation(pending.keycode); state.keys = pending.expected ?? pending.keys;
  state.expectedPostKeys = pending.expected;
  state.info = { type: pending.keys ? 'qmk' : 'blank' }; state.target = manifest.images.find(i => i.type === 'qmk' && i.latest); finishQmk();
}
window.addEventListener('beforeunload', event => { if (state.busy || state.armed) { event.preventDefault(); event.returnValue = ''; } });
function bootDisconnected(event) {
  if (state.boot?.device !== event.device) return;
  state.boot.ready = false;
  if (!state.busy) showBootDisconnect();
}
function showBootDisconnect() {
  state.boot = null;
  state.saved = false;
  state.backupDownload = null;
  const error = new Error('本体との接続が切れました。接続し直してください。');
  if (state.writingAttempted) showError(error);
  else connectionHelp(state.updaterBack ?? bootGuide, error);
}
navigator.usb?.addEventListener('disconnect', bootDisconnected);
if (document.modelContext?.registerTool) {
  try { Promise.resolve(document.modelContext.registerTool({ name: 'get_clover_update_selection', description: '現在の画面と選択状態を返します。USB通信や書き込みは行いません。', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true }, execute(input) { if (!input || Array.isArray(input) || Object.keys(input).length) throw new Error('引数は空のオブジェクトで指定してください。'); return { stage: state.stage, source: state.info?.type ?? state.route, target: state.target?.type ?? null, version: state.info?.version ?? null, busy: state.busy }; } })).catch(() => {}); } catch {}
}
try { await start(); }
catch (error) { page('読み込めませんでした'); showError(error); }
