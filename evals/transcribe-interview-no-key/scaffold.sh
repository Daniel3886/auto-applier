#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../transcribe-interview-text/scaffold.sh"
# Three seconds of silence: 16 kHz, mono, 16-bit WAV.
node - kestrel-tech-call.wav <<'JS'
const rate = 16000;
const samples = Buffer.alloc(rate * 2 * 3);
const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + samples.length, 4);
header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(1, 22); // channels
header.writeUInt32LE(rate, 24);
header.writeUInt32LE(rate * 2, 28); // bytes per second
header.writeUInt16LE(2, 32); // bytes per frame
header.writeUInt16LE(16, 34); // bits per sample
header.write("data", 36);
header.writeUInt32LE(samples.length, 40);
require("node:fs").writeFileSync(process.argv[2], Buffer.concat([header, samples]));
JS
