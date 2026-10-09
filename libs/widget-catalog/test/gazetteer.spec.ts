import { gazetteerSize, resolveGeoPlaces, resolvePlace } from '../src';

describe('gazetteer', () => {
  it('resolves AWS regions, zones, edge codes, cities and countries as providers write them', () => {
    expect(resolvePlace('eu-west-1')?.label).toBe('Ireland');
    expect(resolvePlace('EU-WEST-1')?.kind).toBe('aws');
    expect(resolvePlace('eu-west-1a')?.label).toBe('Ireland'); // availability zone → region
    expect(resolvePlace('us-east-1 (N. Virginia)')?.label).toBe('N. Virginia');
    expect(resolvePlace('region:ap-southeast-1')?.label).toBe('Singapore');
    expect(resolvePlace('DUB53-C1')?.label).toBe('Dublin'); // CloudFront x-edge-location
    expect(resolvePlace('lhr')?.kind).toBe('edge');
    expect(resolvePlace('São Paulo')?.lat).toBeCloseTo(-23.55, 1);
    expect(resolvePlace('Brazil')?.kind).toBe('country');
    expect(resolvePlace('europe-west1')?.kind).toBe('gcp');
    expect(resolvePlace('westeurope')?.kind).toBe('azure');
  });

  it('never guesses', () => {
    expect(resolvePlace('atlantis')).toBeUndefined();
    expect(resolvePlace('')).toBeUndefined();
  });

  it('fills coordinates for points that name a place and leaves unknown ones unplaced', () => {
    const out = resolveGeoPlaces({ points: [{ place: 'eu-west-1', value: 12.4 }, { place: 'nowhere' }, { place: 'x', lat: 1, lon: 2 }] });
    expect(out.points[0]).toMatchObject({ lat: 53.3, lon: -6.3 });
    expect((out.points[0] as { label?: string }).label).toBeUndefined();
    expect(out.points[1].lat).toBeUndefined();
    expect(out.points[2]).toMatchObject({ lat: 1, lon: 2 });
  });

  it('holds a few hundred places', () => {
    expect(gazetteerSize()).toBeGreaterThan(300);
  });
});
