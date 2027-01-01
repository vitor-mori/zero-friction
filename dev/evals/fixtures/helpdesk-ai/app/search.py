import psycopg


def similar_articles(question: str) -> list[str]:
    with psycopg.connect("postgresql://localhost/helpdesk") as conn:
        rows = conn.execute(
            "select body from articles order by embedding <-> (select embedding from queries where text = %s) limit 5",
            (question,),
        ).fetchall()
    return [r[0] for r in rows]
