// Independent implementation of the public RP2040 PICOBOOT protocol.
// Sources and hardware limits: docs/update-design.md.
export const FLASH_BASE = 0x10000000;
export const FLASH_SIZE = 0x200000;
export const SECTOR_SIZE = 4096;
export const BOOT_FILTER = Object.freeze({ vendorId: 0x2e8a, productId: 0x0003 });

function range(address, length, alignment = 256) {
  if (!Number.isInteger(address) || !Number.isInteger(length) || length <= 0 || address % alignment || length % alignment || address < FLASH_BASE || address + length > FLASH_BASE + FLASH_SIZE) {
    throw new Error('対象外の書き込み領域です。');
  }
}
function ok(result) {
  if (!result || result.status !== 'ok') throw new Error('USB通信に失敗しました。ケーブルを確認して復旧へ進んでください。');
  return result;
}
export class Picoboot {
  constructor(device, { timeoutMs = 15000 } = {}) { this.device = device; this.timeoutMs = timeoutMs; this.token = 0; this.ready = false; this.failed = false; this.claimed = false; }
  async waitFor(promise, timeoutMs = this.timeoutMs) {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error('USB通信がタイムアウトしました。USBを接続し直してください。');
          error.code = 'USB_TIMEOUT'; reject(error);
        }, timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
  async io(promise) {
    try { return ok(await this.waitFor(promise)); }
    catch (error) { this.failed = true; throw error; }
  }
  async open() {
    const d = this.device;
    if (d.vendorId !== BOOT_FILTER.vendorId || d.productId !== BOOT_FILTER.productId) throw new Error('RP2040の書き込み用デバイスを選んでください。');
    let stage = 'open';
    try {
      const opening = d.open();
      try { await this.waitFor(opening); }
      catch (error) {
        if (error.code === 'USB_TIMEOUT') {
          // A timed-out WebUSB open can still resolve after this attempt ends.
          void Promise.resolve(opening).then(async () => {
            if (d.opened) { try { await this.waitFor(d.close(), 3000); } catch { /* detached */ } }
          }).catch(() => {});
        }
        throw error;
      }
      if (!d.configuration) await this.waitFor(d.selectConfiguration(1));
      stage = 'interface';
      const candidates = d.configuration.interfaces.flatMap(i => i.alternates.map(a => ({ number: i.interfaceNumber, alternate: a })));
      const found = candidates.find(({ alternate: a }) => a.interfaceClass === 0xff && a.interfaceSubclass === 0 && a.interfaceProtocol === 0 && a.endpoints.some(e => e.type === 'bulk' && e.direction === 'in') && a.endpoints.some(e => e.type === 'bulk' && e.direction === 'out'));
      if (!found) throw new Error('PICOBOOTの通信口が見つかりません。');
      this.interfaceNumber = found.number;
      const input = found.alternate.endpoints.find(e => e.type === 'bulk' && e.direction === 'in');
      this.input = input.endpointNumber;
      this.inputPacketSize = input.packetSize;
      if (!Number.isInteger(this.inputPacketSize) || this.inputPacketSize <= 0) throw new Error('本体の通信サイズを確認できません。');
      this.output = found.alternate.endpoints.find(e => e.type === 'bulk' && e.direction === 'out').endpointNumber;
      await this.waitFor(d.claimInterface(found.number));
      this.claimed = true;
      const active = d.configuration.interfaces.find(i => i.interfaceNumber === found.number).alternate;
      if (active?.alternateSetting !== found.alternate.alternateSetting) await this.waitFor(d.selectAlternateInterface(found.number, found.alternate.alternateSetting));
      stage = 'response';
      await this.io(d.controlTransferOut(this.control(0x41), new Uint8Array()));
      await this.command(1, Uint8Array.of(1));
      await this.command(6);
      this.ready = true;
      return this;
    } catch (error) {
      await this.close();
      const message = error.code === 'USB_TIMEOUT' ? '本体との接続が止まりました。'
        : stage === 'interface' ? '書き込み用の接続を利用できませんでした。'
          : stage === 'response' ? '本体との書き込み用通信を開始できませんでした。'
            : '本体のUSB接続を開けませんでした。';
      const failure = new Error(message, { cause: error });
      failure.stage = stage;
      throw failure;
    }
  }
  control(request) { return { requestType: 'vendor', recipient: 'interface', request, value: 0, index: this.interfaceNumber }; }
  async command(id, args = new Uint8Array(), payload = null, readLength = 0) {
    if (this.failed) throw new Error('通信が中断されています。USBを接続し直してください。');
    const header = new Uint8Array(32), v = new DataView(header.buffer);
    const token = ++this.token;
    v.setUint32(0, 0x431fd10b, true); v.setUint32(4, token, true);
    header[8] = id; header[9] = args.length;
    v.setUint32(12, payload?.length ?? readLength, true); header.set(args, 16);
    const sent = await this.io(this.device.transferOut(this.output, header));
    if (sent.bytesWritten !== header.length) throw new Error('USB命令を送信できませんでした。');
    let data;
    if (readLength) {
      const result = await this.io(this.device.transferIn(this.input, readLength));
      if (!result.data || result.data.byteLength !== readLength) throw new Error('本体のデータを最後まで読み取れませんでした。');
      data = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength).slice();
    } else if (payload) {
      const result = await this.io(this.device.transferOut(this.output, payload));
      if (result.bytesWritten !== payload.length) throw new Error('本体への送信が途中で止まりました。');
    }
    if (id & 0x80) await this.io(this.device.transferOut(this.output, new Uint8Array()));
    else {
      // Request a full USB packet, as PicoFlash does, while requiring the
      // PICOBOOT acknowledgement itself to be a zero-length packet.
      const ack = await this.io(this.device.transferIn(this.input, this.inputPacketSize));
      if (!ack.data || ack.data.byteLength !== 0) throw new Error('本体の応答が不正です。');
    }
    const result = await this.io(this.device.controlTransferIn(this.control(0x42), 16));
    const s = result.data;
    if (!s || s.byteLength !== 16 || s.getUint32(0, true) !== token || s.getUint8(8) !== id || s.getUint8(9) !== 0 || (s.getUint32(4, true) !== 0 && !(id === 2 && s.getUint32(4, true) === 7))) {
      this.failed = true;
      throw new Error('本体が処理を完了できませんでした。復旧からやり直してください。');
    }
    return data;
  }
  addressArgs(address, length) {
    const args = new Uint8Array(8), v = new DataView(args.buffer);
    v.setUint32(0, address, true); v.setUint32(4, length, true); return args;
  }
  async read(address, length) { range(address, length); return this.command(0x84, this.addressArgs(address, length), null, length); }
  async readFlash(progress = () => {}) {
    const result = new Uint8Array(FLASH_SIZE);
    for (let offset = 0; offset < FLASH_SIZE; offset += 65536) {
      result.set(await this.read(FLASH_BASE + offset, 65536), offset);
      progress(Math.round((offset + 65536) / FLASH_SIZE * 100));
    }
    return result;
  }
  async program(sectors, progress = () => {}) {
    if (!this.ready || this.failed || !Array.isArray(sectors) || !sectors.length) throw new Error('書き込みの準備ができていません。');
    const seen = new Set();
    // Validate the entire plan before the first erase.
    for (const { address, bytes } of sectors) {
      range(address, SECTOR_SIZE, SECTOR_SIZE);
      if (!(bytes instanceof Uint8Array) || bytes.length !== SECTOR_SIZE || seen.has(address)) throw new Error('書き込み計画が不正です。');
      seen.add(address);
    }
    for (let index = 0; index < sectors.length; index++) {
      const { address, bytes } = sectors[index];
      await this.command(3, this.addressArgs(address, SECTOR_SIZE));
      for (let offset = 0; offset < SECTOR_SIZE; offset += 256) {
        const page = bytes.subarray(offset, offset + 256);
        if (page.some(b => b !== 0xff)) await this.command(5, this.addressArgs(address + offset, 256), page);
      }
      const verify = await this.read(address, SECTOR_SIZE);
      if (!verify.every((b, i) => b === bytes[i])) throw new Error('書き込み後の照合に失敗しました。USBを抜かず、復旧へ進んでください。');
      progress(Math.floor((index + 1) / sectors.length * 100));
    }
  }
  async reboot() {
    const args = new Uint8Array(12); new DataView(args.buffer).setUint32(8, 1000, true);
    await this.command(2, args);
    this.ready = false;
    await this.close();
  }
  async close() {
    if (this.device.opened) {
      if (this.ready && !this.failed) { try { await this.command(1, Uint8Array.of(0)); } catch { /* device detached */ } }
      if (this.claimed) { try { await this.waitFor(this.device.releaseInterface(this.interfaceNumber), Math.min(this.timeoutMs, 3000)); } catch { /* detached or unresponsive */ } }
      try { await this.waitFor(this.device.close(), Math.min(this.timeoutMs, 3000)); } catch { /* device detached or unresponsive */ }
    }
    this.claimed = false;
    this.ready = false;
  }
}

export function changedSectors(before, after) {
  if (before.length !== FLASH_SIZE || after.length !== FLASH_SIZE) throw new Error('本体データのサイズが不正です。');
  const sectors = [];
  for (let offset = 0; offset < FLASH_SIZE; offset += SECTOR_SIZE) {
    const bytes = after.slice(offset, offset + SECTOR_SIZE);
    if (bytes.some((b, i) => b !== before[offset + i])) sectors.push({ address: FLASH_BASE + offset, bytes });
  }
  return sectors;
}
