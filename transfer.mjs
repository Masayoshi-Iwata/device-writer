export const RP2040_FAMILY = 0xe48bff56;
export function inspectUf2(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength === 0 || bytes.byteLength % 512 !== 0) throw new Error('UF2のファイルサイズが不正です。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blockCount = bytes.byteLength / 512;
  const addresses = new Set();
  for (let i = 0; i < blockCount; i++) {
    const o = i * 512;
    if (view.getUint32(o, true) !== 0x0a324655 || view.getUint32(o + 4, true) !== 0x9e5d5157 || view.getUint32(o + 508, true) !== 0x0ab16f30) throw new Error('UF2の識別子が不正です。');
    const flags = view.getUint32(o + 8, true);
    if (flags !== 0x2000 || view.getUint32(o + 28, true) !== RP2040_FAMILY) throw new Error('RP2040用のUF2ではありません。');
    const address = view.getUint32(o + 12, true);
    const length = view.getUint32(o + 16, true);
    if (length !== 256 || address % 256 !== 0 || address < 0x10000000 || address + length > 0x10200000 || addresses.has(address)) throw new Error('UF2の書き込み領域が不正です。');
    if (view.getUint32(o + 20, true) !== i || view.getUint32(o + 24, true) !== blockCount) throw new Error('UF2のブロック構成が不正です。');
    addresses.add(address);
  }
  return { blockCount, bytes: bytes.byteLength };
}
export async function sha256(buffer) {
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
}
export async function fetchFirmware(file, fetcher = fetch) {
  if (!file || !/^firmware\/[a-z0-9_.-]+\.uf2$/.test(file.path) || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('配布ファイル情報が不正です。');
  const response = await fetcher(new URL(file.path, globalThis.location?.href ?? 'http://localhost/'));
  if (!response.ok) throw new Error('配布ファイルを取得できません。通信状況を確認してください。');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== file.bytes || await sha256(bytes) !== file.sha256) throw new Error('ファイルの整合性を確認できません。ページを再読み込みしてください。');
  inspectUf2(bytes);
  return bytes;
}
export async function verifyPicoDirectory(directory) {
  if (directory.kind !== 'directory') throw new Error('RPI-RP2ドライブを選んでください。');
  let text;
  try { text = await (await (await directory.getFileHandle('INFO_UF2.TXT')).getFile()).text(); }
  catch { throw new Error('RPI-RP2ドライブではありません。INFO_UF2.TXTのあるドライブを選んでください。'); }
  if (!/^Board-ID:\s*RPI-RP2\s*$/m.test(text)) throw new Error('RP2040の書き込み用ドライブを選んでください。');
  return true;
}
export async function writeUf2(directory, filename, bytes, progress = () => {}) {
  if (!/^[a-z0-9_.-]+\.uf2$/.test(filename)) throw new Error('ファイル名が不正です。');
  inspectUf2(bytes);
  await verifyPicoDirectory(directory);
  const file = await directory.getFileHandle(filename, { create: true });
  const writer = await file.createWritable();
  let closed = false;
  try {
    const chunk = 64 * 1024;
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      await writer.write(bytes.subarray(offset, offset + chunk));
      progress(Math.min(95, Math.floor((offset + chunk) / bytes.length * 95)));
    }
    await writer.close();
    closed = true;
    progress(100);
  } finally {
    if (!closed) { try { await writer.abort(); } catch { /* USB切断済みの可能性がある */ } }
  }
}
export const VIA_FILTER = Object.freeze({ vendorId: 0x1889, productId: 0x0000, usagePage: 0xff60, usage: 0x61 });
export function getViaReport(device) {
  if (device.vendorId !== VIA_FILTER.vendorId || device.productId !== VIA_FILTER.productId) throw new Error('「clover_joy」を選んでください。');
  for (const collection of device.collections ?? []) {
    if (collection.usagePage !== VIA_FILTER.usagePage || collection.usage !== VIA_FILTER.usage) continue;
    for (const report of collection.outputReports ?? []) {
      const bits = (report.items ?? []).reduce((sum, item) => sum + item.reportSize * item.reportCount, 0);
      if (bits === 256) return report.reportId;
    }
  }
  throw new Error('本体の設定用の接続を確認できませんでした。');
}
export async function enterQmkBootloader(device) {
  getViaReport(device);
  // 提供UF2に対応するQMKのvia.cは0x0Bを処理しない。
  // 通信口の存在だけを能力判定にせず、対応ファームの識別仕様確定まで送信しない。
  throw new Error('この出荷版はVIAのBOOTSEL移行命令に対応していません。初回導入方法の確認が必要です。');
}
