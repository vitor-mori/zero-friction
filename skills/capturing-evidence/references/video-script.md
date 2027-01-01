# Video script

`record.mjs --script <file>` reads one JSON file. The script also stays next to the video (`video--<name>.script.json`), so the same video can be recorded again after a fix.

```json
{
  "title": "ACME-200 field with error",
  "scenes": [
    {
      "title": "Error below the field",
      "description": "The message moved from above the field to below it, with the icon",
      "story": "forms-text-field--with-error",
      "steps": [
        { "fill": ["input", "abc"], "label": "Types an invalid value" },
        { "press": "Tab", "label": "Leaves the field: the error shows below" }
      ]
    },
    {
      "title": "Dark theme",
      "description": "The same error colours in the dark theme",
      "story": "forms-text-field--with-error",
      "theme": "dark",
      "steps": [{ "fill": ["input", "abc"], "label": "Same value in the dark theme" }, { "press": "Tab" }]
    }
  ],
  "outro": ["Label spacing adjusted", "New test for the disabled state"],
  "ring": { "color": "var(--ui-focus-ring-color, #2563eb)", "width": 2, "radius": 4, "offset": 2 }
}
```

Titles, descriptions, labels and the outro follow `languages.specs`; the example is in English.

| Field | Meaning |
|---|---|
| `title` | the video's name (`video--<title>.mp4`); else `--name`, the first story or the page |
| `scenes[].title`, `description` | the card that opens the scene: what changed, in the specs language, one line each |
| `scenes[].story` or `url` | a story id (opened from the story server, or `--base`) or a playground page |
| `scenes[].theme`, `viewport` | `light` or `dark`; a width in px. Default: the first theme in the settings and the widest viewport |
| `steps[]` | one action each: `click`, `fill` `["<selector>", "value"]`, `press` (a key), `hover`, `check`, `select` `["<selector>", "value"]`, `waitFor` (a selector), `wait` (ms) |
| `steps[].label` | the caption and the contact sheet line; without it the step reads as the action and the target's name in the specs language (`clique em "Aumentar"` in pt-BR). A `wait` or `waitFor` without a label is only a pause, with no caption |
| `scenes[].mocks` | answers for the requests the page makes, so a flow that calls a server (a model's streamed reply, an API that needs a key) records without one: `[{ "url": "**/models/**", "files": ["reply-1.sse", "reply-2.sse"], "method": "POST", "status": 200, "contentType": "text/event-stream" }]`. `url` is a Playwright glob; the files sit next to the script and answer one request each, in order (the last one again after that); `body` (text or JSON) instead of `files` for one fixed answer. Take them from the e2e test that already simulates the server (its `page.route` bodies). A preflight gets an empty 204, and every answer allows any origin. Say in the comment that the answers are simulated |
| `outro` | what else the delivery changed that the video does not show, as the closing card |
| `ring` | the ring for this recording, over `evidence.video.ring`: `color`, `width`, `radius`, `offset`, `dim`. Take them from the design system's focus tokens; a CSS variable of the page works, with a fallback |

## Choosing the scenes

A reviewer should understand the change from the video alone, in the order they would test it:

- **One scene per story or page whose behaviour changed.** A change that only looks different goes to the before and after screenshots, not to the video.
- **Dark theme** only when the change adds a component, a color or an element whose contrast could differ; otherwise light only.
- **A narrow viewport** only when the layout changes with the width.
- **Network waits:** when a step loads data, add `waitFor` on what appears after it, so the video shows the loading and the result rather than a jump.
- **Labels say what the reviewer should notice** ("o erro aparece embaixo"), not only the action ("tecla Tab"). Keep them under about 60 characters, so they fit the band on one or two lines; each stays up for its reading time, so a longer label makes a slower video.

## Steps from the tests

A story with a play function opens with the play already run, so its scene would start at the end. Point the scene at the same component's story without a play (often the default one, with the same args) and use the play's steps; when there is none, start the steps by undoing what the play did (clear the field, set the value back).

- **Story play function:** each `userEvent.click(canvas.getByRole('button', { name: 'Salvar' }))` becomes `{ "click": "role=button[name=\"Salvar\"]" }`; `userEvent.type(field, 'abc')` becomes `fill`; `userEvent.keyboard('{Tab}')` becomes `press: "Tab"`. `expect` calls are checks, not steps: leave them out, but they are good labels.
- **E2E test:** copy its `page.click`, `page.fill`, `getByRole(...).click()` and `page.goto` (a new scene with `url`) in order.
- Selectors follow Playwright's syntax: CSS, `role=button[name="Salvar"]`, `text=Salvar`, `[aria-label="Aumentar"]`.
