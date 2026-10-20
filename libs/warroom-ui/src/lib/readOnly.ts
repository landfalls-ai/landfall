// The words a read-only member sees (landfalls-ai/landfall#2408).
//
// An organization member whose role is `viewer` can read the whole room and
// change nothing in it: the server refuses every incident write. The rooms and
// pages hide the controls that would fail, and where a control stays in view
// disabled, it says why in these words.

/** Why a disabled control cannot be used. Also the text of the header's InfoTip. */
export const READ_ONLY_HINT = 'Viewers can read the room but not change it';

/** The one visible line in a room a viewer is reading, where the message box would be. */
export const VIEWER_NOTICE = 'You are reading as a viewer. Ask an admin for the responder role to take part.';
