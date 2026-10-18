// formKeys: Enter in a field of a settings form runs the form's action
// (specs/20261018-ui-overhaul, T061, T062). The forms here use design-system
// buttons with the default `type="button"` and an `onClick`, because the web app's
// global `button[type='submit']` rule (styles.css) restyles any submit button with
// its own margin, padding and font and wins over `.ds-btn`. A form without a submit
// button does not submit on Enter once it has more than one text field, so the
// key is handled here instead, for a field and not for a button or a link.
import type React from 'react';

/** The `onKeyDown` for a `<form>`: Enter inside an `<input>` runs `action` and nothing else. */
export function enterRuns(action: () => void): React.KeyboardEventHandler<HTMLFormElement> {
  return (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent?.isComposing) return;
    if ((e.target as HTMLElement).tagName !== 'INPUT') return;
    e.preventDefault();
    action();
  };
}
