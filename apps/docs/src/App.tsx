import React from 'react';
import { Layout } from './Layout';
import { DocsIndex } from './pages/DocsIndex';
import { CoralogixDoc } from './pages/integrations/Coralogix';
import { AwsDoc } from './pages/integrations/Aws';

// No router dependency (apps/marketing has none either, by the same minimalist choice) — this
// is a handful of static content pages, not an app with dynamic navigation state. CloudFront's
// SPA fallback (404/403 -> /index.html, deploy/aws/modules/static_site) means any path below
// resolves here client-side; a path not listed falls through to the index.
const ROUTES: Record<string, () => React.ReactElement> = {
  '/': () => <DocsIndex />,
  '/integrations/coralogix': () => <CoralogixDoc />,
  '/integrations/aws': () => <AwsDoc />,
};

export function App(): React.ReactElement {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const Page = ROUTES[path] ?? ROUTES['/'];
  return (
    <Layout path={path}>
      <Page />
    </Layout>
  );
}
