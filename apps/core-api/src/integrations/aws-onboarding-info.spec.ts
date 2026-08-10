// aws-onboarding-info.spec.ts — feature 081 (T002/T003, issue #1168).
//
// The one value a customer cannot know when creating their cross-account role
// is the PLATFORM principal that will assume it. This service derives it from
// core-api's OWN runtime identity (STS GetCallerIdentity on the default
// credential chain — zero deployment configuration), maps the assumed-role ARN
// to the role principal a trust policy must name, caches the answer, and
// answers `{available:false, reason}` honestly where no cloud identity exists.
import { AwsOnboardingInfoService } from './aws-onboarding-info.service';

function service(arn: string | Error, account = '692539599137') {
  let sends = 0;
  const sts = {
    send: async () => {
      sends += 1;
      if (arn instanceof Error) throw arn;
      return { Arn: arn, Account: account };
    },
  };
  return { svc: new AwsOnboardingInfoService(() => sts as never), sends: () => sends };
}

describe('AwsOnboardingInfoService (081 FR-001..FR-003)', () => {
  it('maps an assumed-role identity to the ROLE principal a trust policy must name', async () => {
    const { svc } = service(
      'arn:aws:sts::692539599137:assumed-role/landfall-dev-app-instance/i-0abc123',
    );
    await expect(svc.info()).resolves.toEqual({
      available: true,
      principalArn: 'arn:aws:iam::692539599137:role/landfall-dev-app-instance',
      accountId: '692539599137',
      suggestedRegion: process.env.AWS_REGION || undefined,
    });
  });

  it('passes a non-assumed-role identity (plain IAM user/role) through unchanged', async () => {
    const arn = 'arn:aws:iam::692539599137:user/some-operator';
    const { svc } = service(arn);
    const info = await svc.info();
    expect(info).toMatchObject({ available: true, principalArn: arn });
  });

  it('caches after the first successful derivation — at most ONE identity lookup (FR-002/SC-006)', async () => {
    const { svc, sends } = service(
      'arn:aws:sts::692539599137:assumed-role/landfall-dev-app-instance/i-0abc123',
    );
    await svc.info();
    await svc.info();
    await svc.info();
    expect(sends()).toBe(1);
  });

  it('a deployment with NO cloud identity answers {available:false, reason} — never a throw, never a fabricated value (FR-003)', async () => {
    const { svc } = service(new Error('Could not load credentials from any providers'));
    const info = await svc.info();
    expect(info).toEqual({
      available: false,
      reason: expect.stringContaining('no AWS identity'),
    });
    expect(JSON.stringify(info)).not.toMatch(/arn:/);
  });

  it('a FAILED derivation is not cached — the next call retries (a transient IMDS hiccup must not brick the endpoint until restart)', async () => {
    let failFirst = true;
    let sends = 0;
    const sts = {
      send: async () => {
        sends += 1;
        if (failFirst) {
          failFirst = false;
          throw new Error('IMDS timeout');
        }
        return { Arn: 'arn:aws:sts::1:assumed-role/r/s', Account: '1' };
      },
    };
    const svc = new AwsOnboardingInfoService(() => sts as never);
    expect((await svc.info()).available).toBe(false);
    expect((await svc.info()).available).toBe(true);
    expect(sends).toBe(2);
  });

  it('the response carries no secret-shaped key (FR-001)', async () => {
    const { svc } = service('arn:aws:sts::1:assumed-role/r/s', '1');
    const keys = Object.keys(await svc.info());
    for (const k of keys) {
      expect(k.toLowerCase()).not.toMatch(/secret|token|key|credential|password/);
    }
  });
});
