// inDevelopment: the one guard behind the copy-length warnings (EmptyState, InfoTip).
import { inDevelopment } from './dev';

describe('inDevelopment', () => {
  const env = process.env as Record<string, string | undefined>;

  it('is true outside a production build (this is a Jest run)', () => {
    expect(inDevelopment()).toBe(true);
  });

  it('is false in a production build', () => {
    const before = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      expect(inDevelopment()).toBe(false);
    } finally {
      env.NODE_ENV = before;
    }
  });

  it('is false, without throwing, where there is no process', () => {
    const g = globalThis as { process?: unknown };
    const before = g.process;
    g.process = undefined;
    try {
      expect(inDevelopment()).toBe(false);
    } finally {
      g.process = before;
    }
  });
});
