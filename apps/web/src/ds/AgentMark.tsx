import React from 'react';

/** The ✦ glyph marking agent-generated content; `avatar` renders the 26px
 * circular chat-avatar variant. */
export function AgentMark({ avatar }: { avatar?: boolean }): React.ReactElement {
  return (
    <i className={avatar ? 'ds-agentmark ds-agentmark--avatar' : 'ds-agentmark'} aria-hidden="true">
      ✦
    </i>
  );
}
