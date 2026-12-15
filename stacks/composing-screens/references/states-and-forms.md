# States and forms

## States

- **Decide the states in the plan, not after.** For each view: what triggers loading, what an empty result means (first use, filtered to nothing, no permission), which errors the API can return and which of them the person can fix.
- **First use versus filtered empty** are different messages: "No orders yet. Create the first one." versus "No orders match these filters. Clear filters."
- **Errors say what happened and what to do**, in the person's language, without codes or stack traces on screen (log those). "We couldn't save the address. Check your connection and try again." keeps the form filled.
- **Retry** belongs next to the failed part. Retrying the whole page throws away what worked.
- **Optimistic updates** for quick, likely-to-succeed actions (toggle, like, reorder), rolled back with a message on failure; not for payments or anything with side effects others see.
- **Undo over confirm:** a confirm dialog is clicked through by habit; an undo toast for a few seconds protects better, when the backend can reverse the action.
- **Skeletons** match the layout of the content so nothing jumps when it arrives; they also keep layout shift low (`keeping-pages-fast`).

## Forms

- **Ask less.** Every field is a reason to leave. Derive what can be derived (city from postal code, card type from number).
- **One column**, labels above fields, fields sized to the expected input (a short field for a postal code).
- **Validate on blur or submit, not on every keystroke;** show a field's error after the person leaves it, and clear it as soon as it is fixed.
- **Explain rules before the error:** password rules and formats shown next to the field from the start.
- **Right input types and attributes:** `type="email"`, `inputmode="numeric"`, `autocomplete` values, so phones show the right keyboard and password managers fill the form.
- **Submit stays enabled** and validates on press; a disabled button gives no reason why it is disabled. Show progress while submitting and block double submission.
- **Keep input on failure,** including after a server error and a page reload when feasible (draft in storage for long forms).
- **Long forms** split in steps with the progress shown, and the person can go back without losing data.

## Copy

- Buttons say what happens ("Save address", "Send invite"), not "OK" or "Submit".
- The same thing has the same name everywhere (the glossary of the spec, when there is one).
- Dates, numbers, currencies and plurals through the locale APIs (`Intl` on the web), never concatenated by hand.
