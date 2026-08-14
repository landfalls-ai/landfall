// The single ordered registry of docs pages. The sidebar groups by `section`,
// prev/next footer navigation follows array order, and App.tsx derives its
// route table from `path` — one list, three consumers, so a new page cannot
// appear in the sidebar without also getting routing and prev/next for free.
export interface DocPage {
  path: string;
  /** Sidebar + prev/next label. */
  label: string;
  /** Sidebar group heading, in the reading order leading docs sites use. */
  section: 'Get started' | 'Integrations' | 'Reference' | 'Legal';
}

export const PAGES: DocPage[] = [
  { path: '/', label: 'What is Landfall?', section: 'Get started' },
  { path: '/getting-started', label: 'Quickstart', section: 'Get started' },
  { path: '/claude-code', label: 'Using Claude Code', section: 'Get started' },
  { path: '/integrations/aws', label: 'AWS', section: 'Integrations' },
  { path: '/integrations/coralogix', label: 'Coralogix', section: 'Integrations' },
  { path: '/integrations/datadog', label: 'Datadog', section: 'Integrations' },
  { path: '/integrations/pagerduty', label: 'PagerDuty', section: 'Integrations' },
  { path: '/integrations/cloudwatch-alerts', label: 'CloudWatch alerts', section: 'Integrations' },
  { path: '/integrations/alert-webhooks', label: 'Datadog & Coralogix alerts', section: 'Integrations' },
  { path: '/integrations/manager-connector', label: 'Manager connector', section: 'Integrations' },
  { path: '/cli', label: 'landfall CLI', section: 'Reference' },
  { path: '/privacy', label: 'Privacy notice', section: 'Legal' },
];

export const SECTIONS: DocPage['section'][] = ['Get started', 'Integrations', 'Reference'];

export const GITHUB_ORG_URL = 'https://github.com/landfalls-ai';
export const CLI_REPO_URL = 'https://github.com/landfalls-ai/landfall-cli';
export const TAP_REPO_URL = 'https://github.com/landfalls-ai/homebrew-landfall';
