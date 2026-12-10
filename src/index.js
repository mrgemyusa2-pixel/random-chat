import { DurableObject } from "cloudflare:workers";

export class ChatMatchmaker extends DurableObject {
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const country = request.headers.get("X-User-Country") || "Unknown";
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    const id = crypto.randomUUID();
    server.serializeAttachment({ id, country, partnerId: null, waiting: false });

    this.findMatch(server);

    return new Response(null, { status: 101, webSocket: client });
  }

  findMatch(ws) {
    const me = ws.deserializeAttachment();
    this.unpair(ws);

    const sockets = this.ctx.getWebSockets();
    let partnerWs = null;

    for (const s of sockets) {
      if (s === ws) continue;
      const att = s.deserializeAttachment();
      if (att && att.waiting) {
        partnerWs = s;
        break;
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

      ws.send(JSON.stringify({ type: "matched", country: partner.country }));
      partnerWs.send(JSON.stringify({ type: "matched", country: me.country }));
    } else {
      me.waiting = true;
      me.partnerId = null;
      ws.serializeAttachment(me);
      ws.send(JSON.stringify({ type: "waiting" }));
    }
  }

  unpair(ws) {
    const me = ws.deserializeAttachment();
    if (!me || !me.partnerId) return;

    const partnerWs = this.getSocketById(me.partnerId);
    if (partnerWs) {
      const partner = partnerWs.deserializeAttachment();
      if (partner) {
        partner.partnerId = null;
        partner.waiting = false;
        partnerWs.serializeAttachment(partner);
      }
      try {
        partnerWs.send(JSON.stringify({ type: "partner_left" }));
      } catch {}
    }
    me.partnerId = null;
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
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    if (data.type === "next") {
      this.findMatch(ws);
      return;
    }

    if (data.type === "chat" && typeof data.text === "string") {
      const text = data.text.trim().slice(0, 1000);
      if (!text) return;

      const me = ws.deserializeAttachment();
      if (!me || !me.partnerId) return;

      const partnerWs = this.getSocketById(me.partnerId);
      if (partnerWs) {
        partnerWs.send(JSON.stringify({ type: "chat", text }));
      }
    }
  }

  async webSocketClose(ws) {
    this.unpair(ws);
  }

  async webSocketError(ws) {
    this.unpair(ws);
  }
}

export default {
  async fetch(request, env) {
    if (request.headers.get("Upgrade") === "websocket") {
      const id = env.MATCHMAKER.idFromName("global-lobby");
      const stub = env.MATCHMAKER.get(id);

      const headers = new Headers(request.headers);
      headers.set("X-User-Country", request.cf?.country || "Unknown");

      return stub.fetch(new Request(request, { headers }));
    }
    return new Response("Chat server is running.", { status: 200 });
  },
};
