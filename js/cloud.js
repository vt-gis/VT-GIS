/*
 * VT GIS — camada de nuvem (Supabase: login, banco e documentos).
 * O navegador continua com uma cópia local (para o sistema ficar rápido),
 * e toda alteração é enviada para o banco na conta do usuário logado.
 * As regras de acesso (RLS) no servidor garantem que cada usuário só
 * acessa os próprios dados e arquivos.
 */
(function (global) {
  "use strict";

  var cfg = global.VT_CLOUD_CONFIG;
  var lib = global.supabase;
  var AUTH_STORAGE_KEY = "sb-vtgis-auth";
  var OWNER_KEY = "vt_gis_owner";
  var STAMP_KEY = "vt_gis_cloud_stamp";
  var DIRTY_KEY = "vt_gis_cloud_dirty";
  var NO_SYNC = [OWNER_KEY, STAMP_KEY, DIRTY_KEY, "vt_gis_auth_session", "vt_gis_last_filter", "vt_gis_last_service"];
  var BUCKET = "documentos";

  if (!cfg || !lib || !lib.createClient) {
    console.error("VT GIS: configuração da nuvem ausente.");
    global.VTCloud = null;
    return;
  }

  var sb = lib.createClient(cfg.url, cfg.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: AUTH_STORAGE_KEY },
  });

  var rawSetItem = Storage.prototype.setItem;
  var rawRemoveItem = Storage.prototype.removeItem;
  var currentUser = null;
  var ready = false;
  var pushTimer = null;
  var pushing = null;
  var statusEl = null;

  function appBase() {
    var baseEl = document.querySelector("base");
    return baseEl ? baseEl.href : "./";
  }

  function vtKeys() {
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf("vt_") === 0) keys.push(k);
    }
    return keys;
  }

  function syncableKeys() {
    return vtKeys().filter(function (k) {
      return NO_SYNC.indexOf(k) < 0;
    });
  }

  function hasLocalData() {
    var raw = localStorage.getItem("vt_gis_data_v1");
    if (!raw) return false;
    try {
      var d = JSON.parse(raw);
      return (d.services && d.services.length) || (d.clients && d.clients.length);
    } catch (e) {
      return false;
    }
  }

  /* ---------------- Indicador de sincronização ---------------- */

  function setStatus(state, text) {
    if (!statusEl) {
      var host = document.querySelector(".dash-topbar__meta") || document.querySelector(".header--auth");
      if (!host) return;
      statusEl = document.createElement("span");
      statusEl.className = "vt-sync";
      var logout = host.querySelector(".header__logout");
      host.insertBefore(statusEl, logout || null);
    }
    statusEl.className = "vt-sync vt-sync--" + state;
    statusEl.textContent = text;
    statusEl.title =
      state === "ok"
        ? "Dados salvos na nuvem (servidor em São Paulo)" + (currentUser ? " — " + currentUser.email : "")
        : text;
  }

  /* ---------------- Sessão ---------------- */

  function hasSession() {
    try {
      var raw = localStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return false;
      var s = JSON.parse(raw);
      return !!(s && (s.refresh_token || (s.currentSession && s.currentSession.refresh_token)));
    } catch (e) {
      return false;
    }
  }

  function clearLocalData() {
    vtKeys().forEach(function (k) {
      rawRemoveItem.call(localStorage, k);
    });
    try {
      sessionStorage.removeItem("vt_gis_last_filter");
    } catch (e) {
      /* ignore */
    }
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.deleteDatabase("vt_gis_files");
        req.onsuccess = req.onerror = req.onblocked = function () {
          resolve();
        };
      } catch (e) {
        resolve();
      }
    });
  }

  /* ---------------- Dados (tabela user_data) ---------------- */

  function snapshot() {
    var keys = {};
    syncableKeys().forEach(function (k) {
      keys[k] = localStorage.getItem(k);
    });
    return { keys: keys, savedAt: new Date().toISOString() };
  }

  function applyRemote(row) {
    var keys = (row && row.data && row.data.keys) || {};
    syncableKeys().forEach(function (k) {
      if (!(k in keys)) rawRemoveItem.call(localStorage, k);
    });
    Object.keys(keys).forEach(function (k) {
      if (NO_SYNC.indexOf(k) >= 0) return;
      rawSetItem.call(localStorage, k, keys[k]);
    });
    rawSetItem.call(localStorage, STAMP_KEY, row.updated_at);
    rawRemoveItem.call(localStorage, DIRTY_KEY);
  }

  function push(reason) {
    if (!currentUser) return Promise.resolve();
    var snap = snapshot();
    // Proteção: nunca sobrescrever a nuvem com um navegador "zerado".
    if (!snap.keys.vt_gis_data_v1) {
      console.warn("VT GIS: envio ignorado (sem dados locais)", reason || "");
      return Promise.resolve();
    }
    console.info("VT GIS: salvando na nuvem", reason || "");
    if (pushing) {
      schedulePush();
      return pushing;
    }
    setStatus("busy", "Salvando…");
    var now = new Date().toISOString();
    pushing = sb
      .from("user_data")
      .upsert({ user_id: currentUser.id, data: snap, updated_at: now })
      .then(function (res) {
        if (res.error) throw res.error;
        rawSetItem.call(localStorage, STAMP_KEY, now);
        rawRemoveItem.call(localStorage, DIRTY_KEY);
        setStatus("ok", "Salvo na nuvem");
      })
      .catch(function (err) {
        console.error("VT GIS: falha ao salvar na nuvem", err);
        setStatus("error", "Não salvo — sem conexão");
        schedulePush(15000);
      })
      .finally(function () {
        pushing = null;
      });
    return pushing;
  }

  function schedulePush(delay) {
    if (!ready) return;
    rawSetItem.call(localStorage, DIRTY_KEY, "1");
    clearTimeout(pushTimer);
    setStatus("busy", "Alterações pendentes…");
    pushTimer = setTimeout(function () {
      pushTimer = null;
      push("alteração");
    }, delay || 1200);
  }

  function flush() {
    if (!pushTimer) return pushing || Promise.resolve();
    clearTimeout(pushTimer);
    pushTimer = null;
    return push("flush");
  }

  // Qualquer gravação de dados do VT GIS no navegador agenda o envio para a nuvem.
  Storage.prototype.setItem = function (key, value) {
    rawSetItem.call(this, key, value);
    if (this === localStorage && String(key).indexOf("vt_") === 0 && NO_SYNC.indexOf(key) < 0) schedulePush();
  };
  Storage.prototype.removeItem = function (key) {
    rawRemoveItem.call(this, key);
    if (this === localStorage && String(key).indexOf("vt_") === 0 && NO_SYNC.indexOf(key) < 0) schedulePush();
  };

  // Ao sair da página, tenta enviar o que estiver pendente. Se não der tempo,
  // a marca de "pendente" fica gravada e o envio é feito ao abrir a próxima página.
  global.addEventListener("pagehide", function () {
    if (pushTimer) flush();
  });

  /* ---------------- Arquivos (Storage privado) ---------------- */

  function filePath(id) {
    return currentUser.id + "/" + id;
  }

  function uploadFile(id, blob) {
    if (!currentUser) return Promise.reject(new Error("Sessão expirada. Entre novamente."));
    return sb.storage
      .from(BUCKET)
      .upload(filePath(id), blob, { upsert: true, contentType: blob.type || "application/octet-stream" })
      .then(function (res) {
        if (res.error) throw res.error;
        return true;
      });
  }

  function downloadFile(id) {
    if (!currentUser) return Promise.resolve(null);
    return sb.storage
      .from(BUCKET)
      .download(filePath(id))
      .then(function (res) {
        return res.error ? null : res.data;
      });
  }

  function deleteFile(id) {
    if (!currentUser) return Promise.resolve();
    return sb.storage.from(BUCKET).remove([filePath(id)]).then(function () {});
  }

  function listFiles() {
    if (!currentUser) return Promise.resolve([]);
    return sb.storage
      .from(BUCKET)
      .list(currentUser.id, { limit: 1000 })
      .then(function (res) {
        return res.error ? [] : (res.data || []).map(function (f) { return f.name; });
      });
  }

  /* ---------------- Configurações grandes (tabela user_kv) ---------------- */

  function kvSet(key, value) {
    if (!currentUser) return Promise.resolve();
    return sb
      .from("user_kv")
      .upsert({ user_id: currentUser.id, key: key, value: value, updated_at: new Date().toISOString() })
      .then(function (res) {
        if (res.error) throw res.error;
      });
  }
  function kvGet(key) {
    if (!currentUser) return Promise.resolve(null);
    return sb
      .from("user_kv")
      .select("value")
      .eq("key", key)
      .maybeSingle()
      .then(function (res) {
        return res.data ? res.data.value : null;
      });
  }
  function kvDel(key) {
    if (!currentUser) return Promise.resolve();
    return sb.from("user_kv").delete().eq("key", key).then(function () {});
  }
  function kvKeysRemote() {
    if (!currentUser) return Promise.resolve([]);
    return sb
      .from("user_kv")
      .select("key")
      .then(function (res) {
        return (res.data || []).map(function (r) { return r.key; });
      });
  }

  /* ---------------- Primeira sincronização ao abrir a página ---------------- */

  function uploadLocalExtras() {
    // Envia documentos e camadas que existam só neste navegador (migração inicial).
    var store = global.VTStore;
    if (!store || !store._localFiles) return Promise.resolve();
    return Promise.all([listFiles(), store._localFiles(), kvKeysRemote(), store._localKv()]).then(function (r) {
      var remoteFiles = r[0], localFiles = r[1], remoteKv = r[2], localKv = r[3];
      var jobs = [];
      localFiles.forEach(function (f) {
        if (remoteFiles.indexOf(f.id) < 0) jobs.push(uploadFile(f.id, f.blob).catch(function () {}));
      });
      localKv.forEach(function (e) {
        if (remoteKv.indexOf(e.key) < 0) jobs.push(kvSet(e.key, e.value).catch(function () {}));
      });
      return Promise.all(jobs);
    });
  }

  function startSync() {
    setStatus("busy", "Conectando…");
    return sb.auth.getUser().then(function (res) {
      var user = res.data && res.data.user;
      if (!user) {
        goLogin();
        return null;
      }
      currentUser = user;
      try { window.dispatchEvent(new CustomEvent("vt-cloud-user")); } catch (e) { /* ignore */ }
      var owner = localStorage.getItem(OWNER_KEY);
      var prep = owner && owner !== user.id ? clearLocalData() : Promise.resolve();
      return prep
        .then(function () {
          return sb.from("user_data").select("data, updated_at").eq("user_id", user.id).maybeSingle();
        })
        .then(function (r) {
          if (r.error) throw r.error;
          var row = r.data;
          var stamp = localStorage.getItem(STAMP_KEY);
          var sameOwner = localStorage.getItem(OWNER_KEY) === user.id;
          rawSetItem.call(localStorage, OWNER_KEY, user.id);
          ready = true;

          if (row && (!sameOwner || !stamp || new Date(row.updated_at) > new Date(stamp))) {
            // Nuvem mais recente (ou outro computador): baixa e recarrega a página uma vez.
            applyRemote(row);
            if (!sessionStorage.getItem("vt_cloud_reloaded")) {
              sessionStorage.setItem("vt_cloud_reloaded", "1");
              location.reload();
              return user;
            }
          } else if (!row || localStorage.getItem(DIRTY_KEY) || (stamp && new Date(stamp) > new Date(row.updated_at))) {
            // Alterações locais ainda não enviadas (ou primeiro acesso): envia para a nuvem.
            if (hasLocalData() || (row && localStorage.getItem(DIRTY_KEY))) push("inicial");
          }
          sessionStorage.removeItem("vt_cloud_reloaded");
          setStatus("ok", "Salvo na nuvem");
          uploadLocalExtras();
          return user;
        });
    }).catch(function (err) {
      console.error("VT GIS: falha na sincronização", err);
      ready = !!currentUser;
      setStatus("error", "Sem conexão com a nuvem");
      return currentUser;
    });
  }

  function goLogin() {
    var page = window.location.pathname.split("/").pop() + window.location.search;
    var url = appBase() + "login.html";
    if (page && page.indexOf("login.html") < 0) url += "?return=" + encodeURIComponent(page);
    window.location.replace(url);
  }

  /* ---------------- API pública ---------------- */

  var api = {
    client: sb,
    hasSession: hasSession,
    user: function () {
      return currentUser;
    },
    startSync: startSync,
    flush: flush,

    signIn: function (email, password) {
      return sb.auth.signInWithPassword({ email: email, password: password });
    },

    signUp: function (email, password, nome) {
      return sb.auth.signUp({
        email: email,
        password: password,
        options: { data: { nome: nome || "" }, emailRedirectTo: appBase() + "login.html?confirmado=1" },
      });
    },

    recordConsent: function (doc, version) {
      return sb.auth.getUser().then(function (res) {
        var u = res.data && res.data.user;
        if (!u) return;
        return sb.from("consents").insert({ user_id: u.id, document: doc, version: version, user_agent: navigator.userAgent.slice(0, 250) });
      });
    },

    resetPassword: function (email) {
      return sb.auth.resetPasswordForEmail(email, { redirectTo: appBase() + "login.html?redefinir=1" });
    },

    updatePassword: function (password) {
      return sb.auth.updateUser({ password: password });
    },

    onAuthChange: function (fn) {
      return sb.auth.onAuthStateChange(fn);
    },

    signOut: function () {
      return flush()
        .catch(function () {})
        .then(function () {
          return sb.auth.signOut();
        })
        .then(clearLocalData)
        .then(function () {
          currentUser = null;
          ready = false;
        });
    },

    uploadFile: uploadFile,
    downloadFile: downloadFile,
    deleteFile: deleteFile,
    kvSet: kvSet,
    kvGet: kvGet,
    kvDel: kvDel,
    kvKeys: kvKeysRemote,
    clearLocalData: clearLocalData,
  };

  global.VTCloud = api;
})(window);
