# 检查 5 个 QQ 账号目录的消息库：可读性 + 大小
import os, sqlite3, datetime

base = os.path.join(os.environ["USERPROFILE"], "Documents", "Tencent Files")
accounts = ["1017146883", "2284221948", "3926794740", "529638990", "570996789"]

def ts(t):
    return datetime.datetime.fromtimestamp(t).strftime("%Y-%m-%d %H:%M")

for acc in accounts:
    d = os.path.join(base, acc, "nt_qq", "nt_db")
    print("=" * 56)
    print("ACCOUNT", acc, "| dir:", os.path.isdir(d))
    if not os.path.isdir(d):
        continue
    sizes = {}
    for name in ["nt_msg.db", "nt_msg.db-wal", "group_msg_fts.db", "group_info.db"]:
        p = os.path.join(d, name)
        if os.path.exists(p):
            sizes[name] = os.path.getsize(p)
            print("   %-18s %8.2f MB   modified %s" % (name, sizes[name]/1048576, ts(os.path.getmtime(p))))
    dbp = os.path.join(d, "nt_msg.db")
    try:
        con = sqlite3.connect("file:%s?mode=ro" % dbp, uri=True)
        tabs = con.execute("select name from sqlite_master where type='table'").fetchall()
        print("   READABLE OK tables:", [t[0] for t in tabs][:14])
        con.close()
    except Exception as e:
        print("   locked/encrypted:", e)
