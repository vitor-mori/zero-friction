# Reuse done well

Reuse can be present and still wrong: the style of one component copied into another's folder, a new component next to one that already does the job, a shared style file that serves one component. The questions below come before writing, in any language or framework.

## Who owns the look

- **A look that is a component's is that component's.** A framed block with a title and content is the card; another component that needs that frame uses the card (with its inputs and projected content), it does not copy the card's style into its own folder.
- **A look several components share, that is not one piece of the user interface** (elevation, a surface color, a focus ring, a typography scale), lives in the design system's foundation library (`designSystem.stylesHome`), as tokens, mixins or utility classes the components import. The component then keeps only the skeleton: placing what it receives through inputs and slots.
- **A product-specific arrangement** of core components is a recipe of the product, built from the core ones, and moves into the core library only when several products need it (Brad Frost, [The Design System Ecosystem](https://bradfrost.com/blog/post/the-design-system-ecosystem/)).

## Extend the framework's way

Grow or specialize an existing component with the mechanism the framework offers, and check what that mechanism carries over:

| Framework | Ways to build on a component | What carries over |
|---|---|---|
| Angular | wrap it and project content; `hostDirectives` to add behavior to a host ([directive composition API](https://angular.dev/guide/directives/directive-composition-api)); `extends` for a variant of the same component | `extends` inherits inputs, outputs, host bindings and lifecycle hooks; the template is the child's own ([component inheritance](https://angular.dev/guide/components/inheritance)), and the styles are declared again in the child's decorator, so point it at the base's style file or the foundation library instead of copying the rules |
| React | composition: `children`, compound components, a headless part plus a styled layer ([passing JSX as children](https://react.dev/learn/passing-props-to-a-component#passing-jsx-as-children)) | props and context; styles come with the component that renders them |
| Vue | slots and scoped slots, composables for behavior | the wrapped component keeps its own scoped styles |
| Svelte | snippets (`{#snippet}`, `{@render}`) from Svelte 5, `<slot>` before it; wrapping | the wrapped component keeps its own styles |
| Web components, Lit | composition with `<slot>`; subclass for a variant | a subclass extends `static styles` as an array with the superclass's; shared rules are exported `css` modules ([Lit styles](https://lit.dev/docs/components/styles/)) |
| Flutter | wrap widgets; `ThemeExtension` for shared visual values | theme values reach every widget that reads them |

Prefer wrapping and composition; use inheritance for a true variant of the same component, where the base already owns the template and styles.

## Before writing a new piece

1. List the components the project has (`checks/reinvented.mjs` names them when the change adds a custom element or selector; for other frameworks, read the library's folders) and ask of each whether its inputs, variants or content already do the job.
2. When one almost does, the answer is to grow it, on the person's yes, not a sibling copy.
3. When the look belongs to no single component, propose moving it to the foundation library and using it from every component that shares it, the existing ones included; do it on the person's yes, and when the library lives in another repository or package, follow step 3 of the skill (an issue drafted there). Until then, use the component that owns the look rather than copying it.

Sources checked 2026-12-27: Angular docs on component inheritance and the directive composition API, React docs on composition, Lit docs on styles, Brad Frost on design system layers.
