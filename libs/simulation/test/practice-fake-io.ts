// A PracticeIo with no network: buckets, objects (every version), metric points and
// log lines are kept in memory, and every call is recorded by name.
import type { PracticeIo, PracticeLogEvent, PracticeMetricPoint } from '../src/practice/types';

export class FakePracticeIo implements PracticeIo {
  readonly calls: string[] = [];
  readonly buckets = new Map<string, Map<string, string[]>>();
  readonly versioned = new Set<string>();
  readonly logGroups = new Set<string>();
  readonly deletedLogGroups: string[] = [];
  readonly deletedBuckets: string[] = [];
  points: PracticeMetricPoint[] = [];
  logs: PracticeLogEvent[] = [];

  async putMetricPoints(points: PracticeMetricPoint[]): Promise<number> {
    this.calls.push('putMetricPoints');
    this.points.push(...points);
    return 1;
  }

  async putLogEvents(events: PracticeLogEvent[]): Promise<number> {
    this.calls.push('putLogEvents');
    for (const e of events) this.logGroups.add(e.group);
    this.logs.push(...events);
    return 1;
  }

  async ensureLogStream(group: string): Promise<void> {
    this.calls.push('ensureLogStream');
    this.logGroups.add(group);
  }

  async deleteLogGroup(group: string): Promise<void> {
    this.calls.push('deleteLogGroup');
    this.logGroups.delete(group);
    this.deletedLogGroups.push(group);
  }

  async ensureBucket(bucket: string): Promise<void> {
    this.calls.push('ensureBucket');
    if (!this.buckets.has(bucket)) this.buckets.set(bucket, new Map());
  }

  async enableVersioning(bucket: string): Promise<void> {
    this.calls.push('enableVersioning');
    this.versioned.add(bucket);
  }

  async putObject(bucket: string, key: string, body: string): Promise<void> {
    this.calls.push('putObject');
    const objects = this.buckets.get(bucket);
    if (!objects) throw Object.assign(new Error('no such bucket'), { name: 'NoSuchBucket' });
    objects.set(key, [...(objects.get(key) ?? []), body]);
  }

  async getObjectText(bucket: string, key: string): Promise<{ text: string; etag?: string } | undefined> {
    this.calls.push('getObjectText');
    const versions = this.buckets.get(bucket)?.get(key);
    return versions?.length ? { text: versions[versions.length - 1] } : undefined;
  }

  async deleteBucket(bucket: string): Promise<void> {
    this.calls.push('deleteBucket');
    this.buckets.delete(bucket);
    this.deletedBuckets.push(bucket);
  }

  /** Every version of an object, oldest first. */
  versions(bucket: string, key: string): string[] {
    return this.buckets.get(bucket)?.get(key) ?? [];
  }

  /** The latest value of a gauge, by metric name and one dimension value. */
  latest(metricName: string, dimensionValue?: string): number | undefined {
    for (let i = this.points.length - 1; i >= 0; i -= 1) {
      const p = this.points[i];
      if (p.metricName !== metricName) continue;
      if (dimensionValue !== undefined && !p.dimensions.some((d) => d.Value === dimensionValue)) continue;
      return p.value;
    }
    return undefined;
  }
}
