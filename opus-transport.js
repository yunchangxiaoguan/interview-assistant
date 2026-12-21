const config = {
  codec: 'opus', sampleRate: 16000, numberOfChannels: 1, bitrate: 24000,
  bitrateMode: 'variable', opus: { format: 'opus', frameDuration: 20000, application: 'voip' }
};

export async function supportsOggOpus() {
  if (!globalThis.AudioEncoder || !globalThis.AudioData) return false;
  try {
    return (await AudioEncoder.isConfigSupported(config)).supported;
  } catch { return false; }
}

const text = new TextEncoder();
function concatenate(parts) {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

function oggPage(serial, sequence, flags, granule, packets) {
  const lacing = [];
  for (const packet of packets) {
    let remaining = packet.length;
    while (remaining >= 255) { lacing.push(255); remaining -= 255; }
    lacing.push(remaining);
  }
  const header = new Uint8Array(27 + lacing.length);
  header.set(text.encode('OggS'));
  header[5] = flags;
  const view = new DataView(header.buffer);
  view.setBigUint64(6, BigInt(granule), true);
  view.setUint32(14, serial, true);
  view.setUint32(18, sequence, true);
  header[26] = lacing.length;
  header.set(lacing, 27);
  const page = concatenate([header, ...packets]);
  // Ogg uses a non-reflected CRC-32 with an initial value of zero.
  let crc = 0;
  for (const byte of page) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  }
  new DataView(page.buffer).setUint32(22, crc >>> 0, true);
  return page;
}

function opusHead(description) {
  const head = new Uint8Array(19);
  head.set(text.encode('OpusHead'));
  head[8] = 1;
  head[9] = 1;
  const native = description && new Uint8Array(description);
  let preSkip = 312; // libopus VOIP lookahead is 6.5 ms at the 48 kHz Ogg clock.
  if (native?.length >= 19 && native.subarray(0, 8).every((byte, i) => byte === head[i])) {
    const value = new DataView(native.buffer, native.byteOffset).getUint16(10, true);
    // Electron 45 writes the 16 kHz lookahead (104) into the raw-codec description.
    if (value !== 104) preSkip = value;
  }
  const view = new DataView(head.buffer);
  view.setUint16(10, preSkip, true);
  view.setUint32(12, config.sampleRate, true);
  return head;
}

// One logical stream per source/ASR connection. The first frame carries the
// two mandatory header pages. Subsequent frames each carry one complete page.
export function createOggOpusEncoder({ onFrame, onError }) {
  const serial = crypto.getRandomValues(new Uint32Array(1))[0];
  const pending = [];
  let packets = [], head, granule = 0, sequence = 0, timestamp = 0, closed = false, finishing = false;
  function page(flags, position, contents) { return oggPage(serial, sequence++, flags, position, contents); }
  function close() {
    if (closed) return;
    closed = true;
    pending.length = 0;
    packets = [];
    if (encoder.state !== 'closed') encoder.close();
  }
  function fail(error) {
    if (closed) return;
    close();
    onError(error);
  }
  const encoder = new AudioEncoder({
    error: fail,
    output(chunk, metadata) {
      // Flushing a real WebCodecs encoder may emit an extra codec-padding packet.
      if (closed || (finishing && !pending.length)) return;
      try {
        if (!pending.length || (chunk.duration != null && chunk.duration !== 20000)) {
          throw new Error('Opus 编码器返回了意外的音频包');
        }
        if (sequence === 0 && !head) head = opusHead(metadata?.decoderConfig?.description);
        const packet = new Uint8Array(chunk.byteLength);
        chunk.copyTo(packet);
        packets.push(packet);
        if (packets.length < 5) return;
        const pages = [];
        if (sequence === 0) {
          pages.push(page(2, 0, [head]));
          const tags = new Uint8Array(16); // Empty vendor string and comment list.
          tags.set(text.encode('OpusTags'));
          pages.push(page(0, 0, [tags]));
        }
        granule += 4800; // Five 20 ms packets, always measured in 48 kHz samples.
        const audio = page(0, granule, packets);
        packets = [];
        const data = pages.length ? concatenate([...pages, audio]) : audio;
        onFrame({ ...pending.shift(), format: 'ogg_opus', data: data.buffer });
      } catch (error) { fail(error); }
    }
  });
  try { encoder.configure(config); } catch (error) { close(); throw error; }
  return {
    write(frame) {
      if (closed) return false;
      try {
        const { data, ...metadata } = frame;
        if (frame.format !== 'pcm_s16le' || frame.sampleRate !== 16000 || frame.channels !== 1 ||
            frame.validSamples !== 1600 || !(data instanceof ArrayBuffer) || data.byteLength !== 3200) {
          throw new Error('Opus 编码需要 100 毫秒、16 kHz 单声道 PCM 音频');
        }
        if (pending.length >= 40) throw new Error('Opus 编码积压超过 4 秒');
        const audio = new AudioData({ format: 's16', sampleRate: 16000, numberOfChannels: 1,
          numberOfFrames: 1600, timestamp, data });
        timestamp += 100000;
        pending.push(metadata);
        try { encoder.encode(audio); } finally { audio.close(); }
        return true;
      } catch (error) { fail(error); return false; }
    },
    flush() { finishing=true;return closed ? Promise.resolve() : encoder.flush(); },
    close
  };
}
