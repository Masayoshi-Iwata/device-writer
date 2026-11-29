export function createConnectionGuides(ui, actions) {
  const { app, page, paragraph, button, details, photo, el, add, setAssetSource, cloneBootInstructions } = ui;
  const {
    connectionGuideBack, bootGuide, prepareUpdater, prepareKeyboardBoot, rollbackKeys, start, connectBoot,
    canCopyFirmwareOnly, manualFirmwareSettingsNotice, manualFirmwareOnly, canManualRestore, manualRestore, restoreConnectionGuide,
  } = actions;

  function bootInstructions(parent = app) {
    const content = cloneBootInstructions();
    const images = content.querySelectorAll('img[data-asset]');
    parent.append(content);
    images.forEach(image => setAssetSource(image, image.dataset.asset));
  }
  function bootButtonHelp(back, title = '接続できない場合') {
    const panel = details(title, []);
    bootInstructions(panel);
    panel.append(button('BOOTボタンで接続しました', () => prepareUpdater(back), 'secondary'));
    return panel;
  }

  function controllerGuide() {
    page('接続方法を選んでください');
    button('スティックを押し込んで接続 ※', () => controllerPlug(false), 'secondary');
    button('背面の穴を使って接続', () => controllerPlug(true), 'secondary');
    paragraph('※ 押し込み接続は、このサイトで書き換えたもの、または2026年9月20日以降に販売したものが対応しています。それ以外は、背面の穴を使って接続してください。');
    button('戻る', connectionGuideBack(), 'back');
  }
  function pinHolePhoto() {
    const figure = add(el('figure', '', 'pin-photo'));
    photo('back', '背面中央の小さな窓にある金色の2つの穴。丸印の箇所を右下に拡大しています。', figure);
    const overlay = el('div', '', 'pin-overlay');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = `<svg viewBox="0 0 1024 576" xmlns="http://www.w3.org/2000/svg">
    <defs><marker id="pin-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="#df4b13"/></marker></defs>
    <circle cx="568" cy="142" r="29" fill="none" stroke="white" stroke-width="11"/>
    <circle cx="568" cy="142" r="29" fill="none" stroke="#df4b13" stroke-width="6"/>
    <path d="M590 165 703 263" fill="none" stroke="white" stroke-width="11"/>
    <path d="M590 165 703 263" fill="none" stroke="#df4b13" stroke-width="6" marker-end="url(#pin-arrow)"/>
    <rect x="635" y="276" width="350" height="274" rx="16" fill="white" stroke="#df4b13" stroke-width="5"/>
    <svg x="650" y="290" width="320" height="196" viewBox="529 113 80 49">
      <image width="1024" height="576"/>
      <circle cx="562" cy="142" r="6.5" fill="none" stroke="#ffb438" stroke-width="1"/>
      <circle cx="575" cy="142" r="6.5" fill="none" stroke="#ffb438" stroke-width="1"/>
    </svg>
  </svg>`;
    figure.append(overlay, el('span', 'この2つの穴', 'pin-label'));
    setAssetSource(overlay.querySelector('image'), 'back-display.jpg', true);
  }
  function controllerPlug(holes) {
    page(holes ? '2つの穴をつないでUSB接続' : 'スティックを押し込んでUSB接続');
    if (!holes) paragraph('このサイトで書き換えたもの、または2026年9月20日以降に販売したものが対応しています。');
    paragraph('USBケーブルを抜いてください。');
    if (holes) pinHolePhoto(); else photo('controller', '本体のジョイスティック');
    paragraph(holes ? '丸印の2つの穴を金属製のピンセットなどでつないだまま、USBケーブルを接続してください。接続後は、ピンセットなどを穴から離してください。' : 'スティックを押し込んだままUSBケーブルを接続してください。接続後は、スティックから指を離してください。');
    button('接続しました', webConfigGuide);
    bootButtonHelp(() => controllerPlug(holes));
    button('戻る', controllerGuide, 'back');
  }
  function webConfigGuide() {
    page('Reboot → USB (BOOTSEL)');
    const steps = add(el('ol', '', 'reboot-steps'));
    const open = el('li');
    const link = el('a', '設定画面を開く', 'secondary'); link.href = 'http://192.168.7.1/'; link.target = '_blank'; link.rel = 'noopener';
    open.append(link); steps.append(open);
    for (const [label, file, width, height] of [
      ['Rebootを押す', 'reboot-menu.png', 329, 83],
      ['USB (BOOTSEL)を押す', 'reboot-usb.png', 499, 190],
    ]) {
      const step = el('li'); step.append(el('p', label));
      const image = el('img'); image.alt = label; image.width = width; image.height = height;
      step.append(image); steps.append(step);
      setAssetSource(image, file);
    }
    paragraph('別タブで操作したら、このページへ戻ってください。');
    button('USB (BOOTSEL)を選びました', bootGuide);
    const help = details('設定画面が開かない場合', ['USBケーブルを抜き、接続方法を選び直してください。']);
    help.append(button('接続方法を選び直す', controllerGuide, 'secondary'));
    help.append(bootButtonHelp(webConfigGuide, 'それでも開かない場合'));
    button('戻る', controllerGuide, 'back');
  }
  function keyboardGuide() {
    page('USBで接続してください'); photo('usb', '本体を通常どおりUSB接続');
    paragraph('接続後、スティックの押し込みを一時的に「書き込み用の状態に移る」操作へ切り替えます。');
    paragraph('次の画面で「clover_joy」を選んでください。');
    button('接続して準備する', prepareKeyboardBoot);
    bootButtonHelp(keyboardGuide);
    button('戻る', connectionGuideBack(), 'back');
  }

  function keyboardPress() {
    page('スティックを一度押してください'); photo('controller', 'ジョイスティックの押し込み');
    button('押しました', () => prepareUpdater(keyboardPress));
    button('中止してボタンを元に戻す', rollbackKeys, 'back');
  }

  function blankGuide() {
    page('本体をUSBで接続してください'); photo('usb', 'USBケーブル');
    paragraph('未書き込みなら、そのまま書き込み用の本体として表示されます。');
    button('接続しました', () => prepareUpdater(blankGuide)); button('戻る', start, 'back');
  }

  function updaterGuide(back) {
    page('書き込み用の本体に接続');
    paragraph('次の画面で「RP2 Boot」を選んでください。');
    button('デバイスに接続', connectBoot);
    button('接続できない場合', () => connectionHelp(back), 'back');
    button('戻る', back, 'back');
  }

  function connectionHelp(back, error = null) {
    page(error ? '接続できませんでした' : '接続を確認してください');
    if (error) {
      paragraph(error.message, 'message');
      paragraph('ファームウェアの書き込みは始まっていません。');
    } else {
      paragraph('本体が表示されない場合は、接続方法を確認してください。');
    }
    if (canCopyFirmwareOnly()) {
      paragraph(manualFirmwareSettingsNotice());
      button('USBドライブから書き込む', manualFirmwareOnly, 'secondary');
    }
    if (canManualRestore()) button('USBドライブから復元', manualRestore, 'secondary');
    if (error?.stage || error?.cause?.code === 'USB_TIMEOUT') {
      paragraph('接続し直す場合は、USBケーブルを抜いてから書き込み用の状態で接続してください。');
    }
    button('接続し直す', connectBoot, 'secondary');
    if (error?.stage || error?.cause?.code === 'USB_TIMEOUT') {
      details('同じ表示が続く場合', [
        '「RP2 Boot」が複数表示された場合は、別の候補を選んでください。',
        'Edgeだけで接続できない場合は、Chromeでこのページを開いてください。',
      ]);
    }
    if (!error) bootButtonHelp(back, '本体が候補に表示されない場合');
    const driverHelp = add(el('a', 'Windowsで「RP2 Boot」が見つからない・接続できない場合（別タブ）', 'back'));
    driverHelp.href = './windows-usb-help.html';
    driverHelp.target = '_blank';
    driverHelp.rel = 'noopener';
    button('戻る', back, 'back');
  }

  function restoreBootGuide() {
    page('BOOTボタンでUSB接続');
    bootInstructions();
    button('接続しました', () => prepareUpdater(restoreConnectionGuide));
    button('戻る', restoreConnectionGuide, 'back');
  }

  return { controllerGuide, keyboardGuide, keyboardPress, blankGuide, updaterGuide, connectionHelp, restoreBootGuide };
}
