# Helpdesk assistant

FastAPI service that answers customer questions from the help articles (PostgreSQL with pgvector) using Claude.

- `uv run uvicorn app.main:app --reload`
- `uv run pytest`, `uv run ruff check .`
