'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { TeddyMood } from '../lib/teddy-commentary';

export type TeddyVoiceStatus = 'off' | 'loading' | 'ready' | 'speaking' | 'no-voice' | 'unsupported' | 'blocked' | 'error';
export type TeddyDelivery = 'playful' | 'calm' | 'dramatic';
export type TeddyVoiceOption = { id: string; name: string; lang: string; natural: boolean; local: boolean };
export type TeddySpeakOptions = { mood?: TeddyMood; interrupt?: boolean };
type SpeechJob = { text: string; at: number; mood: TeddyMood; preview: boolean };
// Keep the existing mute preference when the site changes its name.
const STORAGE_KEY = 'knightline.voice.v1';
const SETTINGS_KEY = 'ultimate-teddy.voice-settings.v1';
const MODES: readonly TeddyDelivery[] = ['playful', 'calm', 'dramatic'];
const NATURAL_NAME = /natural|neural|enhanced|premium|wavenet|studio|\bhd\b/i;
const STATUS_TEXT: Record<TeddyVoiceStatus, string> = {
  off: 'Voice off',
  loading: 'Finding Teddy’s voice…',
  ready: 'Voice on',
  speaking: 'Teddy is speaking',
  'no-voice': 'No English voice available in this browser. Teddy’s comments stay on screen.',
  unsupported: 'This browser doesn’t support speech. Teddy’s comments stay on screen.',
  blocked: 'Tap Voice or Try voice to enable audio. Teddy’s comments stay on screen.',
  error: 'This voice couldn’t play. Try another voice; Teddy’s comments stay on screen.',
};

const voiceId = (voice: SpeechSynthesisVoice) => `${voice.voiceURI || voice.name}::${voice.lang}`;
function rankedVoices(voices: SpeechSynthesisVoice[]) {
  // Quality labels are name-based hints, not a guarantee of how a device sounds.
  const score = (voice: SpeechSynthesisVoice) =>
    (NATURAL_NAME.test(voice.name) ? 1000 : /google|siri/i.test(voice.name) ? 300 : 0)
    + (voice.default ? 20 : 0) + (voice.localService ? 5 : 0)
    + (/^en[-_](US|GB)$/i.test(voice.lang) ? 10 : 0);
  const unique = new Map(voices.filter(voice => /^en(?:[-_]|$)/i.test(voice.lang)).map(voice => [voiceId(voice), voice]));
  return [...unique.values()].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
}
function inferredMood(text: string): TeddyMood {
  if (/check|forced|only legal/i.test(text)) return 'focused';
  if (/wow|wait|oops|what\?|brilliant|outrageous/i.test(text)) return 'surprised';
  if (/thank|good game|draw|almost/i.test(text)) return 'warm';
  return text.includes('!') ? 'bright' : 'cheeky';
}
function deliveryFor(text: string, mood: TeddyMood, mode: TeddyDelivery) {
  const hash = [...text].reduce((value, char) => (Math.imul(value, 31) + char.charCodeAt(0)) >>> 0, 7);
  const variation = ((hash % 11) - 5) / 100;
  const style = {
    playful: { rate: 1.06, pitch: 1.05, energy: 1, volume: 0.86 },
    calm: { rate: 0.97, pitch: 1, energy: 0.3, volume: 0.78 },
    dramatic: { rate: 0.94, pitch: 1.02, energy: 1.5, volume: 0.9 },
  }[mode];
  const tone = {
    bright: { rate: 0.06, pitch: 0.07 },
    cheeky: { rate: 0.015, pitch: 0.025 },
    focused: { rate: -0.045, pitch: -0.035 },
    surprised: { rate: 0.025, pitch: 0.12 },
    warm: { rate: -0.035, pitch: 0.015 },
  }[mood];
  const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, value)) * 100) / 100;
  return {
    rate: clamp(style.rate + (tone.rate + variation * 0.6) * style.energy, 0.84, 1.22),
    pitch: clamp(style.pitch + (tone.pitch + variation) * style.energy, 0.88, 1.28),
    volume: style.volume,
  };
}

