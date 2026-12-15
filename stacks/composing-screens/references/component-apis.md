# Component APIs

## Composition over boolean props

A component that grows flags (`showHeader`, `compact`, `withAvatar`, `footerLeft`) ends up with combinations nobody tested. Composition gives callers parts to arrange.

```tsx
// Flags: every new layout is a new prop
<Card title="Pedido 4512" showAvatar compact footerActions={[...]} />

// Composition: callers assemble what they need
<Card>
  <Card.Header><Avatar user={u} /> Pedido 4512</Card.Header>
  <Card.Body>...</Card.Body>
  <Card.Footer><Button>Ver</Button></Card.Footer>
</Card>
```

The same idea per framework:

| Framework | Mechanism |
|---|---|
| React | compound components sharing context, `children`, render props for behavior |
| Angular | content projection with `<ng-content select>`, directives as parts, `contentChildren()` |
| Vue | named and scoped slots |
| Svelte | snippets (`{#snippet}`, `{@render}`) |
| Web components | named `<slot>` elements |
| Flutter | widgets that take child widgets (`leading`, `title`, `trailing`) |

Cost: changing an existing component's API is a breaking change for its callers; offer a migration (keep the old props working for one release, or change all callers in the same delivery) and let the person choose (base rule 4).

## State ownership

- Start uncontrolled (the component keeps its state). When a parent needs to read or set it, accept `value` and emit `valueChange` (Angular `model()`, React `value`/`onChange`, Vue `v-model`) with the same names the rest of the library uses.
- Derived values are computed, not stored, so they cannot fall out of sync.
- Lift state only as high as the nearest common parent of the components that need it.

## Public surface

- Inputs named for what they mean to the caller, not for how they render (`tone="danger"`, not `red`).
- Variants as a closed set of values, not free strings.
- No input that only exists for one screen; that screen composes the part instead.
- Every public input, output, slot and CSS custom property is documented in the story and counts for the changelog.
