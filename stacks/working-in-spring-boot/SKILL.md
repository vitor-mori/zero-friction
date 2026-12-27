---
name: working-in-spring-boot
description: Guides writing and checking Java or Kotlin services on Spring Boot 4.x and Java 25 LTS - constructor injection, configuration properties records, packages by feature, records as DTOs, validation, problem details, Actuator and Micrometer, virtual threads, test slices versus @SpringBootTest, Testcontainers service connections, fast Gradle builds (build cache, configuration cache, parallel) and Maven builds (-T, mvnd, build cache extension), running one test, Spotless and other Java linters, and verification commands. Use when the task touches .java or .kt files, pom.xml, build.gradle(.kts) or application.yml/properties, or mentions Spring Boot, Gradle, Maven, JUnit, @SpringBootTest, Testcontainers, Actuator or a slow Java build. Not for CI time and cost (tuning-pipelines), cross-tool build caching (speeding-up-builds), choosing linters across languages (linting-and-formatting) or Nx workspaces (working-in-nx).
---

# Working in Spring Boot

Facts here are from Spring Boot 4.2.0 (19 November 2026; the latest patch is 4.2.1, on Maven Central since 17 December 2026; 4.1.x and 4.0.x still get patches), Spring Framework 7.1, Java 25 LTS (Java 27 is the current non-LTS; next LTS is 29 in September 2027), Gradle 9.9 and Maven 3.10.3. Boot 4.2 runs on Java 17 to 27. Read the project's Boot version first (`spring-boot-starter-parent` or the `org.springframework.boot` plugin), because 3.x and 4.x differ in starters, test annotations and Jackson. Everything below is a suggestion with its cost when the project does something else (base rule 3); code and worked examples are in [references/practices.md](references/practices.md).

## Current good practice

- **Constructor injection, `final` fields, no `@Autowired` on a single constructor.** The Boot docs recommend it: dependencies are explicit, the class is testable with `new`, and a cycle fails at startup instead of hiding. Field injection (`@Autowired` on a field) is the thing to replace when you touch the class, not in a sweep.
- **Packages by feature** (`customer/`, `order/`) under the root package that holds the `@SpringBootApplication` class, as the Boot docs show. Component scan and entity scan start from that package; a layer-first layout (`controllers/`, `services/`) spreads one change over many folders. Spring Modulith enforces feature boundaries if the team wants it (a new dependency).
- **`@ConfigurationProperties` records** for settings, with `@DefaultValue` and `@Validated`, enabled by `@ConfigurationPropertiesScan`. Typed, immutable and validated at startup, unlike scattered `@Value` strings.
- **Records for DTOs, requests and responses**; keep JPA entities out of the web layer, so an entity change does not change the public API by accident.
- **Validate at the edge:** `spring-boot-starter-validation`, `@Valid` on `@RequestBody`, constraint annotations on the record components.
- **Errors as problem details** (the error format and its fields are owned by `designing-apis`). In Spring: `spring.mvc.problemdetails.enabled=true` makes Spring's own exceptions answer `application/problem+json`; your exceptions extend `ErrorResponseException` or are mapped in a `@RestControllerAdvice` that returns `ProblemDetail`.
- **HTTP clients:** `RestClient` or `@HttpExchange` interfaces (auto-configured since 4.0). `RestTemplate` and `TestRestTemplate` are deprecated in 4.2.
- **Jackson 3 in Boot 4** (`tools.jackson` packages, `JsonMapper` beans instead of `ObjectMapper`); Jackson 2 still works through a deprecated bridge, so check which one the project uses before adding a customizer.
- **Observability** (what to log, measure and check for health is owned by `instrumenting-services`). In Spring: `spring-boot-starter-actuator` for health and metrics endpoints, Micrometer `Observation` for custom spans and metrics. Expose only the endpoints you need (`management.endpoints.web.exposure.include`), because `env` and `heapdump` leak secrets.
- **Virtual threads** (`spring.threads.virtual.enabled=true`) need Java 21+, and the Boot docs strongly recommend 24+ (JEP 491 removed pinning on `synchronized`). Also set `spring.main.keep-alive=true` if only `@Scheduled` work keeps the app alive. Thread-pool properties stop having an effect. Offer it with a load test, not as a default flip.
- **Profiles** for environment differences only (`application-local.yml`, `application-test.yml`); secrets come from the environment, never from committed files.
- **Null safety:** Boot 4 and Framework 7 ship JSpecify annotations; Kotlin and NullAway builds may report new nullability errors after an upgrade.

