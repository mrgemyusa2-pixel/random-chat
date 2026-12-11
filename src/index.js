const APP_KEY = "sodfa_app_2026_cf_shield";
const ADMIN_KEY = "sodfa_admin_2026_secret";

const ARAB_COUNTRIES = new Set([
  "EG","SA","AE","KW","QA","BH","OM","JO","PS","LB","SY","IQ",
  "YE","SD","LY","TN","DZ","MA","MR","SO","DJ","KM"
]);

const COOLDOWN_MS = 90_000;
const VIP_PRIORITY_WINDOW_MS = 6_000;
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
<title>إدارة اشتراكات صدفة VIP</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#06070d;color:#f8fafc;font-family:system-ui,sans-serif;padding:16px;max-width:640px;margin:0 auto}
.card{background:#121528;border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:16px;margin-bottom:14px}
h1{font-size:18px;margin-bottom:10px}
.stats{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:10px}
.stat{background:#191d36;border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:10px;text-align:center}
.stat b{display:block;font-size:20px;color:#38bdf8}
.stat span{font-size:11.5px;color:#94a3b8}
label{display:block;font-size:12.5px;color:#94a3b8;margin:8px 0 5px}
select,input,button{width:100%;height:42px;border-radius:11px;border:1px solid rgba(255,255,255,.15);background:#1b203b;color:#fff;font-size:14px;padding:0 12px;font-family:inherit}
.btn-main{background:linear-gradient(135deg,#2563eb,#7c3aed,#ec4899);border:none;font-weight:800;margin-top:12px;cursor:pointer}
.out{margin-top:12px;padding:12px;border-radius:11px;background:#0b1220;border:1px dashed #38bdf8;text-align:center;font-size:17px;font-weight:900;letter-spacing:1px;display:none;user-select:all}
.tabs{display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap}
.tab{flex:1;min-width:70px;height:34px;border-radius:9px;background:#1b203b;border:1px solid rgba(255,255,255,.1);color:#94a3b8;font-size:12px;font-weight:700;cursor:pointer}
.tab.active{background:#2563eb;color:#fff;border-color:transparent}
.item{background:#171b31;border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px;margin-bottom:10px}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.code{font-weight:900;font-size:14.5px;letter-spacing:.6px;color:#38bdf8;user-select:all}
.badge{font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px}
.b-vip{background:rgba(245,158,11,.2);color:#fbbf24}.b-plus{background:rgba(56,189,248,.2);color:#38bdf8}.b-premium{background:rgba(236,72,153,.25);color:#f9a8d4}
.b-ok{background:rgba(16,185,129,.2);color:#34d399}.b-wait{background:rgba(148,163,184,.2);color:#cbd5e1}.b-dead{background:rgba(239,68,68,.2);color:#f87171}
.meta{font-size:11.5px;color:#94a3b8;margin:6px 0 8px;line-height:1.5}
.acts{display:flex;gap:6px;flex-wrap:wrap}
.acts button{width:auto;flex:1;min-width:62px;height:32px;font-size:11.5px;font-weight:700;cursor:pointer;padding:0 8px}
.btn-warn{background:rgba(245,158,11,.18);border-color:rgba(245,158,11,.4);color:#fbbf24}
.btn-del{background:rgba(239,68,68,.22);border-color:rgba(239,68,68,.45);color:#f87171}
</style></head><body>
<div class="card">
  <h1>إحصائيات الاشتراكات</h1>
  <div class="stats">
    <div class="stat"><b id="st-active">0</b><span>مشتركين مفعلين الآن</span></div>
    <div class="stat"><b id="st-unused">0</b><span>أكواد جاهزة لم تُستخدم</span></div>
    <div class="stat"><b id="st-tiers">0 / 0 / 0</b><span>عادي / Plus / Premium</span></div>
    <div class="stat"><b id="st-expired">0</b><span>منتهي أو ملغي</span></div>
  </div>
</div>

<div class="card">
  <h1>إنشاء كود تفعيل VIP جديد</h1>
  <label>اختر الباقة</label>
  <select id="tier">
    <option value="vip">⭐ VIP العادي (2$ - هوايات + شارة)</option>
    <option value="plus">💎 VIP Plus (3$ - + اختيار البلد)</option>
    <option value="premium">👑 VIP Premium (5$ - + اختيار الجنس)</option>
  </select>
  <label>المدة</label>
  <select id="days">
    <option value="30">شهر واحد (30 يوم)</option>
    <option value="7">أسبوع واحد (7 أيام)</option>
    <option value="90">3 شهور (90 يوم)</option>
  </select>
  <button class="btn-main" id="go">توليد كود جديد</button>
  <div class="out" id="out"></div>
</div>

<div class="card">
  <div class="row" style="margin-bottom:10px">
    <h1 style="margin:0">إدارة المشتركين والأكواد</h1>
    <button id="btn-ref" style="width:auto;height:32px;padding:0 12px;font-size:12px">تحديث</button>
  </div>
  <input id="q" placeholder="ابحث بالكود..." style="margin-bottom:10px"/>
  <div class="tabs">
    <button class="tab active" data-f="all">الكل</button>
    <button class="tab" data-f="active">مفعل</button>
    <button class="tab" data-f="unused">غير مستخدم</button>
    <button class="tab" data-f="dead">منتهي/ملغي</button>
  </div>
  <div id="list">جاري التحميل...</div>
</div>

<script>
const BASE="${origin}";
const KEY="${encodeURIComponent(key)}";
let allItems=[], curFilter="all";
const TNAME={vip:"⭐ VIP",plus:"💎 Plus",premium:"👑 Premium"};
const TCLS={vip:"b-vip",plus:"b-plus",premium:"b-premium"};

function fmtRem(ms){
  if(ms<=0) return "منتهي";
  const d=Math.floor(ms/86400000), h=Math.floor((ms%86400000)/3600000);
  return d>0 ? (d+" يوم و "+h+" ساعة") : (Math.max(1,h)+" ساعة");
}

async function loadList(){
  const r=await fetch(BASE+"/admin/list?key="+KEY);
  const d=await r.json();
  allItems=d.items||[];
  document.getElementById("st-active").textContent=d.stats.totalActive;
  document.getElementById("st-unused").textContent=d.stats.unused;
  document.getElementById("st-tiers").textContent=d.stats.vip+" / "+d.stats.plus+" / "+d.stats.premium;
  document.getElementById("st-expired").textContent=d.stats.expired;
  render();
}

function render(){
  const q=document.getElementById("q").value.trim().toUpperCase();
  const list=document.getElementById("list");
  const filtered=allItems.filter(it=>{
    if(q && !it.code.includes(q)) return false;
    if(curFilter==="active") return it.status==="active";
    if(curFilter==="unused") return it.status==="unused";
    if(curFilter==="dead") return it.status==="expired"||it.status==="revoked";
    return true;
  });
  if(!filtered.length){ list.innerHTML="<div style='color:#94a3b8;text-align:center;padding:16px'>لا توجد نتائج</div>"; return; }
  list.innerHTML=filtered.map(it=>{
    const stTxt=it.status==="active"?"مفعل":it.status==="unused"?"لم يُستخدم":it.status==="revoked"?"ملغي":"منتهي";
    const stCls=it.status==="active"?"b-ok":it.status==="unused"?"b-wait":"b-dead";
    return '<div class="item">'+
      '<div class="row"><span class="code">'+it.code+'</span><div><span class="badge '+TCLS[it.tier]+'">'+TNAME[it.tier]+'</span> <span class="badge '+stCls+'">'+stTxt+'</span></div></div>'+
      '<div class="meta">المتبقي: <b>'+fmtRem(it.remainingMs)+'</b>'+(it.deviceId?' • جهاز: '+it.deviceId.slice(0,12)+'...':' • غير مربوط بجهاز')+'</div>'+
      '<div class="acts">'+
        '<button onclick="upd(\\''+it.code+'\\',\\'add_days\\',7)">+7 أيام</button>'+
        '<button onclick="upd(\\''+it.code+'\\',\\'add_days\\',-7)">-7 أيام</button>'+
        '<button onclick="askDays(\\''+it.code+'\\')">تعديل المدة</button>'+
        '<button class="btn-warn" onclick="upd(\\''+it.code+'\\',\\'revoke\\',0)">إلغاء</button>'+
        '<button class="btn-del" onclick="upd(\\''+it.code+'\\',\\'delete\\',0)">حذف نهائي</button>'+
      '</div></div>';
  }).join("");
}

async function upd(code,action,days){
  if(action==="revoke" && !confirm("هل تريد إلغاء الكود "+code+" فوراً؟")) return;
  if(action==="delete" && !confirm("هل تريد حذف الكود "+code+" نهائياً من السجل؟")) return;
  await fetch(BASE+"/admin/update?key="+KEY,{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({code,action,days})
  });
  loadList();
}

function askDays(code){
  const v=prompt("اكتب عدد الأيام المتبقية الجديدة (مثال: 15 أو 30):");
  if(v===null) return;
  const n=Number(v);
  if(isNaN(n)||n<0) return alert("رقم غير صحيح");
  upd(code,"set_days",n);
}

document.getElementById("go").onclick=async()=>{
  const tier=document.getElementById("tier").value;
  const days=Number(document.getElementById("days").value);
  const r=await fetch(BASE+"/admin/create?key="+KEY,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({tier,days})
  });
  const d=await r.json();
  const out=document.getElementById("out");
  out.style.display="block";
  out.textContent=d.code?d.code:"خطأ: "+(d.error||"فشل");
  loadList();
};
document.getElementById("btn-ref").onclick=loadList;
document.getElementById("q").oninput=render;
document.querySelectorAll(".tab").forEach(t=>t.onclick=()=>{
  document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active"));
  t.classList.add("active"); curFilter=t.dataset.f; render();
});
loadList();
</script></body></html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/admin" || url.pathname === "/admin/create" || url.pathname === "/admin/list" || url.pathname === "/admin/update") {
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
    if (rec.revoked) return { active: false, tier: "free", expiresAt: 0, error: "تم إلغاء هذا الاشتراك" };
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
      await this.ctx.storage.put("vip_" + code, { tier: "vip", expiresAt, deviceId: ref.ownerDev, createdAt: Date.now() });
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
        await this.ctx.storage.put("vip_" + code, { tier, expiresAt, deviceId: "", createdAt: Date.now(), revoked: false });
        return new Response(JSON.stringify({ code, tier, days, expiresAt }), {
          headers: { "Content-Type": "application/json" }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: "bad_request" }), { status: 400 });
      }
    }

    if (url.pathname === "/admin/list") {
      const now = Date.now();
      const map = await this.ctx.storage.list({ prefix: "vip_" });
      const stats = { totalActive: 0, vip: 0, plus: 0, premium: 0, unused: 0, expired: 0 };
      const items = [];
      for (const [k, rec] of map.entries()) {
        const code = k.slice(4);
        const rem = Math.max(0, (rec.expiresAt || 0) - now);
        let status = "expired";
        if (rec.revoked) { status = "revoked"; stats.expired++; }
        else if (rem <= 0) { status = "expired"; stats.expired++; }
        else if (!rec.deviceId) { status = "unused"; stats.unused++; }
        else {
          status = "active";
          stats.totalActive++;
          if (stats[rec.tier] !== undefined) stats[rec.tier]++;
        }
        items.push({ code, tier: rec.tier, expiresAt: rec.expiresAt, remainingMs: rem, status, deviceId: rec.deviceId || "", createdAt: rec.createdAt || 0 });
      }
      items.sort((a, b) => (b.createdAt || b.expiresAt) - (a.createdAt || a.expiresAt));
      return new Response(JSON.stringify({ stats, items }), { headers: { "Content-Type": "application/json" } });
    }

    if (url.pathname === "/admin/update" && request.method === "POST") {
      try {
        const body = await request.json();
        const cleanCode = String(body.code || "").trim().toUpperCase();
        const key = "vip_" + cleanCode;
        const rec = await this.ctx.storage.get(key);
        if (!rec) return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });

        if (body.action === "delete") {
          await this.ctx.storage.delete(key);
          for (const s of this.sockets) {
            if (s.vipCode === cleanCode) {
              s.tier = "free";
              s.vipCode = "";
              this.safeSend(s.ws, {
                type: "vip_status",
                active: false,
                tier: "free",
                expiresAt: 0,
                code: "",
                error: "تم حذف هذا الاشتراك من الإدارة"
              });
            }
          }
          return new Response(JSON.stringify({ ok: true, deleted: true }), { headers: { "Content-Type": "application/json" } });
        }

        const now = Date.now();
        if (body.action === "revoke") {
          rec.revoked = true;
          rec.expiresAt = 0;
        } else if (body.action === "add_days") {
          rec.revoked = false;
          const base = Math.max(now, rec.expiresAt || now);
          rec.expiresAt = Math.max(0, base + (Number(body.days) || 0) * 86400_000);
        } else if (body.action === "set_days") {
          rec.revoked = false;
          rec.expiresAt = now + Math.max(0, Number(body.days) || 0) * 86400_000;
        } else if (body.action === "set_tier" && ["vip", "plus", "premium"].includes(body.tier)) {
          rec.tier = body.tier;
        }
        await this.ctx.storage.put(key, rec);

        const active = !rec.revoked && rec.expiresAt > now;
        for (const s of this.sockets) {
          if (s.vipCode === cleanCode) {
            s.tier = active ? rec.tier : "free";
            this.safeSend(s.ws, {
              type: "vip_status",
              active,
              tier: s.tier,
              expiresAt: rec.expiresAt,
              code: active ? cleanCode : "",
              error: active ? "" : "تم تحديث أو إلغاء اشتراكك من الإدارة"
            });
          }
        }
        return new Response(JSON.stringify({ ok: true, rec }), { headers: { "Content-Type": "application/json" } });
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
      vipCode: "",
      deviceId: "",
      myGender: "any",
      hobbies: [],
      filterCountry: "any",
      filterGender: "any",
      waitingSince: 0,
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
        att.vipCode = res.active ? res.code : "";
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
              s.vipCode = res.rewardCode;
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
        await this.enqueueOrMatch(att);
        return;
      }

      if (data.type === "stop") {
        this.removeWaiting(att);
        this.leaveCurrentPair(att, true);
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

  canPair(a, b, now) {
    if (a === b) return { ok: false, score: -1 };
    if (a.ipHash !== b.ipHash) {
      const pairKey = [a.ipHash, b.ipHash].sort().join(":");
      const cd = this.cooldowns.get(pairKey);
      if (cd && cd > now) return { ok: false, score: -1 };
    }

    const aStrict = (now - (a.waitingSince || now)) < VIP_PRIORITY_WINDOW_MS;
    const bStrict = (now - (b.waitingSince || now)) < VIP_PRIORITY_WINDOW_MS;

    const aCountryMiss = a.filterCountry !== "any" && b.country !== a.filterCountry;
    const aGenderMiss = a.filterGender !== "any" && (b.genderFlagged || b.myGender !== a.filterGender);
    if (aStrict && (aCountryMiss || aGenderMiss)) return { ok: false, score: -1 };

    const bCountryMiss = b.filterCountry !== "any" && a.country !== b.filterCountry;
    const bGenderMiss = b.filterGender !== "any" && (a.genderFlagged || a.myGender !== b.filterGender);
    if (bStrict && (bCountryMiss || bGenderMiss)) return { ok: false, score: -1 };

    let score = 0;
    if (a.filterCountry !== "any" && !aCountryMiss) score += 30;
    if (a.filterGender !== "any" && !aGenderMiss) score += 30;
    if (b.filterCountry !== "any" && !bCountryMiss) score += 30;
    if (b.filterGender !== "any" && !bGenderMiss) score += 30;
    if (a.filterCountry === "any" && b.filterCountry === "any" && a.region === b.region) score += 2;

    const common = a.hobbies.filter(h => b.hobbies.includes(h));
    score += common.length * 10;
    score += TIER_RANK[b.tier] * 5;
    return { ok: true, score, common, aFallback: aCountryMiss || aGenderMiss, bFallback: bCountryMiss || bGenderMiss };
  }

  pairUsers(me, peer, res) {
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
      commonHobbies: res.common,
      fallbackMatch: Boolean(res.aFallback)
    });
    this.safeSend(peer.ws, {
      type: "matched",
      country: me.country,
      role: "callee",
      partnerTier: me.tier,
      commonHobbies: res.common,
      fallbackMatch: Boolean(res.bFallback)
    });
  }

  async scheduleNextAlarm(now) {
    let soonest = Infinity;
    for (const w of this.waiting) {
      if ((w.filterCountry !== "any" || w.filterGender !== "any") && (now - w.waitingSince) < VIP_PRIORITY_WINDOW_MS) {
        const t = w.waitingSince + VIP_PRIORITY_WINDOW_MS + 150;
        if (t < soonest) soonest = t;
      }
    }
    if (soonest < Infinity) {
      try { await this.ctx.storage.setAlarm(soonest); } catch {}
    }
  }

  async alarm() {
    const now = Date.now();
    for (const [k, exp] of this.cooldowns.entries()) {
      if (exp <= now) this.cooldowns.delete(k);
    }
    this.waiting = this.waiting.filter(w => w.ws.readyState === 1);
    this.waiting.sort((a, b) => (TIER_RANK[b.tier] - TIER_RANK[a.tier]) || (a.waitingSince - b.waitingSince));

    let i = 0;
    while (i < this.waiting.length) {
      const me = this.waiting[i];
      let bestIdx = -1, bestRes = null;
      for (let j = i + 1; j < this.waiting.length; j++) {
        const cand = this.waiting[j];
        const res = this.canPair(me, cand, now);
        if (res.ok && (!bestRes || res.score > bestRes.score)) {
          bestRes = res; bestIdx = j;
        }
      }
      if (bestIdx !== -1) {
        const peer = this.waiting.splice(bestIdx, 1)[0];
        this.waiting.splice(i, 1);
        this.pairUsers(me, peer, bestRes);
      } else {
        i++;
      }
    }
    await this.scheduleNextAlarm(now);
  }

  async enqueueOrMatch(me) {
    this.removeWaiting(me);
    const now = Date.now();
    me.waitingSince = now;
    this.waiting = this.waiting.filter(w => w.ws.readyState === 1);

    let bestIdx = -1, bestRes = null;
    for (let i = 0; i < this.waiting.length; i++) {
      const cand = this.waiting[i];
      const res = this.canPair(me, cand, now);
      if (res.ok && (!bestRes || res.score > bestRes.score)) {
        bestRes = res; bestIdx = i;
      }
    }

    if (bestIdx !== -1) {
      const peer = this.waiting.splice(bestIdx, 1)[0];
      this.pairUsers(me, peer, bestRes);
    } else {
      this.waiting.push(me);
      this.waiting.sort((a, b) => (TIER_RANK[b.tier] - TIER_RANK[a.tier]) || (a.waitingSince - b.waitingSince));
      this.safeSend(me.ws, { type: "waiting" });
      await this.scheduleNextAlarm(now);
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
