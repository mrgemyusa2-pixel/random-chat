const APP_KEY = "sodfa_app_2026_cf_shield";
const ADMIN_FAILS = new Map();

async function hmacHex(secret, msg) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function signAdminToken(secret) {
  const exp = Date.now() + 12 * 3600_000;
  const sig = await hmacHex(secret, String(exp));
  return `${exp}.${sig}`;
}

async function verifyAdminCookie(secret, cookieHdr) {
  if (!secret || !cookieHdr) return false;
  const m = cookieHdr.match(/(?:^|;\s*)sodfa_adm=([^;]+)/);
  if (!m) return false;
  const parts = m[1].split(".");
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!exp || exp <= Date.now()) return false;
  const expected = await hmacHex(secret, String(exp));
  if (expected.length !== parts[1].length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts[1].charCodeAt(i);
  return diff === 0;
}

function adminLoginHtml() {
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>تسجيل دخول الإدارة - صدفة</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#06070d;color:#f8fafc;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px}
.box{background:#121528;border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:22px;width:100%;max-width:360px;text-align:center}
h1{font-size:18px;margin-bottom:8px}
p{font-size:12.5px;color:#94a3b8;margin-bottom:14px;line-height:1.6}
input,button{width:100%;height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.15);background:#1b203b;color:#fff;font-size:14px;padding:0 12px;font-family:inherit}
button{background:linear-gradient(135deg,#2563eb,#7c3aed,#ec4899);border:none;font-weight:800;margin-top:12px;cursor:pointer}
.err{margin-top:10px;color:#f87171;font-size:12.5px;min-height:18px}
</style></head><body>
<div class="box">
  <h1>لوحة إدارة صدفة 🔒</h1>
  <p>أدخل كلمة مرور الإدارة للمتابعة</p>
  <form id="f">
    <input id="pw" type="password" placeholder="كلمة المرور..." autocomplete="current-password" required/>
    <button type="submit">دخول</button>
  </form>
  <div class="err" id="err"></div>
</div>
<script>
document.getElementById("f").onsubmit=async(e)=>{
  e.preventDefault();
  const pw=document.getElementById("pw").value;
  const err=document.getElementById("err");
  err.textContent="";
  const r=await fetch("/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:pw})});
  if(r.ok){ location.reload(); return; }
  const d=await r.json().catch(()=>({}));
  err.textContent=d.error||"كلمة المرور غير صحيحة";
};
</script></body></html>`;
}

const ARAB_COUNTRIES = new Set([
  "EG","SA","AE","KW","QA","BH","OM","JO","PS","LB","SY","IQ",
  "YE","SD","LY","TN","DZ","MA","MR","SO","DJ","KM"
]);

const COOLDOWN_MS = 90_000;
const VIP_PRIORITY_WINDOW_MS = 6_000;
const REPORT_WINDOW_MS = 24 * 3600_000;
const REPORTS_TO_BAN = 4;
const BAN_DURATIONS = [15 * 60_000, 2 * 3600_000, 24 * 3600_000, -1];
const BAD_WORDS = ["كسم", "شرموط", "متناك", "خول", "عرص", "زبي", "نيك", "قحب", "منيوك"];
const LINK_RE = /(https?:\/\/|www\.|t\.me\/|wa\.me\/|bit\.ly\/)/i;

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

function adminHtml(origin) {
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>إدارة صدفة VIP وفك الحظر</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#06070d;color:#f8fafc;font-family:system-ui,sans-serif;padding:16px;max-width:660px;margin:0 auto}
.card{background:#121528;border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:16px;margin-bottom:14px}
h1{font-size:17px;margin-bottom:10px}
.stats{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:10px}
.stat{background:#191d36;border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:10px;text-align:center}
.stat b{display:block;font-size:20px;color:#38bdf8}
.stat span{font-size:11.5px;color:#94a3b8}
label{display:block;font-size:12px;color:#94a3b8;margin:8px 0 4px}
select,input,button{width:100%;height:41px;border-radius:11px;border:1px solid rgba(255,255,255,.15);background:#1b203b;color:#fff;font-size:13.5px;padding:0 12px;font-family:inherit}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.btn-main{background:linear-gradient(135deg,#2563eb,#7c3aed,#ec4899);border:none;font-weight:800;margin-top:12px;cursor:pointer}
.btn-ok{background:linear-gradient(135deg,#059669,#10b981);border:none;font-weight:800;margin-top:10px;cursor:pointer}
.out{margin-top:12px;padding:12px;border-radius:11px;background:#0b1220;border:1px dashed #38bdf8;text-align:center;font-size:16px;font-weight:900;letter-spacing:1px;display:none;user-select:all}
.tabs{display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap}
.tab{flex:1;min-width:66px;height:34px;border-radius:9px;background:#1b203b;border:1px solid rgba(255,255,255,.1);color:#94a3b8;font-size:12px;font-weight:700;cursor:pointer}
.tab.active{background:#2563eb;color:#fff;border-color:transparent}
.item{background:#171b31;border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px;margin-bottom:10px}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.code{font-weight:900;font-size:14.5px;letter-spacing:.6px;color:#38bdf8;user-select:all}
.badge{font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px}
.b-vip{background:rgba(245,158,11,.2);color:#fbbf24}.b-plus{background:rgba(56,189,248,.2);color:#38bdf8}.b-premium{background:rgba(236,72,153,.25);color:#f9a8d4}
.b-ok{background:rgba(16,185,129,.2);color:#34d399}.b-wait{background:rgba(148,163,184,.2);color:#cbd5e1}.b-dead{background:rgba(239,68,68,.2);color:#f87171}
.meta{font-size:11.5px;color:#94a3b8;margin:6px 0 8px;line-height:1.6}
.cust{color:#e2e8f0;font-weight:700}
.acts{display:flex;gap:6px;flex-wrap:wrap}
.acts button{width:auto;flex:1;min-width:60px;height:32px;font-size:11.5px;font-weight:700;cursor:pointer;padding:0 8px}
.btn-warn{background:rgba(245,158,11,.18);border-color:rgba(245,158,11,.4);color:#fbbf24}
.btn-del{background:rgba(239,68,68,.22);border-color:rgba(239,68,68,.45);color:#f87171}
</style></head><body>
<div class="card">
  <div class="row" style="margin-bottom:10px"><h1 style="margin:0">إحصائيات الاشتراكات</h1><button id="btn-logout" style="width:auto;height:32px;padding:0 12px;font-size:12px;background:rgba(239,68,68,.2);border-color:rgba(239,68,68,.4);color:#f87171">خروج</button></div>
  <div class="stats">
    <div class="stat"><b id="st-active">0</b><span>مشتركين مفعلين الآن</span></div>
    <div class="stat"><b id="st-unused">0</b><span>أكواد جاهزة لم تُستخدم</span></div>
    <div class="stat"><b id="st-tiers">0 / 0 / 0</b><span>عادي / Plus / Premium</span></div>
    <div class="stat"><b id="st-expired">0</b><span>منتهي أو ملغي</span></div>
  </div>
</div>

<div class="card">
  <h1>إنشاء كود VIP جديد (مع بيانات العميل)</h1>
  <div class="grid2">
    <div><label>اختر الباقة</label>
      <select id="tier">
        <option value="vip">⭐ VIP العادي (2$)</option>
        <option value="plus">💎 VIP Plus (3$)</option>
        <option value="premium">👑 VIP Premium (5$)</option>
      </select>
    </div>
    <div><label>المدة</label>
      <select id="days">
        <option value="30">شهر (30 يوم)</option>
        <option value="7">أسبوع (7 أيام)</option>
        <option value="1">تجربة (24 ساعة)</option>
        <option value="90">3 شهور (90 يوم)</option>
      </select>
    </div>
  </div>
  <div class="grid2">
    <div><label>اسم العميل (اختياري)</label><input id="cname" placeholder="مثال: أحمد محمد"/></div>
    <div><label>رقم الهاتف (اختياري)</label><input id="cphone" placeholder="مثال: 01012345678"/></div>
  </div>
  <button class="btn-main" id="go">توليد كود VIP جديد</button>
  <div class="out" id="out"></div>
</div>

<div class="card">
  <h1>أكواد فك الحظر المدفوعة (3$)</h1>
  <p style="font-size:12px;color:#94a3b8;margin-bottom:8px">لما شخص محظور يحولك رسوم فك الحظر، ولّدله كود فك حظر يكتبه في شاشة الحظر:</p>
  <button class="btn-ok" id="go-unban">توليد كود فك حظر (UNBAN)</button>
  <div class="out" id="out-unban"></div>
</div>

<div class="card">
  <div class="row" style="margin-bottom:10px">
    <h1 style="margin:0">المحظورون حالياً (<span id="bans-cnt">0</span>)</h1>
    <button id="btn-ref-bans" style="width:auto;height:32px;padding:0 12px;font-size:12px">تحديث الحظر</button>
  </div>
  <div id="bans-list" style="font-size:12px;color:#94a3b8">جاري التحميل...</div>
</div>

<div class="card">
  <div class="row" style="margin-bottom:10px">
    <h1 style="margin:0">إدارة المشتركين والأكواد</h1>
    <button id="btn-ref" style="width:auto;height:32px;padding:0 12px;font-size:12px">تحديث</button>
  </div>
  <input id="q" placeholder="ابحث بالكود أو اسم العميل أو رقم الهاتف..." style="margin-bottom:10px"/>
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
let allItems=[], curFilter="all";
const TNAME={vip:"⭐ VIP",plus:"💎 Plus",premium:"👑 Premium"};
const TCLS={vip:"b-vip",plus:"b-plus",premium:"b-premium"};

function fmtRem(ms){
  if(ms<=0) return "منتهي";
  const d=Math.floor(ms/86400000), h=Math.floor((ms%86400000)/3600000);
  return d>0 ? (d+" يوم و "+h+" ساعة") : (Math.max(1,h)+" ساعة");
}

async function loadList(){
  const r=await fetch(BASE+"/admin/list");
  const d=await r.json();
  allItems=d.items||[];
  document.getElementById("st-active").textContent=d.stats.totalActive;
  document.getElementById("st-unused").textContent=d.stats.unused;
  document.getElementById("st-tiers").textContent=d.stats.vip+" / "+d.stats.plus+" / "+d.stats.premium;
  document.getElementById("st-expired").textContent=d.stats.expired;
  render();
}

function render(){
  const q=document.getElementById("q").value.trim().toLowerCase();
  const list=document.getElementById("list");
  const filtered=allItems.filter(it=>{
    if(q){
      const hay=(it.code+" "+(it.customerName||"")+" "+(it.customerPhone||"")).toLowerCase();
      if(!hay.includes(q)) return false;
    }
    if(curFilter==="active") return it.status==="active";
    if(curFilter==="unused") return it.status==="unused";
    if(curFilter==="dead") return it.status==="expired"||it.status==="revoked";
    return true;
  });
  if(!filtered.length){ list.innerHTML="<div style='color:#94a3b8;text-align:center;padding:16px'>لا توجد نتائج</div>"; return; }
  list.innerHTML=filtered.map(it=>{
    const stTxt=it.status==="active"?"مفعل":it.status==="unused"?"لم يُستخدم":it.status==="revoked"?"ملغي":"منتهي";
    const stCls=it.status==="active"?"b-ok":it.status==="unused"?"b-wait":"b-dead";
    const cust=(it.customerName||it.customerPhone) ? ('<div class="cust">العميل: '+(it.customerName||"-")+' • هاتف: '+(it.customerPhone||"-")+'</div>') : '';
    return '<div class="item">'+
      '<div class="row"><span class="code">'+it.code+'</span><div><span class="badge '+TCLS[it.tier]+'">'+TNAME[it.tier]+'</span> <span class="badge '+stCls+'">'+stTxt+'</span></div></div>'+
      '<div class="meta">'+cust+'المتبقي: <b>'+fmtRem(it.remainingMs)+'</b>'+(it.deviceId?' • جهاز: '+it.deviceId.slice(0,12)+'...':' • غير مربوط بجهاز')+'</div>'+
      '<div class="acts">'+
        '<button onclick="upd(&apos;'+it.code+'&apos;,&apos;add_days&apos;,7)">+7 أيام</button>'+
        '<button onclick="upd(&apos;'+it.code+'&apos;,&apos;add_days&apos;,-7)">-7 أيام</button>'+
        '<button onclick="askDays(&apos;'+it.code+'&apos;)">المدة</button>'+
        '<button onclick="editCust(&apos;'+it.code+'&apos;)">العميل</button>'+
        '<button onclick="upd(&apos;'+it.code+'&apos;,&apos;unbind&apos;,0)">فك الجهاز</button>'+
        '<button class="btn-warn" onclick="upd(&apos;'+it.code+'&apos;,&apos;revoke&apos;,0)">إلغاء</button>'+
        '<button class="btn-del" onclick="upd(&apos;'+it.code+'&apos;,&apos;delete&apos;,0)">حذف</button>'+
      '</div></div>';
  }).join("");
}

async function upd(code,action,days,extra){
  if(action==="revoke" && !confirm("إلغاء الكود "+code+" فوراً؟")) return;
  if(action==="delete" && !confirm("حذف الكود "+code+" نهائياً؟")) return;
  if(action==="unbind" && !confirm("فك ارتباط الكود "+code+" عن الجهاز الحالي؟")) return;
  await fetch(BASE+"/admin/update",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(Object.assign({code,action,days},extra||{}))
  });
  loadList();
}

function askDays(code){
  const v=prompt("عدد الأيام المتبقية الجديدة:");
  if(v===null) return;
  const n=Number(v);
  if(isNaN(n)||n<0) return alert("رقم غير صحيح");
  upd(code,"set_days",n);
}

function editCust(code){
  const name=prompt("اسم العميل الجديد:");
  if(name===null) return;
  const phone=prompt("رقم هاتف العميل:");
  if(phone===null) return;
  upd(code,"set_customer",0,{customerName:name,customerPhone:phone});
}

document.getElementById("go").onclick=async()=>{
  const tier=document.getElementById("tier").value;
  const days=Number(document.getElementById("days").value);
  const customerName=document.getElementById("cname").value.trim();
  const customerPhone=document.getElementById("cphone").value.trim();
  const r=await fetch(BASE+"/admin/create",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({tier,days,customerName,customerPhone})
  });
  const d=await r.json();
  const out=document.getElementById("out");
  out.style.display="block";
  out.textContent=d.code?d.code:"خطأ: "+(d.error||"فشل");
  document.getElementById("cname").value="";
  document.getElementById("cphone").value="";
  loadList();
};

document.getElementById("go-unban").onclick=async()=>{
  const r=await fetch(BASE+"/admin/unban-code",{method:"POST"});
  const d=await r.json();
  const out=document.getElementById("out-unban");
  out.style.display="block";
  out.textContent=d.code?d.code:"خطأ";
};

async function loadBans(){
  const r=await fetch(BASE+"/admin/bans");
  const d=await r.json();
  const bans=d.bans||[];
  document.getElementById("bans-cnt").textContent=bans.length;
  const el=document.getElementById("bans-list");
  if(!bans.length){ el.innerHTML="<div style='color:#94a3b8;text-align:center;padding:10px'>لا يوجد محظورون حالياً</div>"; return; }
  el.innerHTML=bans.map(b=>{
    const rem=b.banUntil===-1?"حظر دائم":fmtRem(b.banUntil-Date.now());
    return '<div class="item"><div class="row"><span class="code">'+b.banId+'</span><span class="badge b-dead">مستوى '+(b.level||1)+' • '+rem+'</span></div>'+
      '<div class="meta">السبب: '+(b.reason||"-")+'</div>'+
      '<div class="acts"><button class="btn-ok" onclick="unbanDirect(&apos;'+b.banId+'&apos;)">فك الحظر الآن</button></div></div>';
  }).join("");
}
async function unbanDirect(banId){
  if(!confirm("فك الحظر عن "+banId+" فوراً؟")) return;
  await fetch(BASE+"/admin/unban-direct",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({banId})});
  loadBans();
}
document.getElementById("btn-ref-bans").onclick=loadBans;
document.getElementById("btn-ref").onclick=loadList;
document.getElementById("q").oninput=render;
document.querySelectorAll(".tab").forEach(t=>t.onclick=()=>{
  document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active"));
  t.classList.add("active"); curFilter=t.dataset.f; render();
});
document.getElementById("btn-logout").onclick=async()=>{ await fetch(BASE+"/admin/logout",{method:"POST"}); location.reload(); };
loadList();
loadBans();
</script></body></html>`;
}

function downloadHtml() {
  const apkUrl = "https://github.com/mrgemyusa2-pixel/random-chat-app/releases/latest/download/sodfa.apk";
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>تحميل تطبيق صدفة | SODFA APK</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:radial-gradient(circle at 20% 10%,rgba(124,58,237,.25),transparent 45%),radial-gradient(circle at 85% 20%,rgba(236,72,153,.18),transparent 42%),#06070d;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;min-height:100vh;padding:20px 16px;display:flex;align-items:center;justify-content:center}
.wrap{width:100%;max-width:440px;display:flex;flex-direction:column;gap:14px}
.card{background:rgba(16,19,36,.82);border:1px solid rgba(255,255,255,.12);border-radius:22px;padding:20px;backdrop-filter:blur(14px)}
.hero{text-align:center;border-color:rgba(124,58,237,.35);background:linear-gradient(160deg,rgba(124,58,237,.18),rgba(37,99,235,.12),rgba(236,72,153,.08))}
.logo{width:64px;height:64px;margin:0 auto 12px;border-radius:18px;background:linear-gradient(135deg,#2563eb,#7c3aed,#ec4899);display:flex;align-items:center;justify-content:center;box-shadow:0 0 28px rgba(236,72,153,.35)}
h1{font-size:24px;font-weight:900;margin-bottom:6px}
.sub{font-size:13.5px;color:#94a3b8;line-height:1.65;margin-bottom:14px}
.pill{display:inline-block;font-size:11px;font-weight:800;padding:4px 12px;border-radius:999px;background:rgba(56,189,248,.14);color:#38bdf8;border:1px solid rgba(56,189,248,.3);margin-bottom:12px}
.btn-dl{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:54px;border-radius:16px;background:linear-gradient(135deg,#2563eb,#7c3aed,#ec4899);color:#fff;font-size:16.5px;font-weight:900;text-decoration:none;box-shadow:0 10px 26px rgba(124,58,237,.38)}
.btn-wa{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;border-radius:13px;background:linear-gradient(135deg,#16a34a,#22c55e);color:#fff;font-size:13.5px;font-weight:800;text-decoration:none;margin-top:10px}
.note{font-size:11.5px;color:#94a3b8;margin-top:10px}
h2{font-size:15px;font-weight:900;margin-bottom:10px}
.list{list-style:none;display:flex;flex-direction:column;gap:8px;font-size:13px;color:#cbd5e1;line-height:1.6}
.steps{display:flex;flex-direction:column;gap:8px;font-size:12.5px;color:#94a3b8;line-height:1.6}
.steps b{color:#f8fafc}
</style></head><body>
<div class="wrap">
  <div class="card hero">
    <div class="logo"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></div>
    <span class="pill">تطبيق أندرويد • مجاني • بدون تسجيل</span>
    <h1>تطبيق صدفة | SODFA</h1>
    <p class="sub">دردشة نصية عشوائية فورية مع أشخاص من بلدك أو حول العالم بدون حسابات، بدون رقم هاتف، وبخصوصية كاملة.</p>
    <a class="btn-dl" href="${apkUrl}">⬇ تحميل التطبيق الآن (APK)</a>
    <div class="note">إصدار أندرويد الرسمي • تحميل مباشر وآمن</div>
  </div>
  <div class="card">
    <h2>مميزات التطبيق</h2>
    <ul class="list">
      <li>⚡ دخول فوري بضغطة واحدة بدون تسجيل أو إيميل</li>
      <li>🔒 لا يتم حفظ أي رسائل؛ بمجرد انتهاء الجلسة تختفي تماماً</li>
      <li>⭐ باقات VIP للمطابقة بالهوايات أو البلد أو الجنس</li>
    </ul>
  </div>
  <div class="card">
    <h2>طريقة التثبيت في 3 خطوات</h2>
    <div class="steps">
      <div><b>1.</b> اضغط على زر <b>تحميل التطبيق الآن (APK)</b> بالأعلى.</div>
      <div><b>2.</b> بعد انتهاء التحميل افتح الملف من شريط الإشعارات.</div>
      <div><b>3.</b> إذا طلب الهاتف الإذن، فعّل خيار <b>السماح من هذا المصدر</b> ثم اضغط تثبيت.</div>
    </div>
    <a class="btn-wa" href="https://wa.me/201043259575" target="_blank" rel="noopener noreferrer">💬 مساعدة أو دعم عبر واتساب</a>
  </div>
</div></body></html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/admin")) {
      const adminSecret = env.ADMIN_KEY;
      if (!adminSecret) {
        return new Response("ADMIN_KEY is not configured in Cloudflare Secrets.", { status: 503 });
      }
      if (url.pathname === "/admin/login" && request.method === "POST") {
        const ip = request.headers.get("CF-Connecting-IP") || "0.0.0.0";
        const now = Date.now();
        const rec = ADMIN_FAILS.get(ip) || { count: 0, lockedUntil: 0 };
        if (rec.lockedUntil > now) {
          return new Response(JSON.stringify({ error: "محاولات كثيرة خاطئة، انتظر 15 دقيقة" }), { status: 429, headers: { "Content-Type": "application/json" } });
        }
        try {
          const body = await request.json();
          if (typeof body.password === "string" && body.password === adminSecret) {
            ADMIN_FAILS.delete(ip);
            const tok = await signAdminToken(adminSecret);
            return new Response(JSON.stringify({ ok: true }), {
              headers: {
                "Content-Type": "application/json",
                "Set-Cookie": `sodfa_adm=${tok}; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=43200`
              }
            });
          }
        } catch {}
        rec.count += 1;
        if (rec.count >= 5) { rec.lockedUntil = now + 15 * 60_000; rec.count = 0; }
        ADMIN_FAILS.set(ip, rec);
        return new Response(JSON.stringify({ error: "كلمة المرور غير صحيحة" }), { status: 403, headers: { "Content-Type": "application/json" } });
      }
      if (url.pathname === "/admin/logout" && request.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), {
          headers: {
            "Content-Type": "application/json",
            "Set-Cookie": "sodfa_adm=; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0"
          }
        });
      }
      const authed = await verifyAdminCookie(adminSecret, request.headers.get("Cookie"));
      if (!authed) {
        if (url.pathname === "/admin") {
          return new Response(adminLoginHtml(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
        }
        return new Response("Unauthorized", { status: 401 });
      }
      if (url.pathname === "/admin") {
        return new Response(adminHtml(url.origin), {
          headers: { "Content-Type": "text/html; charset=utf-8" }
        });
      }
      const id = env.MATCHMAKER.idFromName("global-v1");
      const stub = env.MATCHMAKER.get(id);
      return stub.fetch(request);
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      if (url.pathname === "/" || url.pathname === "/download") {
        return new Response(downloadHtml(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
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

  async hashStr(prefix, val) {
    const data = new TextEncoder().encode("sodfa_salt_" + prefix + "_" + val);
    const buf = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(buf)).slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
  }

  async getPenaltyRecord(ipHash, devHash, fpHash) {
    const keys = ["pen_ip_" + ipHash];
    if (devHash) keys.push("pen_dev_" + devHash);
    if (fpHash) keys.push("pen_fp_" + fpHash);

    let activeBan = null;
    for (const k of keys) {
      const rec = await this.ctx.storage.get(k);
      if (!rec) continue;
      const isBanned = rec.banUntil === -1 || rec.banUntil > Date.now();
      if (isBanned) {
        activeBan = rec;
        break;
      }
    }
    // Cross-link ban to all current identifiers so changing IP or clearing data can't bypass
    if (activeBan) {
      for (const k of keys) {
        await this.ctx.storage.put(k, activeBan);
      }
    }
    return activeBan;
  }

  async applyStrike(target, reporterKey, reason, severe = false) {
    const now = Date.now();
    const keys = ["pen_ip_" + target.ipHash];
    if (target.devHash) keys.push("pen_dev_" + target.devHash);
    if (target.fpHash) keys.push("pen_fp_" + target.fpHash);

    let rec = (await this.ctx.storage.get(keys[0])) || {
      banId: "BAN-" + target.ipHash.slice(0, 6).toUpperCase(),
      level: 0,
      banUntil: 0,
      reports: [],
      reason: ""
    };

    // Decay old reports > 24h for fairness
    rec.reports = (rec.reports || []).filter(r => now - r.ts < REPORT_WINDOW_MS);

    if (severe || !rec.reports.some(r => r.by === reporterKey)) {
      rec.reports.push({ by: reporterKey, ts: now, reason: reason || "مخالفة" });
      const threshold = severe ? 2 : REPORTS_TO_BAN;
      if (rec.reports.length >= threshold) {
        const dur = BAN_DURATIONS[Math.min(rec.level, BAN_DURATIONS.length - 1)];
        rec.level += 1;
        rec.banUntil = dur === -1 ? -1 : now + dur;
        rec.reason = reason || "بلاغات متعددة من المستخدمين";
        rec.reports = [];
      }
      for (const k of keys) await this.ctx.storage.put(k, rec);
    }
    return (rec.banUntil === -1 || rec.banUntil > now) ? rec : null;
  }

  async clearBanFor(att) {
    const keys = ["pen_ip_" + att.ipHash];
    if (att.devHash) keys.push("pen_dev_" + att.devHash);
    if (att.fpHash) keys.push("pen_fp_" + att.fpHash);
    for (const k of keys) {
      await this.ctx.storage.delete(k);
    }
  }

  async applyGenderMismatch(targetIpHash, reporterIpHash) {
    const key = "gm_" + targetIpHash;
    const now = Date.now();
    const rec = (await this.ctx.storage.get(key)) || { reporters: [], flaggedUntil: 0 };
    if (rec.flaggedUntil && rec.flaggedUntil <= now) {
      rec.reporters = [];
      rec.flaggedUntil = 0;
    }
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
    if (rec.deviceId && deviceId && rec.deviceId !== deviceId) {
      return { active: false, tier: "free", expiresAt: 0, error: "هذا الكود مفعل على جهاز آخر بالفعل" };
    }
    if (!rec.deviceId && deviceId) {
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
    if (ref.count >= 5 && !ref.rewardCode) {
      const code = genCode("SODFA");
      const expiresAt = Date.now() + 24 * 3600_000; // 24 hours reward
      await this.ctx.storage.put("vip_" + code, { tier: "vip", expiresAt, deviceId: ref.ownerDev, createdAt: Date.now(), customerName: "مكافأة السفير" });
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
        await this.ctx.storage.put("vip_" + code, {
          tier, expiresAt, deviceId: "", createdAt: Date.now(), revoked: false,
          customerName: String(body.customerName || "").slice(0, 60),
          customerPhone: String(body.customerPhone || "").slice(0, 30)
        });
        return new Response(JSON.stringify({ code, tier, days, expiresAt }), {
          headers: { "Content-Type": "application/json" }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: "bad_request" }), { status: 400 });
      }
    }

    if (url.pathname === "/admin/unban-code" && request.method === "POST") {
      const code = genCode("UNBAN");
      await this.ctx.storage.put("unban_" + code, { used: false, createdAt: Date.now() });
      return new Response(JSON.stringify({ code }), { headers: { "Content-Type": "application/json" } });
    }

    if (url.pathname === "/admin/bans") {
      const now = Date.now();
      const map = await this.ctx.storage.list({ prefix: "pen_" });
      const byId = new Map();
      for (const [, rec] of map.entries()) {
        if (!rec || !rec.banId) continue;
        if (rec.banUntil !== -1 && rec.banUntil <= now) continue;
        if (!byId.has(rec.banId)) byId.set(rec.banId, rec);
      }
      const bans = Array.from(byId.values()).sort((a, b) => (b.banUntil === -1 ? Infinity : b.banUntil) - (a.banUntil === -1 ? Infinity : a.banUntil));
      return new Response(JSON.stringify({ bans }), { headers: { "Content-Type": "application/json" } });
    }

    if (url.pathname === "/admin/unban-direct" && request.method === "POST") {
      try {
        const body = await request.json();
        const banId = String(body.banId || "").trim().toUpperCase();
        if (!banId) return new Response(JSON.stringify({ error: "missing_banId" }), { status: 400 });
        const map = await this.ctx.storage.list({ prefix: "pen_" });
        const delKeys = [];
        for (const [k, rec] of map.entries()) {
          if (rec && rec.banId === banId) delKeys.push(k);
        }
        for (const k of delKeys) await this.ctx.storage.delete(k);
        for (const s of this.sockets) {
          if (s.banId === banId) {
            s.banId = "";
            this.safeSend(s.ws, { type: "unban_result", ok: true, msg: "تم فك الحظر عنك من الإدارة" });
          }
        }
        this.broadcastOnline();
        return new Response(JSON.stringify({ ok: true, removed: delKeys.length }), { headers: { "Content-Type": "application/json" } });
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
        items.push({
          code, tier: rec.tier, expiresAt: rec.expiresAt, remainingMs: rem, status,
          deviceId: rec.deviceId || "", createdAt: rec.createdAt || 0,
          customerName: rec.customerName || "", customerPhone: rec.customerPhone || ""
        });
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
              s.tier = "free"; s.vipCode = "";
              this.safeSend(s.ws, { type: "vip_status", active: false, tier: "free", expiresAt: 0, code: "", error: "تم حذف هذا الاشتراك من الإدارة" });
            }
          }
          return new Response(JSON.stringify({ ok: true, deleted: true }), { headers: { "Content-Type": "application/json" } });
        }

        const now = Date.now();
        if (body.action === "revoke") {
          rec.revoked = true; rec.expiresAt = 0;
        } else if (body.action === "add_days") {
          rec.revoked = false;
          const base = Math.max(now, rec.expiresAt || now);
          rec.expiresAt = Math.max(0, base + (Number(body.days) || 0) * 86400_000);
        } else if (body.action === "set_days") {
          rec.revoked = false;
          rec.expiresAt = now + Math.max(0, Number(body.days) || 0) * 86400_000;
        } else if (body.action === "set_customer") {
          rec.customerName = String(body.customerName || "").slice(0, 60);
          rec.customerPhone = String(body.customerPhone || "").slice(0, 30);
        } else if (body.action === "unbind") {
          rec.deviceId = "";
        }
        await this.ctx.storage.put(key, rec);

        const active = !rec.revoked && rec.expiresAt > now && body.action !== "unbind";
        for (const s of this.sockets) {
          if (s.vipCode === cleanCode) {
            s.tier = active ? rec.tier : "free";
            if (!active) s.vipCode = "";
            this.safeSend(s.ws, {
              type: "vip_status", active, tier: s.tier, expiresAt: active ? rec.expiresAt : 0,
              code: active ? cleanCode : "",
              error: body.action === "unbind" ? "تم فك ربط الجهاز عن هذا الاشتراك من الإدارة" : (active ? "" : "تم تحديث أو إلغاء اشتراكك من الإدارة")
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
    const rawDid = (url.searchParams.get("did") || "").slice(0, 64);
    const rawFp = (url.searchParams.get("fp") || "").slice(0, 128);

    const ipHash = await this.hashStr("ip", ip);
    const devHash = rawDid ? await this.hashStr("dev", rawDid) : "";
    const fpHash = rawFp ? await this.hashStr("fp", rawFp) : "";

    let ban = await this.getPenaltyRecord(ipHash, devHash, fpHash);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const att = {
      ws: server, ipHash, devHash, fpHash, country, region,
      tier: "free", vipCode: "", deviceId: rawDid,
      myGender: "any", hobbies: [], filterCountry: "any", filterGender: "any",
      waitingSince: 0, pairStartedAt: 0, pairMsgs: 0, pairRole: "", game: null, unlocked: null,
      genderFlagged: await this.isGenderFlagged(ipHash), msgTimes: [],
      banId: ban ? ban.banId : "", lastMsgText: "", dupCount: 0
    };
    this.sockets.add(att);

    if (ban) {
      server.send(JSON.stringify({ type: "banned", until: ban.banUntil, level: ban.level, banId: ban.banId, reason: ban.reason || "مخالفة معايير المجتمع" }));
    } else {
      this.broadcastOnline();
    }

    server.addEventListener("message", async (ev) => {
      let data;
      try { data = JSON.parse(ev.data); } catch { return; }
      if (data.type === "ping") {
        server.send(JSON.stringify({ type: "pong" }));
        return;
      }

      if (data.type === "unban_with_code") {
        const uCode = String(data.code || "").trim().toUpperCase();
        const uRec = await this.ctx.storage.get("unban_" + uCode);
        if (!uRec || uRec.used) {
          server.send(JSON.stringify({ type: "unban_result", ok: false, msg: "كود فك الحظر غير صحيح أو مستخدم من قبل" }));
          return;
        }
        uRec.used = true;
        await this.ctx.storage.put("unban_" + uCode, uRec);
        await this.clearBanFor(att);
        ban = null;
        att.banId = "";
        server.send(JSON.stringify({ type: "unban_result", ok: true, msg: "تم فك الحظر بنجاح! يرجى الالتزام بقواعد التطبيق" }));
        this.broadcastOnline();
        return;
      }

      if (ban && ban.banUntil !== -1 && ban.banUntil <= Date.now()) {
        await this.clearBanFor(att);
        ban = null;
        att.banId = "";
      }
      if (data.type === "retry_ban_check") {
        ban = await this.getPenaltyRecord(att.ipHash, att.devHash, att.fpHash);
        if (!ban) {
          att.banId = "";
          server.send(JSON.stringify({ type: "unban_result", ok: true, msg: "انتهت مدة التقييد، أهلاً بك مجدداً" }));
          this.broadcastOnline();
        } else {
          att.banId = ban.banId;
          server.send(JSON.stringify({ type: "banned", until: ban.banUntil, level: ban.level, banId: ban.banId, reason: ban.reason || "مخالفة معايير المجتمع" }));
        }
        return;
      }
      if (ban) {
        att.banId = ban.banId;
        server.send(JSON.stringify({ type: "banned", until: ban.banUntil, level: ban.level, banId: ban.banId, reason: ban.reason || "مخالفة معايير المجتمع" }));
        return;
      }

      if (data.type === "auth_vip" || data.type === "activate_vip") {
        if (data.deviceId) {
          att.deviceId = String(data.deviceId).slice(0, 64);
          att.devHash = await this.hashStr("dev", att.deviceId);
        }
        const res = await this.verifyVip(data.code, att.deviceId);
        att.tier = res.active ? res.tier : "free";
        att.vipCode = res.active ? res.code : "";
        server.send(JSON.stringify({
          type: "vip_status", active: res.active, tier: att.tier, expiresAt: res.expiresAt,
          code: res.code || "", error: data.type === "activate_vip" ? (res.error || "") : ""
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
              s.tier = "vip"; s.vipCode = res.rewardCode;
              this.safeSend(s.ws, { type: "vip_status", active: true, tier: "vip", expiresAt: Date.now() + 24 * 3600_000, code: res.rewardCode, rewardUnlocked: true });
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

      if (data.type === "block_user") {
        const peer = this.pairs.get(att);
        if (peer && att.ipHash !== peer.ipHash) {
          const pairKey = [att.ipHash, peer.ipHash].sort().join(":");
          this.cooldowns.set(pairKey, Date.now() + 24 * 3600_000);
        }
        this.leaveCurrentPair(att, true);
        return;
      }

      if (data.type === "client_violation") {
        const kind = data.kind === "link" ? "link" : "profanity";
        const reason = kind === "link" ? "إرسال روابط مخالفة" : "ألفاظ مسيئة";
        const b = await this.applyStrike(att, "sys_" + kind, reason, true);
        if (b) {
          att.banId = b.banId;
          server.send(JSON.stringify({ type: "banned", until: b.banUntil, level: b.level, banId: b.banId, reason: b.reason }));
          this.leaveCurrentPair(att, true);
          server.close(1008, "Banned");
        }
        return;
      }

      if (data.type === "report" || data.type === "report_gender") {
        const peer = this.pairs.get(att);
        if (peer) {
          if (data.type === "report_gender") {
            await this.applyGenderMismatch(peer.ipHash, att.ipHash);
            peer.genderFlagged = await this.isGenderFlagged(peer.ipHash);
          } else {
            // Fairness: only count report if chat lasted >= 5s or at least 1 message was exchanged (including P2P)
            const interacted = (Date.now() - (peer.pairStartedAt || 0) >= 5000) || (peer.pairMsgs > 0) || (att.pairMsgs > 0) || (Number(data.msgCount) > 0);
            if (interacted) {
              const banned = await this.applyStrike(peer, att.ipHash, String(data.reason || "بلاغ من مستخدم").slice(0, 50), false);
              if (banned) {
                peer.banId = banned.banId;
                this.safeSend(peer.ws, { type: "banned", until: banned.banUntil, level: banned.level, banId: banned.banId, reason: banned.reason });
                peer.ws.close(1008, "Banned");
              }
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

      if (data.type === "unlock_feature") {
        const feat = data.feature;
        const reqRank = feat === "img" ? 1 : (feat === "voice" ? 2 : (feat === "call" ? 3 : 99));
        if ((TIER_RANK[att.tier] || 0) < reqRank) {
          this.safeSend(att.ws, { type: "sys_warn", text: "هذه الميزة تتطلب باقة VIP أعلى." });
          return;
        }
        if (att.unlocked && !att.unlocked[feat]) {
          att.unlocked[feat] = true;
          this.safeSend(att.ws, { type: "feature_unlocked", feature: feat, byTier: att.tier, by: "me" });
          this.safeSend(peer.ws, { type: "feature_unlocked", feature: feat, byTier: att.tier, by: "peer" });
        }
        return;
      }

      if (data.type === "lock_feature") {
        const feat = data.feature;
        const reqRank = feat === "img" ? 1 : (feat === "voice" ? 2 : (feat === "call" ? 3 : 99));
        if ((TIER_RANK[att.tier] || 0) < reqRank) {
          this.safeSend(att.ws, { type: "sys_warn", text: "هذه الميزة تتطلب باقة VIP أعلى." });
          return;
        }
        if (att.unlocked && att.unlocked[feat]) {
          att.unlocked[feat] = false;
          if (peer.unlocked) peer.unlocked[feat] = false;
          this.safeSend(att.ws, { type: "feature_locked", feature: feat, byTier: att.tier, by: "me" });
          this.safeSend(peer.ws, { type: "feature_locked", feature: feat, byTier: att.tier, by: "peer" });
        }
        return;
      }

      if (data.type === "media_img") {
        if (!att.unlocked || !att.unlocked.img) {
          this.safeSend(att.ws, { type: "sys_warn", text: "ميزة الصور غير مفعلة في هذه الجلسة." });
          return;
        }
        if (typeof data.data !== "string" || !data.data.startsWith("data:image/") || data.data.length > 450_000) return;
        att.pairMsgs += 1;
        this.safeSend(peer.ws, {
          type: "media_img",
          data: data.data,
          msgId: typeof data.msgId === "string" ? data.msgId.slice(0, 24) : "",
          replyTo: this.flipReply(data.replyTo)
        });
        return;
      }

      if (data.type === "media_voice") {
        if (!att.unlocked || !att.unlocked.voice) {
          this.safeSend(att.ws, { type: "sys_warn", text: "ميزة التسجيلات الصوتية غير مفعلة في هذه الجلسة." });
          return;
        }
        if (typeof data.data !== "string" || !data.data.startsWith("data:audio/") || data.data.length > 550_000) return;
        att.pairMsgs += 1;
        this.safeSend(peer.ws, {
          type: "media_voice",
          data: data.data,
          dur: Math.max(0, Math.min(60, Number(data.dur) || 0)),
          msgId: typeof data.msgId === "string" ? data.msgId.slice(0, 24) : "",
          replyTo: this.flipReply(data.replyTo)
        });
        return;
      }

      if (data.type === "call_ctrl" || data.type === "call_signal") {
        if ((!att.unlocked || !att.unlocked.call) && !(data.type === "call_ctrl" && (data.action === "end" || data.action === "reject"))) {
          this.safeSend(att.ws, { type: "sys_warn", text: "ميزة المكالمات الصوتية غير مفعلة في هذه الجلسة." });
          return;
        }
        this.safeSend(peer.ws, data);
        return;
      }

      if (data.type === "game") {
        this.handleGame(att, peer, data);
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
        const normMsg = clean.toLowerCase();
        if (normMsg === att.lastMsgText) { att.dupCount += 1; } else { att.lastMsgText = normMsg; att.dupCount = 1; }
        if (att.dupCount >= 2) {
          this.safeSend(att.ws, { type: "sys_warn", text: "يرجى عدم تكرار نفس الرسالة." });
          return;
        }
        if (LINK_RE.test(clean)) {
          this.safeSend(att.ws, { type: "sys_warn", text: "غير مسموح بإرسال الروابط للحماية." });
          const b = await this.applyStrike(att, "sys_link", "إرسال روابط مخالفة", true);
          if (b) { server.send(JSON.stringify({ type: "banned", until: b.banUntil, level: b.level, banId: b.banId, reason: b.reason })); server.close(1008, "Banned"); }
          return;
        }
        const lower = clean.toLowerCase();
        if (BAD_WORDS.some(w => lower.includes(w))) {
          this.safeSend(att.ws, { type: "sys_warn", text: "يرجى الالتزام بالاحترام العام." });
          const b = await this.applyStrike(att, "sys_profanity", "ألفاظ مسيئة", true);
          if (b) { server.send(JSON.stringify({ type: "banned", until: b.banUntil, level: b.level, banId: b.banId, reason: b.reason })); server.close(1008, "Banned"); }
          return;
        }
        att.pairMsgs += 1;
        this.safeSend(peer.ws, {
          type: "chat",
          text: clean,
          msgId: typeof data.msgId === "string" ? data.msgId.slice(0, 24) : "",
          replyTo: this.flipReply(data.replyTo)
        });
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
    const now = Date.now();
    me.pairStartedAt = now; peer.pairStartedAt = now;
    me.pairMsgs = 0; peer.pairMsgs = 0;
    me.pairRole = "caller"; peer.pairRole = "callee";
    me.game = null; peer.game = null;
    const unlocked = { img: false, voice: false, call: false };
    me.unlocked = unlocked; peer.unlocked = unlocked;
    this.pairs.set(me, peer);
    this.pairs.set(peer, me);
    if (me.ipHash !== peer.ipHash) {
      const pairKey = [me.ipHash, peer.ipHash].sort().join(":");
      this.cooldowns.set(pairKey, now + COOLDOWN_MS);
    }
    this.safeSend(me.ws, {
      type: "matched", country: peer.country, role: "caller",
      partnerTier: peer.tier, commonHobbies: res.common, fallbackMatch: Boolean(res.aFallback)
    });
    this.safeSend(peer.ws, {
      type: "matched", country: me.country, role: "callee",
      partnerTier: me.tier, commonHobbies: res.common, fallbackMatch: Boolean(res.bFallback)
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

  clearGameTimers(game) {
    if (!game) return;
    if (game.timer) { clearTimeout(game.timer); game.timer = null; }
    if (game.nextTimer) { clearTimeout(game.nextTimer); game.nextTimer = null; }
  }

  leaveCurrentPair(me, autoNotifyPeer) {
    const peer = this.pairs.get(me);
    if (me.game) this.clearGameTimers(me.game);
    me.game = null;
    me.unlocked = null;
    me.pairRole = "";
    if (!peer) return;
    if (peer.game) this.clearGameTimers(peer.game);
    peer.game = null;
    peer.unlocked = null;
    peer.pairRole = "";
    this.pairs.delete(me);
    this.pairs.delete(peer);
    if (autoNotifyPeer) {
      this.safeSend(peer.ws, { type: "partner_left_auto_search" });
    }
  }

  gameScoresFor(game, role) {
    const opp = role === "caller" ? "callee" : "caller";
    return {
      me: game.scores[role] || 0,
      peer: game.scores[opp] || 0,
      draws: game.scores.draws || 0
    };
  }

  checkXoWin(board) {
    const lines = [
      [0,1,2],[3,4,5],[6,7,8],
      [0,3,6],[1,4,7],[2,5,8],
      [0,4,8],[2,4,6]
    ];
    for (const [a,b,c] of lines) {
      if (board[a] && board[a] === board[b] && board[a] === board[c]) {
        return [a,b,c];
      }
    }
    return null;
  }

  scheduleTurnTimer(game, caller, callee) {
    this.clearGameTimers(game);
    game.timer = setTimeout(() => {
      if (caller.game !== game || callee.game !== game || this.pairs.get(caller) !== callee || game.status !== "playing") return;
      if (game.type === "xo") {
        const loserRole = game.turn;
        const winnerRole = loserRole === "caller" ? "callee" : "caller";
        game.status = "round_over";
        game.scores[winnerRole] += 1;
        const sendXoTimeout = (sock) => {
          this.safeSend(sock.ws, {
            type: "game", event: "xo_update",
            board: game.board, winLine: null,
            winner: winnerRole === sock.pairRole ? "me" : "peer",
            timeout: true,
            isMyTurn: false,
            scores: this.gameScoresFor(game, sock.pairRole),
            round: game.round,
            nextRoundMs: 2800
          });
        };
        sendXoTimeout(caller);
        sendXoTimeout(callee);
        this.scheduleNextRound(game, caller, callee);
      } else if (game.type === "rps") {
        const cPicked = game.picks.caller !== null;
        const ePicked = game.picks.callee !== null;
        let winnerRole = "draw";
        if (cPicked && !ePicked) { winnerRole = "caller"; game.scores.caller += 1; }
        else if (!cPicked && ePicked) { winnerRole = "callee"; game.scores.callee += 1; }
        else { game.scores.draws += 1; }
        game.status = "round_over";
        const sendRpsTimeout = (sock) => {
          const opp = sock.pairRole === "caller" ? "callee" : "caller";
          const rw = winnerRole === "draw" ? "draw" : (winnerRole === sock.pairRole ? "me" : "peer");
          this.safeSend(sock.ws, {
            type: "game", event: "rps_reveal",
            myPick: game.picks[sock.pairRole],
            peerPick: game.picks[opp],
            roundWinner: rw,
            timeout: true,
            scores: this.gameScoresFor(game, sock.pairRole),
            round: game.round,
            nextRoundMs: 2800
          });
        };
        sendRpsTimeout(caller);
        sendRpsTimeout(callee);
        this.scheduleNextRound(game, caller, callee);
      }
    }, 10_000);
  }

  scheduleNextRound(game, caller, callee) {
    if (game.nextTimer) clearTimeout(game.nextTimer);
    game.nextTimer = setTimeout(() => {
      if (caller.game !== game || callee.game !== game || this.pairs.get(caller) !== callee || game.status !== "round_over") return;
      this.startGameRound(game, caller, callee, false);
    }, 2800);
  }

  startGameRound(game, caller, callee, resetScores = false) {
    this.clearGameTimers(game);
    if (resetScores) {
      game.scores = { caller: 0, callee: 0, draws: 0 };
      game.round = 1;
    } else {
      game.round += 1;
    }
    game.status = "playing";
    if (game.type === "xo") {
      game.board = Array(9).fill("");
      game.turn = (game.round % 2 === 1) ? "caller" : "callee";
      const sendXo = (sock) => {
        const opp = sock.pairRole === "caller" ? "callee" : "caller";
        this.safeSend(sock.ws, {
          type: "game", event: "started", gameType: "xo",
          board: game.board,
          isMyTurn: game.turn === sock.pairRole,
          mySymbol: sock.pairRole === "caller" ? "X" : "O",
          peerSymbol: opp === "caller" ? "X" : "O",
          scores: this.gameScoresFor(game, sock.pairRole),
          round: game.round,
          turnMs: 10000
        });
      };
      sendXo(caller);
      sendXo(callee);
      this.scheduleTurnTimer(game, caller, callee);
    } else if (game.type === "rps") {
      game.picks = { caller: null, callee: null };
      const sendRps = (sock) => {
        this.safeSend(sock.ws, {
          type: "game", event: "started", gameType: "rps",
          round: game.round,
          scores: this.gameScoresFor(game, sock.pairRole),
          turnMs: 10000
        });
      };
      sendRps(caller);
      sendRps(callee);
      this.scheduleTurnTimer(game, caller, callee);
    }
  }

  handleGame(att, peer, data) {
    const action = data.action;
    const caller = att.pairRole === "caller" ? att : peer;
    const callee = att.pairRole === "caller" ? peer : att;

    if (action === "invite") {
      const gType = data.gameType === "xo" ? "xo" : (data.gameType === "rps" ? "rps" : "");
      if (!gType) return;
      if (att.game && (att.game.status === "pending" || att.game.status === "playing" || att.game.status === "round_over")) {
        this.safeSend(att.ws, { type: "sys_warn", text: "يوجد لعبة أو دعوة نشطة بالفعل." });
        return;
      }
      const game = {
        type: gType,
        status: "pending",
        inviterRole: att.pairRole,
        inviteeRole: peer.pairRole,
        round: 0,
        scores: { caller: 0, callee: 0, draws: 0 },
        board: [],
        turn: "caller",
        picks: { caller: null, callee: null },
        timer: null,
        nextTimer: null
      };
      att.game = game;
      peer.game = game;
      this.safeSend(att.ws, { type: "game", event: "invite_sent", gameType: gType });
      this.safeSend(peer.ws, { type: "game", event: "invite_received", gameType: gType });
      return;
    }

    const game = att.game;
    if (!game || peer.game !== game) return;

    if (action === "cancel" && game.status === "pending" && att.pairRole === game.inviterRole) {
      this.clearGameTimers(game);
      att.game = null; peer.game = null;
      this.safeSend(att.ws, { type: "game", event: "invite_declined", by: "me", gameType: game.type });
      this.safeSend(peer.ws, { type: "game", event: "invite_declined", by: "peer", gameType: game.type });
      return;
    }

    if (action === "decline" && game.status === "pending" && att.pairRole === game.inviteeRole) {
      this.clearGameTimers(game);
      att.game = null; peer.game = null;
      this.safeSend(att.ws, { type: "game", event: "invite_declined", by: "me", gameType: game.type });
      this.safeSend(peer.ws, { type: "game", event: "invite_declined", by: "peer", gameType: game.type });
      return;
    }

    if (action === "accept" && game.status === "pending" && att.pairRole === game.inviteeRole) {
      this.startGameRound(game, caller, callee, true);
      return;
    }

    if (action === "close") {
      this.clearGameTimers(game);
      const gType = game.type;
      const roundsPlayed = game.round || 0;
      const sendClosed = (sock, byMe) => {
        this.safeSend(sock.ws, {
          type: "game", event: "closed",
          by: byMe ? "me" : "peer",
          gameType: gType,
          roundsPlayed,
          scores: this.gameScoresFor(game, sock.pairRole)
        });
      };
      att.game = null; peer.game = null;
      sendClosed(att, true);
      sendClosed(peer, false);
      return;
    }

    if (game.status !== "playing") return;

    if (action === "move" && game.type === "xo") {
      if (game.turn !== att.pairRole) return;
      const cell = Number(data.cell);
      if (!Number.isInteger(cell) || cell < 0 || cell > 8 || game.board[cell] !== "") return;
      game.board[cell] = att.pairRole === "caller" ? "X" : "O";
      const winLine = this.checkXoWin(game.board);
      let winnerRole = null;
      if (winLine) {
        this.clearGameTimers(game);
        game.status = "round_over";
        winnerRole = att.pairRole;
        game.scores[winnerRole] += 1;
      } else if (!game.board.includes("")) {
        this.clearGameTimers(game);
        game.status = "round_over";
        winnerRole = "draw";
        game.scores.draws += 1;
      } else {
        game.turn = att.pairRole === "caller" ? "callee" : "caller";
        this.scheduleTurnTimer(game, caller, callee);
      }
      const sendUpdate = (sock) => {
        const w = !winnerRole ? null : (winnerRole === "draw" ? "draw" : (winnerRole === sock.pairRole ? "me" : "peer"));
        this.safeSend(sock.ws, {
          type: "game", event: "xo_update",
          board: game.board,
          winLine,
          winner: w,
          timeout: false,
          isMyTurn: game.status === "playing" && game.turn === sock.pairRole,
          scores: this.gameScoresFor(game, sock.pairRole),
          round: game.round,
          turnMs: winnerRole ? 0 : 10000,
          nextRoundMs: winnerRole ? 2800 : 0
        });
      };
      sendUpdate(att);
      sendUpdate(peer);
      if (winnerRole) this.scheduleNextRound(game, caller, callee);
      return;
    }

    if (action === "pick" && game.type === "rps") {
      const choice = data.choice;
      if (!["rock", "paper", "scissors"].includes(choice)) return;
      if (game.picks[att.pairRole] !== null) return;
      game.picks[att.pairRole] = choice;

      if (game.picks[peer.pairRole] === null) {
        this.safeSend(att.ws, { type: "game", event: "rps_waiting", pickedBy: "me", myPick: choice });
        this.safeSend(peer.ws, { type: "game", event: "rps_waiting", pickedBy: "peer" });
        return;
      }

      this.clearGameTimers(game);
      const cPick = game.picks.caller;
      const ePick = game.picks.callee;
      let winnerRole = "draw";
      if (cPick !== ePick) {
        const cWins = (cPick === "rock" && ePick === "scissors") ||
                      (cPick === "scissors" && ePick === "paper") ||
                      (cPick === "paper" && ePick === "rock");
        winnerRole = cWins ? "caller" : "callee";
        game.scores[winnerRole] += 1;
      } else {
        game.scores.draws += 1;
      }

      game.status = "round_over";

      const sendReveal = (sock) => {
        const opp = sock.pairRole === "caller" ? "callee" : "caller";
        const rw = winnerRole === "draw" ? "draw" : (winnerRole === sock.pairRole ? "me" : "peer");
        this.safeSend(sock.ws, {
          type: "game", event: "rps_reveal",
          myPick: game.picks[sock.pairRole],
          peerPick: game.picks[opp],
          roundWinner: rw,
          timeout: false,
          scores: this.gameScoresFor(game, sock.pairRole),
          round: game.round,
          nextRoundMs: 2800
        });
      };
      sendReveal(att);
      sendReveal(peer);
      this.scheduleNextRound(game, caller, callee);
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

  flipReply(raw) {
    if (!raw || typeof raw !== "object") return null;
    const text = typeof raw.text === "string" ? raw.text.trim().slice(0, 100) : "";
    const id = typeof raw.id === "string" ? raw.id.slice(0, 24) : "";
    if (!text && !id) return null;
    const sender = raw.sender === "me" ? "peer" : "me";
    return { id, text, sender };
  }

  safeSend(ws, obj) {
    try { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch {}
  }
}
