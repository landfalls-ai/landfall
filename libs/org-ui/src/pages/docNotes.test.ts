// docNotes.test.ts — 2026-09-28 (room copy and declare). The incident's
// document tabs used to credit a "Scribe Agent" and a "Comms Agent" that
// "auto-created & maintained" them, as if agents ran these pages on their own.
// Landfall drafts from the room's timeline and a person decides what goes out.
import { COMMS_NOTE } from './CommsPage';
import { POSTMORTEM_NOTE } from './PostmortemPage';
import { STATUS_NOTE } from './StatusPage';

const NOTES = { COMMS_NOTE, POSTMORTEM_NOTE, STATUS_NOTE };

describe('document tab notes', () => {
  it.each(Object.entries(NOTES))('%s credits no agent persona and implies no autonomous work', (_name, note) => {
    expect(note).not.toMatch(/Scribe Agent|Comms Agent|Auto-created|maintained by/i);
    expect(note).not.toContain('—');
  });

  it('say that a person is the one who decides', () => {
    expect(STATUS_NOTE).toContain('once a person approves them');
    expect(COMMS_NOTE).toContain('nothing is sent until a person approves it');
    expect(POSTMORTEM_NOTE).toContain('edit it before you share it');
  });
});
