# Testing Spring Boot code

## Contents

- Pick the cheapest test
- Slices
- Keep the context cache warm
- Testcontainers
- Running one test, or only what changed
- Parallel runs
- Sources

## Pick the cheapest test

| Level | Starts | Use for | Typical cost |
| --- | --- | --- | --- |
| Plain JUnit test | nothing from Spring | domain logic, mappers, validators called directly | milliseconds |
| Slice (`@WebMvcTest`, `@DataJpaTest`, `@JsonTest`, `@WebFluxTest`, ...) | only the beans of one layer | a controller's HTTP contract, a repository query, JSON shape | about a second per distinct context |
| `@SpringBootTest` (MOCK web environment) | the whole context, no server | wiring across layers | seconds per distinct context |
| `@SpringBootTest(webEnvironment = RANDOM_PORT)` + containers | whole app, real server, real database | end-to-end paths, migrations, security filters | seconds plus container start-up |

Write the lowest level that proves the behavior; add a higher one only for what the lower one cannot see (wiring, SQL dialect, filters). The costs are typical orders of magnitude, not measurements; check with the test report's per-class times.

## Slices

- In Boot 4 each slice comes from its technology's test module (`spring-boot-starter-webmvc-test` brings `@WebMvcTest`, `MockMvc` and `MockMvcTester`; `@JsonTest` lives in `spring-boot-test-autoconfigure`). Packages changed from 3.x, so let the compiler resolve imports.
- One slice per test class. To add another layer, keep one `@...Test` and add the other's `@AutoConfigure...` annotation.
- Mock the layer below with `@MockitoBean` / `@MockitoSpyBean` (Spring Framework; `@MockBean` was removed in Boot 4):

```java
@WebMvcTest(OrderController.class)
class OrderControllerTests {
    @Autowired MockMvcTester mvc;
    @MockitoBean OrderService orders;

    @Test
    void missingOrderIsProblemDetail() {
        given(orders.find("42")).willThrow(new OrderNotFoundException("42"));
        assertThat(mvc.get().uri("/orders/42"))
            .hasStatus(HttpStatus.NOT_FOUND)
            .hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
    }
}
```

- Full-context HTTP tests: `@SpringBootTest` plus `@AutoConfigureMockMvc` (no longer implied in Boot 4) or `@AutoConfigureRestTestClient`; with `RANDOM_PORT`, `RestTestClient` calls the running server. `TestRestTemplate` is deprecated in 4.2.
- A `@Transactional` test rolls back only on the test thread; with `RANDOM_PORT` the server's transactions commit, so clean up explicitly.

## Keep the context cache warm

Spring caches one application context per distinct configuration (up to 32 by default, `spring.test.context.cache.maxSize`). The key includes the configuration classes, `@ActiveProfiles`, `@TestPropertySource`, `@DynamicPropertySource` methods and every `@MockitoBean` / `@MockitoSpyBean`. So:

- Put shared mocks and properties in one abstract base class or a meta-annotation, instead of each class mocking a slightly different set.
- Avoid `@DirtiesContext`; it rebuilds the context for the next test that needs it.
- See how many contexts load: set logger `org.springframework.test.context.cache` to `DEBUG` and read the cache statistics.

## Testcontainers

Add `spring-boot-testcontainers` and the Testcontainers module for the service (test scope). `@ServiceConnection` creates the connection details bean, so no `@DynamicPropertySource` is needed for supported services.

```java
@TestConfiguration(proxyBeanMethods = false)
class TestContainersConfig {
    @Bean
    @ServiceConnection
    PostgreSQLContainer postgres() {
        return new PostgreSQLContainer("postgres:17");
    }
}

@SpringBootTest
@Import(TestContainersConfig.class)
class OrderFlowTests { ... }
```

