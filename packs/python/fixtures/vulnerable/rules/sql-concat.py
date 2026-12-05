import sqlite3


def find_user(cursor, user_id, name, request):
    cursor.execute(f"SELECT * FROM users WHERE id = {user_id}")  # ✗
    cursor.execute("SELECT * FROM users WHERE name = '" + name + "'")  # ✗
    cursor.execute("DELETE FROM sessions WHERE token = '%s'" % request.args["token"])  # ✗
    cursor.execute("UPDATE users SET name = '{}' WHERE id = {}".format(name, user_id))  # ✗
    cursor.executemany(f"INSERT INTO logs (user_id) VALUES ({user_id})", [])  # ✗
    conn = sqlite3.connect("app.db")
    conn.execute(  # ✗
        "SELECT * FROM orders "
        f"WHERE user_id = {user_id}"
    )
    return cursor.fetchall()
