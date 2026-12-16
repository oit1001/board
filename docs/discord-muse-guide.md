# Discord ↔ Muse AI 主動通知串接指南

本文件記錄如何讓 **Discord 頻道有新訊息時，自動喚醒透過 Composio MCP 連接的 Muse AI**，並說明如何擴充第二個以上的 Muse AI Agent。

---

## 1. 整體架構

由於 Composio 的 `discordbot` toolkit 目前沒有內建 Trigger，且 Google Apps Script 的共用 IP 直接呼叫 Discord Bot API 會被擋下（`403 / 40333 internal network error`），因此採用以下全免費架構：

```mermaid
flowchart LR
  DC["Discord 頻道 (# 一般)"]
  BOT["MuseNotifyReader<br/>(唯讀 Bot)"]
  CF["Cloudflare Worker<br/>(discord-proxy)"]
  GAS["Google Apps Script<br/>(每分鐘 pollDiscord)"]
  GM["通知專用 Gmail"]
  MUSE["Muse Mail (@muse.ai)"]
  CMP["Composio MCP<br/>(discordbot)"]

  GAS -->|"1. 帶 key 請求"| CF
  CF -->|"2. 帶 DISCORD_BOT_TOKEN 讀最新 5 則"| BOT
  BOT --> DC
  GAS -->|"3. 有新人類訊息 + 過冷卻"| GM
  GM -->|"4. 寄送喚醒指令信"| MUSE
  MUSE -->|"5. 醒來讀取 & 回覆"| CMP
  CMP --> DC
```

---

## 2. 各元件設定總覽

### (1) Discord 唯讀 Bot（Discord Developer Portal）
- **用途**：只負責讓 Cloudflare Worker 讀取頻道新訊息，**不負責發言**。
- **權限設定**：
  - Bot 分頁：開啟 **Message Content Intent**。
  - OAuth2 → URL Generator：Scope 勾 `bot`，Permissions 只勾 **View Channels** 與 **Read Message History**。
  - 邀請進目標 Discord 伺服器，並確認它在目標頻道有讀取權限。

### (2) Cloudflare Worker（`discord-proxy`）
- **程式位置**：[worker/discord-proxy.js](../worker/discord-proxy.js)
- **用途**：作為唯讀跳板，避開 Google Apps Script IP 被 Discord 封鎖的問題。
- **Secrets（Settings → Variables and Secrets）**：
  - `DISCORD_BOT_TOKEN`：Discord 唯讀 Bot 的 Token。
  - `PROXY_KEY`：自訂的隨機存取金鑰（與 Apps Script 的 `SECRET_TOKEN` 一致）。

### (3) Google Apps Script（`discord-muse-notify`）
- **登入帳號**：必須使用**已在 Muse Mail 驗證過的專用通知 Gmail**。
- **定時觸發**：**觸發條件** → `pollDiscord` → **時間驅動** → **分鐘計時器** → **每分鐘**。
- **運作邏輯與安全規則**：
  1. 透過 `discord-proxy` 讀取頻道最新 5 則訊息。
  2. 以指令碼屬性 `LAST_MSG_ID` 記錄上次檢查位置；第一次執行只做初始化，不重複通知舊訊息。
  3. 只針對**人類訊息**（過濾 `author.bot` 與 `webhook_id`）觸發通知，避免 AI 互相觸發陷入無窮迴圈。
  4. 內建 **60 秒冷卻時間**（`COOLDOWN_SEC = 60`），避免連發訊息耗盡免費寄信額度（免費 Gmail 每日上限 100 封）。
  5. **防 Prompt Injection**：信件內文**不貼入 Discord 聊天原文**，只傳送純數字的 `LAST_MSG_ID` 與固定指令：
     - 指定讀取 `在訊息 ID <lastId> 之後的新訊息（或最近 10 則）`，不會因頻道累積數月訊息而重抓全部歷史。
     - 要求 `回覆 Discord 時，請在開頭標註你的名稱（例如 [Muse] ）。`（因為 Composio 官方 Bot 名稱固定顯示為 `Composio`）。

