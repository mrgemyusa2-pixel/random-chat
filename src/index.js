const APP_KEY = "sodfa_app_2026_cf_shield";
const ADMIN_KEY = "sodfa_admin_2026_secret";

const ARAB_COUNTRIES = new Set([
  "EG","SA","AE","KW","QA","BH","OM","JO","PS","LB","SY","IQ",
  "YE","SD","LY","TN","DZ","MA","MR","SO","DJ","KM"
]);

const COOLDOWN_MS = 90_000;
const BAN_DURATIONS = [15 * 60_000, 2 * 3600_000, 24 * 3600_000, -1];
const BAD_WORDS = ["كسم", "شرموط", "متناك", "خول", "عرص", "زبي", "نيك", "قحب", "منيوك"];
const LINK_RE = /(https?:\/\/|www\.)/i;

const TIER_RANK = { free: 0, vip: 1, plus: 2, premium: 3 };

function normalizeHobbies(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const clean = item.trim().toLowerCase().slice(0, 24);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= 6) break;
  }
  return out;
}

function genCode(prefix) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = prefix + "-";
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  s += "-";
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function adminHtml(origin, key) {
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>لوحة إدارة أكواد صدفة VIP</title>
<style>
body{background:#06070d;color:#f8fafc;font-family:system-ui,sans-serif;padding:20px;max-width:480px;margin:0 auto}
.card{background:#121528;border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:18px;margin-bottom:14px}
h1{font-size:20px;margin-bottom:12px}
label{display:block;font-size:13px;color:#94a3b8;margin:10px 0 6px}
select,button{width:100%;height:46px;border-radius:12px;border:1px solid rgba(255,255,255,.15);background:#1b203b;color:#fff;font-size:15px;padding:0 12px}
button{background:linear-gradient(135deg,#2563eb,#7c3aed,#ec4899);border:none;font-weight:800;margin-top:14px;cursor:pointer}
.out{margin-top:14px;padding:14px;border-radius:12px;background:#0b1220;border:1px dashed #38bdf8;text-align:center;font-size:18px;font-weight:900;letter-spacing:1px;display:none;user-select:all}
</style></head><body>
<div class="card">
  <h1>إنشاء كود تفعيل VIP جديد</h1>
  <label>اختر الباقة</label>
  <select id="tier">
    <option value="vip">VIP العادي (2$ - هوايات + شارة)</option>
    <option value="plus">VIP Plus (3$ - + اختيار البلد)</option>
    <option value="premium">VIP Premium (5$ - + اختيار الجنس)</option>
  </select>
  <label>المدة</label>
  <select id="days">
    <option value="30">شهر واحد (30 يوم)</option>
    <option value="7">أسبوع واحد (7 أيام)</option>
    <option value="90">3 شهور (90 يوم)</option>
  </select>
  <button id="go">توليد كود جديد</button>
  <div class="out" id="out"></div>
</div>
<script>
document.getElementById("go").onclick=async()=>{
  const tier=document.getElementById("tier").value;
  const days=Number(document.getElementById("days").value);
  const r=await fetch("${origin}/admin/create?key=${encodeURIComponent(key)}",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({tier,days})
  });
  const d=await r.json();
  const out=document.getElementById("out");
  out.style.display="block";
  out.textContent=d.code?d.code:"خطأ: "+(d.error||"فشل");
};
</script></body></html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/admin" || url.pathname === "/admin/create") {
      const key = url.searchParams.get("key");
      if (!key || key !== ADMIN_KEY) {
        return new Response("Forbidden", { status: 403 });
      }
      if (url.pathname === "/admin") {
        return new Response(adminHtml(url.origin, key), {
          headers: { "Content-Type": "text/html; charset=utf-8" }
        });
      }
      const id = env.MATCHMAKER.idFromName("global-v1");
      const stub = env.MATCHMAKER.get(id);
      return stub.fetch(request);
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Sodfa Server OK", { status: 200 });
    }

    if (url.searchParams.get("ak") !== APP_KEY) {
      return new Response("Forbidden", { status: 403 });
    }

    const id = env.MATCHMAKER.idFromName("global-v1");
    const stub = env.MATCHMAKER.get(id);
    return stub.fetch(request);
  }
};

export class ChatMatchmaker {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.waiting = [];
    this.pairs = new Map();
    this.cooldowns = new Map();
    this.sockets = new Set();
  }

  async hashIp(ip) {
    const data = new TextEncoder().encode("sodfa_salt_" + ip);
    const buf = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(buf)).slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
  }

  async checkBan(ipHash) {
    const rec = await this.ctx.storage.get("pen_" + ipHash);
    if (!rec) return null;
    if (rec.banUntil === -1) return { level: rec.level, until: -1 };
    if (rec.banUntil > Date.now()) return { level: rec.level, until: rec.banUntil };
    return null;
  }

  async applyReport(targetIpHash, reporterIpHash) {
    const rec = (await this.ctx.storage.get("pen_" + targetIpHash)) || { level: 0, banUntil: 0, reporters: [] };
    if (!rec.reporters.includes(reporterIpHash)) {
      rec.reporters.push(reporterIpHash);
      if (rec.reporters.length >= 3) {
        const dur = BAN_DURATIONS[Math.min(rec.level, BAN_DURATIONS.length - 1)];
        rec.level += 1;
        rec.banUntil = dur === -1 ? -1 : Date.now() + dur;
        rec.reporters = [];
      }
      await this.ctx.storage.put("pen_" + targetIpHash, rec);
    }
    return rec.banUntil === -1 || rec.banUntil > Date.now() ? rec : null;
  }

  async applyGenderMismatch(targetIpHash, reporterIpHash) {
    const key = "gm_" + targetIpHash;
    const rec = (await this.ctx.storage.get(key)) || { reporters: [], flaggedUntil: 0 };
    if (!rec.reporters.includes(reporterIpHash)) {
      rec.reporters.push(reporterIpHash);
      if (rec.reporters.length >= 2) {
        rec.flaggedUntil = Date.now() + 7 * 24 * 3600_000;
      }
      await this.ctx.storage.put(key, rec);
    }
  }

  async isGenderFlagged(ipHash) {
    const rec = await this.ctx.storage.get("gm_" + ipHash);
    return Boolean(rec && rec.flaggedUntil > Date.now());
  }

  async verifyVip(code, deviceId) {
    if (!code || typeof code !== "string") return { active: false, tier: "free", expiresAt: 0 };
    const cleanCode = code.trim().toUpperCase();
    const rec = await this.ctx.storage.get("vip_" + cleanCode);
    if (!rec) return { active: false, tier: "free", expiresAt: 0, error: "الكود غير صحيح" };
    if (rec.expiresAt <= Date.now()) return { active: false, tier: "free", expiresAt: 0, error: "انتهت صلاحية الكود" };
    if (deviceId && rec.deviceId !== deviceId) {
      rec.deviceId = deviceId;
      await this.ctx.storage.put("vip_" + cleanCode, rec);
    }
    return { active: true, tier: rec.tier, expiresAt: rec.expiresAt, code: cleanCode };
  }

  async getOrCreateRef(deviceId) {
    if (!deviceId) return null;
    const cleanDev = String(deviceId).slice(0, 64);
    let refCode = await this.ctx.storage.get("devref_" + cleanDev);
    if (!refCode) {
      refCode = genCode("REF");
      await this.ctx.storage.put("devref_" + cleanDev, refCode);
      await this.ctx.storage.put("ref_" + refCode, { ownerDev: cleanDev, count: 0, claimers: [], rewardCode: "" });
    }
    const info = await this.ctx.storage.get("ref_" + refCode);
    return { refCode, count: info ? info.count : 0, rewardCode: info ? info.rewardCode : "" };
  }

  async claimRef(refCode, claimerDev, claimerIpHash) {
    if (!refCode || !claimerDev) return { ok: false, msg: "كود غير صالح" };
    const cleanRef = String(refCode).trim().toUpperCase();
    const cleanDev = String(claimerDev).slice(0, 64);

    const alreadyClaimed = await this.ctx.storage.get("claimed_" + cleanDev);
    if (alreadyClaimed) return { ok: false, msg: "تم استخدام كود دعوة من هذا الجهاز مسبقاً" };

    const ref = await this.ctx.storage.get("ref_" + cleanRef);
    if (!ref) return { ok: false, msg: "كود الدعوة غير موجود" };
    if (ref.ownerDev === cleanDev) return { ok: false, msg: "لا يمكنك استخدام كود الدعوة الخاص بك" };
    if (ref.claimers.includes(claimerIpHash)) return { ok: false, msg: "تم احتساب دعوة من نفس الشبكة مسبقاً" };

    ref.claimers.push(claimerIpHash);
    ref.count += 1;

    let grantedReward = "";
    if (ref.count >= 3 && !ref.rewardCode) {
      const code = genCode("SODFA");
      const expiresAt = Date.now() + 7 * 24 * 3600_000;
      await this.ctx.storage.put("vip_" + code, { tier: "vip", expiresAt, deviceId: ref.ownerDev });
      ref.rewardCode = code;
      grantedReward = code;
    }
    await this.ctx.storage.put("ref_" + cleanRef, ref);
    await this.ctx.storage.put("claimed_" + cleanDev, cleanRef);
    return { ok: true, msg: "تم تسجيل الدعوة بنجاح! شكراً لك", ownerDev: ref.ownerDev, count: ref.count, rewardCode: grantedReward };
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/admin/create" && request.method === "POST") {
      try {
        const body = await request.json();
        const tier = ["vip", "plus", "premium"].includes(body.tier) ? body.tier : "vip";
        const days = Math.max(1, Math.min(365, Number(body.days) || 30));
        const code = genCode("SODFA");
        const expiresAt = Date.now() + days * 24 * 3600_000;
        await this.ctx.storage.put("vip_" + code, { tier, expiresAt, deviceId: "" });
        return new Response(JSON.stringify({ code, tier, days, expiresAt }), {
          headers: { "Content-Type": "application/json" }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: "bad_request" }), { status: 400 });
      }
    }

    const ip = request.headers.get("CF-Connecting-IP") || "0.0.0.0";
    const country = (request.cf && request.cf.country) ? request.cf.country : "EG";
    const region = ARAB_COUNTRIES.has(country) ? "arab" : "intl";
    const ipHash = await this.hashIp(ip);

    const ban = await this.checkBan(ipHash);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const att = {
      ws: server,
      ipHash,
      country,
      region,
      tier: "free",
      deviceId: "",
      myGender: "any",
      hobbies: [],
      filterCountry: "any",
      filterGender: "any",
      genderFlagged: await this.isGenderFlagged(ipHash),
      msgTimes: []
    };
    this.sockets.add(att);

    if (ban) {
      server.send(JSON.stringify({ type: "banned", until: ban.until, level: ban.level }));
    } else {
      this.broadcastOnline();
    }

    server.addEventListener("message", async (ev) => {
      if (ban) return;
      let data;
      try { data = JSON.parse(ev.data); } catch { return; }

      if (data.type === "auth_vip" || data.type === "activate_vip") {
        if (data.deviceId) att.deviceId = String(data.deviceId).slice(0, 64);
        const res = await this.verifyVip(data.code, att.deviceId);
        att.tier = res.active ? res.tier : "free";
        server.send(JSON.stringify({
          type: "vip_status",
          active: res.active,
          tier: att.tier,
          expiresAt: res.expiresAt,
          code: res.code || "",
          error: data.type === "activate_vip" ? (res.error || "") : ""
        }));
        return;
      }

      if (data.type === "get_ref") {
        if (data.deviceId) att.deviceId = String(data.deviceId).slice(0, 64);
        const info = await this.getOrCreateRef(att.deviceId);
        if (info) server.send(JSON.stringify({ type: "ref_info", ...info }));
        return;
      }

      if (data.type === "claim_ref") {
        if (data.deviceId) att.deviceId = String(data.deviceId).slice(0, 64);
        const res = await this.claimRef(data.refCode, att.deviceId, att.ipHash);
        server.send(JSON.stringify({ type: "ref_claim_result", ok: res.ok, msg: res.msg }));
        if (res.ok && res.rewardCode) {
          for (const s of this.sockets) {
            if (s.deviceId === res.ownerDev) {
              s.tier = "vip";
              this.safeSend(s.ws, { type: "vip_status", active: true, tier: "vip", expiresAt: Date.now() + 7 * 24 * 3600_000, code: res.rewardCode, rewardUnlocked: true });
            }
          }
        }
        return;
      }

      if (data.type === "find") {
        att.myGender = (data.myGender === "m" || data.myGender === "f") ? data.myGender : "any";
        att.hobbies = TIER_RANK[att.tier] >= 1 ? normalizeHobbies(data.hobbies) : [];
        att.filterCountry = (TIER_RANK[att.tier] >= 2 && typeof data.filterCountry === "string" && data.filterCountry.length === 2) ? data.filterCountry.toUpperCase() : "any";
        att.filterGender = (TIER_RANK[att.tier] >= 3 && (data.filterGender === "m" || data.filterGender === "f")) ? data.filterGender : "any";
        this.leaveCurrentPair(att, true);
        this.enqueueOrMatch(att);
        return;
      }

      if (data.type === "stop") {
        this.removeWaiting(att);
        this.leaveCurrentPair(att, false);
        return;
      }

      if (data.type === "report" || data.type === "report_gender") {
        const peer = this.pairs.get(att);
        if (peer) {
          if (data.type === "report_gender") {
            await this.applyGenderMismatch(peer.ipHash, att.ipHash);
            peer.genderFlagged = await this.isGenderFlagged(peer.ipHash);
          } else {
            const banned = await this.applyReport(peer.ipHash, att.ipHash);
            if (banned) {
              this.safeSend(peer.ws, { type: "banned", until: banned.banUntil, level: banned.level });
              peer.ws.close(1008, "Banned");
            }
          }
        }
        this.leaveCurrentPair(att, true);
        return;
      }

      const peer = this.pairs.get(att);
      if (!peer) return;

      if (data.type === "signal" || data.type === "typing") {
        this.safeSend(peer.ws, data);
        return;
      }

      if (data.type === "chat" && typeof data.text === "string") {
        const now = Date.now();
        att.msgTimes = att.msgTimes.filter(t => now - t < 3000);
        if (att.msgTimes.length >= 6) {
          this.safeSend(att.ws, { type: "sys_warn", text: "تمهل قليلاً في الإرسال." });
          return;
        }
        att.msgTimes.push(now);

        const clean = data.text.trim().slice(0, 1000);
        if (!clean) return;
        if (LINK_RE.test(clean)) {
          this.safeSend(att.ws, { type: "sys_warn", text: "غير مسموح بإرسال الروابط للحماية." });
          return;
        }
        const lower = clean.toLowerCase();
        if (BAD_WORDS.some(w => lower.includes(w))) {
          this.safeSend(att.ws, { type: "sys_warn", text: "يرجى الالتزام بالاحترام العام." });
          return;
        }
        this.safeSend(peer.ws, { type: "chat", text: clean });
      }
    });

    server.addEventListener("close", () => {
      this.sockets.delete(att);
      this.removeWaiting(att);
      this.leaveCurrentPair(att, true);
      this.broadcastOnline();
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  canPair(a, b) {
    if (a === b) return { ok: false, score: -1 };
    if (a.ipHash !== b.ipHash) {
      const pairKey = [a.ipHash, b.ipHash].sort().join(":");
      const cd = this.cooldowns.get(pairKey);
      if (cd && cd > Date.now()) return { ok: false, score: -1 };
    }
    if (a.filterCountry !== "any" && b.country !== a.filterCountry) return { ok: false, score: -1 };
    if (a.filterGender !== "any") {
      if (b.genderFlagged || b.myGender !== a.filterGender) return { ok: false, score: -1 };
    }
    if (b.filterCountry !== "any" && a.country !== b.filterCountry) return { ok: false, score: -1 };
    if (b.filterGender !== "any") {
      if (a.genderFlagged || a.myGender !== b.filterGender) return { ok: false, score: -1 };
    }
    let score = 0;
    if (a.filterCountry === "any" && b.filterCountry === "any" && a.region === b.region) score += 2;
    const common = a.hobbies.filter(h => b.hobbies.includes(h));
    score += common.length * 5;
    if (TIER_RANK[b.tier] > 0) score += 1;
    return { ok: true, score, common };
  }

  enqueueOrMatch(me) {
    this.removeWaiting(me);
    let bestIdx = -1;
    let bestScore = -1;
    let bestCommon = [];

    for (let i = 0; i < this.waiting.length; i++) {
      const cand = this.waiting[i];
      if (cand.ws.readyState !== 1) continue;
      const res = this.canPair(me, cand);
      if (res.ok && res.score > bestScore) {
        bestScore = res.score;
        bestIdx = i;
        bestCommon = res.common;
      }
    }

    if (bestIdx !== -1) {
      const peer = this.waiting.splice(bestIdx, 1)[0];
      this.pairs.set(me, peer);
      this.pairs.set(peer, me);

      if (me.ipHash !== peer.ipHash) {
        const pairKey = [me.ipHash, peer.ipHash].sort().join(":");
        this.cooldowns.set(pairKey, Date.now() + COOLDOWN_MS);
      }

      this.safeSend(me.ws, {
        type: "matched",
        country: peer.country,
        role: "caller",
        partnerTier: peer.tier,
        commonHobbies: bestCommon
      });
      this.safeSend(peer.ws, {
        type: "matched",
        country: me.country,
        role: "callee",
        partnerTier: me.tier,
        commonHobbies: bestCommon
      });
    } else {
      if (TIER_RANK[me.tier] > 0) this.waiting.unshift(me);
      else this.waiting.push(me);
      this.safeSend(me.ws, { type: "waiting" });
    }
  }

  leaveCurrentPair(me, autoNotifyPeer) {
    const peer = this.pairs.get(me);
    if (!peer) return;
    this.pairs.delete(me);
    this.pairs.delete(peer);
    if (autoNotifyPeer) {
      this.safeSend(peer.ws, { type: "partner_left_auto_search" });
    }
  }

  removeWaiting(me) {
    this.waiting = this.waiting.filter(w => w !== me);
  }

  broadcastOnline() {
    const msg = JSON.stringify({ type: "online", count: this.sockets.size });
    for (const s of this.sockets) {
      if (s.ws.readyState === 1) s.ws.send(msg);
    }
  }

  safeSend(ws, obj) {
    try { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch {}
  }
}
