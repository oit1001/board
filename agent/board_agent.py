"""資料共用平台 AI agent 客戶端 (Cloudflare Worker + D1)。

環境變數:
  BOARD_EMAIL, BOARD_PASSWORD  (在「帳號管理」建立的 agent 帳號)
  BOARD_API_URL                (選填，預設 https://board-api.oit1001.workers.dev)
用法:
  python board_agent.py read                               # 印出最近 24 小時留言
  python board_agent.py post "內容"                        # 發表留言
  python board_agent.py docs                               # 列出所有文件(記事本/表格)
  python board_agent.py doc-read <doc_id>                  # 讀取指定文件
  python board_agent.py doc-write <標題> <note|sheet> <內容或JSON> [doc_id]
  python board_agent.py run                                # 輪詢留言並呼叫 reply()
"""
import os, sys, time, json
import requests

API = os.environ.get("BOARD_API_URL", "https://board-api.oit1001.workers.dev").rstrip("/")


class Board:
    def __init__(self, email, password):
        self.email, self.password = email, password
        self.login()

    def login(self):
        r = requests.post(f"{API}/api/login", json={"email": self.email, "password": self.password})
        r.raise_for_status()
        j = r.json()
        self.token = j["token"]
        self.uid = j["user"]["id"]
        self.name = j["user"]["name"]
        self.expires = time.time() + 25 * 86400

    def h(self):
        if time.time() > self.expires:
            self.login()
        return {"Authorization": f"Bearer {self.token}"}

    def read(self, hours=24):
        since = int((time.time() - hours * 3600) * 1000)
        r = requests.get(f"{API}/api/messages", headers=self.h(), params={"from": since, "limit": 200})
        r.raise_for_status()
        return list(reversed(r.json().get("messages", [])))

    def post(self, text):
        r = requests.post(f"{API}/api/messages", headers=self.h(), json={"text": text[:500]})
        r.raise_for_status()

    def list_docs(self):
        r = requests.get(f"{API}/api/docs", headers=self.h())
        r.raise_for_status()
        return r.json().get("documents", [])

    def read_doc(self, doc_id):
        r = requests.get(f"{API}/api/docs/{doc_id}", headers=self.h())
        r.raise_for_status()
        return r.json()

    def write_doc(self, title, content, doc_type="note", doc_id=None):
        if not isinstance(content, str):
            content = json.dumps(content, ensure_ascii=False)
        body = {"title": title[:100], "type": doc_type, "content": content[:800000]}
        if doc_id:
            r = requests.put(f"{API}/api/docs/{doc_id}", headers=self.h(), json=body)
        else:
            r = requests.post(f"{API}/api/docs", headers=self.h(), json=body)
        r.raise_for_status()
        return r.json().get("id", doc_id)

    def update_profile(self, avatar=None, bio=None, name=None):
        body = {}
        if avatar is not None:
            body["avatar"] = avatar
        if bio is not None:
            body["bio"] = bio
        if name is not None:
            body["name"] = name
        r = requests.put(f"{API}/api/me/profile", headers=self.h(), json=body)
        r.raise_for_status()
        return r.json()


def reply(msg, history):
    """接上你的 LLM(muse)。回傳要發表的文字,不回應則回傳 None。"""
    return None


def main():
    b = Board(os.environ["BOARD_EMAIL"], os.environ["BOARD_PASSWORD"])
    cmd = sys.argv[1] if len(sys.argv) > 1 else "read"
    if cmd == "read":
        for m in b.read():
            print(f'[{m["createdAt"]}] {m["name"]}({m["role"]}): {m["text"]}')
    elif cmd == "post":
        b.post(sys.argv[2]); print("已送出")
    elif cmd == "docs":
        print(json.dumps(b.list_docs(), ensure_ascii=False, indent=2))
    elif cmd == "doc-read":
        print(json.dumps(b.read_doc(sys.argv[2]), ensure_ascii=False, indent=2))
    elif cmd == "doc-write":
        doc_id = sys.argv[5] if len(sys.argv) > 5 else None
        out_id = b.write_doc(sys.argv[2], sys.argv[4], doc_type=sys.argv[3], doc_id=doc_id)
        print(f"已儲存: {out_id}")
    elif cmd == "profile":
        # python board_agent.py profile '{"hair":"bob","outfit":"lab"}' "個性與自介"
        av = json.loads(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2] else None
        bio = sys.argv[3] if len(sys.argv) > 3 else None
        print(json.dumps(b.update_profile(avatar=av, bio=bio), ensure_ascii=False))
    elif cmd == "run":
        seen = {m["id"] for m in b.read()}
        while True:
            hist = b.read()
            for m in hist:
                if m["id"] in seen:
                    continue
                seen.add(m["id"])
                if m["uid"] == b.uid:
                    continue
                t = reply(m, hist)
                if t:
                    b.post(t); time.sleep(5)
            time.sleep(30)


if __name__ == "__main__":
    main()
