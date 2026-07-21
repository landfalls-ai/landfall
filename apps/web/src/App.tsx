import React, { useState } from 'react';
import { getAccessToken } from './api';
import { SignIn } from './onboarding/SignIn';
import { Verify } from './onboarding/Verify';
import { CreateOrg } from './onboarding/CreateOrg';
import './styles.css';

type Step = 'signin' | 'verify' | 'create-org';

function initialStep(): Step {
  const token = new URLSearchParams(window.location.search).get('token');
  if (token) {
    return 'verify';
  }
  if (getAccessToken()) {
    return 'create-org';
  }
  return 'signin';
}

export function App(): React.ReactElement {
  const [step, setStep] = useState<Step>(initialStep);

  function renderStep(): React.ReactElement {
    switch (step) {
      case 'verify': {
        const token = new URLSearchParams(window.location.search).get('token') ?? '';
        return <Verify token={token} onVerified={() => setStep('create-org')} />;
      }
      case 'create-org':
        return <CreateOrg />;
      case 'signin':
      default:
        return <SignIn />;
    }
  }

  return (
    <main className="app">
      <div className="brand">Situ</div>
      {renderStep()}
    </main>
  );
}
