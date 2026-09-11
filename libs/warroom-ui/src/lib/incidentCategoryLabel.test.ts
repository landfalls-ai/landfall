// 639-incident-classification: known categories get a real display label, and
// an unrecognized one still renders something honest rather than nothing —
// mirrors apps/web/src/lib/alertSourceLabel.test.ts (same convention, a
// second enum, this one owned by warroom-ui since CategoryBadge is here).
import { INCIDENT_CATEGORY_OPTIONS, incidentCategoryLabel, UNCLASSIFIED_LABEL } from './incidentCategoryLabel';

describe('incidentCategoryLabel', () => {
  it.each([
    ['security', 'Security'],
    ['infra', 'Infrastructure'],
    ['app', 'Application'],
  ])('labels %s as %s', (category, label) => {
    expect(incidentCategoryLabel(category)).toBe(label);
  });

  it('falls back to the raw value for an unrecognized category, never blank (Acceptance Scenario 2.4)', () => {
    expect(incidentCategoryLabel('some-future-category')).toBe('some-future-category');
  });

  it('UNCLASSIFIED_LABEL is a real word, never blank', () => {
    expect(UNCLASSIFIED_LABEL).toBe('Unclassified');
  });

  it('INCIDENT_CATEGORY_OPTIONS is the three starting values, each with a real label', () => {
    expect([...INCIDENT_CATEGORY_OPTIONS]).toEqual(['security', 'infra', 'app']);
    for (const category of INCIDENT_CATEGORY_OPTIONS) {
      expect(incidentCategoryLabel(category)).not.toBe(category);
    }
  });
});
