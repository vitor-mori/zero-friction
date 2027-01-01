# Credits and third-party software

zero-friction is licensed under [Apache-2.0](LICENSE). Its repository holds no code or text copied from other projects: a word-level comparison (runs of ten words) against the projects below found no shared prose, and the only shared code is common Node.js idioms. This page credits the ideas it took and lists the licenses of the tools it installs or recommends, none of which is bundled.

## Ideas it builds on

| Project | Author | License | What zero-friction took |
|---|---|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills) | Matt Pocock | MIT | The question format (all questions at once, numbered, each with a recommended answer), vertical slices in plans, the criterion for when a decision gets an ADR, and support for its docs layout (`.scratch/`, `GLOSSARY.md`, `docs/adr/`) when migrating a project's docs |
| [caveman](https://github.com/JuliusBrussee/caveman) | Julius Brussee | Apache-2.0 (MIT before 3.0.0) | The idea of short, plain replies in the base rules |
| [ponytail](https://github.com/DietrichGebert/ponytail) | Dietrich Gebert | MIT | The reuse ladder in base rule 2 (does it need to exist, does the project or a generator already have it, does the platform or a dependency solve it, only then write the minimum) |
| mulberry32 | Tommy Ettinger | Public domain | The random number generator in `scripts/evals/lib.mjs`, for repeatable confidence intervals |

zero-friction reimplements these ideas in its own words and code; none of their files is included.

## Tools setup installs or recommends

Installed only after the setup briefing's yes, each under its own license, which the person accepts with the install.

| Tool | License | How it is used |
|---|---|---|
| [context-mode](https://github.com/mksglu/context-mode) | Elastic License 2.0 | Companion Claude Code plugin, installed from its own marketplace |
| [codegraph](https://github.com/colbymchenry/codegraph) | MIT | Optional code index (`npm install -g @colbymchenry/codegraph`, or its install script) |
| [RTK](https://github.com/rtk-ai/rtk) | Apache-2.0 | Optional command-output filter (brew, winget or its install script) |
| [FFmpeg](https://ffmpeg.org/legal.html) | LGPL-2.1 or later, GPL for some builds | Optional, for evidence videos, from the system's package manager |
| [Nx MCP server](https://www.npmjs.com/package/nx) | MIT | MCP server named by the Nx pack |
| [Angular CLI MCP server](https://www.npmjs.com/package/@angular/cli) | MIT | MCP server named by the Angular pack |
| [Storybook addon-mcp](https://www.npmjs.com/package/@storybook/addon-mcp) | MIT | MCP server named by the component workshop pack |
| [Dart MCP server](https://dart.dev) | BSD-3-Clause (Dart SDK) | MCP server named by the Flutter pack |
| [Spring Tools](https://github.com/spring-projects/spring-tools) | EPL-1.0 | Claude Code plugin named by the Spring Boot pack |
| Atlassian Rovo MCP server | Atlassian's terms (hosted service) | Jira and Bitbucket connection, when the project picks it |

## Tools it uses when the project already has them

Never installed by the plugin: [Playwright](https://playwright.dev) (Apache-2.0), [axe-core](https://github.com/dequelabs/axe-core) and `@axe-core/playwright` (MPL-2.0), [jscpd](https://github.com/kucherenko/jscpd) (MIT), [PMD](https://pmd.github.io) (BSD-style), [ffmpeg-static](https://www.npmjs.com/package/ffmpeg-static) (GPL-3.0-or-later).

Licenses were read on 2027-01-01 from each project's LICENSE file or npm package data; check the project before relying on them.
