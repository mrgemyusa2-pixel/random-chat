import { DurableObject } from "cloudflare:workers";

const APP_KEY = "sodfa_app_2026_cf_shield";

const ARAB_COUNTRIES = new Set([
  "EG", "SA", "AE", "KW", "QA", "BH", "OM", "JO", "LB", "SY", "IQ",
  "YE", "PS", "SD", "LY", "TN", "DZ", "MA", "MR", "SO", "DJ", "KM"
]);

const COOLDOWN_MS = 90_000;
const BAN_DURATIONS = [
  15 * 60 * 1000,       // المرحلة 1: 15 دقيقة
  2 * 60 * 60 * 1000,   // المرحلة 2: ساعتين
  24 * 60 * 60 * 1000,  // المرحلة 3: 24 ساعة
  -1                    // المرحلة 4: حظر دائم
];

const BAD_WORDS = [
  "كسم", "شرموط", "متناك", "خول", "عرص", "منيوك", "قحبة",
  "fuck", "bitch", "whore", "slut", "nigger", "faggot"
];

async function hashIP(ip) {
  const data = new TextEncoder().encode((ip || "0.0.0.0") + "_rc_salt_2026");
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export class ChatMatchmaker extends DurableObject {
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const country = request.headers.get("X-User-Country") || request.cf?.country || "Unknown";
    const region = request.headers.get("X-User-Region") || "intl";
    const ipHash = request.headers.get("X-User-Hash") || "anon";

    const ban = await this.checkBan(ipHash);
    if (ban.blocked) {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ type: "banned", until: ban.until, level: ban.level }));
      server.close(1008, "Banned");
      return new Response(null, { status: 101, webSocket: client });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      id: crypto.randomUUID(),
      ipHash,
      country,
      region,
      partnerId: null,
      waiting: false,
      recent: [],
      blockedHashes: [],
      msgWindowStart: 0,
      msgCount: 0,
    });

    this.broadcastOnlineCount();
    return new Response(null, { status: 101, webSocket: client });
  }

  async checkBan(ipHash) {
    try {
      const rec = await this.ctx.storage.get("pen_" + ipHash);
      if (!rec) return { blocked: false };
      if (rec.bannedUntil === -1 || rec.bannedUntil > Date.now()) {
        return { blocked: true, until: rec.bannedUntil, level: rec.level };
      }
      return { blocked: false };
    } catch {
      return { blocked: false };
    }
  }

  async applyReport(targetIpHash, reporterIpHash) {
    const now = Date.now();
    const key = "pen_" + targetIpHash;
    const existing = (await this.ctx.storage.get(key)) || {
      level: 0,
      bannedUntil: 0,
      reporters: []
    };

    let level = existing.level || 0;
    let reporters = Array.isArray(existing.reporters) ? existing.reporters : [];
    let bannedUntil = existing.bannedUntil || 0;

    if (!reporters.includes(reporterIpHash)) {
      reporters.push(reporterIpHash);
    }

    if (reporters.length >= 3) {
      const nextLevel = Math.min(level + 1, BAN_DURATIONS.length);
      const dur = BAN_DURATIONS[nextLevel - 1];
      bannedUntil = dur === -1 ? -1 : now + dur;
      level = nextLevel;
      reporters = [];
    }

    await this.ctx.storage.put(key, {
      level,
      bannedUntil,
      reporters,
      updatedAt: now
    });

    if (bannedUntil === -1 || bannedUntil > now) {
      for (const s of this.ctx.getWebSockets()) {
        const a = s.deserializeAttachment();
        if (a && a.ipHash === targetIpHash) {
          this.unpair(s, true);
          try {
            s.send(JSON.stringify({ type: "banned", until: bannedUntil, level }));
            s.close(1008, "Banned");
          } catch {}
        }
      }
    }
  }

  broadcastOnlineCount() {
    const sockets = this.ctx.getWebSockets();
    const payload = JSON.stringify({ type: "online", count: sockets.length });
    for (const s of sockets) {
      try { s.send(payload); } catch {}
    }
  }

  findMatch(ws) {
    const me = ws.deserializeAttachment();
    if (!me) return;

    this.unpair(ws, true);

    const now = Date.now();
    me.recent = (me.recent || []).filter((r) => now - r.ts < COOLDOWN_MS);
    const sockets = this.ctx.getWebSockets();

    let partnerWs = null;
    for (const s of sockets) {
      if (s === ws) continue;
      const att = s.deserializeAttachment();
      if (!att || !att.waiting) continue;
      if (att.region !== me.region) continue;

      if (att.ipHash !== me.ipHash) {
        if ((me.blockedHashes || []).includes(att.ipHash)) continue;
        if ((att.blockedHashes || []).includes(me.ipHash)) continue;

        att.recent = (att.recent || []).filter((r) => now - r.ts < COOLDOWN_MS);
        if (me.recent.some((r) => r.hash === att.ipHash)) continue;
        if (att.recent.some((r) => r.hash === me.ipHash)) continue;
      }

      partnerWs = s;
      break;
    }

    if (partnerWs) {
      const partner = partnerWs.deserializeAttachment();
      me.waiting = false;
      me.partnerId = partner.id;
      if (partner.ipHash !== me.ipHash) me.recent.push({ hash: partner.ipHash, ts: now });

      partner.waiting = false;
      partner.partnerId = me.id;
      if (partner.ipHash !== me.ipHash) partner.recent.push({ hash: me.ipHash, ts: now });

      ws.serializeAttachment(me);
      partnerWs.serializeAttachment(partner);

      try {
        ws.send(JSON.stringify({ type: "matched", country: partner.country, role: "caller" }));
        partnerWs.send(JSON.stringify({ type: "matched", country: me.country, role: "callee" }));
      } catch {}
    } else {
      me.waiting = true;
      me.partnerId = null;
      ws.serializeAttachment(me);
      try { ws.send(JSON.stringify({ type: "waiting" })); } catch {}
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
      this.findMatch(ws);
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
      try { partnerWs.send(JSON.stringify({ type: "signal", payload: data.payload })); } catch {}
      return;
    }

    if (data.type === "report") {
      const partner = partnerWs.deserializeAttachment();
      if (partner) {
        me.blockedHashes = [...new Set([...(me.blockedHashes || []), partner.ipHash])].slice(-20);
        ws.serializeAttachment(me);
        await this.applyReport(partner.ipHash, me.ipHash);
      }
      this.findMatch(ws);
      return;
    }

    if (data.type === "typing") {
      try { partnerWs.send(JSON.stringify({ type: "typing", isTyping: !!data.isTyping })); } catch {}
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
        try { ws.send(JSON.stringify({ type: "sys_warn", text: "تمهل قليلا، انت ترسل الرسائل بسرعة كبيرة." })); } catch {}
        return;
      }

      const text = data.text.trim().slice(0, 1000);
      if (!text) return;

      if (/(https?:\/\/|www\.)/i.test(text)) {
        try { ws.send(JSON.stringify({ type: "sys_warn", text: "غير مسموح بارسال الروابط لحماية المستخدمين." })); } catch {}
        return;
      }

      const lower = text.toLowerCase();
      if (BAD_WORDS.some((w) => w && lower.includes(w))) {
        try { ws.send(JSON.stringify({ type: "sys_warn", text: "تحتوي رسالتك على كلمات غير مسموح بها." })); } catch {}
        return;
      }

      try { partnerWs.send(JSON.stringify({ type: "chat", text })); } catch {}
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

export default {
  async fetch(request, env) {
    if (request.headers.get("Upgrade") === "websocket") {
      const url = new URL(request.url);
      if (url.searchParams.get("ak") !== APP_KEY) {
        return new Response("Unauthorized App", { status: 403 });
      }

      const ip = request.headers.get("CF-Connecting-IP") || "0.0.0.0";
      const country = request.cf?.country || "Unknown";
      const region = ARAB_COUNTRIES.has(country) ? "arab" : "intl";
      const ipHash = await hashIP(ip);

      const id = env.MATCHMAKER.idFromName("global-lobby");
      const stub = env.MATCHMAKER.get(id);

      const headers = new Headers(request.headers);
      headers.set("X-User-Country", country);
      headers.set("X-User-Region", region);
      headers.set("X-User-Hash", ipHash);

      return stub.fetch(new Request(request, { headers }));
    }
    return new Response("Sodfa Chat Server Running.", { status: 200 });
  },
};
