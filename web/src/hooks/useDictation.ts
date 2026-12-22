import { useCallback, useEffect, useRef, useState } from 'react';

const TARGET_RATE = 16000;
const MAX_SECONDS = 600;

/** Encode des échantillons flottants en WAV 16 bits mono 16 kHz. */
function toWav(samples: Float32Array): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, TARGET_RATE, true); v.setUint32(28, TARGET_RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

/** Réduit un bloc audio du taux natif (44,1 ou 48 kHz) vers 16 kHz en moyennant les échantillons. */
function downsample(input: Float32Array, rate: number): Float32Array {
  const ratio = rate / TARGET_RATE;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio), b = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = a; j < b; j++) sum += input[j];
    out[i] = sum / Math.max(1, b - a);
  }
  return out;
}

interface Session {
  ctx: AudioContext; stream: MediaStream; node: ScriptProcessorNode; src: MediaStreamAudioSourceNode;
  parts: Float32Array[]; len: number; speechFrames: number; silence: number; floor: number; quiet: number; hadSpeech: boolean;
  startedAt: number; timer: number; queue: Promise<void>; token: number; wake: WakeLockSentinel | null;
}

/**
 * Dictée vocale : le micro est découpé aux pauses pendant que tu parles, chaque morceau part tout de suite
 * à la transcription. À l'arrêt, il ne reste que le dernier morceau à attendre.
 */
export interface DictationOptions {
  /** Envoi automatique après ce nombre de secondes de silence (0 = désactivé). */
  autoSendSec: number;
  /** Appelé une fois l'enregistrement arrêté et toutes les transcriptions insérées. */
  onAutoSend: () => void;
}

export function useDictation(onText: (text: string) => void, onError: (msg: string) => void, opts: DictationOptions) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [pending, setPending] = useState(0);
  const [quiet, setQuiet] = useState(0);
  const s = useRef<Session | null>(null);
  const token = useRef(0);
  const cb = useRef({ onText, onError });
  cb.current = { onText, onError };
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const stopRef = useRef<(thenSend?: boolean) => void>(() => {});

  const send = useCallback((samples: Float32Array, mine: number) => {
    const sess = s.current;
    setPending((n) => n + 1);
    const job = async () => {
      try {
        const res = await fetch('/api/transcribe', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: toWav(samples) });
        const body = await res.json().catch(() => ({}));
        if (mine !== token.current) return; // annulé entre-temps
        if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
        if (body.text) cb.current.onText(body.text);
      } catch (e) {
        if (mine === token.current) cb.current.onError(e instanceof Error ? e.message : 'Transcription impossible');
      } finally {
        setPending((n) => Math.max(0, n - 1));
      }
    };
    // Une file : les morceaux sont insérés dans l'ordre où ils ont été dits.
    if (sess) sess.queue = sess.queue.then(job); else void job();
  }, []);

  const flush = useCallback(() => {
    const r = s.current;
    if (!r || !r.len) return;
    const hasSpeech = r.speechFrames >= 3;
    const samples = new Float32Array(r.len);
    let o = 0;
    for (const p of r.parts) { samples.set(p, o); o += p.length; }
    r.parts = []; r.len = 0; r.speechFrames = 0; r.silence = 0;
    if (hasSpeech) send(samples, r.token);
  }, [send]);

  const teardown = useCallback(() => {
    const r = s.current;
    if (!r) return;
    clearInterval(r.timer);
    r.node.onaudioprocess = null;
    try { r.src.disconnect(); r.node.disconnect(); } catch { /* déjà déconnecté */ }
    r.stream.getTracks().forEach((t) => t.stop());
    void r.ctx.close().catch(() => {});
    void r.wake?.release().catch(() => {});
    setRecording(false); setLevel(0); setQuiet(0);
  }, []);

  /** Arrête le micro. Avec `thenSend`, l'envoi part dès que tous les morceaux sont transcrits et insérés dans l'ordre. */
  const stop = useCallback((thenSend = false) => {
    const r = s.current;
    if (!r) { if (thenSend) optsRef.current.onAutoSend(); return; } // micro déjà arrêté : le texte est déjà là
    flush();
    const queue = r.queue;
    teardown();
    s.current = null; // la file de transcription continue de se vider seule
    if (thenSend) void queue.then(() => optsRef.current.onAutoSend());
  }, [flush, teardown]);
  stopRef.current = stop;

  const cancel = useCallback(() => {
    token.current++;          // les résultats en cours seront ignorés
    teardown();
    s.current = null;
    setPending(0);
  }, [teardown]);

  const start = useCallback(async () => {
    if (s.current) return;
    if (!navigator.mediaDevices?.getUserMedia) return cb.current.onError('Le micro n’est pas disponible dans ce navigateur (HTTPS requis).');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      return cb.current.onError(denied ? 'Accès au micro refusé : autorise-le dans les réglages du navigateur.' : 'Aucun micro détecté.');
    }
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const sink = ctx.createGain(); sink.gain.value = 0; // le processeur doit être relié à la sortie pour tourner, sans rien rejouer
    const r: Session = { ctx, stream, node, src, parts: [], len: 0, speechFrames: 0, silence: 0, floor: 0.02, quiet: 0, hadSpeech: false, startedAt: Date.now(), timer: 0, queue: Promise.resolve(), token: token.current, wake: null };
    s.current = r;

    node.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      const chunk = downsample(input, ctx.sampleRate);
      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rms = Math.sqrt(sum / input.length);
      r.floor = Math.min(r.floor * 1.002 + 1e-5, Math.max(rms, 0.002));  // estime le bruit de fond
      const speaking = rms > Math.max(0.01, r.floor * 3);
      setLevel(Math.min(1, rms * 12));
      r.parts.push(chunk); r.len += chunk.length;
      if (speaking) { r.speechFrames++; r.silence = 0; r.quiet = 0; r.hadSpeech = true; }
      else { r.silence += chunk.length / TARGET_RATE; r.quiet += chunk.length / TARGET_RATE; }
      setQuiet(r.hadSpeech ? Math.floor(r.quiet * 4) / 4 : 0);
      // Envoi automatique : assez de silence continu APRÈS avoir parlé (jamais avant le premier mot).
      const autoSec = optsRef.current.autoSendSec;
      if (autoSec > 0 && r.hadSpeech && r.quiet >= autoSec) { stopRef.current(true); return; }
      const secs = r.len / TARGET_RATE;
      // Coupe à une pause (≥ 3 s parlées), plus tôt si le morceau devient long, de force à 27 s.
      if ((secs >= 3 && r.silence >= 0.7) || (r.silence >= 1.2 && r.speechFrames >= 3) || (secs >= 18 && r.silence >= 0.25) || secs >= 27) {
        if (r.speechFrames < 3 && r.silence >= 0.7) { r.parts = []; r.len = 0; r.speechFrames = 0; r.silence = 0; } // que du silence : on jette
        else flush();
      }
    };
    src.connect(node); node.connect(sink); sink.connect(ctx.destination);
    try { r.wake = (await (navigator as any).wakeLock?.request('screen')) ?? null; } catch { /* facultatif */ }
    r.timer = window.setInterval(() => {
      const sec = Math.floor((Date.now() - r.startedAt) / 1000);
      setSeconds(sec);
      if (sec >= MAX_SECONDS) stopRef.current();
    }, 500);
    setSeconds(0); setRecording(true);
  }, [flush]);

  useEffect(() => () => { if (s.current) cancel(); }, [cancel]);

  return { recording, seconds, level, quiet, pending, start, stop, cancel };
}
