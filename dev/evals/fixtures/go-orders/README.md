# Orders service

gRPC service that stores orders in PostgreSQL. Other services call it through the `orders.v1.OrderService` API in `proto/`.

`docker compose up db` starts PostgreSQL; `make test` runs the tests.
