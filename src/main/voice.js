/*
 * Natural coach voice with Piper (https://github.com/rhasspy/piper), a local
 * neural text-to-speech engine. Piper and the voice models ship inside the
 * installer (resources/piper). One Piper process stays running per voice so
 * the model is loaded once; each line of text in → one WAV file out.
 * Clips are cached by text, so repeated calls are instant.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LABELS = {
  'en_US-ryan-high': 'Ryan — US, male',
  'en_US-lessac-medium': 'Lessac — US, female',
  'en_GB-alan-medium': 'Alan — UK, male',
  'en_US-amy-medium': 'Amy — US, female',
};

// Make on-screen text sound right when spoken, plus a little coach flavour.
const LEADS = {
  jungler: ['Careful,', 'Watch out,', 'Heads up,'],
  spotted: ['Okay,', 'Nice,', ''],
  unseen: ['Heads up,', ''],
  back: ['Alright,', 'Okay,', ''],
  oppback: ['Nice,', 'Okay,', ''],
  spike: ['Careful,', ''],
  take: ['Go go,', "Let's go,"],
  push: ['Go,', ''],
};
function speakable(text, kind) {
  let t = String(text)
    .replace(/(\d),(\d{3})g/g, '$1$2 gold').replace(/(\d+)g\b/g, '$1 gold')
    .replace(/\b0:(\d\d)\b/g, (_, s) => `${Number(s)} seconds`)
    .replace(/\b(\d+):(\d\d)\b/g, (_, m, s) => (Number(s) ? `${m} ${Number(s)}` : `${m} minutes`))
    .replace(/(\d+)s\b/g, '$1 seconds')
    .replace(/\bCS\b/g, 'C S').replace(/\bKP\b/g, 'kill participation')
    .replace(/\s*—\s*/g, '. ').replace(/\s*·\s*/g, ', ');
  const leads = LEADS[kind];
  if (leads) {
    const lead = leads[Math.floor(Math.random() * leads.length)];
    if (lead) t = lead + ' ' + t;
  }
  return t.endsWith('.') || t.endsWith('!') ? t : t + '.';
}

class PiperVoice {
  constructor(baseDir, cacheDir) {
    this.base = baseDir;
    this.exe = path.join(baseDir, process.platform === 'win32' ? 'piper.exe' : 'piper');
    this.voicesDir = path.join(baseDir, 'voices');
    this.cache = path.join(cacheDir, 'voice-cache');
    fs.mkdirSync(this.cache, { recursive: true });
    this.proc = null; this.voice = null; this.rate = 1.0;
    this.pending = []; this.buf = '';
  }

  available() { return fs.existsSync(this.exe) && this.list().length > 0; }

  list() {
    try {
      return fs.readdirSync(this.voicesDir).filter((f) => f.endsWith('.onnx'))
        .map((f) => { const id = f.replace(/\.onnx$/, ''); return { id, label: LABELS[id] || id }; });
    } catch (e) { return []; }
  }

  configure(voiceId, rate) {
    const voices = this.list();
    const id = voices.find((v) => v.id === voiceId) ? voiceId : (voices[0] && voices[0].id);
    const r = Math.max(0.7, Math.min(1.3, Number(rate) || 1));
    if (id !== this.voice || r !== this.rate) { this.voice = id; this.rate = r; this._stop(); }
  }

  _stop() {
    if (this.proc) { try { this.proc.kill(); } catch (e) {} }
    this.proc = null;
    for (const p of this.pending) p.reject(new Error('voice restarted'));
    this.pending = []; this.buf = '';
  }

  _dir() { const d = path.join(this.cache, `${this.voice}-${this.rate}`); fs.mkdirSync(d, { recursive: true }); return d; }

  _start() {
    if (this.proc || !this.voice) return;
    const model = path.join(this.voicesDir, this.voice + '.onnx');
    // length_scale > 1 is slower; coach calls should be brisk
    this.proc = spawn(this.exe, ['--model', model, '--output_dir', this._dir(), '--length_scale', String(1 / this.rate), '--sentence_silence', '0.1', '--quiet'],
      { cwd: this.base, windowsHide: true });
    this.proc.stdout.on('data', (d) => {
      this.buf += d.toString();
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        const p = this.pending.shift();
        if (p) p.resolve(line);
      }
    });
    this.proc.on('exit', () => { this.proc = null; for (const p of this.pending) p.reject(new Error('piper exited')); this.pending = []; });
    this.proc.on('error', () => { this.proc = null; });
  }

  // Returns the path of a WAV file with the spoken text.
  async say(text, kind) {
    if (!this.available()) throw new Error('piper not installed');
    const spoken = speakable(text, kind);
    const key = crypto.createHash('sha1').update(spoken).digest('hex').slice(0, 16);
    const cached = path.join(this._dir(), key + '.wav');
    if (fs.existsSync(cached)) return cached;
    this._start();
    if (!this.proc) throw new Error('piper failed to start');
    const out = await new Promise((resolve, reject) => {
      const entry = { resolve, reject };
      this.pending.push(entry);
      this.proc.stdin.write(spoken.replace(/\n/g, ' ') + '\n');
      setTimeout(() => { if (this.pending.includes(entry)) this._stop(); }, 8000); // stuck → restart
    });
    try { fs.renameSync(out, cached); return cached; } catch (e) { return out; }
  }
}

module.exports = { PiperVoice, speakable, LABELS };
