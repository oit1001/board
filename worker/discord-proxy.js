// Cloudflare Worker: Discord 唯讀代理（給 Google Apps Script 呼叫，繞過 GAS IP 封鎖）
// Secrets:
//   DISCORD_BOT_TOKEN = 你的 Discord Bot Token
//   PROXY_KEY         = 自訂存取金鑰
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.searchParams.get("key") !== env.PROXY_KEY) {
      return new Response("unauthorized", { status: 401 });
    }
    const ch = url.searchParams.get("channel");
    if (!ch || !/^\d+$/.test(ch)) {
      return new Response("invalid channel", { status: 400 });
    }
    const r = await fetch(`https://discord.com/api/v10/channels/${ch}/messages?limit=5`, {
      headers: {
        Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        "User-Agent": "DiscordBot (https://github.com/oit1001/board, 1.0)",
      },
    });
    return new Response(await r.text(), {
      status: r.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  },
};