## Fast builds (local)

Measure first: run the same command three times cold and warm and keep the median (`time ./gradlew build`, `./gradlew build --profile` for a local report, `time ./mvnw -q verify`). A Build Scan (`--scan`) is more detailed but uploads build data to Gradle's servers, so ask before using it. The CI side is `tuning-pipelines`.

- **Gradle:** in `gradle.properties` set `org.gradle.caching=true`, `org.gradle.parallel=true`, and try `org.gradle.configuration-cache=true` (preferred mode since Gradle 9, default planned for Gradle 10; plugins that do not support it print a report). The daemon, file system watching and incremental Java compilation are on by default. `--offline` skips network checks once dependencies are cached; `-x test` skips a task you do not need right now.
- **Maven:** `-T 1C` builds independent modules in parallel; `mvnd` (Maven Daemon) keeps a warm JVM and parallelizes by default; the Maven Build Cache Extension (`.mvn/extensions.xml`, Maven 3.9+) skips modules whose inputs did not change; `-pl <module> -am` builds only one module and what it needs; `-o` works offline.

Setup, flags, what each costs and how to compare before and after: [references/build-speed.md](references/build-speed.md).

## Tests

- **JUnit Jupiter** on the JUnit Platform with AssertJ and Mockito, all from the per-technology test starters in Boot 4 (`spring-boot-starter-webmvc-test`, ...), which bring `spring-boot-starter-test`.
- **Cheapest test that proves the change:** plain unit test (no Spring) → slice (`@WebMvcTest`, `@DataJpaTest`, `@JsonTest`, ...) → `@SpringBootTest`. A slice loads a fraction of the context; a full context with containers costs seconds per distinct configuration.
- **Context cache:** test classes with the same configuration share one context. Each different `@MockitoBean` set, `@ActiveProfiles`, `@TestPropertySource` or `@DynamicPropertySource` creates another one, so a shared base class or meta-annotation keeps the count low. `@DirtiesContext` throws the context away; use it only when a test really corrupts it.
- **Testcontainers** with `@ServiceConnection` (from `spring-boot-testcontainers`) instead of hand-written properties. Container beans in a `@TestConfiguration` live as long as the cached context, so several test classes share one database. Local reuse across runs (`withReuse(true)` plus `testcontainers.reuse.enable=true` in `~/.testcontainers.properties`) is experimental and not for CI.
- **One class or method:** `./gradlew test --tests 'com.example.FooTests.bar'`; `./mvnw test -Dtest='FooTests#bar' -Dsurefire.failIfNoSpecifiedTests=false`.

Slices, mocking, containers at dev time, parallel runs and running only affected tests: [references/testing.md](references/testing.md).

## Lint and format

Light default: **Spotless with one formatter** (google-java-format or Palantir Java Format) plus `removeUnusedImports`, and `ratchetFrom 'origin/main'` on a codebase that was never formatted, so only touched files change. Formatting removes style review comments at almost no build cost.

| Tool | Catches | Cost |
| --- | --- | --- |
| Spotless + google-java-format / Palantir | formatting, imports | seconds; one big diff unless ratcheted |
| Error Prone (+ NullAway) | real bugs at compile time, nullability | runs inside javac (slower compile), needs JDK 21+ to run, compiler flags |
| Checkstyle | naming and style rules | fast; overlaps a formatter, rules need agreement |
| PMD | code smells, complexity | medium; noisy until tuned |
| SpotBugs | bytecode bug patterns | slowest (runs after compile); best in `fullCheck` or CI only |

Add the analyzers one at a time, each with its first report, because a big jump floods the diff. Cross-language combinations are in `linting-and-formatting`.

## Verification commands

Use the wrapper the project has (`./gradlew` or `./mvnw`). Leave a key empty when the tool is not set up.