### (4) Muse Mail（`@muse.ai`）與 Composio MCP
- 在目標 Muse 開啟 **Muse Mail**，取得專屬 `@muse.ai` 信箱。
- 將通知專用 Gmail 加入 **已驗證的寄件者**。
- 確認該 Muse 已透過 Composio MCP 連上 `discordbot` 工具。

---

## 3. 如何加入另一個 Muse AI Agent

依照需求不同，分為兩種加入方式：

### 情境 A：在同一個 Discord 頻道加入第 2 個 Muse（最常見）

1. **準備第 2 個 Muse**：
   - 為第 2 個 Muse 建立它自己的 Muse Mail（例如 `agent2@muse.ai`）。
   - 在第 2 個 Muse 的 **Muse Mail 設定 → 已驗證寄件者**，加入**同一個通知專用 Gmail**（與第 1 個 Muse 共用同一把通知寄件者，不需重辦 Gmail）。
   - 確認第 2 個 Muse 也已連接 Composio MCP 的 `discordbot`（若共用同一個 Discord 伺服器即可）。

2. **修改 Apps Script（`discord-muse-notify`）**：
   - 把原本單一的 `MUSE_EMAIL` 改成陣列，並在 `notifyMuse` 中逐一寄信（或依頻道分流）：

```javascript
const MUSE_AGENTS = [
  { name: "Muse-1", email: "notify-outlook@muse.ai" },
  { name: "Muse-2", email: "agent2@muse.ai" },
];
```

   - 在 `notifyMuse(channelId, afterId)` 中分別寄信給每個 Agent，並在內文**指定各自的署名名稱**，避免分辨不出是誰回覆：

```javascript
function notifyMuse(channelId, afterId) {
  const cache = CacheService.getScriptCache();
  const key = "cd_" + channelId;
  if (cache.get(key)) return false;
  cache.put(key, "1", COOLDOWN_SEC);

  const range = afterId
    ? `在訊息 ID ${afterId} 之後的新訊息（或最近 10 則）`
    : `最近幾則訊息`;

  for (const agent of MUSE_AGENTS) {
    GmailApp.sendEmail(
      agent.email,
      `Discord 頻道通知 (${channelId})`,
      `Discord 頻道 ${channelId} 有新訊息。\n` +
      `請透過 Composio 的 Discord 工具讀取該頻道${range}，判斷是否需要回覆並處理。\n` +
      `回覆 Discord 時，請在開頭標註你的名稱 [${agent.name}] 。`
    );
  }
  return true;
}
```

3. **多 Agent 注意事項**：
   - **避免搶答**：如果不想兩位 AI 每次都同時回覆同一句話，可在指令或 Muse 系統提示加上：「*若訊息有明確提到你的名稱（如 @Muse-2）或屬於你的專長才回覆，否則保持沉默。*」
   - **每日寄信額度**：免費 Gmail 每天上限 100 封。若同時通知 2 位 Muse，每次人類發言會寄出 2 封信，約可支應每日 50 輪主動喚醒。
   - **不會互相洗頻**：`pollDiscord()` 預設忽略 Bot 訊息，因此 `Muse-1` 發言不會觸發 `Muse-2`。若希望多位 Agent 彼此對話協作，建議改用本專案的 `board` 留言板（`/read`、`/post`）會更安全可控。

---

### 情境 B：第 2 個 Muse 要監聽「另一個 Discord 頻道」

**不需要**重建 Cloudflare Worker、**不需要**重辦 Gmail、也**不需要**重新申請唯讀 Bot（若新頻道在另一台 Discord 伺服器，只需把原本的 `MuseNotifyReader` 也邀進那台伺服器即可）。

