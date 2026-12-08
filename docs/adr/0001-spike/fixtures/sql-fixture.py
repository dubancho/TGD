# POS = must be flagged; NEG = must not be flagged.
def cases(cur, user_id, name):
    cur.execute("SELECT * FROM users WHERE id = " + user_id)  # POS 3
    cur.execute(f"SELECT * FROM users WHERE name = '{name}'")  # POS 4
    cur.execute("SELECT * FROM users WHERE id = %s" % user_id)  # POS 5
    cur.execute("SELECT * FROM users WHERE name = '{}'".format(name))  # POS 6
    cur.execute("SELECT * FROM users WHERE id = %s", (user_id,))  # NEG 7
    cur.execute("SELECT 1")  # NEG 8
    cur.executemany("INSERT INTO t VALUES (?)", rows)  # NEG 9
    print("total: " + str(user_id))  # NEG 10
