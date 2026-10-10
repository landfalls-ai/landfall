import { AI_LIMIT_ENV_KEYS, DEFAULT_AI_LIMITS, aiLimitProblems, parseAiLimits } from '../src';

describe('aiLimitProblems', () => {
  it('is empty when nothing is set, and when every value is readable', () => {
    expect(aiLimitProblems({})).toEqual([]);
    expect(aiLimitProblems({ AI_ENABLED: 'false', AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY: '5', AI_REQUIRE_VERIFIED_EMAIL_SINCE: '2026-10-20T00:00:00Z', SIGNUP_BLOCKED_EMAIL_DOMAINS: 'a.example,b.example' })).toEqual([]);
  });

  it('names a value that was set but could not be read, so a typo is found out', () => {
    const problems = aiLimitProblems({
      AI_ENABLED: 'flase',
      AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY: 'twenty',
      AI_REQUIRE_VERIFIED_EMAIL_SINCE: 'soon',
      SIGNUP_BLOCKED_EMAIL_DOMAINS: 'ok.example,not a domain',
      AI_CHAT_REPLIES_PER_ORG_PER_DAY: '-4',
    });
    expect(problems).toEqual([
      'AI_ENABLED="flase"',
      'AI_REQUIRE_VERIFIED_EMAIL_SINCE="soon"',
      'AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY="twenty"',
      'AI_CHAT_REPLIES_PER_ORG_PER_DAY="-4"',
      'SIGNUP_BLOCKED_EMAIL_DOMAINS="ok.example,not a domain"',
    ]);
  });

  it('ignores an empty value, which the secrets module drops anyway', () => {
    expect(aiLimitProblems({ AI_ENABLED: '', ORGS_MAX_PER_USER: '  ' })).toEqual([]);
  });

  it('every key it knows is one parseAiLimits reads, so the two cannot drift', () => {
    const marker: Record<string, string> = {};
    for (const key of AI_LIMIT_ENV_KEYS) marker[key] = '7';
    // 7 is readable for every numeric key; the non-numeric ones are covered above.
    const parsed = parseAiLimits(marker);
    const numeric = Object.values(parsed).filter((v) => v === 7);
    expect(numeric.length).toBeGreaterThanOrEqual(19);
  });
});

