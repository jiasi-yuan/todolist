/* 后台适配层:登录界面 + 用 Supabase 实现页面需要的 db / user / downloads / dictation。
   页面代码通过 claude.use("db") 等读写数据,这里把它们接到 Supabase 上。 */
(function(){
  "use strict";
  var CFG = window.TODO_CONFIG || {};
  var sb = null, uid = null, userName = "", started = false, recovering = false;
  var readyRes, ready = new Promise(function(r){ readyRes = r; });
  var activeListFn = function(){ return ""; };

  // ---------------- 登录界面 ----------------
  var css = document.createElement("style");
  css.textContent =
    "#authOverlay{position:fixed;inset:0;z-index:100;background:var(--bg,#f6f5f1);display:flex;align-items:center;justify-content:center;padding:20px;color:var(--ink,#222);font-family:inherit}" +
    "#authOverlay .card{background:var(--card,#fff);border-radius:20px;padding:26px 22px;max-width:380px;width:100%;box-shadow:0 6px 30px rgba(0,0,0,.08)}" +
    "#authOverlay h2{margin:0 0 4px;font-size:22px}" +
    "#authOverlay .sub{color:var(--mute,#777);font-size:14px;margin-bottom:16px}" +
    "#authOverlay input{width:100%;box-sizing:border-box;font-size:16px;padding:11px 12px;margin-bottom:10px;border:1px solid var(--line,#ddd);border-radius:12px;background:var(--bg,#faf9f6);color:inherit}" +
    "#authOverlay button.go{width:100%;border:0;border-radius:12px;padding:12px;font-size:16px;font-weight:600;background:var(--acc,#2f6f4f);color:#fff;margin-top:4px}" +
    "#authOverlay button.go:disabled{opacity:.6}" +
    "#authOverlay .lnk{background:none;border:0;color:var(--acc,#2f6f4f);font-size:14px;padding:8px 2px}" +
    "#authOverlay .row{display:flex;justify-content:space-between;margin-top:6px}" +
    "#authOverlay .msg{font-size:14px;margin:8px 0;min-height:18px;color:#b4472f}" +
    "#authOverlay .msg.ok{color:var(--acc,#2f6f4f)}";
  document.head.appendChild(css);

  var overlay = null;
  function hideAuth(){ if(overlay){ overlay.remove(); overlay = null; } }
  function errText(e){
    var m = String((e && e.message) || e || "");
    if(/Invalid login credentials/i.test(m)) return "邮箱或密码不对。";
    if(/Email not confirmed/i.test(m)) return "这个邮箱还没有验证,请先查收验证邮件。";
    if(/already registered|already been registered/i.test(m)) return "这个邮箱已经注册过了,请直接登录。";
    if(/at least 6|Password should/i.test(m)) return "密码至少 6 位。";
    if(/rate limit|too many/i.test(m)) return "操作太频繁了,请过几分钟再试。";
    if(/valid email|invalid format/i.test(m)) return "邮箱格式不对。";
    if(/Failed to fetch|NetworkError|network/i.test(m)) return "网络连不上后台,请检查网络后再试。";
    return "出错了:" + m.slice(0, 80);
  }
  function showAuth(mode){
    hideAuth();
    overlay = document.createElement("div"); overlay.id = "authOverlay";
    var card = document.createElement("div"); card.className = "card"; overlay.appendChild(card);
    var h = document.createElement("h2"); h.textContent = "待办清单"; card.appendChild(h);
    var sub = document.createElement("div"); sub.className = "sub"; card.appendChild(sub);
    var nm = document.createElement("input"); nm.type = "text"; nm.placeholder = "你的名字(别人会看到)"; nm.maxLength = 20; nm.autocomplete = "name";
    var em = document.createElement("input"); em.type = "email"; em.placeholder = "邮箱"; em.autocomplete = "email";
    var pw = document.createElement("input"); pw.type = "password"; pw.placeholder = "密码(至少 6 位)"; pw.autocomplete = mode==="up" ? "new-password" : "current-password";
    var msg = document.createElement("div"); msg.className = "msg";
    var go = document.createElement("button"); go.type = "button"; go.className = "go";
    var row = document.createElement("div"); row.className = "row";
    var l1 = document.createElement("button"); l1.type = "button"; l1.className = "lnk";
    var l2 = document.createElement("button"); l2.type = "button"; l2.className = "lnk";
    if(mode==="in"){ sub.textContent = "登录后,就能和身边的人一起计划。"; [em, pw].forEach(function(x){ card.appendChild(x); }); go.textContent = "登录"; l1.textContent = "没有账号?注册"; l2.textContent = "忘记密码"; }
    if(mode==="up"){ sub.textContent = "注册一个账号。"; [nm, em, pw].forEach(function(x){ card.appendChild(x); }); go.textContent = "注册"; l1.textContent = "已有账号?登录"; }
    if(mode==="forgot"){ sub.textContent = "输入注册时的邮箱,我们会发一封重置密码的邮件。"; card.appendChild(em); go.textContent = "发送重置邮件"; l1.textContent = "返回登录"; }
    if(mode==="recover"){ sub.textContent = "设置新密码。"; pw.placeholder = "新密码(至少 6 位)"; pw.autocomplete = "new-password"; card.appendChild(pw); go.textContent = "保存新密码"; }
    card.appendChild(msg); card.appendChild(go);
    if(l1.textContent){ row.appendChild(l1); if(l2.textContent) row.appendChild(l2); card.appendChild(row); }
    l1.addEventListener("click", function(){ showAuth(mode==="in" ? "up" : "in"); });
    l2.addEventListener("click", function(){ showAuth("forgot"); });
    function say(t, ok){ msg.textContent = t; msg.className = "msg" + (ok ? " ok" : ""); }
    async function submit(){
      say(""); go.disabled = true;
      try{
        var e = em.value.trim(), p = pw.value;
        if(mode==="in"){
          if(!e || !p){ say("请填写邮箱和密码。"); return; }
          var r = await sb.auth.signInWithPassword({email:e, password:p}); if(r.error) throw r.error;
        } else if(mode==="up"){
          if(!nm.value.trim()){ say("请填一个名字。"); return; }
          if(!e || p.length < 6){ say("请填写邮箱,密码至少 6 位。"); return; }
          var r2 = await sb.auth.signUp({email:e, password:p, options:{data:{name:nm.value.trim()}}}); if(r2.error) throw r2.error;
          if(!r2.data.session){ say("注册成功!请查收验证邮件,点链接后再回来登录。", true); }
        } else if(mode==="forgot"){
          if(!e){ say("请填写邮箱。"); return; }
          var r3 = await sb.auth.resetPasswordForEmail(e, {redirectTo: location.origin + location.pathname}); if(r3.error) throw r3.error;
          say("重置邮件已发送,请查收。", true);
        } else if(mode==="recover"){
          if(p.length < 6){ say("密码至少 6 位。"); return; }
          var r4 = await sb.auth.updateUser({password:p}); if(r4.error) throw r4.error;
          recovering = false; var s = await sb.auth.getSession(); if(s.data.session) begin(s.data.session);
        }
      }catch(err){ say(errText(err)); }
      finally{ go.disabled = false; }
    }
    go.addEventListener("click", submit);
    [nm, em, pw].forEach(function(x){ x.addEventListener("keydown", function(ev){ if(ev.key==="Enter"){ ev.preventDefault(); submit(); } }); });
    document.body.appendChild(overlay);
  }
  function begin(sess){
    if(started) return; started = true;
    uid = sess.user.id;
    var md = sess.user.user_metadata || {};
    userName = md.name || String(sess.user.email || "").split("@")[0];
    hideAuth(); readyRes();
  }

  // ---------------- 数据层 ----------------
  var hubs = {}, TABLE_ORDER = {docs:["list_id","coll","id"], private_docs:["coll","id"], lists:["id"], list_members:["list_id","user_id"], list_requests:["list_id","user_id"]};
  function keyOf(t, r){
    if(t==="docs") return r.list_id + "|" + r.coll + "|" + r.id;
    if(t==="private_docs") return r.coll + "|" + r.id;
    if(t==="lists") return r.id;
    return r.list_id + "|" + r.user_id;
  }
  function ms(x){ var n = Date.parse(x); return isNaN(n) ? 0 : n; }
  function toDoc(t, r){
    if(t==="docs") return {id:r.id, data:function(){ return Object.assign({}, r.data, {listId:r.list_id}); }};
    if(t==="private_docs") return {id:r.id, data:function(){ return r.data; }};
    if(t==="lists") return {id:r.id, data:function(){ return {name:r.name, emoji:r.emoji, createdAt:ms(r.created_at), by:r.owner}; }};
    if(t==="list_members") return {id:r.user_id, data:function(){ return {id:r.user_id, role:r.role, listId:r.list_id, joinedAt:ms(r.joined_at)}; }};
    return {id:r.user_id, data:function(){ return {id:r.user_id, status:r.status, listId:r.list_id, at:ms(r.created_at)}; }};
  }
  function notify(h){
    if(h.t) return;
    h.t = setTimeout(function(){ h.t = 0; h.subs.slice().forEach(function(s){ s(); }); }, 30);
  }
  function hub(t){
    if(hubs[t]) return hubs[t];
    var h = hubs[t] = {table:t, rows:{}, subs:[], errs:[], loaded:false, started:false, t:0};
    h.fetch = async function(){
      var all = [], from = 0, size = 1000;
      for(;;){
        var q = sb.from(t).select("*");
        TABLE_ORDER[t].forEach(function(c){ q = q.order(c); });
        var r = await q.range(from, from + size - 1);
        if(r.error) throw r.error;
        all = all.concat(r.data || []);
        if(!r.data || r.data.length < size || from > 20000) break;
        from += size;
      }
      var next = {}; all.forEach(function(x){ next[keyOf(t, x)] = x; });
      h.rows = next; h.loaded = true; notify(h);
    };
    h.start = function(){
      if(h.started) return; h.started = true;
      h.fetch().catch(function(e){ h.errs.forEach(function(f){ try{ f && f(e); }catch(x){} }); });
      sb.channel("rt_" + t).on("postgres_changes", {event:"*", schema:"public", table:t}, function(p){
        var r = p.eventType==="DELETE" ? p.old : p.new; if(!r) return;
        if(p.eventType==="DELETE") delete h.rows[keyOf(t, r)]; else h.rows[keyOf(t, r)] = r;
        notify(h);
        if(t==="list_members" && r.user_id===uid) setTimeout(resync, 100);
      }).subscribe(function(status){
        if(status==="SUBSCRIBED" && h.loaded) h.fetch().catch(function(){});
      });
    };
    return h;
  }
  function resync(){ Object.keys(hubs).forEach(function(k){ if(hubs[k].started) hubs[k].fetch().catch(function(){}); }); }
  document.addEventListener("visibilitychange", function(){ if(!document.hidden && started) resync(); });
  window.addEventListener("online", function(){ if(started) resync(); });

  function must(r){ if(r && r.error) throw r.error; return r; }
  function findRow(h, coll, id, prefList){
    var hit = null;
    Object.keys(h.rows).forEach(function(k){
      var r = h.rows[k];
      if(r.coll===coll && r.id===id && (!hit || r.list_id===prefList)) hit = r;
    });
    return hit;
  }
  function strip(o){ var c = Object.assign({}, o); delete c.listId; return c; }

  function docRef(t, coll, id){
    var h = hub(t);
    return {
      set: async function(data){
        if(t==="docs"){
          var lid = data.listId || activeListFn(); if(!lid) throw new Error("no list");
          var row = {list_id:lid, coll:coll, id:id, data:strip(data), updated_at:new Date().toISOString()};
          h.rows[keyOf(t, row)] = row;
          try{ must(await sb.from("docs").upsert(row, {onConflict:"list_id,coll,id"})); }catch(e){ h.fetch().catch(function(){}); throw e; }
        } else if(t==="private_docs"){
          var prow = {owner:uid, coll:coll, id:id, data:data, updated_at:new Date().toISOString()};
          h.rows[keyOf(t, prow)] = prow;
          try{ must(await sb.from("private_docs").upsert(prow, {onConflict:"owner,coll,id"})); }catch(e2){ h.fetch().catch(function(){}); throw e2; }
        } else if(t==="lists"){
          if(h.rows[id]){ must(await sb.from("lists").update({name:data.name, emoji:data.emoji}).eq("id", id)); h.rows[id].name = data.name; h.rows[id].emoji = data.emoji; }
          else { must(await sb.from("lists").insert({id:id, name:data.name, emoji:data.emoji, owner:uid})); }
        } else throw new Error("read only");
      },
      update: async function(patch){
        if(t==="docs"){
          var cur = findRow(h, coll, id, patch.listId || activeListFn());
          if(!cur) throw new Error("not found");
          var merged = Object.assign({}, cur.data, strip(patch));
          cur.data = merged; cur.updated_at = new Date().toISOString();
          try{ must(await sb.from("docs").update({data:merged, updated_at:cur.updated_at}).match({list_id:cur.list_id, coll:coll, id:id})); }catch(e){ h.fetch().catch(function(){}); throw e; }
        } else if(t==="private_docs"){
          var pc = h.rows[coll + "|" + id]; if(!pc) throw new Error("not found");
          pc.data = Object.assign({}, pc.data, patch);
          try{ must(await sb.from("private_docs").update({data:pc.data, updated_at:new Date().toISOString()}).match({owner:uid, coll:coll, id:id})); }catch(e3){ h.fetch().catch(function(){}); throw e3; }
        } else if(t==="lists"){
          must(await sb.from("lists").update(patch).eq("id", id));
        } else throw new Error("read only");
      },
      delete: async function(){
        if(t==="docs"){
          var cur = findRow(h, coll, id, activeListFn()); if(!cur) return;
          delete h.rows[keyOf(t, cur)];
          try{ must(await sb.from("docs").delete().match({list_id:cur.list_id, coll:coll, id:id})); }catch(e){ h.fetch().catch(function(){}); throw e; }
        } else if(t==="private_docs"){
          delete h.rows[coll + "|" + id];
          try{ must(await sb.from("private_docs").delete().match({owner:uid, coll:coll, id:id})); }catch(e4){ h.fetch().catch(function(){}); throw e4; }
        } else if(t==="lists"){
          delete h.rows[id]; must(await sb.from("lists").delete().eq("id", id));
        } else throw new Error("read only");
      }
    };
  }
  function view(t, coll, opts){
    opts = opts || {};
    var h = hub(t);
    function docsNow(){
      var rows = Object.keys(h.rows).map(function(k){ return h.rows[k]; });
      if(t==="docs" || t==="private_docs") rows = rows.filter(function(r){ return r.coll===coll; });
      var docs = rows.map(function(r){ return toDoc(t, r); });
      if(opts.order){
        var f = opts.order.f, dir = opts.order.dir==="desc" ? -1 : 1;
        docs.sort(function(a, b){ var x = a.data()[f], y = b.data()[f]; return x < y ? -dir : x > y ? dir : 0; });
      }
      if(opts.limit) docs = docs.slice(0, opts.limit);
      return docs;
    }
    return {
      onSnapshot: function(cb, err){
        var s = function(){ if(h.loaded) cb({docs:docsNow()}); };
        h.subs.push(s); h.errs.push(err); h.start();
        if(h.loaded) setTimeout(s, 0);
        return function(){ h.subs = h.subs.filter(function(x){ return x!==s; }); };
      },
      orderBy: function(f, dir){ return view(t, coll, Object.assign({}, opts, {order:{f:f, dir:dir || "asc"}})); },
      limit: function(n){ return view(t, coll, Object.assign({}, opts, {limit:n})); },
      doc: function(id){ return docRef(t, coll, id); }
    };
  }
  function collection(path){
    var m = /^data\/users\/[^/]+\/(\w+)$/.exec(path);
    if(m) return view("private_docs", m[1]);
    if(path==="members") return view("list_members");
    if(path==="requests") return view("list_requests");
    if(path==="lists") return view("lists");
    return view("docs", path);
  }

  // ---------------- 下载与语音 ----------------
  var DL = {
    save: async function(o){
      var ext = String(o.filename).split(".").pop().toLowerCase();
      var type = {ics:"text/calendar", txt:"text/plain", csv:"text/csv", json:"application/json"}[ext] || "application/octet-stream";
      var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([o.data], {type:type + ";charset=utf-8"}));
      a.download = o.filename; document.body.appendChild(a); a.click();
      setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      return {status:"saved"};
    }
  };
  function makeDict(){
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition; if(!SR) return null;
    var rec = null, onP = null, onF = null, onS = null;
    return {
      start: function(){
        return new Promise(function(resolve, reject){
          rec = new SR(); rec.lang = "zh-CN"; rec.interimResults = true; rec.continuous = false;
          rec.onstart = function(){ onS && onS({state:"listening"}); resolve(); };
          rec.onend = function(){ onS && onS({state:"idle"}); };
          rec.onerror = function(e){
            onS && onS({state:"idle"});
            if(e.error==="not-allowed" || e.error==="service-not-allowed") reject({code:"not_granted"});
          };
          rec.onresult = function(e){
            var fin = "", part = "";
            for(var i = e.resultIndex; i < e.results.length; i++){
              var tx = e.results[i][0].transcript;
              if(e.results[i].isFinal) fin += tx; else part += tx;
            }
            if(part && onP) onP({text:part});
            if(fin && onF) onF({text:fin});
          };
          try{ rec.start(); }catch(err){ reject(err); }
        });
      },
      stop: function(){ try{ rec && rec.stop(); }catch(e){} },
      onPartial: function(f){ onP = f; }, onFinal: function(f){ onF = f; }, onState: function(f){ onS = f; }
    };
  }

  // ---------------- 对外接口 ----------------
  window.TodoBackend = {
    setActiveListGetter: function(f){ activeListFn = f; },
    rpc: function(fn, args){ return sb.rpc(fn, args); },
    signOut: async function(){ try{ await sb.auth.signOut(); }catch(e){} location.reload(); },
    uid: function(){ return uid; },
    name: function(){ return userName; },
    errText: errText
  };
  window.claude = {
    use: async function(name){
      if(name==="downloads") return DL;
      if(name==="dictation") return makeDict();
      if(name!=="user" && name!=="db") return null;
      await ready;
      if(name==="user"){
        return {
          id: async function(){ return uid; },
          isOwner: async function(){ return false; }, canEdit: async function(){ return true; },
          profiles: async function(ids){
            var out = {}; if(!ids || !ids.length) return out;
            var r = await sb.from("profiles").select("id,name").in("id", ids);
            (r.data || []).forEach(function(p){ out[p.id] = {name:p.name}; });
            return out;
          }
        };
      }
      return {collection: collection};
    }
  };

  // ---------------- 启动 ----------------
  function boot(){
    if(!CFG.url || !CFG.key || /PASTE_/.test(CFG.key) || !window.supabase){
      var d = document.createElement("div"); d.id = "authOverlay";
      d.innerHTML = '<div class="card"><h2>还没有连上后台</h2><div class="sub">config.js 里的后台地址或密钥还没填好。</div></div>';
      document.body.appendChild(d); return;
    }
    sb = window.supabase.createClient(CFG.url, CFG.key, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:true}});
    sb.auth.onAuthStateChange(function(ev, sess){
      setTimeout(function(){
        if(ev==="PASSWORD_RECOVERY"){ recovering = true; showAuth("recover"); return; }
        if(ev==="SIGNED_OUT" && started){ location.reload(); return; }
        if(sess && !started && !recovering) begin(sess);
      }, 0);
    });
    sb.auth.getSession().then(function(r){
      setTimeout(function(){
        if(started || recovering) return;
        if(r.data && r.data.session) begin(r.data.session); else showAuth("in");
      }, 50);
    });
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
