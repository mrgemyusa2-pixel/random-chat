import { DurableObject } from "cloudflare:workers";

const BAD_WORDS = ["سبام_تجريبي"];
const COOLDOWN_MS = 90 * 1000;
const PENALTY_LEVELS = [
  15 * 60 * 1000,       // المرحلة 1: 15 دقيقة
  2 * 60 * 60 * 1000,   // المرحلة 2: ساعتين
  24 * 60 * 60 * 1000,  // المرحلة 3: 24 ساعة
  -1                    // المرحلة 4: حظر دائم
];

export class ChatMatchmaker extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ipReports = new Map();
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS penalties (
          client_hash TEXT PRIMARY KEY,
          strikes INTEGER NOT NULL DEFAULT 0,
          ban_until INTEGER NOT NULL DEFAULT 0
        )
      `);
    });
  }

  getPenalty(clientHash) {
    const rows = this.ctx.storage.sql
      .exec("SELECT strikes, ban_until FROM penalties WHERE client_hash = ?", clientHash)
      .toArray();
    return rows.length > 0 ? rows[0] : { strikes: 0, ban_until: 0 };
  }

  setPenalty(clientHash, strikes, banUntil) {
    this.ctx.storage.sql.exec(
      `INSERT INTO penalties (client_hash, strikes, ban_until)
       VALUES (?, ?, ?)
       ON CONFLICT(client_hash) DO UPDATE SET strikes = excluded.strikes, ban_until = excluded.ban_until`,
      clientHash,
      strikes,
      banUntil
    );
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const country = request.cf?.country || request.headers.get("X-User-Country") || "Unknown";
    const clientHash = request.headers.get("X-Client-Hash") || crypto.randomUUID();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);

    const penalty = this.getPenalty(clientHash);
    if (penalty.ban_until === -1 || penalty.ban_until > Date.now()) {
      try {
        server.send(JSON.stringify({ type: "banned", permanent: penalty.ban_until === -1 }));
        server.close(1008, "Banned");
      } catch {}
      return new Response(null, { status: 101, webSocket: client });
    }

    const id = crypto.randomUUID();
    server.serializeAttachment({
      id,
      clientHash,
      country,
      partnerId: null,
      waiting: false,
      interests: [],
      recent: [],
      blockedHashes: [],
      msgWindowStart: 0,
      msgCount: 0,
    });

    this.broadcastOnlineCount();
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcastOnlineCount() {
    const sockets = this.ctx.getWebSockets();
    const payload = JSON.stringify({ type: "online", count: sockets.length });
    for (const s of sockets) {
      try { s.send(payload); } catch {}
    }
  }

  canPair(attA, attB, now) {
    if (!attA || !attB) return false;
    if (attA.clientHash === attB.clientHash) return false;
    if ((attA.blockedHashes || []).includes(attB.clientHash)) return false;
    if ((attB.blockedHashes || []).includes(attA.clientHash)) return false;

    const recentA = (attA.recent || []).some((r) => r.hash === attB.clientHash && r.until > now);
    const recentB = (attB.recent || []).some((r) => r.hash === attA.clientHash && r.until > now);
    return !recentA && !recentB;
  }

  findMatch(ws, interests = [], allowRandom = true) {
    const me = ws.deserializeAttachment();
    if (!me) return;

    this.unpair(ws, true);

    const now = Date.now();
    me.recent = (me.recent || []).filter((r) => r.until > now).slice(-10);

    const cleanInterests = Array.isArray(interests)
      ? interests.map((i) => String(i).trim().toLowerCase()).filter(Boolean).slice(0, 8)
      : [];

    me.interests = cleanInterests;
    const sockets = this.ctx.getWebSockets();

    let partnerWs = null;
    let sharedInterests = [];

    if (cleanInterests.length > 0) {
      for (const s of sockets) {
        if (s === ws) continue;
        const att = s.deserializeAttachment();
        if (att && att.waiting && this.canPair(me, att, now) && Array.isArray(att.interests) && att.interests.length > 0) {
          const common = cleanInterests.filter((tag) => att.interests.includes(tag));
          if (common.length > 0) {
            partnerWs = s;
            sharedInterests = common;
            break;
          }
        }
      }
    }

    if (!partnerWs && (cleanInterests.length === 0 || allowRandom)) {
      for (const s of sockets) {
        if (s === ws) continue;
        const att = s.deserializeAttachment();
        if (att && att.waiting && this.canPair(me, att, now)) {
          partnerWs = s;
          break;
        }
      }
    }

    if (partnerWs) {
      const partner = partnerWs.deserializeAttachment();
      me.waiting = false;
      me.partnerId = partner.id;
      partner.waiting = false;
      partner.partnerId = me.id;

      me.recent.push({ hash: partner.clientHash, until: now + COOLDOWN_MS });
      partner.recent = (partner.recent || []).filter((r) => r.until > now).slice(-10);
      partner.recent.push({ hash: me.clientHash, until: now + COOLDOWN_MS });

      ws.serializeAttachment(me);
      partnerWs.serializeAttachment(partner);

      ws.send(JSON.stringify({ type: "matched", country: partner.country, shared: sharedInterests, role: "caller" }));
      partnerWs.send(JSON.stringify({ type: "matched", country: me.country, shared: sharedInterests, role: "callee" }));
    } else {
      me.waiting = true;
      me.partnerId = null;
      ws.serializeAttachment(me);
      ws.send(JSON.stringify({ type: "waiting", hasInterests: cleanInterests.length > 0 }));
    }
  }

  unpair(ws, autoSearchPartner = true) {
    const me = ws.deserializeAttachment();
    if (!me) return;

    if (me.partnerId) {
      const partnerWs = this.getSocketById(me.partnerId);
      if (partnerWs) {
        const partner = partnerWs.deserializeAttachment();
        if (partner) {
          partner.partnerId = null;
          partner.waiting = false;
          partnerWs.serializeAttachment(partner);
        }
        try {
          partnerWs.send(JSON.stringify({
            type: autoSearchPartner ? "partner_left_auto_search" : "partner_left"
          }));
        } catch {}
      }
    }
    me.partnerId = null;
    me.waiting = false;
    ws.serializeAttachment(me);
  }

  getSocketById(targetId) {
    for (const s of this.ctx.getWebSockets()) {
      const att = s.deserializeAttachment();
      if (att && att.id === targetId) return s;
    }
    return null;
  }

  async webSocketMessage(ws, raw) {
    let data;
    try { data = JSON.parse(raw); } catch { return; }

    if (data.type === "find") {
      this.findMatch(ws, data.interests, !!data.allowRandom);
      return;
    }

    if (data.type === "stop") {
      this.unpair(ws, true);
      return;
    }

    const me = ws.deserializeAttachment();
    if (!me || !me.partnerId) return;
    const partnerWs = this.getSocketById(me.partnerId);
    if (!partnerWs) return;

    if (data.type === "signal" && data.payload) {
      partnerWs.send(JSON.stringify({ type: "signal", payload: data.payload }));
      return;
    }

    if (data.type === "report") {
      const partner = partnerWs.deserializeAttachment();
      if (partner) {
        me.blockedHashes = (me.blockedHashes || []).slice(-20);
        if (!me.blockedHashes.includes(partner.clientHash)) {
          me.blockedHashes.push(partner.clientHash);
          ws.serializeAttachment(me);
        }

        let reporters = this.ipReports.get(partner.clientHash);
        if (!reporters) {
          reporters = new Set();
          this.ipReports.set(partner.clientHash, reporters);
        }
        reporters.add(me.clientHash);

        if (reporters.size >= 3) {
          this.ipReports.delete(partner.clientHash);
          const current = this.getPenalty(partner.clientHash);
          const newStrikes = (current.strikes || 0) + 1;
          const dur = PENALTY_LEVELS[Math.min(newStrikes - 1, PENALTY_LEVELS.length - 1)];
          const banUntil = dur === -1 ? -1 : Date.now() + dur;

          this.setPenalty(partner.clientHash, newStrikes, banUntil);

          try {
            partnerWs.send(JSON.stringify({ type: "banned", permanent: banUntil === -1 }));
            partnerWs.close(1008, "Banned");
          } catch {}
        }
      }
      this.findMatch(ws, me.interests, true);
      return;
    }

    if (data.type === "typing") {
      partnerWs.send(JSON.stringify({ type: "typing", isTyping: !!data.isTyping }));
      return;
    }

    if (data.type === "chat" && typeof data.text === "string") {
      const now = Date.now();
      if (now - (me.msgWindowStart || 0) > 3000) {
        me.msgWindowStart = now;
        me.msgCount = 1;
      } else {
        me.msgCount = (me.msgCount || 0) + 1;
      }
      ws.serializeAttachment(me);

      if (me.msgCount > 6) {
        ws.send(JSON.stringify({ type: "sys_warn", text: "تمهل قليلا، انت ترسل الرسائل بسرعة كبيرة." }));
        return;
      }

      const text = data.text.trim().slice(0, 1000);
      if (!text) return;

      if (/(https?:\/\/|www\.)/i.test(text)) {
        ws.send(JSON.stringify({ type: "sys_warn", text: "غير مسموح بارسال الروابط لحماية المستخدمين." }));
        return;
      }

      const lower = text.toLowerCase();
      if (BAD_WORDS.some((w) => w && lower.includes(w))) {
        ws.send(JSON.stringify({ type: "sys_warn", text: "تحتوي رسالتك على كلمات غير مسموح بها." }));
        return;
      }

      partnerWs.send(JSON.stringify({ type: "chat", text }));
    }
  }

  async webSocketClose(ws) {
    this.unpair(ws, true);
    this.broadcastOnlineCount();
  }

  async webSocketError(ws) {
    this.unpair(ws, true);
    this.broadcastOnlineCount();
  }
}

async function hashIP(ip) {
  const data = new TextEncoder().encode(ip || "unknown");
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyTurnstile(token, secret, ip) {
  if (!secret) return true;
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token, remoteip: ip }),
    });
    const out = await res.json();
    return !!out.success;
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    if (request.headers.get("Upgrade") === "websocket") {
      const url = new URL(request.url);
      const token = url.searchParams.get("cf_token") || "";
      const ip = request.headers.get("CF-Connecting-IP") || "";

      const ok = await verifyTurnstile(token, env.TURNSTILE_SECRET, ip);
      if (!ok) {
        return new Response("Bot verification failed", { status: 403 });
      }

      const clientHash = await hashIP(ip);
      const id = env.MATCHMAKER.idFromName("global-lobby");
      const stub = env.MATCHMAKER.get(id);

      const headers = new Headers(request.headers);
      headers.set("X-User-Country", request.cf?.country || "Unknown");
      headers.set("X-Client-Hash", clientHash);

      return stub.fetch(new Request(request, { headers }));
    }
    return new Response("Chat server is running.", { status: 200 });
  },
};
