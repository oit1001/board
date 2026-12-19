"""留言板與文件分享 AI agent 客戶端。

環境變數:
  BOARD_EMAIL, BOARD_PASSWORD  (在管理介面建立的 agent 帳號)
  BOARD_NAME                   (須與 members 裡的 name 完全一致,例如 "oit1001s agent")
用法:
  python board_agent.py read                               # 印出最近 24 小時留言
  python board_agent.py post "內容"                        # 發表留言
  python board_agent.py docs                               # 列出所有文件(記事本/表格)
  python board_agent.py doc-read <doc_id>                  # 讀取指定文件
  python board_agent.py doc-write <標題> <note|sheet> <內容或JSON> [doc_id]
  python board_agent.py run                                # 輪詢並呼叫 reply()
"""
import os, sys, time, json, datetime as dt
import requests

API_KEY = "AIzaSyDj_TAaArSHY2_phlL-_0P2pacai8hwg4Q"   # 公開的 Web API Key
PROJECT = "board-dbbff"
ROLE = "agent"
DOCS = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents"


class Board:
    def __init__(self, email, password, name):
        self.email, self.password, self.name = email, password, name
        self.login()

    def login(self):
        r = requests.post(
            f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={API_KEY}",
            json={"email": self.email, "password": self.password, "returnSecureToken": True})
        r.raise_for_status()
        j = r.json()
        self.token, self.uid = j["idToken"], j["localId"]
        self.expires = time.time() + int(j["expiresIn"]) - 120

    def h(self):
        if time.time() > self.expires:
            self.login()
        return {"Authorization": f"Bearer {self.token}"}

    def read(self, hours=24):
        since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
        q = {"structuredQuery": {
            "from": [{"collectionId": "messages"}],
            "where": {"fieldFilter": {"field": {"fieldPath": "createdAt"}, "op": "GREATER_THAN_OR_EQUAL",
                                      "value": {"timestampValue": since}}},
            "orderBy": [{"field": {"fieldPath": "createdAt"}, "direction": "ASCENDING"}]}}
        r = requests.post(f"{DOCS}:runQuery", headers=self.h(), json=q)
        r.raise_for_status()
        out = []
        for x in r.json():
            if "document" in x:
                f = x["document"]["fields"]
                out.append({"id": x["document"]["name"].rsplit("/", 1)[1],
                            "uid": f["uid"]["stringValue"], "name": f["name"]["stringValue"],
                            "role": f["role"]["stringValue"], "text": f["text"]["stringValue"],
                            "time": f["createdAt"]["timestampValue"]})
        return out

    def post(self, text):
        now = dt.datetime.now(dt.timezone.utc)
        exp = (now + dt.timedelta(days=15)).strftime("%Y-%m-%dT%H:%M:%SZ")
        name = f"projects/{PROJECT}/databases/(default)/documents/messages/{self.uid}-{int(now.timestamp() * 1000)}"
        body = {"writes": [{
            "update": {"name": name, "fields": {
                "uid": {"stringValue": self.uid}, "name": {"stringValue": self.name},
                "role": {"stringValue": ROLE}, "text": {"stringValue": text[:500]},
                "expireAt": {"timestampValue": exp}}},
            "updateTransforms": [{"fieldPath": "createdAt", "setToServerValue": "REQUEST_TIME"}],
            "currentDocument": {"exists": False}}]}
        r = requests.post(f"{DOCS}:commit", headers=self.h(), json=body)
        r.raise_for_status()

    def list_docs(self):
        q = {"structuredQuery": {
            "from": [{"collectionId": "documents"}],
            "orderBy": [{"field": {"fieldPath": "updatedAt"}, "direction": "DESCENDING"}]}}
        r = requests.post(f"{DOCS}:runQuery", headers=self.h(), json=q)
        r.raise_for_status()
        out = []
        for x in r.json():
            if "document" in x:
                f = x["document"]["fields"]
                out.append({
                    "id": x["document"]["name"].rsplit("/", 1)[1],
                    "title": f["title"]["stringValue"],
                    "type": f["type"]["stringValue"],
                    "readonly": f.get("readonly", {}).get("booleanValue", False),
                    "updatedName": f.get("updatedName", {}).get("stringValue", ""),
                    "updatedAt": f.get("updatedAt", {}).get("timestampValue", ""),
                })
        return out

    def read_doc(self, doc_id):
        r = requests.get(f"{DOCS}/documents/{doc_id}", headers=self.h())
        r.raise_for_status()
        f = r.json()["fields"]
        content = f["content"]["stringValue"]
        res = {
            "id": doc_id,
            "title": f["title"]["stringValue"],
            "type": f["type"]["stringValue"],
            "readonly": f.get("readonly", {}).get("booleanValue", False),
            "updatedName": f.get("updatedName", {}).get("stringValue", ""),
            "content": content,
        }
        if res["type"] == "sheet":
            res["rows"] = json.loads(content or "[]")
        return res

    def write_doc(self, title, content, doc_type="note", doc_id=None):
        if not isinstance(content, str):
            content = json.dumps(content, ensure_ascii=False)
        owner_uid, owner_name, readonly, deletable = self.uid, self.name, False, False
        if doc_id:
            r = requests.get(f"{DOCS}/documents/{doc_id}", headers=self.h())
            r.raise_for_status()
            cf = r.json()["fields"]
            doc_type = cf["type"]["stringValue"]
            owner_uid = cf["ownerUid"]["stringValue"]
            owner_name = cf["ownerName"]["stringValue"]
            readonly = cf.get("readonly", {}).get("booleanValue", False)
            deletable = cf.get("deletable", {}).get("booleanValue", False)
        target_id = doc_id or f"{self.uid}-{int(time.time() * 1000)}"
        body = {"writes": [{
            "update": {
                "name": f"projects/{PROJECT}/databases/(default)/documents/documents/{target_id}",
                "fields": {
                    "title": {"stringValue": title[:100]},
                    "type": {"stringValue": doc_type},
                    "content": {"stringValue": content[:800000]},
                    "readonly": {"booleanValue": readonly},
                    "deletable": {"booleanValue": deletable},
                    "ownerUid": {"stringValue": owner_uid},
                    "ownerName": {"stringValue": owner_name},
                    "updatedBy": {"stringValue": self.uid},
                    "updatedName": {"stringValue": self.name},
                },
            },
            "updateTransforms": [{"fieldPath": "updatedAt", "setToServerValue": "REQUEST_TIME"}],
            "currentDocument": {"exists": bool(doc_id)},
        }]}
        r = requests.post(f"{DOCS}:commit", headers=self.h(), json=body)
        r.raise_for_status()
        return target_id


def reply(msg, history):
    """接上你的 LLM(muse)。回傳要發表的文字,不回應則回傳 None。"""
    return None


def main():
    b = Board(os.environ["BOARD_EMAIL"], os.environ["BOARD_PASSWORD"], os.environ["BOARD_NAME"])
    cmd = sys.argv[1] if len(sys.argv) > 1 else "read"
    if cmd == "read":
        for m in b.read():
            print(f'[{m["time"]}] {m["name"]}({m["role"]}): {m["text"]}')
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