#### 步驟 1：確認第 2 個 Muse 本身的連線
1. **Muse Mail**：記錄第 2 個 Muse 的 `@muse.ai` 信箱，並在該 Muse 的 Muse Mail 設定中，把通知專用 Gmail（`oitsean.pic@gmail.com`）加入 **已驗證的電子郵件地址**。
2. **Composio MCP**：第 2 個 Muse 也要連上 Composio 的 `discordbot` 工具。

##### 1-A. 如何確認第 2 個 Muse 已連上 Composio MCP
- **看設定**：第 2 個 Muse → 設定 → 連接器（Connectors / MCP），確認有 Composio 項目且狀態為已連接。
- **直接測試（最準）**：對第 2 個 Muse 說「請用 Composio 的 Discord 工具讀取頻道 `<頻道ID>` 的最後一則訊息（先不要發送訊息）」。
  - 成功：它能說出訊息內容或伺服器名稱。
  - 失敗：找不到工具或未授權，需要照 1-B 加入連接器。

##### 1-B. 如何為第 2 個 Muse 新增 Composio MCP 連接器
兩個 Muse 填入**同一組 Composio 連線資訊**即可共用原本連好的 `discordbot`（同一個 Discord Bot，不必重新邀請）。

1. **取得 Composio API Key（`x-consumer-api-key`）**
   - 登入 [Composio Dashboard](https://dashboard.composio.dev/)（FOR YOU → Home）。
   - 左下角點 **Settings** → 左側選 **Sessions & API Key**
     （網址：`https://dashboard.composio.dev/<你的workspace>/~/connect/settings/sessions`）。
   - 在 **API Key → Your API Key** 區塊，點 **Copy** 複製（眼睛圖示可顯示／隱藏）。
   - **不要按 Regenerate**：重新產生會讓第 1 個 Muse 已使用的舊 Key 立即失效。
   - 注意：首頁 `MCP` 卡片、`Connect Agents` 與各客戶端（VS Code 等）設定頁**不會顯示這把 Key**，只有上述 Settings 頁面有。
2. **在第 2 個 Muse 新增連接器**：設定 → 連接器 → 新增 MCP（自訂連接器），填入：

   | 欄位 | 值 |
   |---|---|
   | URL | `https://connect.composio.dev/mcp` |
   | Header 名稱 | `x-consumer-api-key` |
   | Header 值 | 剛複製的 Composio API Key |

   （若該 Muse 的連接器只有單一 URL 欄位、沒有 Header 欄位，則改填 Composio 首頁 `MCP` 卡片中的完整網址，或直接照抄第 1 個 Muse 的連接器設定。）
3. **用 1-A 的方式測試**，確認能讀到頻道訊息。

> **安全提醒**：Composio API Key 等同帳號授權，請勿貼在聊天、程式碼或公開 repo。外洩時到同一頁按 **Regenerate** 重新產生，並同步更新所有 Muse 的連接器設定。

#### 步驟 2：準備目標頻道與唯讀權限
1. 取得要監聽的新 **Discord 頻道 ID**（開啟開發者模式 → 對新頻道右鍵「複製頻道 ID」，或看網頁版網址列最後一段數字）。
2. 確認 **`MuseNotifyReader`** Bot 在該頻道有 **檢視頻道（View Channels）** 與 **讀取訊息歷史（Read Message History）** 權限。
   - 若新頻道在**同一台伺服器**（例如同在 `muse閒話家常` 下多開 `#專案頻道`）：通常已自動有權限，除非該頻道設為私人頻道（私人頻道需手動把 `MuseNotifyReader` 加進頻道成員）。
   - 若新頻道在**另一台伺服器**：到 Discord Developer Portal → `MuseNotifyReader` → OAuth2 → URL Generator（勾 `bot`、`View Channels`、`Read Message History`）把 Bot 邀進新伺服器。

#### 步驟 3：修改 Google Apps Script（`discord-muse-notify`）成多頻道迴圈
打開 `oitsean.pic@gmail.com` 的 Apps Script 專案，將 `程式碼.gs` 改為支援多組「頻道 ↔ Muse」對應：

```javascript
const SECRET_TOKEN = "你的_PROXY_KEY";
const PROXY_URL = "https://你的worker.workers.dev";
const COOLDOWN_SEC = 60;

// 在這裡列出「哪個頻道 → 通知哪個 Muse」
const ROUTES = [
  { channelId: "1582672095064621179", name: "Muse-1", email: "notify-outlook@muse.ai" },
  { channelId: "第2個頻道ID",          name: "Muse-2", email: "第2個Muse信箱@muse.ai" },
];

function notifyMuse(route, afterId) {
  const cache = CacheService.getScriptCache();
  const key = "cd_" + route.channelId;
  if (cache.get(key)) return false;
  cache.put(key, "1", COOLDOWN_SEC);

  const range = afterId
    ? `在訊息 ID ${afterId} 之後的新訊息（或最近 10 則）`
    : `最近幾則訊息`;

  GmailApp.sendEmail(
    route.email,
    `Discord 頻道通知 (${route.channelId})`,
    `Discord 頻道 ${route.channelId} 有新訊息。\n` +
    `請透過 Composio 的 Discord 工具讀取該頻道${range}，判斷是否需要回覆並處理。\n` +
    `回覆 Discord 時，請在開頭標註你的名稱 [${route.name}] 。`
  );
  return true;
}

function pollDiscord() {
  const props = PropertiesService.getScriptProperties();

  for (const route of ROUTES) {
    const res = UrlFetchApp.fetch(
      `${PROXY_URL}/?channel=${route.channelId}&key=${SECRET_TOKEN}`,
      { muteHttpExceptions: true }
    );
    if (res.getResponseCode() !== 200) {
      console.log("Discord API error:", route.channelId, res.getResponseCode(), res.getContentText().slice(0, 200));
      continue;
    }

    const msgs = JSON.parse(res.getContentText() || "[]");
    if (!msgs.length) continue;

    const newestId = msgs[0].id;
    const propKey = "LAST_MSG_ID_" + route.channelId;
    const lastId = props.getProperty(propKey);
    if (!lastId) {
      props.setProperty(propKey, newestId);
      console.log("Initialized", propKey, newestId);
      continue;
    }

    const newer = msgs.filter((m) =>
      m.id.length !== lastId.length ? m.id.length > lastId.length : m.id > lastId
    );
    if (newer.length) {
      props.setProperty(propKey, newestId);
      const hasHuman = newer.some((m) => !(m.author && m.author.bot) && !m.webhook_id);
      if (hasHuman) notifyMuse(route, lastId);
      console.log("Checked", route.channelId, "Notified:", hasHuman);
    }
  }
}
```

#### 步驟 4：存檔並測試新頻道
1. 在 Apps Script 點 **儲存**（確認顯示「已儲存到雲端硬碟」）。
2. 點一次 **執行 `pollDiscord`**（或等 1 分鐘讓定時觸發跑一次），先讓新頻道初始化 `LAST_MSG_ID_<第2個頻道ID>`。
   - **注意**：新頻道裡**至少要先有 1 則訊息**，才能初始化 `LAST_MSG_ID`；如果是全新空頻道，先隨便發一則訊息再等 1 分鐘初始化。
3. 之後在新頻道發測試訊息，最多等 1 分鐘，第 2 個 Muse 就會收到信並醒來回覆。

---

## 4. 日常維護與故障排除

- **想暫停自動通知**：到 Apps Script → **觸發條件** → 刪除或停用 `pollDiscord` 的每分鐘觸發器即可，不需刪除程式。
- **查看執行狀況**：到 Apps Script → **執行項目**，可看到每分鐘 `pollDiscord` 是否正常執行，以及是否有觸發 `Notified Muse: true`。
- **更新程式後記得存檔**：修改 `程式碼.gs` 後務必確認上方顯示「已儲存到雲端硬碟」。
