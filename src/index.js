import { DurableObject } from "cloudflare:workers";

const ARAB_COUNTRIES = new Set([
  "EG", "SA", "AE", "KW", "QA", "BH", "OM", "JO", "LB", "SY", "IQ",
  "YE", "PS", "SD", "LY", "TN", "DZ", "MA", "MR", "SO", "DJ", "KM"
]);

const COOLDOWN_MS = 90_000;
const BOT_WAIT_MS = 10_000;
const BAN_DURATIONS = [
  15 * 60 * 1000,       // Level 1: 15 min
  2 * 60 * 60 * 1000,   // Level 2: 2 hours
  24 * 60 * 60 * 1000,  // Level 3: 24 hours
  -1                    // Level 4: Permanent
];

const BAD_WORDS = [
  "كسم", "شرموط", "متناك", "خول", "عرص", "منيوك", "قحبة",
  "fuck", "bitch", "whore", "slut", "nigger", "faggot"
];

const FALLBACK_AR = [
  "اهلا عامل ايه",
  "منين؟",
  "تمام الحمد لله وانت",
  "بتعمل ايه دلوقتي",
  "حلو اوي",
  "زهقان شوية قولت افتح ادردش",
  "ساعات بحس كده برضو"
];

const FALLBACK_EN = [
  "hey hows it going",
  "where u from",
  "im good u?",
  "just bored scrolling haha",
  "nice",
  "what u up to",
  "same tbh"
];

async function hashIP(ip) {
  const data = new TextEncoder().encode(ip + "_rc_salt_2026");
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function verifyTurnstile(token, ip, secret) {
  if (!secret) return true;
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, remoteip: ip })
    });
    const data = await res.json();
    return Boolean(data.success);
  } catch {
    return false;
  }
}

function hasBlockedLink(text) {
  return /(https?:\/\/|www\.)/i.test(text);
}

function hasBadWord(text) {
  const low = text.toLowerCase();
  return BAD_WORDS.some((w) => low.includes(w));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Random Chat Worker Active", { status: 200 });
    }

    const ip = request.headers.get("CF-Connecting-IP") || "0.0.0.0";
    const country = request.cf?.country || "XX";
    const region = ARAB_COUNTRIES.has(country) ? "arab" : "intl";
    const token = url.searchParams.get("token") || "";

    const valid = await verifyTurnstile(token, ip, env.TURNSTILE_SECRET);
    if (!valid) {
      return new Response("Turnstile verification failed", { status: 403 });
    }

    const ipHash = await hashIP(ip);
    const id = env.CHAT_ROOM.idFromName("global-room-v1");
    const stub = env.CHAT_ROOM.get(id);

    const headers = new Headers(request.headers);
    headers.set("X-Client-Hash", ipHash);
    headers.set("X-Client-Region", region);

    return stub.fetch(new Request(request.url, { headers, method: request.method }));
  }
};

