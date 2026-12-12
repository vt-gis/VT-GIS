(function () {
  "use strict";

  var store = window.VTStore;
  var C = window.VTCommon;
  if (!store || !C) return;

  var ENV_MAX_DAYS = 90;
  var BACKUP_MAX_DAYS = 7;
  var esc = C.esc;

  function setText(id, value) {
    var el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function isActive(s) {
    return s.stage !== "concluido";
  }

  function svcLink(s, secao) {
    return "servico.html?id=" + encodeURIComponent(s.id) + (secao ? "&secao=" + secao : "");
  }

  function clientName(s) {
    var c = store.getClientById(s.clientId);
    return c ? c.name : "—";
  }

  function renderKpis(services) {
    var active = services.filter(isActive);
    setText("kpi-ativos", active.length);
    setText(
      "kpi-atrasados",
      active.filter(function (s) {
        var n = C.daysUntil(s.dueDate);
        return n !== null && n < 0;
      }).length
    );
    setText(
      "kpi-semana",
      active.filter(function (s) {
        var n = C.daysUntil(s.dueDate);
        return n !== null && n >= 0 && n <= 7;
      }).length
    );
    setText("kpi-exigencias", services.filter(function (s) { return s.stage === "exigencias"; }).length);
    setText("kpi-concluidos", services.filter(function (s) { return s.stage === "concluido"; }).length);
  }

  function renderBarsList(elId, rows, linkBase) {
    var el = document.getElementById(elId);
    if (!el) return;
    var max = Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([1]));
    el.innerHTML = rows
      .map(function (r) {
        return (
          '<li><a href="' + linkBase + encodeURIComponent(r.id) + '" class="dash-stage">' +
          '<span class="dash-stage__label">' + esc(r.label) + "</span>" +
          '<span class="dash-stage__track"><span class="dash-stage__fill" style="width:' + (r.value / max) * 100 + "%;background:" + (r.color || "#2d6a4f") + '"></span></span>' +
          '<span class="dash-stage__value">' + r.value + "</span></a></li>"
        );
      })
      .join("");
  }

  function renderStages(services) {
    renderBarsList(
      "dash-stages",
      store.STAGES.map(function (st) {
        return {
          id: st.id,
          label: st.label,
          color: st.color,
          value: services.filter(function (s) { return s.stage === st.id; }).length,
        };
      }),
      "servicos.html?etapa="
    );
    var types = store.PROCESS_TYPES.map(function (t) {
      return { id: t.id, label: t.label, value: services.filter(function (s) { return s.processType === t.id && isActive(s); }).length };
    }).filter(function (r) { return r.value > 0; });
    if (!types.length) {
      document.getElementById("dash-types").innerHTML = '<li class="dash-empty">Nenhum serviço ativo.</li>';
    } else {
      renderBarsList("dash-types", types, "servicos.html?tipo=");
    }
  }

  function buildAlerts(services) {
    var alerts = [];
    var R = window.VTRegistral;

    services.forEach(function (s) {
      var code = store.getServiceCode(s.id);
      var title = code + " · " + s.name;
      if (!isActive(s)) return;
      var n = C.daysUntil(s.dueDate);
      if (n !== null && n < 0) {
        alerts.push({ level: "bad", title: title, text: "Prazo vencido há " + -n + " dia(s) (" + C.formatDate(s.dueDate) + ").", href: svcLink(s) });
      } else if (n !== null && n <= 7) {
        alerts.push({ level: "warn", title: title, text: "Prazo " + C.dueLabel(s.dueDate) + " (" + C.formatDate(s.dueDate) + ").", href: svcLink(s) });
      }
      if (s.stage === "exigencias") {
        alerts.push({ level: "warn", title: title, text: "Processo em exigência — responder ao cartório/órgão.", href: svcLink(s, "registral") });
      }
      var geom = C.serviceGeometry(s);
      var advanced = ["escritorio", "protocolado", "exigencias"].indexOf(s.stage) >= 0;
      if (!geom && s.stage !== "orcamento") {
        alerts.push({ level: "info", title: title, text: "Sem perímetro cadastrado.", href: svcLink(s, "limites") });
      }
      if (geom && advanced) {
        var env = s.env && s.env.lastRun;
        if (!env) {
          alerts.push({ level: "info", title: title, text: "Análise ambiental ainda não executada.", href: svcLink(s, "ambiental") });
        } else {
          var age = -C.daysUntil(String(env.date).slice(0, 10));
          if (age > ENV_MAX_DAYS) {
            alerts.push({ level: "info", title: title, text: "Análise ambiental desatualizada (" + age + " dias).", href: svcLink(s, "ambiental") });
          }
        }
      }
      if (R) {
        var ev = R.evaluate(store, s);
        if (ev.diffPct !== null && Math.abs(ev.diffPct) > 5) {
          alerts.push({
            level: "warn",
            title: title,
            text: "Área medida difere " + C.fmtNum(ev.diffPct, 1) + "% da matrícula — avaliar retificação.",
            href: svcLink(s, "registral"),
          });
        }
        if ((s.stage === "protocolado" || s.stage === "escritorio") && ev.checklist.done < ev.checklist.total) {
          alerts.push({
            level: "info",
            title: title,
            text: "Documentos faltando: " + (ev.checklist.total - ev.checklist.done) + " de " + ev.checklist.total + " itens do checklist.",
            href: svcLink(s, "registral"),
          });
        }
      }
    });

    var carimbo = C.carimboDefaults();
    if (services.length && !carimbo.empresa) {
      alerts.push({ level: "info", title: "Carimbo", text: "Nenhuma empresa cadastrada no carimbo das plantas e laudos.", href: svcLink(services[0], "entregas") });
    }
    if (services.length && !cloudOn()) {
      var last = C.lastBackupDate();
      var days = last ? -C.daysUntil(last.slice(0, 10)) : null;
      if (days === null || days > BACKUP_MAX_DAYS) {
        alerts.push({
          level: "warn",
          title: "Backup",
          text: days === null ? "Nenhum backup exportado ainda. Os dados ficam só neste navegador." : "Último backup há " + days + " dias.",
          href: "#backup",
        });
      }
    }
    var order = { bad: 0, warn: 1, info: 2 };
    alerts.sort(function (a, b) { return order[a.level] - order[b.level]; });
    return alerts;
  }

  function renderAlerts(services) {
    var list = document.getElementById("dash-alerts");
    var alerts = buildAlerts(services);
    setText("dash-alerts-count", alerts.length);
    if (!alerts.length) {
      list.innerHTML = '<li class="dash-empty">Nenhuma pendência.</li>';
      return;
    }
    list.innerHTML = alerts
      .map(function (a) {
        return (
          '<li class="dash-alert dash-alert--' + a.level + '"><a href="' + a.href + '">' +
          '<span class="dash-alert__icon" aria-hidden="true"></span>' +
          '<span class="dash-alert__text"><b>' + esc(a.title) + "</b>" + esc(a.text) + "</span></a></li>"
        );
      })
      .join("");
    var b = list.querySelector('a[href="#backup"]');
    if (b)
      b.addEventListener("click", function (e) {
        e.preventDefault();
        var box = document.querySelector(".dash-backup");
        document.getElementById("dash-backup-export").focus();
        box.classList.add("is-flash");
        setTimeout(function () { box.classList.remove("is-flash"); }, 1500);
      });
  }

  function stagePill(s) {
    var st = store.stageInfo(s.stage);
    return '<span class="dash-pill" style="background:' + st.color + "1f;color:" + st.color + '">' + esc(st.label) + "</span>";
  }

  function renderDeadlines(services) {
    var el = document.getElementById("dash-deadlines");
    var rows = services
      .filter(function (s) { return isActive(s) && s.dueDate; })
      .sort(function (a, b) { return String(a.dueDate).localeCompare(String(b.dueDate)); })
      .slice(0, 8);
    if (!rows.length) {
      el.innerHTML = '<li class="dash-empty">Nenhum serviço com prazo definido. Defina o prazo na ficha do serviço.</li>';
      return;
    }
    el.innerHTML = rows
      .map(function (s) {
        var n = C.daysUntil(s.dueDate);
        var cls = n < 0 ? "is-late" : n <= 7 ? "is-soon" : "";
        return (
          '<li><a href="' + svcLink(s) + '" class="dash-row">' +
          '<span class="dash-row__date ' + cls + '"><b>' + C.formatDate(s.dueDate).slice(0, 5) + "</b><small>" + esc(C.dueLabel(s.dueDate)) + "</small></span>" +
          '<span class="dash-row__main"><b>' + esc(s.name) + "</b><small>" + esc(clientName(s)) + " · " + esc(store.processTypeLabel(s.processType)) + "</small></span>" +
          stagePill(s) + "</a></li>"
        );
      })
      .join("");
  }

  function renderRecent(services) {
    var el = document.getElementById("dash-recent");
    var rows = services
      .slice()
      .sort(function (a, b) {
        return String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt));
      })
      .slice(0, 8);
    if (!rows.length) {
      el.innerHTML = '<li class="dash-empty">Nenhum serviço cadastrado. Comece em <a href="index.html">+ Novo serviço</a>.</li>';
      return;
    }
    el.innerHTML = rows
      .map(function (s) {
        return (
          '<li><a href="' + svcLink(s) + '" class="dash-row">' +
          '<span class="dash-row__code">' + esc(store.getServiceCode(s.id)) + "</span>" +
          '<span class="dash-row__main"><b>' + esc(s.name) + "</b><small>" + esc(clientName(s)) +
          (s.municipality ? " · " + esc(s.municipality) : "") + " · " + C.formatDate(s.updatedAt || s.createdAt) + "</small></span>" +
          stagePill(s) + "</a></li>"
        );
      })
      .join("");
  }

  function initMap(services) {
    var mapEl = document.getElementById("dash-map");
    if (!mapEl || typeof L === "undefined") return;

    var map = L.map(mapEl, { zoomControl: true, attributionControl: true }).setView([-27.17, -48.6], 10);
    var osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap" });
    var sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19,
      attribution: "Esri World Imagery",
    });
    osm.addTo(map);
    L.control.layers({ Mapa: osm, "Satélite": sat }, null, { position: "topright" }).addTo(map);

    var bounds = [];
    var count = 0;
    services.forEach(function (s) {
      var st = store.stageInfo(s.stage);
      var pers = (s.perimeters || []).filter(function (p) { return p.geometry && p.geometry.coordinates; });
      if (!pers.length && s.geometry && s.geometry.coordinates) pers = [{ geometry: s.geometry }];
      pers.forEach(function (p) {
        var ring = p.geometry.coordinates[0];
        if (!ring || ring.length < 3) return;
        var latlngs = ring.map(function (c) { return [c[1], c[0]]; });
        count++;
        L.polygon(latlngs, { color: st.color, weight: 2, fillOpacity: 0.25 })
          .bindPopup(
            "<b>" + esc(store.getServiceCode(s.id) + " · " + s.name) + "</b><br>" + esc(clientName(s)) + "<br>" +
              esc(st.label) + (s.dueDate ? " · prazo " + C.formatDate(s.dueDate) : "") +
              '<br><a href="' + svcLink(s) + '">Abrir serviço →</a>'
          )
          .addTo(map);
        latlngs.forEach(function (ll) { bounds.push(ll); });
      });
    });
    setText("dash-map-count", count ? "(" + count + ")" : "");
    var legend = document.getElementById("dash-map-legend");
    legend.innerHTML = store.STAGES.filter(function (st) {
      return services.some(function (s) { return s.stage === st.id; });
    }).map(function (st) {
      return '<li><span class="dash-map-legend__dot" style="background:' + st.color + '"></span> ' + esc(st.label) + "</li>";
    }).join("");

    if (bounds.length) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 15 });
    setTimeout(function () { map.invalidateSize(); }, 100);
  }

  function fmtBytes(b) {
    if (!b) return "0 KB";
    if (b < 1024 * 1024) return (b / 1024).toFixed(0) + " KB";
    return (b / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
  }

  function cloudOn() {
    var V = window.VTCloud;
    return !!(V && V.user && V.user());
  }

  function renderBackupInfo() {
    var last = C.lastBackupDate();
    var title = document.querySelector(".dash-backup .dash-nav__section-title");
    if (cloudOn()) {
      if (title) title.textContent = "Seus dados";
      var stamp = localStorage.getItem("vt_gis_cloud_stamp");
      setText(
        "dash-backup-info",
        "Salvos na nuvem: aparecem em qualquer computador ao entrar com sua conta." +
          (stamp ? " Última sincronização: " + new Date(stamp).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) + "." : "")
      );
      setText("dash-backup-usage", "Exportar gera uma cópia extra opcional (arquivo .json)." + (last ? " Última: " + C.formatDate(last) + "." : ""));
      return;
    }
    if (title) title.textContent = "Backup dos dados";
    setText("dash-backup-info", last ? "Último: " + C.formatDate(last) : "Nenhum backup exportado ainda.");
    store.storageUsage().then(function (u) {
      setText(
        "dash-backup-usage",
        "Dados: " + fmtBytes(u.localBytes) + " de ~5 MB" + (u.usage ? " · arquivos e camadas: " + fmtBytes(Math.max(0, u.usage - u.localBytes)) : "")
      );
    });
  }

  function initBackup() {
    var exp = document.getElementById("dash-backup-export");
    var imp = document.getElementById("dash-backup-import");
    exp.addEventListener("click", function () {
      exp.disabled = true;
      exp.textContent = "Gerando…";
      C.exportBackup()
        .then(function () {
          renderBackupInfo();
          refresh();
        })
        .catch(function (err) {
          alert("Falha ao gerar backup: " + (err && err.message ? err.message : err));
        })
        .finally(function () {
          exp.disabled = false;
          exp.textContent = "Exportar";
        });
    });
    imp.addEventListener("change", function () {
      var f = imp.files && imp.files[0];
      imp.value = "";
      if (!f) return;
      if (!confirm('Restaurar o backup "' + f.name + '"?\n\nTODOS os dados atuais deste navegador (serviços, clientes, documentos, carimbo e camadas) serão substituídos.')) return;
      C.importBackupFile(f)
        .then(function (r) {
          alert("Backup restaurado: " + r.services + " serviço(s), " + r.clients + " cliente(s), " + r.files + " arquivo(s).");
          location.reload();
        })
        .catch(function (err) {
          alert("Não foi possível restaurar: " + (err && err.message ? err.message : err));
        });
    });
  }

  function renderModules(services) {
    var el = document.getElementById("dash-mods");
    var M = window.VTModules;
    if (!el || !M) return;
    var active = services.filter(isActive);
    el.innerHTML = M.ORDER.map(function (id) {
      var m = M.MODULES[id];
      var c = { bad: 0, warn: 0, ok: 0, na: 0 };
      active.forEach(function (s) { c[M.status(store, s, id).state]++; });
      return (
        '<a class="dash-mod" href="servico.html?secao=' + m.secao + '" style="--mod:' + m.color + '">' +
        '<span class="dash-mod__title">' + esc(m.title) + "</span>" +
        '<span class="dash-mod__counts">' +
        '<span class="dash-mod__c dash-mod__c--bad" title="Restrição / pendência">' + c.bad + " pendente</span>" +
        '<span class="dash-mod__c dash-mod__c--warn" title="Atenção">' + c.warn + " atenção</span>" +
        '<span class="dash-mod__c dash-mod__c--ok" title="Conforme">' + c.ok + " ok</span>" +
        '<span class="dash-mod__c dash-mod__c--na" title="Sem dados">' + c.na + " sem dados</span>" +
        "</span><span class=\"dash-mod__go\">Abrir módulo ›</span></a>"
      );
    }).join("");
  }

  function refresh() {
    var services = store.getServices();
    renderModules(services);
    renderKpis(services);
    renderStages(services);
    renderAlerts(services);
    renderDeadlines(services);
    renderRecent(services);
  }

  function init() {
    var dateEl = document.getElementById("dash-date");
    if (dateEl) {
      dateEl.textContent = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    }
    refresh();
    initMap(store.getServices());
    initBackup();
    renderBackupInfo();
    window.addEventListener("vt-cloud-user", function () {
      renderAlerts(store.getServices());
      renderBackupInfo();
    });

    var logout = document.getElementById("btn-logout");
    if (logout && window.VTAuth) {
      logout.addEventListener("click", function () {
        VTAuth.logout();
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
