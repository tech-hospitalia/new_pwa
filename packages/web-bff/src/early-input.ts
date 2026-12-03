import { useLayoutEffect, useRef } from 'react';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Pending = { el: Control; value: string; checked: boolean };

/** Sets a property with the element's prototype setter, bypassing React's value tracker on the instance. */
function setNative(el: Control, prop: 'value' | 'checked', v: string | boolean) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), prop)?.set?.call(el, v);
}

const isToggle = (el: Control): el is HTMLInputElement => el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');

/** Controls whose current value differs from the server-rendered default (`defaultValue`/`defaultChecked`/`defaultSelected`). */
export function earlyInput(root: ParentNode): Pending[] {
  const out: Pending[] = [];
  for (const el of root.querySelectorAll<Control>('input, select, textarea')) {
    if (el instanceof HTMLSelectElement) {
      const initial = [...el.options].find((o) => o.defaultSelected) ?? el.options[0];
      if (initial && el.value !== initial.value) out.push({ el, value: el.value, checked: false });
    } else if (isToggle(el)) {
      // A radio unticked by choosing another one is covered by the newly ticked radio.
      if (el.checked !== el.defaultChecked && (el.type === 'checkbox' || el.checked)) out.push({ el, value: el.value, checked: el.checked });
    } else if (el.value !== el.defaultValue) out.push({ el, value: el.value, checked: false });
  }
  return out;
}

/** Re-applies one early entry and fires the event React listens to, so the control's own onChange adopts it. */
function replay({ el, value, checked }: Pending) {
  if (el instanceof HTMLSelectElement) {
    el.value = value; // selects have no value tracker
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (isToggle(el)) {
    el.checked = el.defaultChecked; // React's tracker now holds the server value…
    setNative(el, 'checked', checked); // …and the control shows the early choice, so React sees a change
    // React handles checkbox/radio changes on `click`; a plain Event (not a MouseEvent) does not toggle the control again.
    el.dispatchEvent(new Event('click', { bubbles: true }));
  } else {
    el.value = el.defaultValue;
    setNative(el, 'value', value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/**
 * QA-09. A person can type, tick or choose in server-rendered controls before React hydrates them. React keeps its own state
 * (the server value), so the early entry is ignored on submit and wiped by the next render. After hydration this snapshots
 * every early entry, then replays them one at a time, letting React re-render in between: handlers such as
 * `setV({ ...v, [k]: x })` read the previous render's state, so replaying several in one batch would keep only the last.
 * Attach the returned ref to the element that contains a server-rendered form's controls.
 */
export function useEarlyInput<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const pending = earlyInput(ref.current);
    if (pending.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const p of pending) {
        // Wait a task first: mount effects (e.g. "reset to server data") run before the replay, and React flushes each
        // replayed update before the next one.
        await new Promise((r) => setTimeout(r, 0));
        if (cancelled || !p.el.isConnected) return;
        replay(p);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return ref;
}