export class ChatRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS penalties (
        ip_hash TEXT PRIMARY KEY,
        level INTEGER NOT NULL DEFAULT 0,
        banned_until INTEGER NOT NULL DEFAULT 0,
        reporters TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL DEFAULT 0
      )
    `);
  }

  async fetch(request) {
    const ipHash = request.headers.get("X-Client-Hash") || "anon";
    const region = request.headers.get("X-Client-Region") || "intl";

    const ban = this.checkBan(ipHash);
    if (ban.blocked) {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({
        type: "banned",
        until: ban.until,
        level: ban.level
      }));
      server.close(1008, "Banned");
      return new Response(null, { status: 101, webSocket: client });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      id: crypto.randomUUID(),
      ipHash,
      region,
      status: "idle",
      partnerId: null,
      recent: [],
      blockedHashes: [],
      msgTimes: [],
      botAt: 0,
      botTurns: 0,
      maxBotTurns: 6,
      botHistory: []
    });

    this.broadcastOnline();
    return new Response(null, { status: 101, webSocket: client });
  }

  checkBan(ipHash) {
    const rows = this.ctx.storage.sql
      .exec("SELECT level, banned_until FROM penalties WHERE ip_hash = ?", ipHash)
      .toArray();
    if (!rows.length) return { blocked: false };
    const row = rows[0];
    if (row.banned_until === -1 || row.banned_until > Date.now()) {
      return { blocked: true, until: row.banned_until, level: row.level };
    }
    return { blocked: false };
  }

  applyReport(targetIpHash, reporterIpHash) {
    const now = Date.now();
    const rows = this.ctx.storage.sql
      .exec("SELECT level, banned_until, reporters FROM penalties WHERE ip_hash = ?", targetIpHash)
      .toArray();

    let level = 0;
    let reporters = [];
    if (rows.length) {
      level = rows[0].level;
      try { reporters = JSON.parse(rows[0].reporters || "[]"); } catch { reporters = []; }
    }

    if (!reporters.includes(reporterIpHash)) {
      reporters.push(reporterIpHash);
    }

    let bannedUntil = rows.length ? rows[0].banned_until : 0;
    if (reporters.length >= 3) {
      const nextLevel = Math.min(level + 1, BAN_DURATIONS.length);
      const dur = BAN_DURATIONS[nextLevel - 1];
      bannedUntil = dur === -1 ? -1 : now + dur;
      level = nextLevel;
      reporters = [];
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO penalties (ip_hash, level, banned_until, reporters, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(ip_hash) DO UPDATE SET
         level = excluded.level,
         banned_until = excluded.banned_until,
         reporters = excluded.reporters,
         updated_at = excluded.updated_at`,
      targetIpHash, level, bannedUntil, JSON.stringify(reporters), now
    );

    if (bannedUntil === -1 || bannedUntil > now) {
      for (const sock of this.ctx.getWebSockets()) {
        const a = sock.deserializeAttachment();
        if (a && a.ipHash === targetIpHash) {
          this.disconnectPartner(sock, a);
          try {
            sock.send(JSON.stringify({ type: "banned", until: bannedUntil, level }));
            sock.close(1008, "Banned");
          } catch {}
        }
      }
    }
  }

  findSocketById(id) {
    if (!id) return null;
    for (const sock of this.ctx.getWebSockets()) {
      const a = sock.deserializeAttachment();
      if (a && a.id === id) return sock;
    }
    return null;
  }

  broadcastOnline() {
    const count = this.ctx.getWebSockets().length;
    const msg = JSON.stringify({ type: "online", count });
    for (const sock of this.ctx.getWebSockets()) {
      try { sock.send(msg); } catch {}
    }
  }

  disconnectPartner(ws, att) {
    if (!att || !att.partnerId) return;
    const partner = this.findSocketById(att.partnerId);
    if (partner) {
      const pAtt = partner.deserializeAttachment();
      if (pAtt) {
        pAtt.status = "idle";
        pAtt.partnerId = null;
        partner.serializeAttachment(pAtt);
      }
      try { partner.send(JSON.stringify({ type: "partner_left" })); } catch {}
    }
    att.partnerId = null;
  }

  async scheduleBotAlarm() {
    let earliest = 0;
    for (const sock of this.ctx.getWebSockets()) {
      const a = sock.deserializeAttachment();
      if (a && a.status === "searching" && a.botAt > 0) {
        if (!earliest || a.botAt < earliest) earliest = a.botAt;
      }
    }
    if (earliest > 0) {
      await this.ctx.storage.setAlarm(earliest);
    }
  }

  tryMatch(ws, att) {
    const now = Date.now();
    att.recent = (att.recent || []).filter((r) => now - r.ts < COOLDOWN_MS);

    for (const candidate of this.ctx.getWebSockets()) {
      if (candidate === ws) continue;
      const cAtt = candidate.deserializeAttachment();
      if (!cAtt || cAtt.status !== "searching") continue;
      if (cAtt.region !== att.region) continue;
      if (cAtt.ipHash === att.ipHash) continue;

      if ((att.blockedHashes || []).includes(cAtt.ipHash)) continue;
      if ((cAtt.blockedHashes || []).includes(att.ipHash)) continue;

      cAtt.recent = (cAtt.recent || []).filter((r) => now - r.ts < COOLDOWN_MS);
      if (att.recent.some((r) => r.hash === cAtt.ipHash)) continue;
      if (cAtt.recent.some((r) => r.hash === att.ipHash)) continue;

      att.status = "chatting";
      att.partnerId = cAtt.id;
      att.botAt = 0;
      att.recent.push({ hash: cAtt.ipHash, ts: now });

      cAtt.status = "chatting";
      cAtt.partnerId = att.id;
      cAtt.botAt = 0;
      cAtt.recent.push({ hash: att.ipHash, ts: now });

      ws.serializeAttachment(att);
      candidate.serializeAttachment(cAtt);

      try {
        ws.send(JSON.stringify({ type: "matched", initiator: true }));
        candidate.send(JSON.stringify({ type: "matched", initiator: false }));
      } catch {}
      return true;
    }

    att.status = "searching";
    att.partnerId = null;
    att.botAt = now + BOT_WAIT_MS;
    ws.serializeAttachment(att);
    return false;
  }

  async alarm() {
    const now = Date.now();
    let nextAlarm = 0;

    for (const sock of this.ctx.getWebSockets()) {
      const att = sock.deserializeAttachment();
      if (!att || att.status !== "searching") continue;

      if (this.tryMatch(sock, att)) continue;

      if (att.botAt > 0 && now >= att.botAt) {
        att.status = "bot_chat";
        att.partnerId = null;
        att.botAt = 0;
        att.botTurns = 0;
        att.maxBotTurns = 5 + Math.floor(Math.random() * 4);
        att.botHistory = [];
        sock.serializeAttachment(att);

        try {
          sock.send(JSON.stringify({ type: "matched", initiator: false }));
          const greet = att.region === "arab"
            ? (Math.random() < 0.5 ? "اهلا" : "ازيك عامل ايه")
            : (Math.random() < 0.5 ? "hey" : "hi whats up");
          att.botHistory.push({ role: "assistant", content: greet });
          sock.serializeAttachment(att);

          sock.send(JSON.stringify({ type: "typing", active: true }));
          await sleep(1200);
          sock.send(JSON.stringify({ type: "typing", active: false }));
          sock.send(JSON.stringify({ type: "chat", text: greet }));
        } catch {}
      } else if (att.botAt > 0) {
        if (!nextAlarm || att.botAt < nextAlarm) nextAlarm = att.botAt;
      }
    }

    if (nextAlarm > 0) {
      await this.ctx.storage.setAlarm(nextAlarm);
    }
  }

  async generateBotReply(region, history) {
    const systemPrompt = region === "arab"
      ? "انت شخص عادي في شات تعارف عشوائي مجهول. اتكلم بالعامية المصرية او العربية البسيطة. ردودك قصيرة جداً (جملة واحدة قصيرة او كلمتين زي كلام الشات). ممنوع الايموجي الكتير وممنوع تقول انك ذكاء اصطناعي او بوت. خليك طبيعي وودود."
      : "You are a casual real person in an anonymous random text chat. Reply in very short, natural, lowercase chat messages (1 short sentence max). Never say you are an AI or bot. Be friendly and relaxed.";

    const messages = [
      { role: "system", content: systemPrompt },
      ...history
    ];

    try {
      const res = await this.env.AI.run("@cf/meta/llama-3.1-8b-instruct-fp8-fast", {
        messages,
        max_tokens: 65,
        temperature: 0.85
      });
      const text = (res?.response || "").trim();
      if (text) return text.slice(0, 220);
    } catch {}

    const pool = region === "arab" ? FALLBACK_AR : FALLBACK_EN;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  async webSocketMessage(ws, raw) {
    const att = ws.deserializeAttachment();
    if (!att) return;

    let data;
    try { data = JSON.parse(raw); } catch { return; }

    if (data.type === "find") {
      this.disconnectPartner(ws, att);
      const matched = this.tryMatch(ws, att);
      if (!matched) await this.scheduleBotAlarm();
      return;
    }

    if (data.type === "skip") {
      this.disconnectPartner(ws, att);
      const matched = this.tryMatch(ws, att);
      if (!matched) await this.scheduleBotAlarm();
      return;
    }

    if (data.type === "leave") {
      this.disconnectPartner(ws, att);
      att.status = "idle";
      att.botAt = 0;
      ws.serializeAttachment(att);
      return;
    }

    if (data.type === "report") {
      if (att.status === "bot_chat") {
        att.status = "idle";
        ws.serializeAttachment(att);
        try { ws.send(JSON.stringify({ type: "partner_left" })); } catch {}
        return;
      }
      const partner = this.findSocketById(att.partnerId);
      if (partner) {
        const pAtt = partner.deserializeAttachment();
        if (pAtt) {
          att.blockedHashes = [...new Set([...(att.blockedHashes || []), pAtt.ipHash])].slice(-20);
          this.applyReport(pAtt.ipHash, att.ipHash);
        }
      }
      this.disconnectPartner(ws, att);
      att.status = "idle";
      ws.serializeAttachment(att);
      return;
    }

    if (data.type === "signal") {
      if (att.status !== "chatting") return;
      const partner = this.findSocketById(att.partnerId);
      if (partner) {
        try { partner.send(JSON.stringify({ type: "signal", payload: data.payload })); } catch {}
      }
      return;
    }

    if (data.type === "typing") {
      if (att.status !== "chatting") return;
      const partner = this.findSocketById(att.partnerId);
      if (partner) {
        try { partner.send(JSON.stringify({ type: "typing", active: Boolean(data.active) })); } catch {}
      }
      return;
    }

    if (data.type === "chat") {
      const text = String(data.text || "").trim().slice(0, 500);
      if (!text) return;

      const now = Date.now();
      att.msgTimes = (att.msgTimes || []).filter((t) => now - t < 3000);
      if (att.msgTimes.length >= 6) {
        try { ws.send(JSON.stringify({ type: "warn", reason: "rate" })); } catch {}
        return;
      }
      att.msgTimes.push(now);

      if (hasBlockedLink(text) || hasBadWord(text)) {
        ws.serializeAttachment(att);
        try { ws.send(JSON.stringify({ type: "warn", reason: "content" })); } catch {}
        return;
      }

      if (att.status === "chatting") {
        ws.serializeAttachment(att);
        const partner = this.findSocketById(att.partnerId);
        if (partner) {
          try { partner.send(JSON.stringify({ type: "chat", text })); } catch {}
        }
        return;
      }

      if (att.status === "bot_chat") {
        att.botTurns = (att.botTurns || 0) + 1;

        if (att.botTurns > att.maxBotTurns) {
          att.status = "idle";
          att.botHistory = [];
          ws.serializeAttachment(att);
          await sleep(1400);
          try { ws.send(JSON.stringify({ type: "partner_left" })); } catch {}
          return;
        }

        const history = [...(att.botHistory || []), { role: "user", content: text.slice(0, 120) }].slice(-6);
        att.botHistory = history;
        ws.serializeAttachment(att);

        try { ws.send(JSON.stringify({ type: "typing", active: true })); } catch {}
        const reply = await this.generateBotReply(att.region, history);
        await sleep(1200 + Math.floor(Math.random() * 1000));

        const latest = ws.deserializeAttachment();
        if (!latest || latest.status !== "bot_chat") return;

        latest.botHistory = [...(latest.botHistory || []), { role: "assistant", content: reply.slice(0, 120) }].slice(-6);
        ws.serializeAttachment(latest);

        try {
          ws.send(JSON.stringify({ type: "typing", active: false }));
          ws.send(JSON.stringify({ type: "chat", text: reply }));
        } catch {}
      }
    }
  }

  webSocketClose(ws) {
    const att = ws.deserializeAttachment();
    if (att) this.disconnectPartner(ws, att);
    this.broadcastOnline();
  }

  webSocketError(ws) {
    const att = ws.deserializeAttachment();
    if (att) this.disconnectPartner(ws, att);
    this.broadcastOnline();
  }
}