| Purpose (config key) | Gradle | Maven |
| --- | --- | --- |
| Format one file (`formatFile`, `**/*.{java,kt}`), with Spotless | `./gradlew -q spotlessApply -PspotlessIdeHook="$PWD"/{file}` | `./mvnw -q spotless:apply -DspotlessFiles='.*'{file}` |
| Lint one file (`lintFile`) | empty, or the project's per-file linter | empty, or the project's per-file linter |
| Compile main and tests (`affectedChecks`) | `./gradlew -q classes testClasses` | `./mvnw -q -T 1C test-compile` |
| Tests for the change (`affectedTests`) | `./gradlew test` (up-to-date modules are skipped) | `./mvnw -q -T 1C test` (narrow with `-pl <module> -am`) |
| One test class or method | `./gradlew test --tests '<Class>[.<method>]'` | `./mvnw test -Dtest='<Class>[#<method>]' -Dsurefire.failIfNoSpecifiedTests=false` |
| Everything (`fullCheck`, one item `{ "name": "build", "run": ... }`; run it and report it by `name`) | `./gradlew build` | `./mvnw verify` |

Per-file Spotless differs by tool. The hook replaces `{file}` with a quoted path relative to the repository root. Gradle has no `spotlessFiles` property (removed in Spotless 5.0); it formats one file through its IDE hook, `-PspotlessIdeHook=<absolute path>` (comma-separated for several), which is why the command puts the current folder in front. Maven's `-DspotlessFiles` takes regular expressions matched against the absolute path, so `'.*'` (quoted, so the shell does not expand it) in front of the relative path matches it. On Windows the hooks run through `cmd.exe`, where `./gradlew` and `$PWD` do not work: use `gradlew.bat -q spotlessApply -PspotlessIdeHook=%CD%/{file}` (the forward slash keeps a backslash from escaping the quote; Java accepts mixed slashes; not confirmed on a real machine), and for Maven drop `-DspotlessFiles` (`mvnw.cmd -q spotless:apply`), because the absolute path has backslashes that a path with forward slashes does not match. Each call starts the build tool, which costs seconds even with a warm daemon; when that is too slow per edit, leave `formatFile` empty and let `fullCheck` run `spotlessCheck`.

`build` and `verify` run `spotlessCheck` and the analyzers when they are applied. With Maven, `-DskipTests` skips only Surefire since Failsafe 3.6.0; `-DskipITs` skips integration tests and `-Dmaven.test.skip` skips both.

## Official MCP server

Spring Tools ships an official Claude Code plugin (also for Copilot CLI and Codex) that runs a stdio MCP server from the terminal, with the IDE closed: 27 MCP tools (Spring-specific diagnostics and quick fixes, beans, components, request mappings, the resolved classpath), 10 skills and a reviewer agent. Install for this project only: `claude plugin marketplace add https://cdn.spring.io/spring-tools/release/claude-plugins/marketplace.json --scope project` then `claude plugin install spring-tools@spring-tools-marketplace --scope project` (without `--scope` both default to user scope, which turns it on in every project on the machine). Cost: Java 25+ on `PATH` for the language server, Node.js 22+ on `PATH` for the plugin launcher, a JAR download from Spring's CDN on first run, a language server process per session. Earlier versions exited before the server was ready under `claude -p`; not re-tested on 5.5. It was experimental in 5.2 and the 5.5 blog calls it significantly improved, with no GA label, so offer it, do not install unasked.

## This project

- Pattern files: <!-- setup: two or three files that show the project's pattern (a controller, a service, a test) -->
- Commands: <!-- setup: the project's commands -->
- Deviations: <!-- setup: where the project differs (Boot 3.x, field injection, layer packages, no Spotless, H2 instead of Testcontainers, Jackson 2) -->

## Examples

1. **"Add a `GET /orders/{id}` endpoint that returns 404 when missing."** Acceptance: a record response DTO, constructor injection, the 404 answered as `application/problem+json`, a `@WebMvcTest` with `@MockitoBean` for the service (not `@SpringBootTest`), and the class run alone with `--tests` or `-Dtest` before `fullCheck`.
2. **"Our Maven build takes four minutes locally."** Acceptance: three timed runs before any change; proposals ordered by cost (`-T 1C`, `-pl -am` for daily work, mvnd as a personal install, then the build cache extension as a committed file), each with its measured effect; nothing committed before the yes.
3. **"The integration tests start Postgres in every class."** Acceptance: containers move to a `@TestConfiguration` with `@ServiceConnection` (or `@ImportTestcontainers`), the number of contexts is checked with `org.springframework.test.context.cache=DEBUG`, and before/after test time is reported.

