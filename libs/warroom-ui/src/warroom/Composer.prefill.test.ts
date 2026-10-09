// Composer prefill — feature 20260921-092354 (FR-022, T030). The store side of
// "Ask Beacon about this widget": a request carries a nonce so a repeat works
// and a Composer that mounts later (the chat was collapsed) can still consume
// it; nothing is sent. The DOM side (focus, caret) runs in the Playwright walk.
import { useWarroomStore } from './state/warroomStore';
import { widgetReference } from '../widgets/WidgetMenu';

describe('composer prefill (store)', () => {
  beforeEach(() => useWarroomStore.setState({ composerPrefill: null, jumpToSeq: null }));

  it('starts empty and carries the reference text with an increasing nonce', () => {
    expect(useWarroomStore.getState().composerPrefill).toBeNull();
    useWarroomStore.getState().prefillComposer(widgetReference({ id: 'w-1', title: '5xx rate' }));
    expect(useWarroomStore.getState().composerPrefill).toEqual({ text: 'about widget "5xx rate" [w-1]: ', nonce: 1 });
    useWarroomStore.getState().prefillComposer('again ');
    expect(useWarroomStore.getState().composerPrefill?.nonce).toBe(2);
  });

  it('a jump request carries a nonce and clears', () => {
    useWarroomStore.getState().jumpTo(41);
    expect(useWarroomStore.getState().jumpToSeq).toEqual({ seq: 41, nonce: 1 });
    useWarroomStore.getState().clearJump();
    expect(useWarroomStore.getState().jumpToSeq).toBeNull();
    useWarroomStore.getState().jumpTo(41);
    expect(useWarroomStore.getState().jumpToSeq?.nonce).toBe(2);
  });
});
