import type { MessageKey } from './i18n';

interface Note {
  offset: number;
  duration: number;
  wave: OscillatorType;
  frequencies: readonly number[];
}

export const REMINDER_TONES = {
  original: { label: 'オリジナル', notes: [{ offset: 0, duration: 0.36, wave: 'sine', frequencies: [660, 880] }] },
  bell: { label: 'ベル', notes: [{ offset: 0, duration: 0.48, wave: 'triangle', frequencies: [1047] }] },
  pulse: { label: 'パルス', notes: [{ offset: 0, duration: 0.23, wave: 'sine', frequencies: [392] }] },
  double: { label: 'ダブルタップ', notes: [
    { offset: 0, duration: 0.12, wave: 'triangle', frequencies: [784] },
    { offset: 0.16, duration: 0.12, wave: 'triangle', frequencies: [784] },
  ] },
  rise: { label: '上昇音', notes: [{ offset: 0, duration: 0.48, wave: 'triangle', frequencies: [523, 659, 784] }] },
  fall: { label: '下降音', notes: [{ offset: 0, duration: 0.48, wave: 'sine', frequencies: [880, 587, 440] }] },
} as const satisfies Record<string, { label: MessageKey; notes: readonly Note[] }>;

export type ReminderTone = keyof typeof REMINDER_TONES;
export function isReminderTone(value: unknown): value is ReminderTone {
  return typeof value === 'string' && Object.hasOwn(REMINDER_TONES, value);
}

export class ReminderSound {
  private audio: { owner: Window; context: AudioContext } | undefined;

  prepare(owner: Window) {
    const context = this.contextFor(owner);
    if (context && context.state !== 'running') void context.resume().catch(() => {});
  }

  play(owner: Window, selection: ReminderTone, volume: number) {
    if (volume <= 0) return;
    const context = this.contextFor(owner);
    if (!context) return;
    if (context.state === 'running') {
      this.playTone(context, selection, volume);
      return;
    }

    // Browsers can defer audio until a user gesture. Don't play an old reminder
    // when a later click finally unlocks audio.
    const requestedAt = Date.now();
    void context.resume().then(() => {
      if (this.audio?.context === context && Date.now() - requestedAt < 1000) this.playTone(context, selection, volume);
    }).catch(() => {});
  }

  close() {
    const context = this.audio?.context;
    this.audio = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }

  private contextFor(owner: Window): AudioContext | undefined {
    if (this.audio && !this.audio.owner.closed && (this.audio.context.state === 'running' || this.audio.owner === owner)) {
      return this.audio.context;
    }
    this.close();
    const Audio = (owner as Window & typeof globalThis).AudioContext;
    try {
      if (Audio) this.audio = { owner, context: new Audio() };
    } catch {
      // Reminders still display if the host cannot create an audio context.
    }
    return this.audio?.context;
  }

  private playTone(context: AudioContext, selection: ReminderTone, volume: number) {
    const start = context.currentTime;
    const level = volume / 100;
    for (const note of REMINDER_TONES[selection].notes) this.playNote(context, start + note.offset, note, level);
  }

  private playNote(context: AudioContext, start: number, note: Note, level: number) {
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.type = note.wave;
    note.frequencies.forEach((frequency, index) => tone.frequency.setValueAtTime(frequency, start + index * 0.12));
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.18 * level, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001 * level, start + note.duration - 0.01);
    tone.connect(gain);
    gain.connect(context.destination);
    tone.onended = () => { tone.disconnect(); gain.disconnect(); };
    tone.start(start);
    tone.stop(start + note.duration);
  }
}
