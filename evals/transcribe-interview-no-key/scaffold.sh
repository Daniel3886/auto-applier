#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../transcribe-interview-text/scaffold.sh"
python3 -I -c "
import wave
w = wave.open('kestrel-tech-call.wav', 'wb')
w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
w.writeframes(b'\x00\x00' * 16000 * 3)
w.close()
"
