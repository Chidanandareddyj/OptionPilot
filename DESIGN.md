# OptionPilot interface conventions

Use the shared [spacing scale](packages/shared/src/theme/spacing.ts) and
[corner radii](packages/shared/src/theme/radius.ts). Tailwind's spacing unit
is 4px at the default web text size.

## Alignment and grouping

| Context | Default | Implementation |
| --- | --- | --- |
| Public web pages | 16px sides, 32px at sm, 64px at lg | `PUBLIC_GUTTER` |
| Signed-in web pages and loading states | 16px sides, 24px at md, 24px between rail and content at lg | `workspace-layout` |
| Related controls | 8px between peers, 12px between groups | `gap-2`, `gap-3` |
| Panels | 16px inset, 12px for compact content, 24px for spacious sections | Web `Card` and its slots, native `Card` with explicit padding |
| Tabular data | Match header and row insets, keep numeric columns aligned | Give the table its own padding inside a flush card |

Line up titles, filters and the first panel on one edge. Use the same
container for loading and loaded content. Keep actions near the data they
affect. Allow controls to wrap before labels or values get clipped.

## Boundaries and feedback

- Use one outline per surface. Web cards and floating menus use
  `ring-1 ring-border`. Native cards use `border border-border`.
  Use a single divider between rows or above a separate action area.
- Keep the existing platform shapes. Web cards use `rounded-xl`, native
  cards use `rounded-2xl`, and inset panels use a smaller radius.
- Reserve stronger outlines for selection, focus and important states.
  Pair a visible current selection with the matching accessibility state.
- Keep close controls reachable while long sheet content scrolls. Add
  bottom safe-area space outside the navigation's usable height.

## Review a change

Check both palettes, loading and empty states, long symbols, negative
values and large prices. On web, check a narrow phone, tablet and desktop
with the rail visible. On native, check safe areas and larger system text.
Confirm keyboard focus stays visible and that opening a detail view keeps
the selected item identifiable.
