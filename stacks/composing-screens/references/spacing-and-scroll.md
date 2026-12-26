# Spacing and scroll

## Spacing that follows the structure

- **One step per level.** Pick the steps from the spacing scale by nesting: the gap between items of a row is the smallest, rows of a group the next, groups of a section the next, sections of a page the largest. A subgroup never gets more space than the group that holds it.
- **Padding equals the inner gap.** A container (a composer, a card, a form group) uses the same step for its padding and for the gap between its own rows, so its contents sit as evenly from each other as from its edges. Unrelated clusters inside it (actions on one side, attachments on the other) get the next step up between them.
- **Line up before you fill.** Align the edges of fields, labels and actions across rows where the grid allows; leave space empty rather than stretching an element to fill it.
- **Tokens only.** Every step is a spacing token; a raw value is a finding for `checking-design-system`.

## Stable layout

- Space for a control that appears later (a remove button on a repeated subgroup, a clear icon, a spinner) is reserved from the start, with the control hidden (`visibility: hidden`, `opacity: 0`) rather than added and removed, so the header keeps its height.
- Text that changes length (a count, a status) gets a minimum width or tabular numbers when the elements beside it would move.

## Scroll

- **One scroll region.** In an app shell (side navigation, header, content), the content region under the header is the only scroll: `flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden`, reaching the bottom of the window. The shell itself has no bottom padding; side bars keep their own bottom spacing.
- **Space at the end of a scroll region** comes from a spacer (`::after { content: ''; flex: 0 0 <step>; }`) or a margin on the last block, not from the scroll container's bottom padding, which some browsers dropped inside flex and grid containers.
- **Cards size to their content:** no `max-height` with `overflow` on cards inside the scroll region; a long list that must stay compact (a history timeline) is the exception, named in the screen's spec.
- **Never sideways:** nothing wider than its container (fixed widths, long unbroken strings, wide tables without their own wrapper); a table that cannot fit scrolls inside its own wrapper.
- A thin scrollbar in the outline color (`scrollbar-width: thin`) keeps the region readable where the design asks for it.