## Maintenance

- Sources, checked 2026-12-12; re-checked 2026-12-23: Boot 4.2.0 (Java 17 to 27, Framework 7.1, Gradle 8.14+/9.x, Maven 3.6.3+, GraalVM 25+), Error Prone 2.54.0 on JDK 21+, Spotless 8.12.0, Gradle, Spring Tools:
  - [Spring Boot 4.2.0 announcement](https://spring.io/blog/2026/11/19/spring-boot-4-2-0-available-now/), [system requirements](https://docs.spring.io/spring-boot/system-requirements.html), [4.0 migration guide](https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Migration-Guide), [4.0 release notes](https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Release-Notes), [4.2.0-RC2 release notes](https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.2.0-RC2-Release-Notes)
  - [Oracle Java SE support roadmap](https://www.oracle.com/java/technologies/java-se-support-roadmap.html), [JEP 491](https://openjdk.org/jeps/491)
  - Boot reference: [structuring your code](https://docs.spring.io/spring-boot/reference/using/structuring-your-code.html), [dependency injection](https://docs.spring.io/spring-boot/reference/using/spring-beans-and-dependency-injection.html), [externalized configuration](https://docs.spring.io/spring-boot/reference/features/external-config.html), [SpringApplication and virtual threads](https://docs.spring.io/spring-boot/reference/features/spring-application.html), [servlet web and problem details](https://docs.spring.io/spring-boot/reference/web/servlet.html), [observability](https://docs.spring.io/spring-boot/reference/actuator/observability.html)
  - [Spring Framework error responses](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-ann-rest-exceptions.html)
  - [Spring Tools 5.5.0](https://spring.io/blog/2026/12/09/spring-tools-5-5-0-released) (2026-12-09), [Spring Tools for all your agents](https://spring.io/blog/2026/12/17/spring-tools-for-all-your-agents) (plugin 2.5.0, 2026-12-17), [Spring Tools Claude plugin README](https://github.com/spring-projects/spring-tools/tree/main/claude-plugins/spring-tools)
  - [Spotless Gradle](https://github.com/diffplug/spotless/tree/main/plugin-gradle) and its [IDE hook](https://github.com/diffplug/spotless/blob/main/plugin-gradle/IDE_HOOK.md), [Claude Code plugin commands](https://code.claude.com/docs/en/plugins/cli-reference) (`--scope`, read 2026-12-27), [Spotless Maven](https://github.com/diffplug/spotless/tree/main/plugin-maven), [Error Prone installation](https://errorprone.info/docs/installation), [Gradle plugin reference (Checkstyle, PMD)](https://docs.gradle.org/current/userguide/plugin_reference.html)
  - Build and test sources are listed in the two references.
- Known limits: the 4.2 GA release notes page was still a placeholder when read, so 4.2 details come from the announcement and RC2 notes. The managed JUnit, Testcontainers and Mockito versions were not readable on the dependency-versions page (not confirmed). Per-file Spotless (Gradle IDE hook, Maven `spotlessFiles`) was read in the READMEs (2026-12-27, Spotless Gradle 8.12.0 and Maven 3.12.0 of 2026-11-21) but not timed, and the Windows forms were not run; on a large Gradle build a direct formatter call may be faster. PMD, Checkstyle and SpotBugs costs are general experience, not measured here. The Spring Tools plugin has no GA label (5.5 blog, 2026-12-17). Gradle 9.9.4 is current and its notes do not mention the configuration cache default, so "default planned for Gradle 10" comes from earlier Gradle notes.
- On a Boot major or minor: re-check starters and test annotation packages, deprecations (`RestTemplate`), Jackson version, supported Java range. On a Java LTS: re-check virtual threads advice. On Gradle 10: check whether configuration cache became the default.
