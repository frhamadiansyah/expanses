/**
 * The native-iPhone kit: seven primitives, their tokens, and the pure functions that decide the hard cases.
 *
 * One import brings the palette with it, so adopting a primitive never means remembering to edit a global
 * stylesheet as well. Nothing in here fetches, validates or knows what a bill is — these are shapes.
 */

import './tokens.css';

/* The primitives. */
export { SelectCircle } from './SelectCircle';
export { OWNED_TOGETHER, TwoPersonGlyph, TwoPersonMark } from './TwoPersonMark';
export { GROUP_HEADER_CLASS, InsetGroup, InsetRow, RowIcon, toneClass, useWide, WideColumn, type GroupChild, type InsetRowProps } from './InsetList';
export { CornerButton, CornerCapsule, CornerMenu, LargeTitle, OverflowMenu, PushedTitle } from './NavTitle';
export { SegmentedControl } from './Segmented';
export { Hero, ProgressBar } from './Hero';
export { ProgressRing } from './ProgressRing';
export { PageDots } from './PageDots';
export { SearchPill } from './SearchPill';
export { DestructiveRow, optionLabel, PickerRow, ReadOnlyRow, SearchField, SelectRow, SubmitRow, SwitchRow, TextRow, FORM_KINDS } from './FormRow';
export { CardStack, Face as WalletFace, type WalletCard } from './CardStack';
export { HOLD_MS, holdAttrs, movedTo, nearestSlot, slotsWhileMoving, useHoldMove, type HoldAxis } from './hold-move';
export { MoveButtons } from './MoveButtons';
export { Drawer, useDrawers } from './Drawer';
export { useWalletSlot, type WalletSlot } from './wallet-slot';
export { useSwipeStep } from './swipe-step';
export { Panel, PanelHeader, SCREEN } from './Panel';
export { ActionLine, LineAction } from './ActionLine';
export { ActionButtons, type RoundAction } from './ActionButtons';
export { Figure, RecordTable, type RecordColumn, type RecordDetail, type RecordShape } from './RecordTable';
/* The shared parts for a figure in another currency and a row that adds its children up (pockets, then securities). */
export { ApproxFigure, GroupedRow } from './Grouped';
export { approxLine, groupedFigure, rateLine } from './approx';

/* The decisions, exported so a screen can ask the same questions the components ask. */
export { CHEVRON, GROUP_GAP, GROUP_RADIUS, MIN_TEXT, PHONE_WIDTH, ROW_ICON, ROW_PAD_X, ROW_PAD_Y, TAP, rowHeight, tapReach, textWidth } from './metrics';
export { CHILD_ROW, groupHeader, rowPositions, type GroupHeader, type HeaderProgress, type RowPosition } from './group';
export { iconTint, moneyTone, planRow, type Direction, type RowLayout, type RowShape, type Tone } from './row';
export { activeSegment, PHONE_MAX, SEGMENT_HEIGHT, SEGMENT_MORE, fitSegments, segmentRoute, type PlacedSegment, type Segment, type SegmentPlan, type SegmentRoute } from './segments';
export { CORNER_MAX, LARGE_TITLE_FITS, menuLineCount, planCornerActions, titleSteps, type CornerAction, type CornerPlan } from './title';
export { heroFigure, progressFraction, progressPercent, progressTone, type HeroFigure } from './hero-figure';
export { planFormRow, planSwitchRow, type FormKind, type FormRowPlan, type SwitchRowPlan } from './form-row';
export { planRecordTable, reachableColumns, type PhoneForm, type RecordDestination, type RecordTablePlan } from './record-table';
export { planPanel, type PanelPlan } from './surface';
export { arriveFrom, flyInto, leaveFrom, reducedMotion } from './card-motion';
export { CARD_H, CARD_W, DESKTOP_CARD_W, STRIP, cardFigure, cardHeightFor, cardsBeforeScrolling, stackLayout, type StackLayout, type StackedCard } from './card-stack';
export { type TreePlace, TreeLines, TreeStem } from './TreeLines';
export { iconCentre } from './metrics';
export { Notice, NOTICE_BUTTON, NoticeButton, NoticeStrip } from './Notice';
export { noticeLook, type NoticeKind, type NoticeLook } from './notice-look';
export { SidePeek } from './SidePeek';