describe('parseAiLimits', () => {
  it('is exactly the defaults when nothing is set, so an absent parameter is safe', () => {
    expect(parseAiLimits({})).toEqual(DEFAULT_AI_LIMITS);
  });

  it('keeps AI on and the verified email rule off by default', () => {
    const l = parseAiLimits({});
    expect(l.enabled).toBe(true);
    expect(l.requireVerifiedEmailSince).toBeNull();
  });

  it('reads a number', () => {
    expect(parseAiLimits({ AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY: '7' }).diagnosisRunsPerOrgPerDay).toBe(7);
  });

  it('rejects 0 for a cap (finding 8): it is ambiguous, so it is the default and it is reported', () => {
    expect(parseAiLimits({ AI_CHAT_REPLIES_PER_ORG_PER_DAY: '0' }).chatRepliesPerOrgPerDay).toBe(DEFAULT_AI_LIMITS.chatRepliesPerOrgPerDay);
    expect(aiLimitProblems({ AI_CHAT_REPLIES_PER_ORG_PER_DAY: '0' })).toEqual(['AI_CHAT_REPLIES_PER_ORG_PER_DAY="0"']);
  });

  it.each(['AI_BEDROCK_RPM_BUDGET', 'AI_BEDROCK_ORG_RPM_MAX', 'ORGS_MAX_PER_USER', 'SIGNUP_MAX_PER_IP_PER_DAY', 'ARTIFACTS_MAX_BYTES_PER_ORG', 'AI_AGENT_MAX_INPUT_TOKENS'])(
    '0 is rejected and reported for every other cap (%s)',
    (key) => {
      expect(aiLimitProblems({ [key]: '0' })).toEqual([`${key}="0"`]);
    },
  );

  it('0 stays valid only where it is a duration: no cooldown, and no waiting for a free slot', () => {
    const l = parseAiLimits({ AI_DIAGNOSIS_COOLDOWN_SECONDS: '0', AI_BEDROCK_RPM_MAX_WAIT_MS: '0' });
    expect(l.diagnosisCooldownSeconds).toBe(0);
    expect(l.bedrockRpmMaxWaitMs).toBe(0);
    expect(aiLimitProblems({ AI_DIAGNOSIS_COOLDOWN_SECONDS: '0', AI_BEDROCK_RPM_MAX_WAIT_MS: '0' })).toEqual([]);
  });

  it.each(['', ' ', 'abc', '-1', '1.5', '1e3', '99999999999999999999', 'NaN'])(
    'a typo (%j) is the default, never unlimited and never an unexpected zero',
    (raw) => {
      expect(parseAiLimits({ AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY: raw }).diagnosisRunsPerOrgPerDay).toBe(
        DEFAULT_AI_LIMITS.diagnosisRunsPerOrgPerDay,
      );
    },
  );

  it.each(['false', 'FALSE', '0', 'off', 'no', ' false '])('AI_ENABLED=%j turns the kill switch on', (raw) => {
    expect(parseAiLimits({ AI_ENABLED: raw }).enabled).toBe(false);
  });

  it.each(['true', '1', 'on', 'yes', '', 'flase', 'maybe'])('AI_ENABLED=%j leaves AI running', (raw) => {
    expect(parseAiLimits({ AI_ENABLED: raw }).enabled).toBe(true);
  });

  it('reads the cutover instant, and ignores one it cannot read', () => {
    expect(parseAiLimits({ AI_REQUIRE_VERIFIED_EMAIL_SINCE: '2026-10-20T00:00:00Z' }).requireVerifiedEmailSince?.toISOString()).toBe(
      '2026-10-20T00:00:00.000Z',
    );
    expect(parseAiLimits({ AI_REQUIRE_VERIFIED_EMAIL_SINCE: 'soon' }).requireVerifiedEmailSince).toBeNull();
    expect(parseAiLimits({ AI_REQUIRE_VERIFIED_EMAIL_SINCE: '' }).requireVerifiedEmailSince).toBeNull();
  });

  it('reads a list of blocked domains and drops the malformed ones', () => {
    expect(parseAiLimits({ SIGNUP_BLOCKED_EMAIL_DOMAINS: 'Spam.example, @bad.test ,not a domain,,x' }).signupBlockedEmailDomains).toEqual([
      'spam.example',
      'bad.test',
    ]);
  });

  it('maps every documented environment variable to its own field', () => {
    const l = parseAiLimits({
      AI_GLOBAL_CALLS_PER_DAY: '99',
      AI_DIAGNOSIS_RUNS_PER_INCIDENT: '11',
      AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY: '12',
      AI_DIAGNOSIS_COOLDOWN_SECONDS: '13',
      AI_INCIDENTS_PER_ORG_PER_DAY: '14',
      AI_CHAT_REPLIES_PER_ORG_PER_DAY: '15',
      AI_LEARNING_PASSES_PER_ORG_PER_DAY: '16',
      AI_ARCH_INGESTS_PER_ORG_PER_DAY: '17',
      AI_EMBEDDING_CALLS_PER_ORG_PER_DAY: '18',
      AI_AGENT_MAX_MODEL_CALLS: '19',
      AI_AGENT_MAX_TOOL_CALLS: '20',
      AI_AGENT_MAX_INPUT_TOKENS: '21',
      AI_BEDROCK_RPM_BUDGET: '22',
      AI_BEDROCK_ORG_RPM_MAX: '23',
      AI_BEDROCK_RPM_MAX_WAIT_MS: '24',
      ARTIFACTS_MAX_PER_ORG: '25',
      ARTIFACTS_MAX_BYTES_PER_ORG: '26',
      WIDGET_BUILDS_PER_ORG_PER_DAY: '27',
      INVITES_MAX_PER_ORG_PER_DAY: '28',
      ORGS_MAX_PER_USER: '29',
      SIGNUP_MAX_PER_IP_PER_DAY: '30',
      SIGNUP_MAX_PER_EMAIL_PER_HOUR: '31',
    });
    expect(l).toMatchObject({
      globalAiCallsPerDay: 99,
      diagnosisRunsPerIncident: 11,
      diagnosisRunsPerOrgPerDay: 12,
      diagnosisCooldownSeconds: 13,
      incidentsPerOrgPerDay: 14,
      chatRepliesPerOrgPerDay: 15,
      learningPassesPerOrgPerDay: 16,
      architectureIngestsPerOrgPerDay: 17,
      embeddingCallsPerOrgPerDay: 18,
      agentMaxModelCalls: 19,
      agentMaxToolCalls: 20,
      agentMaxInputTokens: 21,
      bedrockRpmBudget: 22,
      bedrockOrgRpmMax: 23,
      bedrockRpmMaxWaitMs: 24,
      artifactsMaxPerOrg: 25,
      artifactsMaxBytesPerOrg: 26,
      widgetBuildsPerOrgPerDay: 27,
      invitesPerOrgPerDay: 28,
      orgsPerUser: 29,
      signupPerIpPerDay: 30,
      signupPerEmailPerHour: 31,
    });
  });
});

describe('the defaults that bound the worst case (review S7, M2)', () => {
  it('the per run ceilings are the lowered ones, so a run is a bounded number of input tokens', () => {
    expect(DEFAULT_AI_LIMITS.agentMaxModelCalls * DEFAULT_AI_LIMITS.agentMaxInputTokens).toBeLessThanOrEqual(1_500_000);
  });

  it('there is a global daily bound that does not depend on the number of organizations', () => {
    expect(DEFAULT_AI_LIMITS.globalAiCallsPerDay).toBeGreaterThan(0);
    expect(parseAiLimits({}).globalAiCallsPerDay).toBe(DEFAULT_AI_LIMITS.globalAiCallsPerDay);
    expect(aiLimitProblems({ AI_GLOBAL_CALLS_PER_DAY: '0' })).toEqual(['AI_GLOBAL_CALLS_PER_DAY="0"']);
  });

  it('one organization can use more than half of the shared Bedrock requests, so a lone organization finishes a run (review M2)', () => {
    // At 4 of 8 the lone org was held to 4 a minute, which a 25 call run cannot finish in two minutes.
    expect(DEFAULT_AI_LIMITS.bedrockOrgRpmMax).toBeGreaterThan(DEFAULT_AI_LIMITS.bedrockRpmBudget / 2);
    expect(DEFAULT_AI_LIMITS.bedrockOrgRpmMax).toBeLessThanOrEqual(DEFAULT_AI_LIMITS.bedrockRpmBudget);
    // The wait outlasts one full 60 second window.
    expect(DEFAULT_AI_LIMITS.bedrockRpmMaxWaitMs).toBeGreaterThan(60_000);
  });
});
