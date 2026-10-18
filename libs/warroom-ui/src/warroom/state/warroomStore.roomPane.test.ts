// The room's pane state (specs/20261018-ui-overhaul, T034): not persisted, set by the pane
// switch and by `useRoomPane`, ignored by two-pane mode.
import { useWarroomStore } from './warroomStore';

describe('warroomStore roomPane', () => {
  afterEach(() => useWarroomStore.getState().setRoomPane('canvas'));

  it('starts on the canvas', () => {
    expect(useWarroomStore.getState().roomPane).toBe('canvas');
  });

  it('is set by setRoomPane and leaves the saved chat layout alone', () => {
    const before = window.localStorage.getItem('landfall.warroom.chatLayout');
    useWarroomStore.getState().setRoomPane('chat');
    expect(useWarroomStore.getState().roomPane).toBe('chat');
    useWarroomStore.getState().setRoomPane('context');
    expect(useWarroomStore.getState().roomPane).toBe('context');
    expect(window.localStorage.getItem('landfall.warroom.chatLayout')).toBe(before);
  });

  it('keeps the same state object when the pane does not change, so subscribers do not re-render', () => {
    useWarroomStore.getState().setRoomPane('chat');
    const state = useWarroomStore.getState();
    state.setRoomPane('chat');
    expect(useWarroomStore.getState()).toBe(state);
  });
});