- **Container beans** start before other beans and stop after them, once per cached context, so test classes that share the context share the container. A `static @Container` field with `@Testcontainers` stops after its class, which can break a cached context that later tests reuse; prefer beans or `@ImportTestcontainers(SomeContainers.class)`.
- `GenericContainer` needs `@ServiceConnection(name = "redis")` because the type does not say which service it is.
- `spring.testcontainers.beans.startup=parallel` starts several containers at once.
- **Reuse across runs (local only):** `withReuse(true)` on the container plus `testcontainers.reuse.enable=true` in `~/.testcontainers.properties` (or `TESTCONTAINERS_REUSE_ENABLE=true`). The container keeps running after the tests, configuration must stay identical, and the feature is experimental and documented as unsuited to CI. Tests must then tolerate data left by earlier runs. Whether Spring's container-bean lifecycle stops a reusable container was not confirmed; check with `docker ps` after a run.
- **At development time:** a `TestMyApplication` in `src/test` with `SpringApplication.from(MyApplication::main).with(TestContainersConfig.class).run(args)`, started by `./gradlew bootTestRun` or `./mvnw spring-boot:test-run`. `@RestartScope` on a container bean keeps it across DevTools restarts.

## Running one test, or only what changed

| Goal | Gradle | Maven (Surefire 3.6) |
| --- | --- | --- |
| One class | `./gradlew test --tests OrderServiceTests` | `./mvnw test -Dtest=OrderServiceTests` |
| One method | `./gradlew test --tests 'OrderServiceTests.rejectsEmpty'` | `./mvnw test -Dtest='OrderServiceTests#rejectsEmpty'` |
| A package | `./gradlew test --tests 'com.example.order.*'` | `./mvnw test -Dtest='com/example/order/**'` |
| One module | `./gradlew :order:test --tests ...` | `./mvnw test -pl order -am -Dtest=... -Dsurefire.failIfNoSpecifiedTests=false` |
| Rerun though up to date | `./gradlew test --rerun` | (Maven always runs) |
| Integration tests (Failsafe) | the project's own task | `./mvnw verify -Dit.test=OrderFlowIT` |

- In a multi-module Maven build, `-Dtest` fails every module where no test matches unless `-Dsurefire.failIfNoSpecifiedTests=false`.
- Surefire's docs list `#method` selection for JUnit 4 and TestNG only; on the JUnit Platform it works in current Surefire in practice, but that was not confirmed on the page read. If it does not filter, fall back to the class.
- **Only what changed.** Neither tool has a "related tests" command. Gradle reruns a module's `test` task only when its inputs (sources, test sources, dependencies) changed, so `./gradlew test` after an edit already skips untouched modules, and the build cache replays results across branches. Maven runs every module's tests unless narrowed with `-pl <module> -am` or skipped by the build cache extension. For the fastest loop, run the test class that matches the changed class (`OrderService` → `OrderServiceTests`), then the module, then `fullCheck` once at the end.

## Parallel runs

- Between JVMs: Gradle `maxParallelForks`, Surefire `-DforkCount=1C`. Each fork builds its own Spring contexts and containers, so parallelism pays off for many plain tests and less for few heavy integration tests.
- Inside one JVM: JUnit's `junit.jupiter.execution.parallel.enabled=true` (in `junit-platform.properties`). Spring test classes sharing a context must not mutate shared state; start with plain unit tests only.

## Sources

Checked 2026-12-12:

- [Spring Boot: testing Spring Boot applications](https://docs.spring.io/spring-boot/reference/testing/spring-boot-applications.html), [Testcontainers in Boot](https://docs.spring.io/spring-boot/reference/testing/testcontainers.html), [development-time services](https://docs.spring.io/spring-boot/reference/features/dev-services.html), [4.0 migration guide](https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Migration-Guide)
- [Spring Framework context caching](https://docs.spring.io/spring-framework/reference/testing/testcontext-framework/ctx-management/caching.html)
- [Testcontainers reusable containers](https://java.testcontainers.org/features/reuse/)
- [Gradle Java testing](https://docs.gradle.org/current/userguide/java_testing.html), [Surefire single test](https://maven.apache.org/surefire/maven-surefire-plugin/examples/single-test.html), [Surefire test goal](https://maven.apache.org/surefire/maven-surefire-plugin/test-mojo.html), [Surefire with JUnit Platform](https://maven.apache.org/surefire/maven-surefire-plugin/examples/junit-platform.html)
- [Upgrading to JUnit 6](https://github.com/junit-team/junit-framework/wiki/Upgrading-to-JUnit-6.0): JUnit 6 needs Java 17 and unifies Platform and Jupiter versions. Which JUnit major Boot 4.2 manages was not confirmed.
- Not confirmed: the Maven package pattern `com/example/order/**` was taken from Surefire's documented path syntax, not tested here; the `it.test` property for Failsafe was not re-read.
