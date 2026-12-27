# MAVIKA Design System 1.0 — Existing UI Inventory

**Status:** Baseline inventory; implementation audit pending  
**Inspected source baseline:** `feature/mavika-design-system-integration` at `d2f23cde62c194fd1d6bc626493be9848a2730e3`  
**Purpose:** Map current UI assets to the modular architecture before making structural or visual changes.

> This document records what exists in the inspected source. It does not certify visual quality, runtime behavior, accessibility completeness, or device acceptance.

## 1. Current source layout

| Area | Current location | Observation |
|---|---|---|
| App composition and feature screens | `mobile/App.js` | Large single file; owns app state, persistence orchestration, forms, modals, and most screen rendering |
| Shared UI components | `mobile/src/components/MavikaUI.js` | Current reusable visual components and icon mapping |
| Design tokens / themes | `mobile/src/theme/MavikaDesignSystem.js` | Central Light/Dark palette, typography, spacing, radius, control dimensions |
| Shared styles | `mobile/src/theme/MavikaStyles.js` | Large shared StyleSheet containing component, screen, form, modal, navigation and feature styles |
| Navigation metadata | `mobile/src/navigation/MavikaNavigation.js` | Tab definitions and shared-space module metadata |
| Domain rules | `mobile/src/domain/*` | Domain logic is already separated from most presentation code |
| Storage / security / services | `mobile/src/storage/*`, `mobile/src/security/*`, `mobile/src/services/*` | Existing non-UI boundaries; not part of this visual restructuring step |

## 2. Existing reusable UI exports

Source: `mobile/src/components/MavikaUI.js`.

| Export | Proposed layer | Current responsibility | Inventory note |
|---|---|---|---|
| `GlassSurface` | Component / surface primitive | Blur-backed translucent surface | Existing Build18 asset; preserve selective use |
| `BrandMark` | Component / branding | Current abstract brand mark | Not final launcher/app identity |
| `MavikaIcon` | Foundation / icon component | Named Lucide icon mapping | Unknown names currently fall back to Home; future audit should consider explicit diagnostics |
| `MavikaButton` | Component / action | Primary, secondary, outline, ghost, destructive; medium/large; disabled | Integrated from current Figma button family |
| `ActionButton` | Compatibility adapter | Maps legacy `secondary` API to `MavikaButton` | Keep until all call sites are migrated and verified |
| `SectionTitle` | Pattern / component | Section heading with optional action | Reusable composition |
| `MeetingCard` | Feature component | Meeting summary and optional status chip | Integrated from current Figma card family |
| `EmptyState` | Pattern | Empty message and optional action | Reusable composition |
| `SpaceSwitcher` | Feature component | Personal/shared context switcher | Uses GlassSurface |
| `TabButton` | Navigation component | Tab destination and selected state | Consumed by app shell |

## 3. Current screen and feature ownership

The navigation metadata defines these personal tabs:

| Screen / feature | Current implementation | Proposed module |
|---|---|---|
| Home | `App.js` | `feature-home` |
| Meetings list and details | `App.js` | `feature-meetings` |
| Calendar | `App.js` | `feature-calendar` |
| Notes | `App.js` | `feature-notes` |
| Tasks | `App.js` | `feature-tasks` |
| Profile | `App.js` | `feature-profile` |
| Settings and theme selection | `App.js` | `feature-settings` (screen/pattern ownership to confirm during detailed mapping) |
| Create/edit forms | `App.js` | Shared form pattern plus feature-specific field schemas |
| Meeting details modal | `App.js` | `pattern-meeting-details` / dialog composition |
| Backup/restore and diagnostics flows | `App.js` plus security/storage services | Dedicated settings subfeatures; preserve service boundaries |

Shared-space metadata currently lists Friends, Messages, Groups, Shared Meetings, Materials, Collections and Projects. These are navigation/product structure declarations, not evidence that the modules are implemented. Keep them classified as planned/structural until each has a verified workflow.

## 4. Existing component-like UI still embedded in App.js

The following should be treated as extraction candidates, not immediately moved:

- Text fields and multiline inputs built from React Native `TextInput`.
- Search fields and category-filter controls.
- Modal backdrop, modal sheet, detail dialog and form-dialog compositions.
- Task card, task checkbox and task action row.
- Note card / note list item.
- Profile summary and avatar.
- Settings cards, notification toggle and theme choices.
- Calendar day cell, weekday header, month controls and legend.
- Shared-space hero and shared-module cards.
- Navigation dock / tab bar composition.

Extraction order must follow dependency and behavior risk, not visual convenience. Start with low-coupling primitives and patterns; keep state, domain logic, storage, and notification scheduling in their current owners unless separately reviewed.

## 5. Gaps against Design System 1.0

| Module | Current evidence | Gap / next audit |
|---|---|---|
| Foundations | Light/Dark JS theme objects and Figma variable collections/styles exist | Reconcile Figma and code values; test contrast, typography mapping and token coverage |
| Buttons | Reusable component exists | Verify all variants/states visually; resolve Figma Large 52px vs app Large 48px decision against the shared 48px app token |
| Meeting card | Reusable component exists | Verify long titles, missing fields, status semantics and both themes |
| Fields | Inline TextInput styles and usages | No dedicated reusable field component family yet |
| Toggles | Inline settings control | No unified switch component contract yet |
| Dialogs | Native Modal compositions in App.js | No shared dialog/sheet component API yet |
| Notes | Feature rendering in App.js | No dedicated note-card module yet |
| Tasks | Feature rendering in App.js | No dedicated task-card module yet |
| Screen modules | Screens are composed in App.js | Feature ownership boundaries not yet extracted |
| Accessibility | Some labels, roles and states exist | Full screen-by-screen semantics and contrast audit pending |

## 6. Safe migration sequence

1. **Token reconciliation:** compare Figma Foundations with `MavikaDesignSystem.js`; document mismatches before editing either.
2. **Primitive contracts:** define field, switch, status/chip and dialog contracts without changing current screens.
3. **Component families:** implement and test one family at a time; keep compatibility adapters.
4. **Patterns:** compose fields/buttons into forms and dialogs, preserving existing validation and save flows.
5. **Feature components:** extract note/task cards and calendar primitives while leaving domain logic in place.
6. **Screen boundaries:** only then split screen composition out of `App.js`, with explicit props/contracts and regression coverage.

## 7. Non-goals for this inventory step

- No changes to `App.js` or existing component runtime behavior.
- No changes to database, domain models, notifications, security, or navigation behavior.
- No deletion, renaming, or relocation of existing source files.
- No claims that shared-space placeholder modules are functional.
- No claim of visual/device acceptance based solely on source inspection.

## 8. Acceptance criteria for the next implementation PR

- One component family per narrow PR or clearly isolated commit.
- Existing screens remain behaviorally equivalent.
- Light/Dark variants and key states are reviewed.
- Tests cover public component contracts and existing call-site compatibility.
- CI/build passes; device acceptance is tracked separately.
