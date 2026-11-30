export const MAX_MUSIC_SECONDS = 210;

// Eleven Music is requested to return MPEG-1 Layer III at 48 kHz. Count audio
// frames, allowing variable frame bitrates and skipping ID3 metadata.
export function mp3DurationMs(audio: Uint8Array): number | undefined {
  let offset = 0;
  while (audio[offset] === 0x49 && audio[offset + 1] === 0x44 && audio[offset + 2] === 0x33) {
    if (offset + 10 > audio.length) return;
    const size = audio.subarray(offset + 6, offset + 10).reduce((total, byte) => (total << 7) | (byte & 0x7f), 0);
    offset += 10 + size + (audio[offset + 3] === 4 && audio[offset + 5] & 0x10 ? 10 : 0);
  }
  const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const sampleRates = [44100, 48000, 32000];
  let duration = 0;
  while (offset + 4 <= audio.length) {
    if (audio.length - offset === 128 && audio[offset] === 0x54 && audio[offset + 1] === 0x41 && audio[offset + 2] === 0x47) {
      offset += 128;
      break;
    }
    const [sync, format, info] = audio.subarray(offset, offset + 3);
    const bitrate = bitrates[info >> 4];
    const rate = sampleRates[(info >> 2) & 3];
    if (sync !== 0xff || (format & 0xfe) !== 0xfa || !bitrate || !rate) return;
    offset += Math.floor(144000 * bitrate / rate) + ((info >> 1) & 1);
    duration += 1152000 / rate;
  }
  return offset === audio.length && duration > 0 ? duration : undefined;
}
