# MAVIKA Design System 1.0 — Modular Architecture

**Status:** Initial architecture baseline  
**Scope:** Design-system organization and its gradual integration into the MAVIKA Android app.  
**Compatibility rule:** This document adds structure; it does not authorize rewriting, moving, deleting, or replacing existing screens, components, tokens, or Build18/Build19 work.

## 1. Core principle

Build MAVIKA as a set of independently understandable modules connected through explicit contracts and shared design standards.

A module owns its implementation and internal details. Other modules consume its documented public interface rather than reaching into its internals. A change in one module must not cause unrelated modules to change implicitly.

Modularity must preserve one coherent product experience. Avoid both a monolithic implementation and excessive fragmentation into tiny, ownerless pieces.

## 2. Layers

| Layer | Responsibility | Examples |
|---|---|---|
| Foundations | Shared visual primitives and rules | Color, typography, spacing, dimensions, elevation, motion, accessibility |
| Components | Reusable controls with defined states | Buttons, fields, switches, chips, cards, dialogs |
| Patterns | Reusable compositions of components | Form rows, empty states, confirmation flows, list sections |
| Feature modules | Domain-specific UI and interactions | Meetings, notes, tasks, calendar, profile, settings |
| Screens | Route-level composition | Home, meeting details, note editor, profile |
| App shell | Cross-cutting application frame | Navigation, theme selection, global overlays, safe areas |

The app shell may compose feature modules, but it must not absorb their domain rules.

## 3. Shared contracts

Every reusable component or feature module should document:

- Purpose and ownership.
- Public inputs/outputs (props, callbacks, events, or navigation contract).
- Supported themes and variants.
- States: default, pressed, focused, disabled, loading, empty, error, and selected where applicable.
- Accessibility semantics and minimum touch target.
- Dependencies on tokens or other modules.
- Tests and known limitations.

Prefer stable semantic names over implementation-specific names. Avoid circular dependencies between feature modules.

## 4. Design foundations

- Keep semantic design tokens as the shared visual contract.
- Light and Dark remain separate Figma variable collections while the current Starter plan limits modes per collection.
- Components consume semantic tokens; screens should not introduce one-off colors, radii, or spacing values without a documented exception.
- Liquid Glass is a controlled surface treatment, not a default background for every element. Preserve text contrast and opaque input surfaces where readability requires them.
- Figma is the source of truth for design intent and component variants; application code is the source of truth for runtime behavior. Differences must be reconciled explicitly rather than assuming either side is automatically correct.

## 5. Figma organization

Use separate pages/sections with clear ownership:

1. **Foundations** — tokens, typography, spacing, radii, elevation, motion, accessibility.
2. **Components** — atomic reusable components and their variant/state matrices.
3. **Patterns** — composed interaction patterns.
4. **Screens** — route-level screens assembled from published components.
5. **Archive / Experiments** — explorations that are not approved for production use.

Keep component names hierarchical and stable, for example `Button / Primary`, `Field / Text`, `Card / Meeting`. Do not duplicate a component to represent a screen-specific styling exception; add a documented variant when the difference is reusable.

## 6. Gradual code integration

The current app already contains a design foundation, Liquid Glass implementation, reusable button integration, and meeting-card status support. Treat these as existing assets, not disposable scaffolding.

Adopt the architecture incrementally:

1. Inventory and map existing tokens/components to the layers above.
2. Identify gaps and inconsistencies without changing runtime behavior.
3. Add missing components as isolated modules.
4. Integrate one component family at a time behind backward-compatible APIs.
5. Migrate screens only when their replacement is complete and verified.
6. Remove legacy paths only after usage search, tests, and explicit acceptance.

Do not rename or relocate existing source files merely to make the folder tree look cleaner. Structural moves require a separate migration with import/dependency checks.

## 7. Quality gates

Before accepting a module:

- Unit/smoke tests cover public behavior and variants.
- Light and Dark rendering are checked.
- Accessibility labels, roles, state, contrast, and touch targets are reviewed.
- Responsive layout and long-content behavior are checked where relevant.
- No unintended dependency cycles or duplicated token definitions.
- Existing screens using compatibility wrappers continue to work.
- Visual parity is reviewed against the Figma component; automated text assertions alone are not visual acceptance.
- Android build/CI succeeds; device acceptance is recorded separately.

## 8. Change safety

- Work on feature branches; never use this architecture task as permission to alter `main`.
- Keep existing PR ancestry and stacked branches intact.
- Do not merge or close existing PRs as part of this work.
- Each module change should have a narrow diff and a clear rollback path.
- Do not mix design-system restructuring with domain logic, storage, security, or navigation changes unless a separately reviewed dependency requires it.

## 9. Initial module map

| Module ID | Responsibility | Initial state |
|---|---|---|
| DS-FOUNDATIONS | Tokens and typography | Existing Figma collections/styles; audit pending |
| DS-BUTTON | Button variants and states | Figma variants created; code integration exists |
| DS-MEETING-CARD | Meeting card variants | Figma variants created; code integration exists |
| DS-FIELDS | Text/input controls | Not yet built |
| DS-TOGGLES | Switches and selection controls | Not yet built |
| DS-DIALOGS | Modal/dialog patterns | Existing app behavior; unified component audit pending |
| DS-NOTES | Note cards and note patterns | Existing feature UI; componentization pending |
| DS-TASKS | Task cards and task patterns | Existing feature UI; componentization pending |
| DS-SCREENS | Profile, settings, and feature screens | Gradual redesign pending |

This map is an inventory aid, not a declaration that every listed module is complete or approved.
