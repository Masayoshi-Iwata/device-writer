import { readBackup } from './firmware.mjs';

const MAX_BYTES = 4000000;

// Local save time; milliseconds also distinguish successive downloads.
export function backupFilename(extension = 'backup', date = new Date()) {
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}_${pad(date.getMilliseconds(), 3)}`;
  return `keyboard_joystick_backup_${day}_${time}.${extension}`;
}

export async function packBackup(value) {
  const json = new Blob([JSON.stringify(value)], { type: 'application/json' });
  if (json.size > MAX_BYTES) throw new Error('バックアップのサイズが不正です。');
  const compressed = json.stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(compressed).arrayBuffer());
}

async function readLimited(stream) {
  const reader = stream.getReader(), chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BYTES) throw new Error('バックアップのサイズが不正です。');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function readBackupFile(file, manifest) {
  if (!file.size || file.size > MAX_BYTES) throw new Error('このサイトで保存したバックアップを選んでください。');
  const header = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const gzip = header[0] === 0x1f && header[1] === 0x8b;
  let bytes;
  try {
    bytes = await readLimited(gzip ? file.stream().pipeThrough(new DecompressionStream('gzip')) : file.stream());
  } catch {
    throw new Error('バックアップを読み込めません。破損しているか、サイズが不正です。');
  }
  try {
    return await readBackup(new TextDecoder('utf-8', { fatal: true }).decode(bytes), manifest);
  } catch {
    throw new Error('バックアップの内容を確認できません。このサイトで保存したファイルを選んでください。');
  }
}
