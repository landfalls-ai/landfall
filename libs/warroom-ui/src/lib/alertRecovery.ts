// alertRecovery, specs/20261018-ui-overhaul (T036, research R5).
//
// "The provider says the alert recovered, and the room is still open." The derivation
// lives with the canvas notice (`warroom/RecoveredAlertNotice.tsx`, which renders the
// line at the top of the canvas); the state pill's popover reads the same function, so
// the two never disagree. This module is the name the header and the hosts import.
export {
  recoveredAlert as alertRecovery,
  recoveredAlertText as alertRecoveryText,
  type RecoveredAlert as AlertRecovery,
} from '../warroom/RecoveredAlertNotice';
