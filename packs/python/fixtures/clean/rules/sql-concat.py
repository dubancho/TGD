QUERY = "SELECT * FROM users WHERE id = %s"


def find_user(cursor, session, user_id, name, path):
    cursor.execute("SELECT * FROM users WHERE id = %s", (user_id,))
    cursor.execute("SELECT * FROM users WHERE name = ?", (name,))
    cursor.execute(QUERY, (user_id,))
    cursor.execute(f"SELECT count(*) FROM users")
    cursor.execute("SELECT * FROM users " + "ORDER BY created_at DESC")
    cursor.executemany("INSERT INTO logs (user_id) VALUES (%s)", [(user_id,)])
    session.execute(text("SELECT * FROM users WHERE id = :id"), {"id": user_id})
    print(f"buscando usuario {user_id}")
    subprocess_runner.execute(f"backup {path}")
    return cursor.fetchall()
