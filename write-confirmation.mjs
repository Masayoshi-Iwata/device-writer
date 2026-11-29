export function renderWriteConfirmation({ ui, model, actions }) {
  const { page, add, el, paragraph, button, details, stickSettingsControls } = ui;
  const {
    sourceType, targetType, verified, labels, orientationOptions,
    backupRequired, canSaveRecoveryFile, getOrientation, hasSavedBackup,
  } = model;
  const { executeUpdate, cancel, acceptUnknown, saveBackupAndReview, saveRecoveryFile } = actions;

  page('この内容で書き換えます', 'confirm');
  const blank = sourceType === 'blank';
  const review = add(el('div', blank ? labels[targetType] : `${labels[sourceType]} → ${labels[targetType]}`, 'review'));
  let write;
  if (backupRequired) {
    if (sourceType !== targetType) paragraph('スティックの向きと角度以外の設定は初期化されます。');
    else if (sourceType === 'qmk' && !verified) paragraph('向きとボタン設定を引き継ぎます。マクロなど、その他の設定は初期化されます。');
  }
  stickSettingsControls(() => {
    if (!blank) return;
    const orientation = getOrientation();
    const direction = orientationOptions.find(([, keycode]) => keycode === orientation?.keycode)?.[0];
    review.textContent = direction ? `${labels[targetType]}／${direction}` : labels[targetType];
    if (write) {
      write.disabled = !orientation;
      if (write.dataset.wasDisabled !== undefined) write.dataset.wasDisabled = String(write.disabled);
    }
  });
  if (backupRequired) {
    const saved = hasSavedBackup();
    if (!saved) paragraph('先にバックアップを保存してください。');
    button(saved ? 'バックアップをもう一度保存' : 'バックアップを保存', saveBackupAndReview, 'secondary');
    const help = details('バックアップについて', ['現在のプログラムと設定を保存します。復元には基板のBOOTSEL操作が必要になる場合があります。']);
    if (saved && canSaveRecoveryFile) {
      help.append(el('p', '直接コピーして復元できるファイルも保存できます。'));
      help.append(button('元の状態に戻すファイルを保存', saveRecoveryFile, 'back'));
    }
  }
  let consent;
  if (!blank && !verified) {
    const label = add(el('label', '', 'consent'));
    consent = el('input');
    consent.type = 'checkbox';
    label.append(consent, el('span', '本体を差し替えていないことと、旧配線では操作できなくなる場合があることを確認しました。'));
  }
  write = button('ファームウェア更新', executeUpdate);
  write.disabled = (backupRequired && !hasSavedBackup()) || (blank && !getOrientation());
  if (consent) {
    write.disabled = true;
    consent.addEventListener('change', () => {
      acceptUnknown(consent.checked);
      write.disabled = !hasSavedBackup() || !consent.checked;
    });
  }
  button('中止して本体を戻す', cancel, 'back');
}
