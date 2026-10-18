export { Brand } from './Brand';
export { Button, LinkButton, IconButton, type ButtonVariant } from './Button';
export { Chip, type Tone } from './Chip';
export { Badge, severityTone } from './Badge';
export { StatusDot, statusTone } from './StatusDot';
export { SectionLabel } from './SectionLabel';
export { Card, Well, type CardRail } from './Card';
export { Modal } from './Modal';
export { AgentMark } from './AgentMark';
export { Toggle } from './Toggle';
export { UserIcon } from './UserIcon';
export { BackButton } from './BackButton';
export { SourceBadge } from './SourceBadge';
export { Menu, nextIndex, type MenuItemSpec } from './Menu';
export { SidePanel } from './SidePanel';
export { useElementWidth } from './useElementWidth';
export { EntityChip, entityKindLabel, entityKeyOf, type EntityLike } from './EntityChip';

// --- specs/20261018-ui-overhaul: overlays (Tooltip, Popover, InfoTip, Drawer) ---
export { Tooltip, TooltipRoot, type TooltipProps } from './Tooltip';
export { Popover, type PopoverProps } from './Popover';
export {
  InfoTip,
  infoTipReducer,
  initialInfoTipState,
  infoTipWordCount,
  INFOTIP_MAX_WORDS,
  type InfoTipProps,
  type InfoTipState,
  type InfoTipEvent,
} from './InfoTip';
export { Drawer, type DrawerProps, type DrawerSize } from './Drawer';

// --- specs/20261018-ui-overhaul: layout and data components (breakpoints, Tabs, EmptyState, Field, Choice, Notice, DataTable) ---
export { BREAKPOINTS, breakpointFor, isPhone, isCompact, type Breakpoint } from './breakpoints';
export { Tabs, nextTabIndex, tabId, tabPanelId, type TabsProps, type TabItem } from './Tabs';
export { EmptyState, EMPTY_STATE_HINT_MAX, type EmptyStateProps } from './EmptyState';
export { Field, type FieldProps } from './Field';
export { Choice, type ChoiceProps } from './Choice';
export { Notice, type NoticeProps, type NoticeTone } from './Notice';
export { DataTable, type DataTableProps, type DataTableColumn } from './DataTable';
export { type BadgeTone } from './Badge';
export { INNER_LAYER_SELECTOR, escapeThisLayer, isInsideInnerLayer, yieldEscapeToInnerLayer } from './layers';
export { SortableList, reorderIds, sortableAnnouncement, type SortableListProps, type SortableListItem } from './SortableList';
