import { DurableObject } from "cloudflare:workers";

const BAD_WORDS = ["سبام_تجريبي"]; // أضف أي كلمات ممنوعة تريد حظرها هنا

export class ChatMatchmaker extends DurableObject {
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const country = request.cf?.country || request.headers.get("X-User-Country") || "Unknown";
    const verified = request.headers.get("X-Turnstile-Verified") === "1";

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    const id = crypto.randomUUID();
    server.serializeAttachment({
      id,
      country,
      verified,
      partnerId: null,
      waiting: false,
      interests: [],
      msgWindowStart: 0,
      msgCount: 0,
      reports: 0,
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

  findMatch(ws, interests = [], allowRandom = true) {
    const me = ws.deserializeAttachment();
    if (!me) return;

    this.unpair(ws, true);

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
        if (att && att.waiting && Array.isArray(att.interests) && att.interests.length > 0) {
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
        if (att && att.waiting) {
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
        partner.reports = (partner.reports || 0) + 1;
        partnerWs.serializeAttachment(partner);
        if (partner.reports >= 3) {
          try {
            partnerWs.send(JSON.stringify({ type: "banned" }));
            partnerWs.close(1008, "Reported");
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

async function verifyTurnstile(token, secret, ip) {
  if (!secret) return true; // يعمل تلقائيا حتى تضع مفتاح Turnstile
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

      const id = env.MATCHMAKER.idFromName("global-lobby");
      const stub = env.MATCHMAKER.get(id);

      const headers = new Headers(request.headers);
      headers.set("X-User-Country", request.cf?.country || "Unknown");
      headers.set("X-Turnstile-Verified", "1");

      return stub.fetch(new Request(request, { headers }));
    }
    return new Response("Chat server is running.", { status: 200 });
  },
};
