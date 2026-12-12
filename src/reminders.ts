import { MINUTE_MS } from './event';
import { isActive } from './model';
import type { DaylightStore } from './store';

export function startEventReminders(
  timerHost: Pick<Window, 'setTimeout' | 'clearTimeout'>,
  store: Pick<DaylightStore, 'app' | 'defaultReminderMinutes' | 'isReady' | 'items' | 'subscribe'>,
  notify: (title: string, start: number) => void,
) {
  let timer: number | undefined;
  const delivered = new Map<number, Set<object>>();

  const check = () => {
    if (timer !== undefined) timerHost.clearTimeout(timer);
    timer = undefined;
    if (!store.isReady()) return;

    const now = Date.now();
    // Allow briefly delayed callbacks without replaying old reminders at startup or wake.
    const oldest = now - MINUTE_MS;
    for (const time of delivered.keys()) {
      if (time <= oldest) delivered.delete(time);
    }

    let next = Infinity;
    for (const event of store.items()) {
      if (event.kind !== 'event' || event.start === null || event.remindersEnabled === false || event.archived || !isActive(event)) continue;
      const offsets = event.reminderMinutes ?? [store.defaultReminderMinutes];
      for (const minutes of offsets) {
        const time = event.start - minutes * MINUTE_MS;
        if (time <= oldest) continue;
        if (time > now) {
          next = Math.min(next, time);
          continue;
        }

        // A TFile keeps its identity when renamed, including from another Daylight tab.
        const file = store.app.vault.getAbstractFileByPath(event.path);
        if (!file) continue;
        const files = delivered.get(time) ?? new Set<object>();
        if (files.has(file)) continue;
        files.add(file);
        delivered.set(time, files);
        notify(event.title, event.start);
      }
    }

    if (next < Infinity) {
      // Recheck the clock periodically so a clock adjustment doesn't leave a stale timer.
      timer = timerHost.setTimeout(check, Math.min(next - now, MINUTE_MS));
    }
  };

  const unsubscribe = store.subscribe(check);
  check();
  return () => {
    unsubscribe();
    if (timer !== undefined) timerHost.clearTimeout(timer);
  };
}
