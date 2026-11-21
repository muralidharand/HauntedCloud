// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { settleAll, TOAST_MS } from '../render/motion';
import { ToastAnnouncer, ToastStack, type ToastItem } from './PageEffects';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Harness({ initial }: { initial: ToastItem[] }) {
  const [items, setItems] = useState(initial);
  return (
    <>
      <ToastStack items={items} onDone={(id) => setItems((l) => l.filter((x) => x.id !== id))} />
      <ToastAnnouncer text={items[items.length - 1]?.text ?? ''} />
    </>
  );
}
const TEXT = 'Privilege escalation: a normal token became admin.';

describe('toasts', () => {
  it('stay about 4 seconds, whatever keys are pressed, then go', async () => {
    vi.useFakeTimers();
    render(<Harness initial={[{ id: 1, text: TEXT }]} />);
    expect(screen.getByTestId('toast').textContent).toBe(TEXT);
    act(() => settleAll()); // what a key press does
    act(() => vi.advanceTimersByTime(TOAST_MS - 100));
    expect(screen.queryByTestId('toast')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(TOAST_MS).toBe(4000);
  });
  it('close on a click', async () => {
    render(<Harness initial={[{ id: 1, text: TEXT }]} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('toast'));
      await Promise.resolve();
    });
    expect(screen.queryByTestId('toast')).toBeNull();
  });
  it('are announced by a polite live region that is always in the page', () => {
    const { rerender } = render(<ToastAnnouncer text="" />);
    const live = screen.getByTestId('toast-live');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.getAttribute('role')).toBe('status');
    rerender(<ToastAnnouncer text={TEXT} />);
    expect(screen.getByTestId('toast-live')).toBe(live);
    expect(live.textContent).toBe(TEXT);
  });
});