/** Expressive browser speech; the actual voice and prosody depend on the device. */
export function useTeddyVoice() {
  const [enabled, setEnabled] = useState(false);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [status, setStatus] = useState<TeddyVoiceStatus>('off');
  const [voices, setVoices] = useState<TeddyVoiceOption[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState('');
  const [activeVoiceName, setActiveVoiceName] = useState('');
  const [delivery, setDeliveryState] = useState<TeddyDelivery>('playful');
  const alive = useRef(false);
  const enabledRef = useRef(false);
  const preference = useRef<boolean | null>(null);
  const desiredVoice = useRef('');
  const deliveryRef = useRef<TeddyDelivery>('playful');
  const synth = useRef<SpeechSynthesis | null>(null);
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const voiceList = useRef<SpeechSynthesisVoice[]>([]);
  const loaded = useRef(false);
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const pending = useRef<SpeechJob | null>(null);
  const watchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pump = useRef<() => void>(() => {});

  const show = useCallback((value: TeddyVoiceStatus) => {
    if (alive.current) setStatus(value);
  }, []);
  const idleStatus = useCallback((): TeddyVoiceStatus =>
    !synth.current ? 'unsupported' : !enabledRef.current ? 'off'
      : voice.current ? 'ready' : loaded.current ? 'no-voice' : 'loading', []);
  const clearWatchdog = useCallback(() => {
    if (watchdog.current) clearTimeout(watchdog.current);
    watchdog.current = null;
  }, []);
  const stop = useCallback(() => {
    pending.current = null;
    const previous = current.current;
    current.current = null;
    if (previous) previous.onstart = previous.onend = previous.onerror = null;
    clearWatchdog();
    try { synth.current?.cancel(); } catch {}
    show(idleStatus());
  }, [clearWatchdog, idleStatus, show]);
  const saveSettings = useCallback(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ voiceId: desiredVoice.current, delivery: deliveryRef.current })); } catch {}
  }, []);

  const refreshVoices = useCallback(() => {
    if (!synth.current || !alive.current) return;
    let discovered: SpeechSynthesisVoice[];
    try { discovered = synth.current.getVoices(); }
    catch { show('error'); return; }
    const available = rankedVoices(discovered);
    voiceList.current = available;
    const preferred = available.find(item => voiceId(item) === desiredVoice.current);
    voice.current = preferred ?? available[0] ?? null;
    if (discovered.length) loaded.current = true;
    const options = available.map(item => ({ id: voiceId(item), name: item.name, lang: item.lang, natural: NATURAL_NAME.test(item.name), local: item.localService }));
    setVoices(previous => JSON.stringify(previous) === JSON.stringify(options) ? previous : options);
    setSelectedVoiceId(preferred ? voiceId(preferred) : '');
    setActiveVoiceName(voice.current?.name ?? '');
    if (!current.current) {
      show(pending.current?.preview && !voice.current ? loaded.current ? 'no-voice' : 'loading' : idleStatus());
      if (voice.current && pending.current) pump.current();
    }
  }, [idleStatus, show]);

  pump.current = () => {
    const next = pending.current;
    if (!alive.current || !synth.current || current.current || !next || document.hidden) return;
    if (!enabledRef.current && !next.preview) { pending.current = null; return; }
    if (!voice.current) { show(loaded.current ? 'no-voice' : 'loading'); return; }
    pending.current = null;
    // One active line and one latest waiting line, with no stale narration backlog.
    if (Date.now() - next.at > 7000) { show(idleStatus()); return; }
    const utterance = new SpeechSynthesisUtterance(next.text);
    utterance.voice = voice.current;
    utterance.lang = voice.current.lang;
    const prosody = deliveryFor(next.text, next.mood, deliveryRef.current);
    utterance.rate = prosody.rate;
    utterance.pitch = prosody.pitch;
    utterance.volume = prosody.volume;
    current.current = utterance;
    const end = () => {
      if (current.current !== utterance) return;
      clearWatchdog();
      current.current = null;
      show(idleStatus());
      pump.current();
    };
    utterance.onstart = () => {
      if (current.current !== utterance) return;
      clearWatchdog();
      show('speaking');
      watchdog.current = setTimeout(() => { stop(); show('error'); }, 22000);
    };
    utterance.onend = end;
    utterance.onerror = event => {
      if (current.current !== utterance) return;
      if (event.error === 'canceled' || event.error === 'interrupted') { end(); return; }
      stop();
      if (event.error === 'not-allowed') {
        enabledRef.current = false;
        if (alive.current) setEnabled(false);
        show('blocked');
      } else if (['voice-unavailable', 'language-unavailable', 'synthesis-unavailable'].includes(event.error)) {
        voice.current = null;
        loaded.current = true;
        show('no-voice');
      } else show('error');
    };
    try {
      if (synth.current.paused) synth.current.resume();
      watchdog.current = setTimeout(() => { stop(); show('error'); }, 8000);
      synth.current.speak(utterance);
    } catch { stop(); show('error'); }
  };

  const speak = useCallback((text: string, options: TeddySpeakOptions = {}) => {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!enabledRef.current || !clean || !synth.current || document.hidden) return;
    if (current.current?.text === clean || pending.current?.text === clean) return;
    if (options.interrupt) stop();
    pending.current = { text: clean, at: Date.now(), mood: options.mood ?? inferredMood(clean), preview: false };
    refreshVoices();
    pump.current();
  }, [refreshVoices, stop]);

  // Call from Play/New game or a resumed game's first move. Explicit mute wins.
  const activate = useCallback(() => {
    if (!synth.current) { show('unsupported'); return false; }
    if (preference.current === false) return false;
    enabledRef.current = true;
    setEnabled(true);
    try { if (synth.current.paused) synth.current.resume(); }
    catch { show('error'); return false; }
    refreshVoices();
    return true;
  }, [refreshVoices, show]);
  const toggle = useCallback(() => {
    const next = !enabledRef.current;
    preference.current = next;
    try { localStorage.setItem(STORAGE_KEY, String(next)); } catch {}
    if (next) {
      stop();
      activate();
      speak('Oh, there we go! Now you can hear me plotting.', { mood: 'cheeky' });
    } else {
      enabledRef.current = false;
      setEnabled(false);
      stop();
    }
  }, [activate, speak, stop]);
  const selectVoice = useCallback((id: string) => {
    if (id && !voiceList.current.some(item => voiceId(item) === id)) return false;
    stop();
    desiredVoice.current = id;
    saveSettings();
    refreshVoices();
    return true;
  }, [refreshVoices, saveSettings, stop]);
  const setDelivery = useCallback((mode: TeddyDelivery) => {
    if (!MODES.includes(mode)) return;
    stop();
    deliveryRef.current = mode;
    setDeliveryState(mode);
    saveSettings();
  }, [saveSettings, stop]);
  const preview = useCallback(() => {
    if (!synth.current) { show('unsupported'); return; }
    if (document.hidden) return;
    stop();
    const text = {
      playful: 'Oh, you found my voice! Cute face. Serious chess. Your move, human.',
      calm: 'Teddy here. I’ll keep you company. One good move at a time.',
      dramatic: 'The board is set. The ears are up. Let the chess begin!',
    }[deliveryRef.current];
    // Testing a sample is explicit; it does not change the ongoing narration mute.
    pending.current = { text, at: Date.now(), mood: deliveryRef.current === 'calm' ? 'warm' : 'bright', preview: true };
    refreshVoices();
    pump.current();
  }, [refreshVoices, show, stop]);

  useEffect(() => {
    alive.current = true;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      preference.current = saved === 'true' ? true : saved === 'false' ? false : null;
      const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
      if (typeof settings?.voiceId === 'string') desiredVoice.current = settings.voiceId;
      if (MODES.includes(settings?.delivery)) {
        deliveryRef.current = settings.delivery;
        setDeliveryState(settings.delivery);
      }
    } catch {}
    const available = typeof window !== 'undefined' && !!window.speechSynthesis && typeof window.SpeechSynthesisUtterance === 'function';
    setSupported(available);
    if (!available) { show('unsupported'); return () => { alive.current = false; }; }
    const controller = window.speechSynthesis;
    synth.current = controller;
    refreshVoices();
    controller.addEventListener('voiceschanged', refreshVoices);
    const retry = setTimeout(refreshVoices, 350);
    const deadline = setTimeout(() => { loaded.current = true; refreshVoices(); }, 3000);
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      alive.current = false;
      clearTimeout(retry);
      clearTimeout(deadline);
      controller.removeEventListener('voiceschanged', refreshVoices);
      document.removeEventListener('visibilitychange', hide);
      stop();
      synth.current = null;
    };
  }, [refreshVoices, show, stop]);

  return {
    enabled, supported, available: voices.length > 0, status, statusText: STATUS_TEXT[status],
    voices, selectedVoiceId, activeVoiceName, selectVoice, delivery, setDelivery, preview,
    activate, toggle, speak, stop,
  };
}
