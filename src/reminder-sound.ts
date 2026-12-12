export class ReminderSound {
  private audio: { owner: Window; context: AudioContext } | undefined;

  prepare(owner: Window) {
    const context = this.contextFor(owner);
    if (context && context.state !== 'running') void context.resume().catch(() => {});
  }

  play(owner: Window) {
    const context = this.contextFor(owner);
    if (!context) return;
    if (context.state === 'running') {
      this.playTone(context);
      return;
    }

    // Browsers can defer audio until a user gesture. Don't play an old reminder
    // when a later click finally unlocks audio.
    const requestedAt = Date.now();
    void context.resume().then(() => {
      if (this.audio?.context === context && Date.now() - requestedAt < 1000) this.playTone(context);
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

  private playTone(context: AudioContext) {
    const start = context.currentTime;
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.frequency.setValueAtTime(660, start);
    tone.frequency.setValueAtTime(880, start + 0.12);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.18, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
    tone.connect(gain);
    gain.connect(context.destination);
    tone.onended = () => { tone.disconnect(); gain.disconnect(); };
    tone.start(start);
    tone.stop(start + 0.36);
  }
}
