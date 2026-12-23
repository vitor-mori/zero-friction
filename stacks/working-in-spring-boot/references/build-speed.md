# Fast local builds: Gradle and Maven

Every change here is proposed with its measured effect and its cost, one at a time. CI caching and remote caches belong to `tuning-pipelines`.

## Contents

- Measure before and after
- Gradle
- Maven
- Spring Boot specifics
- Sources

## Measure before and after

1. Pick the command people wait on (`./gradlew build`, `./gradlew test`, `./mvnw verify`, or the compile-only check).
2. Run it three times **cold** (after `./gradlew clean` or `./mvnw clean`, daemon stopped with `./gradlew --stop` or `mvnd --stop`) and three times **warm** (nothing changed, then one small edit). Keep the median of each; `hyperfine` does this if installed, otherwise `time`.
3. Find where time goes:
   - Gradle: `./gradlew build --profile` writes a local HTML report to `build/reports/profile/`. `--scan` gives a far more detailed Build Scan but publishes build data to an external Gradle server, so ask before using it on company code.
   - Maven: `-q` hides noise; time a module alone with `-pl <module>`; the build cache extension logs which modules it restored.
4. Apply one change, repeat step 2, keep it only if the median improves and nothing else got slower. Report a small table: command, before, after.

## Gradle

Facts from Gradle 9.9 docs. Spring Boot 4.2 supports Gradle 8.14+ and 9.x.

| Setting | How | Effect | Cost |
| --- | --- | --- | --- |
| Build cache | `org.gradle.caching=true` in `gradle.properties` (or `--build-cache`) | `JavaCompile`, `Test` and other cacheable tasks replay outputs for identical inputs, also across branches | disk in Gradle user home; custom tasks must declare inputs and outputs or they are never cached |
| Parallel projects | `org.gradle.parallel=true` (or `--parallel`) | independent subprojects run at once | none for well-behaved builds; shared mutable state between projects breaks |
| Configuration cache | `org.gradle.configuration-cache=true` (or `--configuration-cache`) | skips the configuration phase when build scripts did not change; tasks then always run in parallel | some plugins are incompatible; Gradle prints a problems report. Preferred mode since 9.0, default planned for Gradle 10 |
| Daemon | on by default (`org.gradle.daemon=true`) | warm JVM between builds | memory while idle; check no one set it to false |
| File system watching | on by default where supported (`--watch-fs`) | faster up-to-date checks | none |
| Daemon heap | `org.gradle.jvmargs=-Xmx2g` | fewer GC pauses in big builds (default 512 MB) | memory |
| Incremental Java compile | on by default since 4.10 | recompiles only affected classes | annotation processors that are not incremental force full recompiles |
| Offline | `--offline` | no network checks for dependencies | fails when a new dependency is not cached yet |
| Skip a task | `-x test`, `-x spotlessCheck` | skips it and its exclusive dependencies | you skip that check; never in `fullCheck` |
| Test forks | `maxParallelForks = (Runtime.runtime.availableProcessors() / 2).coerceAtLeast(1)` in the `test` task | test classes run in parallel JVMs | tests sharing files, ports or database rows get flaky; each fork loads its own Spring contexts |
| Fail fast | `--fail-fast` on `test` | stops at the first failing test | fewer failures reported per run |
| Continuous | `./gradlew test --continuous --tests 'com.example.order.*'` | re-runs on every save | a terminal kept busy |

Prefer fixed dependency versions over dynamic ones (`1.+`), because dynamic versions force network checks and break cache hits. Report generation for tests can be turned off locally (`reports.html.required = false`) if the reports are not read.

`gradle.properties` starting point to propose:

```properties
org.gradle.caching=true
org.gradle.parallel=true
org.gradle.configuration-cache=true
org.gradle.jvmargs=-Xmx2g
```

Try the configuration cache with one run first (`./gradlew build --configuration-cache`) and read the report before committing the property. Whether the Spring Boot Gradle plugin is fully compatible was not confirmed in the docs read; the report shows it.

## Maven

Facts from Maven 3.10.3 (current; 3.9.16 still maintained; 4.0 is a release candidate). Spring Boot 4.2 needs Maven 3.6.3+.

