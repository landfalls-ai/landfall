import { speakerToHumanActorId } from './speaking';

const room = [
  { humanActorId: 'h-alice', displayName: 'alice@example.com', edgeAgentLabel: 'alice-1' },
  { humanActorId: 'h-bob', displayName: 'Bob Dylan', edgeAgentLabel: 'bob-observer' },
  { humanActorId: 'h-carol', displayName: null, edgeAgentLabel: 'carol-1' },
];

describe('speakerToHumanActorId', () => {
  it('matches a display name, its local part, or an agent label, case-insensitively', () => {
    expect(speakerToHumanActorId('alice', room)).toBe('h-alice');
    expect(speakerToHumanActorId('ALICE@example.com', room)).toBe('h-alice');
    expect(speakerToHumanActorId('bob dylan', room)).toBe('h-bob');
    expect(speakerToHumanActorId('carol-1', room)).toBe('h-carol');
    expect(speakerToHumanActorId('h-bob', room)).toBe('h-bob');
  });
  it('falls back to a whole word of the name when exactly one person has it', () => {
    const room2 = [
      { humanActorId: 'h-bob', displayName: 'collab-bob', edgeAgentLabel: 'bob-1' },
      { humanActorId: 'h-carol', displayName: 'collab-carol', edgeAgentLabel: 'carol-1' },
    ];
    expect(speakerToHumanActorId('bob', room2)).toBe('h-bob');
    expect(speakerToHumanActorId('dylan', room)).toBe('h-bob');
    // "collab" is a word of two names: ambiguous, so nobody lights up
    expect(speakerToHumanActorId('collab', room2)).toBeNull();
  });
  it('never substring-matches, and returns null for nobody', () => {
    expect(speakerToHumanActorId('al', room)).toBeNull();
    expect(speakerToHumanActorId('dave', room)).toBeNull();
    expect(speakerToHumanActorId('', room)).toBeNull();
    expect(speakerToHumanActorId(undefined, room)).toBeNull();
  });
});
