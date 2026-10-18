// The room's pane state (specs/20261018-ui-overhaul, T034): not persisted, set by the pane
// switch and by `useRoomPane`, ignored by two-pane mode.
import { useWarroomStore } from './warroomStore';

describe('warroomStore roomPane', () => {
  afterEach(() => {
    useWarroomStore.getState().setRoomPane('canvas');
    useWarroomStore.getState().resetPaneChoice();
    useWarroomStore.getState().setCanvasMenu(null);
  });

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

  it('records that a pane was chosen by the person, which setRoomPane (the route and the default) does not', () => {
    expect(useWarroomStore.getState().roomPaneChosen).toBe(false);
    useWarroomStore.getState().setRoomPane('chat');
    expect(useWarroomStore.getState().roomPaneChosen).toBe(false);
    useWarroomStore.getState().choosePane('canvas');
    expect(useWarroomStore.getState().roomPane).toBe('canvas');
    expect(useWarroomStore.getState().roomPaneChosen).toBe(true);
  });

  it('a choice made before the room loaded is still there when it has, and another room starts undecided', () => {
    useWarroomStore.getState().choosePane('chat');
    // The events land and set the default pane: the choice is not cleared by that.
    useWarroomStore.getState().setRoomPane('canvas');
    expect(useWarroomStore.getState().roomPaneChosen).toBe(true);
    useWarroomStore.getState().resetPaneChoice();
    expect(useWarroomStore.getState().roomPaneChosen).toBe(false);
  });

  it('keeps the same state object when the choice and the reset change nothing', () => {
    useWarroomStore.getState().choosePane('chat');
    const chosen = useWarroomStore.getState();
    chosen.choosePane('chat');
    expect(useWarroomStore.getState()).toBe(chosen);
    useWarroomStore.getState().resetPaneChoice();
    const reset = useWarroomStore.getState();
    reset.resetPaneChoice();
    expect(useWarroomStore.getState()).toBe(reset);
  });

  it('holds the canvas menu the pane switch shows, and clearing an empty slot changes nothing', () => {
    expect(useWarroomStore.getState().canvasMenu).toBeNull();
    const state = useWarroomStore.getState();
    state.setCanvasMenu(null);
    expect(useWarroomStore.getState()).toBe(state);
    useWarroomStore.getState().setCanvasMenu({ hiddenCount: 1, items: [{ id: 'density', label: 'Fit more cards on the wall', onSelect: () => undefined }] });
    expect(useWarroomStore.getState().canvasMenu?.items.map((i) => i.id)).toEqual(['density']);
    useWarroomStore.getState().setCanvasMenu(null);
    expect(useWarroomStore.getState().canvasMenu).toBeNull();
  });
});
