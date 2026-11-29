export function renderStartMenu({ ui, actions, showBrowserNotice, cloneLicenseContent, requestManifest }) {
  const { page, button, manufacturingButton, details, photo, paragraph, el } = ui;
  const { beginFirmware, beginSettings, beginErase, chooseRestore, getRollbackAction, getRecoveryAction } = actions;
  page('何をしますか？', 'start');
  const operations = [
    button('キーボード出力をコントローラー出力に変更する', () => beginFirmware('qmk', 'gp2040'), 'secondary'),
    button('コントローラー出力をキーボード出力に変更する', () => beginFirmware('gp2040', 'qmk'), 'secondary'),
    button('コントローラー出力の設定を変える', () => beginSettings('gp2040'), 'secondary'),
    button('キーボード出力の設定を変える', () => beginSettings('qmk'), 'secondary'),
    manufacturingButton('未書き込み状態からコントローラー出力にする', () => beginFirmware('blank', 'gp2040')),
    manufacturingButton('未書き込み状態からキーボード出力にする', () => beginFirmware('blank', 'qmk')),
    manufacturingButton('未書き込みの状態に戻す', beginErase),
    manufacturingButton('コントローラー出力のファームウェアを更新する', () => beginFirmware('gp2040', 'gp2040')),
    manufacturingButton('キーボード出力のファームウェアを更新する', () => beginFirmware('qmk', 'qmk')),
    button('バックアップから復元', chooseRestore, 'back'),
  ];
  const compatibility = details('対応する本体について', ['写真と同じUSB Type-Cが挿さるバージョンのみ対応しています。写真と同じ形状でも購入時期が古いと配線が異なり、対応していない可能性があります。', '旧製品を書き換えると、スティックやボタンが動作しなくなる場合があります。復元にはケースを開け、基板のBOOTSELボタンを操作する必要がある場合があります。']);
  const devicePhoto = photo('usb', 'USB Type-Cで接続する対応本体', compatibility);
  compatibility.insertBefore(devicePhoto, compatibility.children[1]);
  const rollback = getRollbackAction();
  if (rollback) button('中断したボタン設定を元に戻す', rollback, 'back');
  const recover = getRecoveryAction();
  if (recover) operations.push(button('前回の書き込みを復旧する', recover, 'back'));
  if (showBrowserNotice) paragraph('ChromeまたはEdgeでこのページを開いてください。', 'message');
  const source = details('ソースとライセンス', []);
  source.classList.add('license-content');
  source.append(cloneLicenseContent());
  if (requestManifest) prepareMenuManifest(operations, compatibility, el, requestManifest);
}

function prepareMenuManifest(operations, compatibility, el, requestManifest) {
  for (const operation of operations) operation.disabled = true;
  const status = el('p');
  const retry = el('button', '配布情報を再取得する', 'back');
  retry.addEventListener('click', load);
  compatibility.before(status, retry);
  void load();

  async function load() {
    retry.hidden = true;
    status.className = 'quiet';
    status.textContent = '配布情報を読み込んでいます。';
    try { await requestManifest(); }
    catch {
      status.className = 'message';
      status.textContent = '配布情報を読み込めませんでした。';
      retry.hidden = false;
      return;
    }
    for (const operation of operations) {
      if (operation.dataset.wasDisabled === undefined) operation.disabled = false;
      else operation.dataset.wasDisabled = 'false';
    }
    status.remove(); retry.remove();
  }
}
