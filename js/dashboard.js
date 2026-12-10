(function () {
  "use strict";

  var store = window.VTStore;
  if (!store) return;

  var MODULES = [
    { name: "Topográfico", pct: 92 },
    { name: "Ambiental", pct: 76 },
    { name: "Registral & Fundiário", pct: 64 },
    { name: "Urbanístico", pct: 58 },
    { name: "Due Diligence", pct: 41 },
  ];

  var MUNICIPALITIES = [
    { name: "Porto Belo", value: 42 },
    { name: "Bombinhas", value: 37 },
    { name: "Itapema", value: 28 },
    { name: "Tijucas", value: 22 },
    { name: "Balneário Camboriú", value: 18 },
    { name: "Outros", value: 34 },
  ];

  function countImoveis() {
    var total = 0;
    store.getServices().forEach(function (service) {
      var perimeters = store.getPerimeters(service.id);
      if (perimeters.length) {
        total += perimeters.length;
      } else if (service.geometry) {
        total += 1;
      }
    });
    return total;
  }

  function countConcluidos() {
    return store.getServices().filter(function (service) {
      return store.getPerimeters(service.id).length > 0;
    }).length;
  }

  function countPendentes() {
    return store.getServices().filter(function (service) {
      var perimeters = store.getPerimeters(service.id);
      return !perimeters.length && !service.geometry;
    }).length;
  }

  function serviceStatusCounts() {
    var services = store.getServices();
    var withPerimeter = 0;
    var withGeometry = 0;
    var empty = 0;
    services.forEach(function (service) {
      if (store.getPerimeters(service.id).length) withPerimeter += 1;
      else if (service.geometry) withGeometry += 1;
      else empty += 1;
    });
    return [
      { label: "Com perímetro", value: withPerimeter, color: "#2d6a4f" },
      { label: "Só geometria", value: withGeometry, color: "#40916c" },
      { label: "Sem desenho", value: empty, color: "#94a3b8" },
    ];
  }

  function buildAlerts() {
    var alerts = [];
    store.getServices().forEach(function (service) {
      var code = store.getServiceCode(service.id);
      var perimeters = store.getPerimeters(service.id);
      if (!perimeters.length && !service.geometry) {
        alerts.push({
          text: code + " — Serviço sem perímetro ou geometria cadastrada.",
          date: formatDateShort(service.createdAt),
        });
      }
    });
    if (!alerts.length) {
      alerts.push({
        text: "Nenhum alerta crítico no momento.",
        date: formatDateShort(new Date().toISOString()),
        muted: true,
      });
    }
    return alerts.slice(0, 5);
  }

  function formatDateShort(iso) {
    if (!iso) return "—";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("pt-BR");
  }

  function formatDateLong() {
    return new Date().toLocaleDateString("pt-BR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  function renderKpis() {
    setText("kpi-imoveis", countImoveis());
    setText("kpi-servicos", store.getServices().length);
    setText("kpi-pendentes", countPendentes());
    setText("kpi-analises", countConcluidos());
    setText("kpi-clientes", store.getClients().length);
  }

  function setText(id, value) {
    var el = document.getElementById(id);
    if (el) el.textContent = String(value);
  }

  function renderDonut() {
    var segments = serviceStatusCounts();
    var total = segments.reduce(function (sum, s) {
      return sum + s.value;
    }, 0);
    var donut = document.getElementById("dash-donut");
    var legend = document.getElementById("dash-donut-legend");
    if (!donut || !legend) return;

    if (!total) {
      donut.style.background = "#e2e8f0";
      legend.innerHTML = '<li>Nenhum serviço cadastrado</li>';
      return;
    }

    var gradientParts = [];
    var cursor = 0;
    segments.forEach(function (seg) {
      if (!seg.value) return;
      var pct = (seg.value / total) * 100;
      var next = cursor + pct;
      gradientParts.push(seg.color + " " + cursor + "% " + next + "%");
      cursor = next;
    });
    donut.style.background =
      "conic-gradient(" + gradientParts.join(", ") + ")";

    legend.innerHTML = segments
      .filter(function (s) {
        return s.value > 0;
      })
      .map(function (s) {
        return (
          "<li><span class=\"dash-donut-legend__swatch\" style=\"background:" +
          s.color +
          '"></span>' +
          s.label +
          " (" +
          s.value +
          ")</li>"
        );
      })
      .join("");
  }

  function renderAlerts() {
    var alerts = buildAlerts();
    var list = document.getElementById("dash-alerts");
    var badge = document.getElementById("dash-alerts-count");
    if (!list) return;

    var critical = alerts.filter(function (a) {
      return !a.muted;
    }).length;
    if (badge) {
      badge.textContent = String(critical);
      badge.hidden = critical === 0;
    }

    var icon =
      '<svg class="dash-alert__icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>';

    list.innerHTML = alerts
      .map(function (a) {
        return (
          '<li class="dash-alert">' +
          (a.muted ? "" : icon) +
          '<span class="dash-alert__text">' +
          a.text +
          "</span>" +
          '<span class="dash-alert__date">' +
          a.date +
          "</span></li>"
        );
      })
      .join("");
  }

  function renderBars() {
    var container = document.getElementById("dash-bars");
    if (!container) return;
    var max = Math.max.apply(
      null,
      MUNICIPALITIES.map(function (m) {
        return m.value;
      })
    );
    container.innerHTML = MUNICIPALITIES.map(function (m) {
      var h = Math.round((m.value / max) * 100);
      return (
        '<div class="dash-bar-col">' +
        '<span class="dash-bar-col__value">' +
        m.value +
        "</span>" +
        '<div class="dash-bar-col__track"><div class="dash-bar-col__fill" style="height:' +
        h +
        '%"></div></div>' +
        '<span class="dash-bar-col__label">' +
        m.name +
        "</span></div>"
      );
    }).join("");
  }

  function renderModules() {
    var list = document.getElementById("dash-modules");
    if (!list) return;
    list.innerHTML = MODULES.map(function (mod) {
      var cls = mod.pct >= 80 ? "" : mod.pct >= 60 ? "is-warn" : "is-low";
      return (
        '<li class="dash-module">' +
        '<span class="dash-module__name">' +
        mod.name +
        "</span>" +
        '<span class="dash-module__pct">' +
        mod.pct +
        "%</span>" +
        '<div class="dash-module__bar"><span' +
        (cls ? ' class="' + cls + '"' : "") +
        ' style="width:' +
        mod.pct +
        '%"></span></div></li>'
      );
    }).join("");
  }

  function initMap() {
    var mapEl = document.getElementById("dash-map");
    if (!mapEl || typeof L === "undefined") return;

    var map = L.map(mapEl, {
      zoomControl: true,
      attributionControl: true,
    }).setView([-27.25, -50.95], 7);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap",
    }).addTo(map);

    var bounds = [];
    store.getServices().forEach(function (service) {
      var perimeters = store.getPerimeters(service.id);
      var hasPerimeter = perimeters.length > 0;
      var geoms = hasPerimeter
        ? perimeters.filter(function (p) {
            return p.geometry;
          })
        : service.geometry
          ? [{ geometry: service.geometry }]
          : [];

      geoms.forEach(function (item) {
        var ring = item.geometry && item.geometry.coordinates && item.geometry.coordinates[0];
        if (!ring || !ring.length) return;
        var latlngs = ring.map(function (c) {
          return [c[1], c[0]];
        });
        L.polygon(latlngs, {
          color: hasPerimeter ? "#2d6a4f" : "#eab308",
          weight: 2,
          fillOpacity: 0.2,
        }).addTo(map);
        latlngs.forEach(function (ll) {
          bounds.push(ll);
        });
      });
    });

    if (bounds.length) {
      map.fitBounds(bounds, { padding: [24, 24], maxZoom: 12 });
    }

    setTimeout(function () {
      map.invalidateSize();
    }, 100);
  }

  function init() {
    var dateEl = document.getElementById("dash-date");
    if (dateEl) dateEl.textContent = formatDateLong();

    renderKpis();
    renderDonut();
    renderAlerts();
    renderBars();
    renderModules();
    initMap();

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