| Option | How | Effect | Cost |
| --- | --- | --- | --- |
| Parallel modules | `-T 1C` (one thread per core) or `-T 4` | independent modules build at once | plugins that are not thread-safe warn; logs interleave |
| One module | `-pl <path or :artifactId> -am` | builds that module and the modules it needs | `-am` also runs the upstream modules' tests unless skipped |
| Dependents | `-pl <module> -amd` | builds what depends on the changed module | upstream modules come from `~/.m2`, which may be stale |
| Resume | `-rf :<artifactId>` | continues after a failed module | none |
| Offline | `-o` | no remote repository checks | fails on a new dependency |
| No snapshot checks | `-nsu` | skips SNAPSHOT update checks | may build against an old snapshot |
| Skip tests | `-DskipTests` (Surefire only since Failsafe 3.6.0), `-DskipITs`, `-Dmaven.test.skip` (also skips test compilation) | faster packaging | those checks do not run |
| Fail fast | `-ff` | stops at the first failing module | fewer failures per run |
| Test forks | `-DforkCount=1C` (default 1; `reuseForks` default true) | test classes in parallel JVMs | same flakiness and memory cost as Gradle forks |

**mvnd (Maven Daemon).** A native client plus long-lived daemons that keep classes loaded and JIT-compiled; builds modules in parallel by default (cores - 1; `-T1` for serial). Install per machine (`sdk install mvnd`, `brew install mvndaemon/homebrew-mvnd/mvnd`). The 1.x line embeds Maven 3.9.x and is stable; 2.x embeds Maven 4 and is a preview. Use it like `mvn` (`mvnd verify`), check daemons with `mvnd --status`, stop them with `mvnd --stop`. Project settings go in `.mvn/mvnd.properties`. Cost: one more tool per developer and memory for idle daemons; keep `./mvnw` in the committed config so machines without mvnd still work.

**Maven Build Cache Extension.** Skips modules whose sources, dependencies and plugin settings did not change, restoring their outputs from a local cache. Needs Maven 3.9.0+. Add `.mvn/extensions.xml`:

```xml
<extensions>
  <extension>
    <groupId>org.apache.maven.extensions</groupId>
    <artifactId>maven-build-cache-extension</artifactId>
    <version>1.3.0</version>
  </extension>
</extensions>
```

Optionally copy the template to `.mvn/maven-build-cache-config.xml` to exclude generated or environment-specific files and add plugin parameters that must invalidate the cache. Check it works: the log shows `Loading cache configuration from ...`, a `build-cache` folder appears next to the local `repository`, and a module's `buildinfo.xml` lists the expected sources. Cost: a committed file, cache tuning when a plugin reads files the extension does not know about (a stale hit is worse than a slow build), disk. A remote cache (Nexus, Artifactory, any HTTP server with GET and PUT) is a CI decision for `tuning-pipelines`.

**Incremental compile.** Maven compiles per module; the big win is not compiling unchanged modules at all (build cache extension or `-pl`). Fine-grained incremental compilation like Gradle's was not confirmed in the docs read.

## Spring Boot specifics

- Run with dev-time containers instead of a shared database: `./gradlew bootTestRun` or `./mvnw spring-boot:test-run` with a `TestMyApplication` class (see testing.md).
- DevTools restarts only the app classloader on change; with Gradle and `bootTestRun`, declare it `testAndDevelopmentOnly` or it stays inactive.
- `spring.main.lazy-initialization=true` in a local profile shortens startup but moves bean errors to first use; keep it out of tests and production.
- Native images (GraalVM 25+) make startup fast but builds slow; not a local-speed tool.

## Sources

Checked 2026-12-12; Maven 3.10.3 (2026-12-07, 4.0 still a release candidate) and Gradle 9.9.4 as current re-checked 2026-12-23:

- [Gradle performance guide](https://docs.gradle.org/current/userguide/performance.html), [build cache](https://docs.gradle.org/current/userguide/build_cache.html), [configuration cache](https://docs.gradle.org/current/userguide/configuration_cache.html), [command line](https://docs.gradle.org/current/userguide/command_line_interface.html), [Build Scan](https://docs.gradle.org/current/userguide/inspect.html)
- [Maven download (versions)](https://maven.apache.org/download.cgi), [Maven CLI options](https://maven.apache.org/ref/current/maven-embedder/cli.html), [Surefire test goal](https://maven.apache.org/surefire/maven-surefire-plugin/test-mojo.html), [Build Cache Extension](https://maven.apache.org/extensions/maven-build-cache-extension/), [mvnd](https://github.com/apache/maven-mvnd)
- [Spring Boot system requirements](https://docs.spring.io/spring-boot/system-requirements.html), [development-time services](https://docs.spring.io/spring-boot/reference/features/dev-services.html), [lazy initialization](https://docs.spring.io/spring-boot/reference/features/spring-application.html)
- Not confirmed: mvnd page was read in September 2026 and named no release number; whether mvnd 1.x now embeds Maven 3.10 was not checked.
