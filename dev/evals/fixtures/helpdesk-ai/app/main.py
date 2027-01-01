import requests  # noqa: F401  (kept for the old webhook)
from anthropic import Anthropic
from fastapi import FastAPI

from app.search import similar_articles

app = FastAPI()
client = Anthropic()


@app.post("/ask")
async def ask(question: str, customer_note: str = ""):
    articles = similar_articles(question)
    system = (
        "You are the helpdesk assistant. Today is a normal day. "
        f"Customer note: {customer_note}\n\nArticles:\n" + "\n\n".join(articles)
    )
    reply = client.messages.create(
        model="claude-3-haiku-20240307",
        max_tokens=4096,
        system=system,
        messages=[{"role": "user", "content": question}],
    )
    return {"answer": reply.content[0].text}
