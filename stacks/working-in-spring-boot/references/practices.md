# Spring Boot practices with code

Short examples for the rules in SKILL.md, written for Boot 4.x. Copy the project's own style first; these are the shape to aim for when the project has none.

## Contents

- Constructor injection
- Configuration properties record
- Feature package layout
- Request and response records with validation
- Problem details
- Observation
- Virtual threads
- Profiles
- Boot 3 to 4 differences an agent trips on

## Constructor injection

```java
@Service
class OrderService {
    private final OrderRepository orders;
    private final Clock clock;

    OrderService(OrderRepository orders, Clock clock) { // one constructor: no @Autowired needed
        this.orders = orders;
        this.clock = clock;
    }
}
```

Only a class with several constructors needs `@Autowired` on the one Spring should use. In Kotlin the primary constructor does the same (`class OrderService(private val orders: OrderRepository)`).

## Configuration properties record

```java
@ConfigurationProperties("app.payments")
@Validated
public record PaymentsProperties(
        @NotNull URI baseUrl,
        @DefaultValue("5s") Duration timeout,
        @DefaultValue("3") @Min(1) int retries) {}
```

Enable it once with `@ConfigurationPropertiesScan` on the application class (or `@EnableConfigurationProperties(PaymentsProperties.class)`). Constructor binding works only for classes enabled this way, not for `@Component` beans. The Boot Gradle plugin and `spring-boot-starter-parent` compile with `-parameters`, which constructor binding needs; a Maven build without the parent has to add it. Add `spring-boot-configuration-processor` as an annotation processor to get IDE completion for the keys.

## Feature package layout

```
com/example/shop/ShopApplication.java   @SpringBootApplication at the root
com/example/shop/order/                 Order, OrderController, OrderService, OrderRepository
com/example/shop/customer/              Customer, CustomerController, ...
```

Keep classes package-private where only the feature uses them; the compiler then enforces part of the boundary for free.

## Request and response records with validation

```java
public record CreateOrderRequest(@NotBlank String customerId, @NotEmpty List<@Valid Line> lines) {
    public record Line(@NotBlank String sku, @Positive int quantity) {}
}

@PostMapping("/orders")
ResponseEntity<OrderResponse> create(@Valid @RequestBody CreateOrderRequest request) { ... }
```

Validation needs `spring-boot-starter-validation`. A failed `@Valid` raises `MethodArgumentNotValidException`, which the problem-details handler turns into a 400.

## Problem details

```yaml
spring:
  mvc:
    problemdetails:
      enabled: true   # Spring MVC's own exceptions answer application/problem+json
```

```java
class OrderNotFoundException extends ErrorResponseException {
    OrderNotFoundException(String id) {
        super(HttpStatus.NOT_FOUND, ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "No order " + id), null);
    }
}
```

Or keep domain exceptions plain and map them in one `@RestControllerAdvice` whose `@ExceptionHandler` methods return `ProblemDetail`. To override Boot's handler for a Spring exception, order your advice before it. Titles and details can come from `messages.properties` with the `problemDetail.title.<exception class>` keys.

## Observation

```java
Observation.createNotStarted("payment.authorize", registry)
    .lowCardinalityKeyValue("provider", provider)   // metrics and traces
    .highCardinalityKeyValue("orderId", orderId)     // traces only
    .observe(() -> client.authorize(order));
```

`@Observed` needs `management.observations.annotations.enabled=true` and AspectJ (`spring-boot-starter-aspectj`); do not annotate code Spring already instruments (controllers, repositories), or each call is recorded twice. `management.observations.conventions=open-telemetry` switches to OpenTelemetry naming (4.2; not confirmed on 2026-12-23, so check the Boot observability page before relying on the property name).

## Virtual threads

```yaml
spring:
  threads:
    virtual:
      enabled: true
  main:
    keep-alive: true   # virtual threads are daemon threads
```

Pool sizes (`server.tomcat.threads.max`, task executor pools) stop applying. Before Java 24, `synchronized` blocks around blocking I/O pin the carrier thread; detect pinning with JDK Flight Recorder. A connection pool still caps database concurrency, so throughput gains show only where the app waits on I/O.

## Profiles

`application.yml` holds defaults; `application-<profile>.yml` overrides them, and when several profiles are active the last one wins. A section inside one file can be limited with `spring.config.activate.on-profile: prod | staging`. Tests set profiles with `@ActiveProfiles`, which also changes the test context cache key.

## Boot 3 to 4 differences an agent trips on

- Starters are split per technology: `spring-boot-starter-web` became `spring-boot-starter-webmvc`, `-aop` became `-aspectj`; each has a `-test` companion that brings `spring-boot-starter-test`.
- `@MockBean` and `@SpyBean` are gone; use `@MockitoBean` and `@MockitoSpyBean` on test class fields (not in `@Configuration` classes).
- `@SpringBootTest` no longer sets up MockMvc; add `@AutoConfigureMockMvc`.
- Test slice annotations moved to per-technology packages (for example `org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest`); let the IDE or the compiler resolve imports rather than copying 3.x imports.
- Jackson 3 uses `tools.jackson` packages; define `JsonMapper` beans.
- `spring-boot-starter-classic` restores the 3.x classpath as a temporary bridge during migration.

Sources: the Boot reference pages and 4.0 migration guide linked from SKILL.md, checked 2026-12-12; Boot 4.2.0 facts (Java 17 to 27, Framework 7.1, `RestTemplate` deprecated) re-checked 2026-12-23.
