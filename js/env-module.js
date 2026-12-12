/*
 * VT GIS — Módulo Ambiental (seção "Ambiental" da página de serviço).
 * Imóvel (perímetro) · camadas oficiais liga/desliga · APP · análise de restrições · relatório.
 */
(function (global) {
  "use strict";

  var ENV = global.VTEnvLayers;
  var AN = global.VTEnvAnalysis;

  function $(id) {
    return document.getElementById(id);
  }

  function esc(text) {
    return String(text === null || text === undefined ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtNum(v, d) {
    return Number(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function fmtArea(m2) {
    if (m2 < 10000) return fmtNum(m2, 1) + " m²";
    return fmtNum(m2 / 10000, 4) + " ha";
  }

  function fmtHa(ha) {
    if (ha < 1) return fmtNum(ha * 10000, 1) + " m²";
    return fmtNum(ha, 4) + " ha";
  }

  function fmtDist(m) {
    if (m < 1000) return fmtNum(m, 0) + " m";
    return fmtNum(m / 1000, 2) + " km";
  }

  function hitMetric(hit) {
    if (hit.kind === "area") return fmtArea(hit.areaM2) + " (" + fmtNum(hit.pct, 1) + "% do imóvel)";
    if (hit.kind === "length") return fmtNum(hit.lengthM, 1) + " m dentro do imóvel";
    if (hit.kind === "point") return hit.count + " ocorrência(s) dentro do imóvel";
    if (hit.kind === "near") return "a " + fmtDist(hit.distanceM) + " do imóvel";
    return "";
  }

  /* Limita requisições simultâneas. */
  function runLimited(items, limit, worker) {
    var idx = 0;
    var results = new Array(items.length);
    function next() {
      if (idx >= items.length) return Promise.resolve();
      var i = idx++;
      return Promise.resolve()
        .then(function () { return worker(items[i], i); })
        .then(function (r) { results[i] = r; })
        .then(next);
    }
    var starters = [];
    for (var k = 0; k < Math.min(limit, items.length); k += 1) starters.push(next());
    return Promise.all(starters).then(function () { return results; });
  }

  function downloadText(filename, text, mime) {
    var blob = new Blob([text], { type: mime || "application/octet-stream" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 500);
  }

  /* ------------------------------------------------------------------ */
  /* Memorial descritivo / matrícula → polígono                          */
  /* ------------------------------------------------------------------ */

  function parseBrNumber(raw) {
    var s = String(raw).replace(/\s+/g, "");
    if (s.indexOf(",") !== -1) s = s.replace(/\./g, "").replace(",", ".");
    else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, "");
    return parseFloat(s);
  }

  var NUM = "(-?\\d{1,3}(?:[.\\s]?\\d{3})*(?:,\\d+)?(?![\\d]|[.,]\\d)|-?\\d+(?:[.,]\\d+)?(?![\\d]|[.,]\\d))";

  function detectUtmZone(text) {
    var t = text.toLowerCase();
    if (/fuso\s*(?:utm\s*)?23|mc\s*[:=]?\s*-?\s*45|meridiano central\s*[:=]?\s*-?\s*45|23\s*s\b/.test(t)) return "EPSG:31983";
    if (/fuso\s*(?:utm\s*)?24|mc\s*[:=]?\s*-?\s*39|meridiano central\s*[:=]?\s*-?\s*39|24\s*s\b/.test(t)) return "EPSG:31984";
    return "EPSG:31982";
  }

  function parseUtmPairs(text) {
    var pairs = [];
    var reEN = new RegExp("\\bE\\s*[:=]?\\s*" + NUM + "\\s*m?[^0-9A-Za-z]{0,12}(?:e\\s+)?N\\s*[:=]?\\s*" + NUM, "gi");
    var reNE = new RegExp("\\bN\\s*[:=]?\\s*" + NUM + "\\s*m?[^0-9A-Za-z]{0,12}(?:e\\s+)?E\\s*[:=]?\\s*" + NUM, "gi");
    var m;
    var en = [];
    while ((m = reEN.exec(text))) en.push([parseBrNumber(m[1]), parseBrNumber(m[2])]);
    var ne = [];
    while ((m = reNE.exec(text))) ne.push([parseBrNumber(m[2]), parseBrNumber(m[1])]);
    pairs = en.length >= ne.length ? en : ne;
    return pairs.filter(function (p) {
      return p[0] > 100000 && p[0] < 900000 && p[1] > 1000000 && p[1] < 10000000;
    });
  }

  function dmsToDec(deg, min, sec, hemi) {
    var d = Math.abs(parseFloat(deg)) + parseFloat(min) / 60 + parseBrNumber(sec) / 3600;
    var neg = String(deg).trim().charAt(0) === "-" || /[SWO]/i.test(hemi || "");
    return neg ? -d : d;
  }

  function parseGeoPairs(text) {
    var re = /(long(?:itude)?|lat(?:itude)?)\s*[:=]?\s*(-?\d{1,3})\s*[°º]\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:[.,]\d+)?)\s*(?:"|″|''|”)?\s*([NSEWO])?/gi;
    var m;
    var lon = null;
    var lat = null;
    var pairs = [];
    while ((m = re.exec(text))) {
      var val = dmsToDec(m[2], m[3], m[4], m[5]);
      if (/^lo/i.test(m[1])) lon = val;
      else lat = val;
      if (lon !== null && lat !== null) {
        if (lat > 0 && !m[5]) lat = -lat; // Brasil: hemisfério sul quando não indicado
        if (lon > 0) lon = -lon;
        pairs.push([lon, lat]);
        lon = null;
        lat = null;
      }
    }
    if (pairs.length >= 3) return pairs;
    // Graus decimais simples: "-27.12345, -48.12345" ou "Lat -27,1 Long -48,2"
    var reDec = /(-\d{1,2}[.,]\d{4,})\s*[;,\s]\s*(-\d{1,2}[.,]\d{4,})/g;
    pairs = [];
    while ((m = reDec.exec(text))) {
      var a = parseBrNumber(m[1]);
      var b = parseBrNumber(m[2]);
      // Brasil: longitude < -30; latitude > -34
      if (a < -30 && b > -34) pairs.push([a, b]);
      else pairs.push([b, a]);
    }
    return pairs;
  }

  function dedupeRing(coords) {
    var out = [];
    coords.forEach(function (c) {
      var last = out[out.length - 1];
      if (!last || Math.abs(last[0] - c[0]) > 1e-9 || Math.abs(last[1] - c[1]) > 1e-9) out.push(c);
    });
    if (out.length > 1) {
      var f = out[0];
      var l = out[out.length - 1];
      if (Math.abs(f[0] - l[0]) < 1e-9 && Math.abs(f[1] - l[1]) < 1e-9) out.pop();
    }
    return out;
  }

  function parseMemorial(text, crsChoice) {
    var mode = crsChoice || "auto";
    var coords = [];
    var used = "";
    if (mode === "auto" || mode.indexOf("EPSG:319") === 0) {
      var utm = parseUtmPairs(text);
      if (utm.length >= 3 && typeof proj4 !== "undefined") {
        var code = mode === "auto" ? detectUtmZone(text) : mode;
        coords = utm.map(function (p) {
          return proj4(code, "EPSG:4326", [p[0], p[1]]);
        });
        used = code.replace("EPSG:31982", "UTM 22S").replace("EPSG:31983", "UTM 23S").replace("EPSG:31984", "UTM 24S");
      }
    }
    if (coords.length < 3 && (mode === "auto" || mode === "geo")) {
      coords = parseGeoPairs(text);
      used = "geográficas (SIRGAS 2000)";
    }
    coords = dedupeRing(coords);
    if (coords.length < 3) return null;
    return {
      geometry: { type: "Polygon", coordinates: [coords.concat([coords[0]])] },
      vertices: coords.length,
      crsLabel: used,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Módulo                                                              */
  /* ------------------------------------------------------------------ */

  function init(options) {
    var store = global.VTStore;
    var mapApi = global.VTServicoMap;
    var page = global.VTServicoPage;
    var serviceId = options.serviceId;
    var section = $("section-ambiental");
    if (!section || !mapApi || !ENV || !AN || !global.turf) return null;

    var map = mapApi.map;
    map.createPane("pane-env");
    map.getPane("pane-env").style.zIndex = 350;
    map.createPane("pane-env-result");
    map.getPane("pane-env-result").style.zIndex = 450;

    var envState = Object.assign(
      { activeLayers: [], riverWidth: 30, lakeWidth: 50, perimeterId: null, lastRun: null, opacity: {} },
      store.getServiceEnv(serviceId) || {}
    );

    var activeLeaflet = {}; // id -> Leaflet layer
    var resultGroup = L.featureGroup([], { pane: "pane-env-result" }).addTo(map);
    var appLayer = null;
    var appResult = null;
    var lastAnalysis = null;
    var restored = false;

    /** Arredonda coordenadas (7 casas, ~1 cm) para guardar a APP junto do serviço. */
    function roundGeom(g) {
      if (!g) return null;
      function r(c) {
        return Array.isArray(c[0]) ? c.map(r) : [Math.round(c[0] * 1e7) / 1e7, Math.round(c[1] * 1e7) / 1e7];
      }
      return { type: g.type, coordinates: r(g.coordinates) };
    }

    function persist() {
      store.updateServiceEnv(serviceId, envState);
    }

    /* ---------------- Perímetro ---------------- */

    var selPer = $("env-perimeter-select");
    var perMeta = $("env-perimeter-meta");
    var perEmpty = $("env-perimeter-empty");
    var perWrap = $("env-perimeter-wrap");

    function perimeters() {
      return store.getPerimeters(serviceId).filter(function (p) {
        return p.geometry && p.geometry.coordinates;
      });
    }

    function currentPerimeter() {
      var list = perimeters();
      return (
        list.find(function (p) { return p.id === envState.perimeterId; }) ||
        list[0] ||
        null
      );
    }

    function currentPerimeterFeature() {
      var p = currentPerimeter();
      return p ? AN.perimeterFeature(p.geometry) : null;
    }

    function renderPerimeterSelect(selectId) {
      var list = perimeters();
      if (selectId) envState.perimeterId = selectId;
      perEmpty.hidden = list.length > 0;
      perWrap.hidden = list.length === 0;
      selPer.innerHTML = list
        .map(function (p) {
          return '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>";
        })
        .join("");
      var cur = currentPerimeter();
      if (cur) {
        selPer.value = cur.id;
        envState.perimeterId = cur.id;
        var feat = AN.perimeterFeature(cur.geometry);
        var areaM2 = feat ? global.turf.area(feat) : 0;
        var verts = cur.geometry.coordinates[0].length - 1;
        perMeta.textContent = verts + " vértices · " + fmtArea(areaM2);
      } else {
        perMeta.textContent = "";
      }
      updateActionsEnabled();
    }

    selPer.addEventListener("change", function () {
      envState.perimeterId = selPer.value;
      persist();
      renderPerimeterSelect();
      clearResults();
      var p = currentPerimeter();
      if (p) mapApi.fitGeometry(p.geometry);
    });

    $("env-perimeter-zoom").addEventListener("click", function () {
      var p = currentPerimeter();
      if (p) mapApi.fitGeometry(p.geometry);
    });

    $("env-per-draw").addEventListener("click", function () {
      if (page && page.startDrawPerimeter) page.startDrawPerimeter();
    });
    $("env-per-import").addEventListener("click", function () {
      if (page && page.startImportPerimeter) page.startImportPerimeter();
    });

    $("env-per-kml").addEventListener("click", function () {
      var p = currentPerimeter();
      if (!p) {
        alert("Defina o perímetro do imóvel primeiro.");
        return;
      }
      var ring = p.geometry.coordinates[0]
        .map(function (c) { return c[0].toFixed(8) + "," + c[1].toFixed(8) + ",0"; })
        .join(" ");
      var kml =
        '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + esc(p.name) +
        "</name><Placemark><name>" + esc(p.name) +
        "</name><Style><LineStyle><color>ff00a5ff</color><width>3</width></LineStyle><PolyStyle><color>4000a5ff</color></PolyStyle></Style>" +
        "<Polygon><outerBoundaryIs><LinearRing><coordinates>" + ring +
        "</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>";
      downloadText(
        (store.getServiceCode(serviceId) + "-" + p.name).replace(/[^\w\- ]+/g, "").replace(/\s+/g, "_") + ".kml",
        kml,
        "application/vnd.google-earth.kml+xml"
      );
    });

    document.addEventListener("vt:perimeters-changed", function (e) {
      var newId = e.detail && e.detail.addedId;
      renderPerimeterSelect(newId || null);
      if (newId) {
        persist();
        clearResults();
      }
    });

    /* ---------------- Memorial / matrícula ---------------- */

    var memModal = $("env-memorial-modal");
    var memText = $("env-memorial-text");
    var memCrs = $("env-memorial-crs");
    var memStatus = $("env-memorial-status");
    var memPreview = null;

    function closeMemorial() {
      memModal.hidden = true;
      if (memPreview) {
        map.removeLayer(memPreview);
        memPreview = null;
      }
    }

    function previewMemorial() {
      var parsed = parseMemorial(memText.value, memCrs.value);
      if (memPreview) {
        map.removeLayer(memPreview);
        memPreview = null;
      }
      if (!parsed) {
        memStatus.textContent = memText.value.trim()
          ? "Nenhum conjunto de 3+ coordenadas reconhecido. Confira o sistema de coordenadas."
          : "Cole o texto do memorial descritivo ou da matrícula.";
        memStatus.className = "env-memorial__status is-warn";
        return null;
      }
      memStatus.textContent =
        parsed.vertices + " vértices reconhecidos (" + parsed.crsLabel + "). Confira o desenho no mapa.";
      memStatus.className = "env-memorial__status is-ok";
      memPreview = L.geoJSON(parsed.geometry, {
        pane: "pane-env-result",
        style: { color: "#f59e0b", weight: 2, dashArray: "5 4", fillOpacity: 0.08 },
      }).addTo(map);
      map.fitBounds(memPreview.getBounds(), { padding: [40, 40], maxZoom: 17 });
      return parsed;
    }

    $("env-per-memorial").addEventListener("click", function () {
      memModal.hidden = false;
      memStatus.textContent = "Cole o texto do memorial descritivo ou da matrícula.";
      memStatus.className = "env-memorial__status";
      setTimeout(function () { memText.focus(); }, 50);
    });
    $("env-memorial-preview").addEventListener("click", previewMemorial);
    memCrs.addEventListener("change", function () {
      if (memText.value.trim()) previewMemorial();
    });
    $("env-memorial-cancel").addEventListener("click", closeMemorial);
    memModal.addEventListener("click", function (e) {
      if (e.target === memModal) closeMemorial();
    });
    $("env-memorial-ok").addEventListener("click", function () {
      var parsed = previewMemorial();
      if (!parsed) return;
      closeMemorial();
      if (page && page.addPerimeterGeometry) {
        page.addPerimeterGeometry(parsed.geometry, "Perímetro da matrícula");
      }
    });
    $("env-memorial-file").addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        memText.value = String(reader.result || "");
        previewMemorial();
      };
      reader.readAsText(file, "utf-8");
      e.target.value = "";
    });

    /* ---------------- Camadas ---------------- */

    var groupsEl = $("env-layer-groups");
    var proxyChip = $("env-proxy-chip");

    function layerNeedsProxy(layer) {
      return layer.query && !layer.query.cors;
    }

    function renderLayerGroups() {
      var proxyOk = ENV.proxyAvailable();
      groupsEl.innerHTML = ENV.GROUPS.map(function (g) {
        var items = ENV.LAYERS.filter(function (l) { return l.group === g.id; });
        var activeCount = items.filter(function (l) { return envState.activeLayers.indexOf(l.id) !== -1; }).length;
        return (
          '<details class="env-group" data-group="' + g.id + '"' + (g.id === "app" || g.id === "uc" ? " open" : "") + ">" +
          '<summary class="env-group__head"><span class="env-group__title">' + esc(g.label) + "</span>" +
          '<span class="env-group__count" data-count="' + g.id + '">' + (activeCount ? activeCount + " ativa(s)" : "") + "</span>" +
          '<span class="servico-accordion__chev" aria-hidden="true"></span></summary>' +
          '<div class="env-group__body">' +
          items.map(function (l) {
            var on = envState.activeLayers.indexOf(l.id) !== -1 || (l.computed && appLayer && map.hasLayer(appLayer));
            var needsProxy = layerNeedsProxy(l);
            var disabled = l.computed && !appResult;
            return (
              '<div class="env-layer' + (on ? " is-on" : "") + '" data-layer="' + l.id + '">' +
              '<label class="env-layer__main">' +
              '<input type="checkbox" class="env-layer__check" data-layer="' + l.id + '"' + (on ? " checked" : "") + (disabled ? " disabled" : "") + ">" +
              '<span class="env-layer__swatch" style="--sw:' + l.color + '"></span>' +
              '<span class="env-layer__text"><span class="env-layer__label">' + esc(l.label) + "</span>" +
              '<span class="env-layer__source">' + esc(l.source) +
              (needsProxy ? ' · <span class="env-layer__tag' + (proxyOk ? "" : " is-warn") + '" title="A consulta vetorial desta fonte usa o proxy">' + (proxyOk ? "via VT GIS" : "análise requer login") + "</span>" : "") +
              (l.computed && !appResult ? ' · <span class="env-layer__tag">calcule abaixo</span>' : "") +
              "</span></span></label>" +
              '<button type="button" class="env-layer__more" data-more="' + l.id + '" title="Detalhes, legenda e transparência" aria-label="Detalhes">⋯</button>' +
              '<div class="env-layer__detail" data-detail="' + l.id + '" hidden></div>' +
              "</div>"
            );
          }).join("") +
          "</div></details>"
        );
      }).join("");

      groupsEl.querySelectorAll(".env-layer__check").forEach(function (cb) {
        cb.addEventListener("change", function () {
          setLayerOn(cb.getAttribute("data-layer"), cb.checked);
        });
      });
      groupsEl.querySelectorAll(".env-layer__more").forEach(function (btn) {
        btn.addEventListener("click", function () {
          toggleDetail(btn.getAttribute("data-more"));
        });
      });
      updateProxyChip();
    }

    function updateGroupCounts() {
      ENV.GROUPS.forEach(function (g) {
        var el = groupsEl.querySelector('[data-count="' + g.id + '"]');
        if (!el) return;
        var n = ENV.LAYERS.filter(function (l) {
          return l.group === g.id && (envState.activeLayers.indexOf(l.id) !== -1 || (l.computed && appLayer && map.hasLayer(appLayer)));
        }).length;
        el.textContent = n ? n + " ativa(s)" : "";
      });
    }

    function toggleDetail(id) {
      var layer = ENV.get(id);
      var box = groupsEl.querySelector('[data-detail="' + id + '"]');
      if (!box || !layer) return;
      if (!box.hidden) {
        box.hidden = true;
        return;
      }
      var legend = ENV.legendUrl(layer);
      var op = envState.opacity[id] !== undefined ? envState.opacity[id] : layer.display && layer.display.type === "wms" ? 0.85 : 0.8;
      box.innerHTML =
        (layer.info ? '<p class="env-layer__info">' + esc(layer.info) + "</p>" : "") +
        (layer.computed
          ? ""
          : '<label class="env-layer__opacity">Transparência <input type="range" min="0.1" max="1" step="0.05" value="' + op + '" data-opacity="' + id + '"></label>') +
        (legend ? '<div class="env-layer__legend"><img alt="Legenda" loading="lazy" src="' + esc(legend) + '" onerror="this.parentNode.hidden=true"></div>' : "") +
        '<p class="env-layer__src">Fonte: ' + esc(layer.source) + "</p>";
      box.hidden = false;
      var range = box.querySelector("[data-opacity]");
      if (range) {
        range.addEventListener("input", function () {
          var v = parseFloat(range.value);
          envState.opacity[id] = v;
          if (activeLeaflet[id] && activeLeaflet[id].setOpacity) activeLeaflet[id].setOpacity(v);
        });
        range.addEventListener("change", persist);
      }
    }

    function setLayerOn(id, on, silent) {
      var layer = ENV.get(id);
      if (!layer) return;
      var row = groupsEl.querySelector('.env-layer[data-layer="' + id + '"]');
      if (row) row.classList.toggle("is-on", on);

      if (layer.computed) {
        if (appLayer) {
          if (on) appLayer.addTo(map);
          else map.removeLayer(appLayer);
        }
        updateGroupCounts();
        return;
      }

      var idx = envState.activeLayers.indexOf(id);
      if (on && idx === -1) envState.activeLayers.push(id);
      if (!on && idx !== -1) envState.activeLayers.splice(idx, 1);
      if (!silent) persist();
      updateGroupCounts();

      if (!on) {
        if (activeLeaflet[id]) {
          map.removeLayer(activeLeaflet[id]);
          delete activeLeaflet[id];
        }
        return;
      }
      if (activeLeaflet[id]) return;
      if (row) row.classList.add("is-loading");
      ENV.createDisplayLayer(layer, "pane-env").then(function (lyr) {
        if (row) row.classList.remove("is-loading");
        if (!lyr || envState.activeLayers.indexOf(id) === -1) return;
        if (envState.opacity[id] !== undefined && lyr.setOpacity) lyr.setOpacity(envState.opacity[id]);
        var errors = 0;
        lyr.on("tileerror", function () {
          errors += 1;
          if (errors === 4 && row) row.classList.add("is-error");
        });
        lyr.on("tileload", function () {
          if (row) row.classList.remove("is-error");
        });
        activeLeaflet[id] = lyr.addTo(map);
      });
    }

    $("env-layers-off").addEventListener("click", function () {
      envState.activeLayers.slice().forEach(function (id) {
        setLayerOn(id, false, true);
      });
      if (appLayer) map.removeLayer(appLayer);
      persist();
      renderLayerGroups();
    });

    function updateProxyChip() {
      if (!proxyChip) return;
      var ok = ENV.proxyAvailable();
      proxyChip.className = "env-proxy-chip " + (ok ? "is-ok" : "is-warn");
      proxyChip.textContent = ok
        ? ENV.getCustomProxy()
          ? "Proxy personalizado ativo"
          : /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)
          ? "Servidor local com proxy ativo"
          : "Consultas oficiais via VT GIS (online)"
        : "Entre com sua conta para consultar IMA e DECEA";
      proxyChip.title = ok
        ? "Consultas vetoriais a fontes sem CORS (IMA/SC) passam pelo proxy."
        : "Entre com sua conta (ou abra pelo iniciar.bat) para analisar as camadas do IMA e do DECEA.";
    }

    /* ---------------- Identificar (clique no mapa) ---------------- */

    var identifyEnabled = true;

    map.on("click", function (e) {
      if (!identifyEnabled || section.hidden) return;
      if (mapApi.isBusy && mapApi.isBusy()) return;
      var ids = envState.activeLayers.filter(function (id) {
        var l = ENV.get(id);
        return l && l.query && (l.query.cors || ENV.proxyAvailable());
      });
      if (!ids.length) return;
      var p1 = map.containerPointToLatLng(L.point(e.containerPoint.x - 6, e.containerPoint.y + 6));
      var p2 = map.containerPointToLatLng(L.point(e.containerPoint.x + 6, e.containerPoint.y - 6));
      var bbox = [p1.lng, p1.lat, p2.lng, p2.lat];
      var popup = L.popup({ maxWidth: 320, maxHeight: 320, className: "env-popup" })
        .setLatLng(e.latlng)
        .setContent('<div class="env-popup__loading">Consultando camadas ativas…</div>')
        .openOn(map);
      runLimited(ids.slice(0, 8), 4, function (id) {
        var layer = ENV.get(id);
        return ENV.queryBbox(layer, bbox, 5)
          .then(function (fc) { return { layer: layer, fc: fc }; })
          .catch(function () { return { layer: layer, fc: { features: [] } }; });
      }).then(function (list) {
        var html = list
          .filter(function (r) { return r.fc.features.length; })
          .map(function (r) {
            return r.fc.features.slice(0, 3).map(function (f) {
              var rows = ENV.visibleAttributes(f.properties)
                .map(function (kv) {
                  return '<div class="popup-row"><span>' + esc(kv[0]) + "</span><span>" + esc(kv[1]) + "</span></div>";
                })
                .join("");
              return (
                '<div class="env-popup__item"><div class="env-popup__layer" style="--sw:' + r.layer.color + '">' + esc(r.layer.label) + "</div>" +
                "<h3>" + esc(ENV.featureName(r.layer, f.properties)) + "</h3>" + rows + "</div>"
              );
            }).join("");
          })
          .join("");
        popup.setContent(html || '<div class="env-popup__loading">Nenhuma feição das camadas ativas neste ponto.</div>');
      });
    });

    /* ---------------- APP ---------------- */

    var selRiver = $("env-app-river");
    var selLake = $("env-app-lake");
    var appBtn = $("env-app-run");
    var appOut = $("env-app-result");

    selRiver.innerHTML = AN.RIVER_WIDTH_CLASSES.map(function (c) {
      return '<option value="' + c.value + '">' + esc(c.label) + "</option>";
    }).join("");
    selLake.innerHTML = AN.LAKE_CLASSES.map(function (c) {
      return '<option value="' + c.value + '">' + esc(c.label) + "</option>";
    }).join("");
    selRiver.value = String(envState.riverWidth);
    selLake.value = String(envState.lakeWidth);
    selRiver.addEventListener("change", function () {
      envState.riverWidth = Number(selRiver.value);
      persist();
    });
    selLake.addEventListener("change", function () {
      envState.lakeWidth = Number(selLake.value);
      persist();
    });
    var chkTemp = $("env-app-temp");
    chkTemp.checked = envState.includeTemporary !== false;
    chkTemp.addEventListener("change", function () {
      envState.includeTemporary = chkTemp.checked;
      persist();
    });

    function setAppLayer(result) {
      if (appLayer) {
        map.removeLayer(appLayer);
        appLayer = null;
      }
      if (!result || !result.geometry) return;
      appLayer = L.geoJSON(result.geometry, {
        pane: "pane-env-result",
        style: { color: "#0f766e", weight: 1.5, fillColor: "#14b8a6", fillOpacity: 0.38 },
      }).bindPopup(
        "<h3>APP calculada</h3>" +
          '<div class="popup-row"><span>Área no imóvel</span><span>' + fmtHa(result.areaHa) + "</span></div>" +
          '<div class="popup-row"><span>Faixa de rios</span><span>' + result.params.riverWidth + " m</span></div>" +
          '<div class="popup-row"><span>Raio de nascentes</span><span>' + result.params.springRadius + " m</span></div>" +
          '<div class="popup-row"><span>Faixa de lagos</span><span>' + result.params.lakeWidth + " m</span></div>"
      );
      appLayer.addTo(map);
    }

    function fetchHydro(perFeature) {
      var bbox = AN.expandedBbox(perFeature, 700);
      var notes = [];
      function q(id) {
        return ENV.queryBbox(ENV.get(id), bbox, 3000);
      }
      var empty = { type: "FeatureCollection", features: [] };

      var rivers = q("ima_hidro")
        .then(function (fc) {
          notes.push("Hidrografia: IMA/SC (base detalhada)");
          return fc;
        })
        .catch(function () {
          return q("rios_dnit").then(function (fc) {
            notes.push("Hidrografia: base nacional DNIT/IBAMA (escala regional — pode omitir córregos; o serviço detalhado do IMA não respondeu)");
            return fc;
          }).catch(function () {
            notes.push("Hidrografia indisponível");
            return empty;
          });
        });
      var springs = q("ima_nascentes").catch(function (err) {
        notes.push(
          err && err.name === "ProxyUnavailableError"
            ? "Nascentes não consideradas: entre com sua conta para consultar a base do IMA"
            : "Nascentes não consideradas: serviço do IMA indisponível no momento"
        );
        return empty;
      });
      var lakes = q("ima_massa").catch(function () {
        notes.push("Lagos/represas não considerados: serviço indisponível no momento");
        return empty;
      });
      return Promise.all([rivers, springs, lakes]).then(function (r) {
        return { rivers: r[0], springs: r[1], lakes: r[2], notes: notes };
      });
    }

    function runApp() {
      var perFeature = currentPerimeterFeature();
      if (!perFeature) return Promise.resolve(null);
      appBtn.disabled = true;
      appOut.hidden = false;
      appOut.innerHTML = '<div class="env-progress">Buscando hidrografia oficial e calculando faixas de APP…</div>';
      return fetchHydro(perFeature)
        .then(function (inputs) {
          var result = AN.computeApp(perFeature, inputs, {
            riverWidth: envState.riverWidth,
            lakeWidth: envState.lakeWidth,
            includeTemporary: envState.includeTemporary !== false,
          });
          result.notes = inputs.notes;
          result.perimeterAreaHa = global.turf.area(perFeature) / 10000;
          appResult = result;
          setAppLayer(result);
          renderAppResult();
          renderLayerGroups();
          envState.lastApp = {
            date: new Date().toISOString(),
            perimeterId: envState.perimeterId,
            areaHa: result.areaHa,
            byType: result.byType,
            params: result.params,
            geometry: roundGeom(result.geometry),
          };
          persist();
          return result;
        })
        .catch(function (err) {
          appOut.innerHTML = '<div class="env-msg is-error">Falha no cálculo: ' + esc(err.message || err) + "</div>";
          return null;
        })
        .finally(function () {
          appBtn.disabled = false;
        });
    }

    function renderAppResult() {
      var r = appResult;
      if (!r) return;
      var pct = r.perimeterAreaHa > 0 ? (r.areaHa / r.perimeterAreaHa) * 100 : 0;
      appOut.hidden = false;
      appOut.innerHTML =
        '<div class="env-app-card">' +
        '<div class="env-app-card__total"><span>APP no imóvel</span><strong>' + fmtHa(r.areaHa) + "</strong><em>" + fmtNum(pct, 1) + "% da área</em></div>" +
        '<div class="env-app-card__rows">' +
        '<div><span>Cursos d\'água (' + r.counts.rios + " trechos, " + r.params.riverWidth + " m)</span><span>" + fmtHa(r.byType.rios) + "</span></div>" +
        (r.params.includeTemporary ? "" : '<div><span>Cursos intermitentes não considerados</span><span></span></div>') +
        "<div><span>Nascentes (" + r.counts.nascentes + ", raio " + r.params.springRadius + " m)</span><span>" + fmtHa(r.byType.nascentes) + "</span></div>" +
        "<div><span>Lagos/represas (" + r.counts.lagos + ", " + r.params.lakeWidth + " m)</span><span>" + fmtHa(r.byType.lagos) + "</span></div>" +
        "</div>" +
        (r.notes && r.notes.length ? '<p class="env-note">' + r.notes.map(esc).join("<br>") + "</p>" : "") +
        '<p class="env-note">Sobreposições de faixas são contadas uma vez no total. Não inclui APP de declividade, topo de morro, restinga e veredas.</p>' +
        "</div>";
    }

    appBtn.addEventListener("click", runApp);

    /* ---------------- Análise de restrições ---------------- */

    var runBtn = $("env-run");
    var runOut = $("env-results");
    var reportBtn = $("env-report");
    var exportBtn = $("env-export");

    function clearResults() {
      resultGroup.clearLayers();
      lastAnalysis = null;
      appResult = null;
      setAppLayer(null);
      runOut.innerHTML = "";
      runOut.hidden = true;
      appOut.innerHTML = "";
      appOut.hidden = true;
      reportBtn.disabled = true;
      exportBtn.disabled = true;
    }

    function updateActionsEnabled() {
      var has = !!currentPerimeter();
      runBtn.disabled = !has;
      appBtn.disabled = !has;
    }

    function drawHit(layer, hit) {
      var geoms = [hit.geometry].concat(hit.extraGeometries || []).filter(Boolean);
      geoms.forEach(function (g) {
        L.geoJSON(g, {
          pane: "pane-env-result",
          style: { color: layer.color, weight: 2.5, dashArray: "6 4", fillColor: layer.color, fillOpacity: 0.18 },
          pointToLayer: function (f, ll) {
            return L.circleMarker(ll, { pane: "pane-env-result", radius: 7, color: "#fff", weight: 2, fillColor: layer.color, fillOpacity: 1 });
          },
        })
          .bindPopup(
            '<div class="env-popup__layer" style="--sw:' + layer.color + '">' + esc(layer.label) + "</div>" +
              "<h3>" + esc(hit.name) + "</h3>" +
              (hit.details ? "<p>" + esc(hit.details) + "</p>" : "") +
              '<div class="popup-row"><span>No imóvel</span><span>' + esc(hitMetric(hit)) + "</span></div>"
          )
          .addTo(resultGroup);
      });
    }

    function runAnalysis() {
      var perFeature = currentPerimeterFeature();
      if (!perFeature) return;
      var perAreaM2 = global.turf.area(perFeature);
      var layers = ENV.LAYERS.filter(function (l) { return l.analysis; });
      var proxyOk = ENV.proxyAvailable();

      resultGroup.clearLayers();
      runBtn.disabled = true;
      reportBtn.disabled = true;
      exportBtn.disabled = true;
      runOut.hidden = false;
      var done = 0;
      runOut.innerHTML =
        '<div class="env-progress"><span id="env-progress-text">Consultando 0 de ' + layers.length + " fontes oficiais…</span>" +
        '<div class="env-progress__bar"><i id="env-progress-bar" style="width:0%"></i></div></div>';

      var appJob = runApp();

      var analysisJob = runLimited(layers, 5, function (layer) {
        var maxProx = Math.max(layer.proximityKm || 0, 0.05) * 1000;
        var bbox = AN.expandedBbox(perFeature, maxProx + 30);
        var job;
        if (layer.query && !layer.query.cors && !proxyOk) {
          job = Promise.resolve({ layer: layer, status: "proxy", hits: [], nearby: [] });
        } else {
          job = ENV.queryBbox(layer, bbox, 2000)
            .then(function (fc) {
              var ev = AN.evaluateLayer(layer, fc, perFeature, perAreaM2);
              return { layer: layer, status: "ok", hits: ev.hits, nearby: ev.nearby, total: fc.features.length };
            })
            .catch(function (err) {
              var status = err && err.name === "ProxyUnavailableError" ? "proxy" : "erro";
              return { layer: layer, status: status, error: err && err.message, hits: [], nearby: [] };
            });
        }
        return job.then(function (r) {
          done += 1;
          var t = $("env-progress-text");
          var b = $("env-progress-bar");
          if (t) t.textContent = "Consultando " + done + " de " + layers.length + " fontes oficiais…";
          if (b) b.style.width = Math.round((done / layers.length) * 100) + "%";
          return r;
        });
      });

      Promise.all([analysisJob, appJob]).then(function (res) {
        var results = res[0];
        var per = currentPerimeter();
        lastAnalysis = {
          date: new Date(),
          perimeter: per,
          perimeterAreaM2: perAreaM2,
          results: results,
          app: appResult,
        };
        results.forEach(function (r) {
          // Camadas informativas (bioma, CAR, SIGEF…) ficam só na lista/relatório.
          if (r.layer.severity === "info") return;
          r.hits.forEach(function (h) { drawHit(r.layer, h); });
        });
        renderAnalysis();
        envState.lastRun = {
          date: lastAnalysis.date.toISOString(),
          perimeterId: per ? per.id : null,
          summary: results.map(function (r) {
            return {
              layerId: r.layer.id,
              status: r.status,
              hits: r.hits.map(function (h) { return { name: h.name, metric: hitMetric(h) }; }),
              nearby: r.nearby.slice(0, 5).map(function (n) { return { name: n.name, metric: hitMetric(n) }; }),
            };
          }),
        };
        persist();
        reportBtn.disabled = false;
        exportBtn.disabled = false;
      }).finally(function () {
        runBtn.disabled = false;
      });
    }

    function renderAnalysis() {
      if (!lastAnalysis) return;
      var results = lastAnalysis.results;
      var withHits = results.filter(function (r) { return r.hits.length; });
      var withNear = results.filter(function (r) { return !r.hits.length && r.nearby.length; });
      var clean = results.filter(function (r) { return r.status === "ok" && !r.hits.length && !r.nearby.length; });
      var unavailable = results.filter(function (r) { return r.status !== "ok"; });
      var high = withHits.filter(function (r) { return r.layer.severity === "alta"; }).length;

      function hitList(r, items) {
        return items.map(function (h) {
          return '<li><span class="env-hit__name">' + esc(h.name) + "</span>" +
            (h.details ? '<span class="env-hit__details">' + esc(h.details) + "</span>" : "") +
            '<span class="env-hit__metric">' + esc(hitMetric(h)) + "</span></li>";
        }).join("");
      }

      function card(r, mode) {
        var items = mode === "hit" ? r.hits : r.nearby;
        return (
          '<div class="env-result env-result--' + mode + " env-result--" + (r.layer.severity || "info") + '">' +
          '<div class="env-result__head"><span class="env-result__dot" style="--sw:' + r.layer.color + '"></span>' +
          '<span class="env-result__label">' + esc(r.layer.label) + "</span>" +
          '<span class="env-result__badge">' + (mode === "hit" ? "Sobrepõe" : "Próximo") + "</span></div>" +
          '<ul class="env-result__list">' + hitList(r, items.slice(0, 8)) + "</ul>" +
          (items.length > 8 ? '<p class="env-note">+ ' + (items.length - 8) + " outra(s)</p>" : "") +
          '<p class="env-result__src">' + esc(r.layer.source) + (r.layer.info ? " · " + esc(r.layer.info) : "") + "</p>" +
          "</div>"
        );
      }

      runOut.hidden = false;
      runOut.innerHTML =
        '<div class="env-summary' + (high ? " has-high" : "") + '">' +
        "<strong>" + (withHits.length ? withHits.length + " camada(s) com sobreposição" : "Nenhuma sobreposição encontrada") + "</strong>" +
        "<span>" + (high ? high + " de maior relevância · " : "") + withNear.length + " com ocorrência próxima · " +
        clean.length + " sem ocorrência" + (unavailable.length ? " · " + unavailable.length + " indisponível(is)" : "") + "</span>" +
        "<em>Consulta em " + lastAnalysis.date.toLocaleString("pt-BR") + "</em></div>" +
        withHits.map(function (r) { return card(r, "hit"); }).join("") +
        withNear.map(function (r) { return card(r, "near"); }).join("") +
        (clean.length
          ? '<details class="env-clean"><summary>Sem ocorrência (' + clean.length + ")</summary><ul>" +
            clean.map(function (r) { return "<li>" + esc(r.layer.label) + ' <span>· ' + esc(r.layer.source) + "</span></li>"; }).join("") +
            "</ul></details>"
          : "") +
        (unavailable.length
          ? '<details class="env-clean env-clean--warn"' + (withHits.length ? "" : " open") + "><summary>Não consultadas (" + unavailable.length + ")</summary><ul>" +
            unavailable.map(function (r) {
              return "<li>" + esc(r.layer.label) + " <span>· " +
                (r.status === "proxy" ? "requer login (entre com sua conta)" : "serviço indisponível" + (r.error ? ": " + esc(r.error) : "")) +
                "</span></li>";
            }).join("") +
            "</ul></details>"
          : "") +
        '<p class="env-note">Triagem automática com bases públicas oficiais, nas escalas e datas de atualização de cada órgão. Não substitui vistoria, certidões ou manifestação do órgão ambiental.</p>';
    }

    runBtn.addEventListener("click", runAnalysis);

    /* ---------------- Relatório e exportação ---------------- */

    function reportHtml() {
      var a = lastAnalysis;
      var svc = store.getServiceById(serviceId) || {};
      var client = svc.clientId ? store.getClientById(svc.clientId) : null;
      var code = store.getServiceCode(serviceId);
      var per = a.perimeter || {};
      var rows = a.results
        .map(function (r) {
          var status;
          if (r.status !== "ok") status = r.status === "proxy" ? "Não consultada (requer login)" : "Serviço indisponível";
          else if (r.hits.length) status = r.hits.map(function (h) { return esc(h.name) + " — " + esc(hitMetric(h)); }).join("<br>");
          else if (r.nearby.length) status = r.nearby.slice(0, 5).map(function (h) { return esc(h.name) + " — " + esc(hitMetric(h)); }).join("<br>");
          else status = "Sem ocorrência";
          var cls = r.hits.length ? (r.layer.severity === "alta" ? "hit-high" : "hit") : r.nearby.length ? "near" : r.status !== "ok" ? "na" : "";
          return '<tr class="' + cls + '"><td>' + esc(r.layer.label) + "</td><td>" +
            (r.hits.length ? "Sobrepõe" : r.nearby.length ? "Próximo" : r.status !== "ok" ? "—" : "Não") +
            "</td><td>" + status + "</td><td>" + esc(r.layer.source) + "</td></tr>";
        })
        .join("");
      var app = a.app;
      var appHtml = app
        ? "<table><tr><th>Componente</th><th>Parâmetro</th><th>Área no imóvel</th></tr>" +
          "<tr><td>Cursos d'água (" + app.counts.rios + " trechos)</td><td>" + app.params.riverWidth + " m</td><td>" + fmtHa(app.byType.rios) + "</td></tr>" +
          "<tr><td>Nascentes (" + app.counts.nascentes + ")</td><td>raio " + app.params.springRadius + " m</td><td>" + fmtHa(app.byType.nascentes) + "</td></tr>" +
          "<tr><td>Lagos e represas (" + app.counts.lagos + ")</td><td>" + app.params.lakeWidth + " m</td><td>" + fmtHa(app.byType.lagos) + "</td></tr>" +
          "<tr class=\"total\"><td colspan=\"2\">Total de APP (sem dupla contagem)</td><td>" + fmtHa(app.areaHa) + " (" + fmtNum((app.areaHa * 10000 / a.perimeterAreaM2) * 100, 1) + "%)</td></tr></table>" +
          (app.notes && app.notes.length ? "<p class=\"note\">" + app.notes.map(esc).join("<br>") + "</p>" : "")
        : "<p>APP não calculada.</p>";

      return (
        '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório ambiental — ' + esc(code) + "</title>" +
        "<style>body{font-family:Segoe UI,system-ui,sans-serif;color:#1a2332;margin:32px;font-size:12px}h1{font-size:18px;margin:0 0 4px}" +
        "h2{font-size:14px;margin:24px 0 8px;border-bottom:2px solid #2d6a4f;padding-bottom:4px;color:#2d6a4f}" +
        ".meta{color:#6b7a8d;margin-bottom:16px}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}" +
        ".grid div{border:1px solid #dde3ea;border-radius:6px;padding:8px}.grid span{display:block;color:#6b7a8d;font-size:10px}" +
        "table{width:100%;border-collapse:collapse;margin-top:4px}th,td{border:1px solid #dde3ea;padding:5px 7px;text-align:left;vertical-align:top}" +
        "th{background:#f0f2f5}tr.hit-high td{background:#fef2f2}tr.hit td{background:#fffbeb}tr.near td{background:#f8fafc}tr.na td{color:#94a3b8}" +
        "tr.total td{font-weight:700;background:#ecfdf5}.note{color:#6b7a8d;font-size:10.5px;margin-top:8px}" +
        "@media print{.noprint{display:none}body{margin:12mm}}</style></head><body>" +
        '<button class="noprint" onclick="window.print()" style="float:right;padding:8px 14px">Imprimir / salvar PDF</button>' +
        "<h1>Relatório de restrições ambientais</h1>" +
        '<div class="meta">' + esc(code) + " · " + esc(svc.name || "") + (client ? " · Cliente: " + esc(client.name) : "") +
        " · Gerado em " + esc(a.date.toLocaleString("pt-BR")) + "</div>" +
        '<div class="grid"><div><span>Perímetro</span>' + esc(per.name || "—") + "</div>" +
        "<div><span>Área</span>" + fmtArea(a.perimeterAreaM2) + "</div>" +
        "<div><span>Vértices</span>" + (per.geometry ? per.geometry.coordinates[0].length - 1 : "—") + "</div>" +
        "<div><span>Camadas com sobreposição</span>" + a.results.filter(function (r) { return r.hits.length; }).length + "</div></div>" +
        "<h2>Áreas de Preservação Permanente (Lei 12.651/2012, art. 4º)</h2>" + appHtml +
        "<h2>Sobreposição com restrições e áreas protegidas</h2>" +
        "<table><tr><th>Camada</th><th>Sobreposição</th><th>Ocorrências</th><th>Fonte</th></tr>" + rows + "</table>" +
        '<p class="note">Triagem automática a partir de geoserviços públicos (IMA/SC — GeoSEUC; IBAMA — PAMGIA; ICMBio; MMA — CNUC; FUNAI; INCRA; IPHAN; ANM; SFB — SICAR; IBGE; ANA). ' +
        "Os resultados dependem da escala, da precisão e da data de atualização de cada base. Distâncias de referência: 3 km de UC (CONAMA 428/2010), 8 km de terras indígenas e quilombolas (Portaria Interministerial 60/2015), 250 m de cavidades (CONAMA 347/2004). " +
        "Este relatório não substitui vistoria de campo, certidões oficiais nem manifestação do órgão ambiental competente.</p>" +
        "</body></html>"
      );
    }

    var REPORT_MAPS = ["localizacao", "app", "uc", "restricoes", "decl_pct", "uso_solo", "inundacao"];

    function centerUtm(per) {
      try {
        var c = global.turf.centroid({ type: "Feature", geometry: per.geometry, properties: {} }).geometry.coordinates;
        var zone = Math.floor((c[0] + 180) / 6) + 1;
        var xy = global.proj4("EPSG:4326", "+proj=utm +zone=" + zone + " +south +ellps=GRS80 +units=m +no_defs", c);
        return [xy[0], xy[1], zone];
      } catch (e) {
        return null;
      }
    }

    function buildModernReport(maps) {
      var svc = store.getServiceById(serviceId) || {};
      return global.VTEnvReport.build({
        analysis: lastAnalysis,
        maps: maps || [],
        service: svc,
        client: svc.clientId ? store.getClientById(svc.clientId) : null,
        code: store.getServiceCode(serviceId),
        carimbo: global.VTCommon ? global.VTCommon.carimboDefaults() : null,
        logoUrl: new URL("assets/logo.png", window.location.href).href,
        centerUtm: lastAnalysis.perimeter ? centerUtm(lastAnalysis.perimeter) : null,
      });
    }

    reportBtn.addEventListener("click", function () {
      if (!lastAnalysis) return;
      if (!global.VTEnvReport) {
        var w0 = window.open("", "_blank");
        if (!w0) return downloadText("relatorio-ambiental.html", reportHtml(), "text/html");
        w0.document.write(reportHtml());
        w0.document.close();
        return;
      }
      // Abre a janela já no clique (senão o navegador bloqueia) e preenche depois.
      var w = window.open("", "_blank");
      if (w) {
        w.document.write(
          '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Gerando relatório…</title></head>' +
            '<body style="font-family:Segoe UI,Arial,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f0fdf4;color:#14532d">' +
            '<div style="text-align:center"><div style="font-size:20px;font-weight:700;margin-bottom:8px">Gerando relatório de restrições ambientais…</div>' +
            '<div id="msg" style="font-size:14px;color:#166534">Preparando os mapas</div></div></body></html>'
        );
      }
      reportBtn.disabled = true;
      var label = reportBtn.textContent;
      function say(t) {
        reportBtn.textContent = t;
        try {
          var el = w && w.document.getElementById("msg");
          if (el) el.textContent = t;
        } catch (e) {
          /* ignore */
        }
      }
      var job = global.VTEnvPranchas && lastAnalysis.perimeter
        ? global.VTEnvPranchas.renderReportMaps({
            perimeter: lastAnalysis.perimeter,
            themes: REPORT_MAPS,
            cover: { w: 2400, h: 790 },
            appParams: {
              riverWidth: envState.riverWidth || 30,
              lakeWidth: envState.lakeWidth || 50,
              includeTemporary: envState.includeTemporary !== false,
            },
            onProgress: function (i, n, t) {
              say(i < n ? "Gerando mapa " + (i + 1) + " de " + n + ": " + t : "Montando o relatório…");
            },
          }).then(function (r) { return r.maps; })
        : Promise.resolve([]);
      job
        .catch(function () { return []; })
        .then(function (maps) {
          var html = buildModernReport(maps);
          if (w && !w.closed) {
            w.document.open();
            w.document.write(html);
            w.document.close();
          } else {
            downloadText("Relatorio-ambiental-" + store.getServiceCode(serviceId) + ".html", html, "text/html");
          }
        })
        .finally(function () {
          reportBtn.textContent = label;
          reportBtn.disabled = false;
        });
    });

    exportBtn.addEventListener("click", function () {
      if (!lastAnalysis) return;
      var feats = [];
      var per = lastAnalysis.perimeter;
      if (per && per.geometry) {
        feats.push({ type: "Feature", geometry: per.geometry, properties: { tipo: "perimetro", nome: per.name } });
      }
      if (lastAnalysis.app && lastAnalysis.app.geometry) {
        feats.push({
          type: "Feature",
          geometry: lastAnalysis.app.geometry,
          properties: { tipo: "app_calculada", area_ha: Number(lastAnalysis.app.areaHa.toFixed(4)), faixa_rios_m: lastAnalysis.app.params.riverWidth },
        });
      }
      lastAnalysis.results.forEach(function (r) {
        r.hits.forEach(function (h) {
          [h.geometry].concat(h.extraGeometries || []).filter(Boolean).forEach(function (g) {
            feats.push({
              type: "Feature",
              geometry: g,
              properties: { tipo: "restricao", camada: r.layer.label, fonte: r.layer.source, nome: h.name, medida: hitMetric(h) },
            });
          });
        });
      });
      downloadText(
        "restricoes-ambientais-" + store.getServiceCode(serviceId) + ".geojson",
        JSON.stringify({ type: "FeatureCollection", features: feats }),
        "application/geo+json"
      );
    });

    /* ---------------- Fontes e conexão ---------------- */

    var proxyInput = $("env-proxy-url");
    proxyInput.value = ENV.getCustomProxy();
    if (proxyInput.value && proxyInput.closest("details")) proxyInput.closest("details").open = true;
    $("env-proxy-save").addEventListener("click", function () {
      ENV.setCustomProxy(proxyInput.value);
      renderLayerGroups();
      var st = $("env-proxy-status");
      st.hidden = false;
      st.textContent = proxyInput.value.trim() ? "Proxy salvo neste navegador." : "Proxy removido.";
    });

    /* ---------------- Ciclo de vida ---------------- */

    function restoreOnce() {
      if (restored) return;
      restored = true;
      envState.activeLayers.slice().forEach(function (id) {
        if (ENV.get(id)) setLayerOn(id, true, true);
      });
    }

    renderPerimeterSelect();
    renderLayerGroups();
    if (envState.lastRun) {
      var last = new Date(envState.lastRun.date);
      runOut.hidden = false;
      runOut.innerHTML =
        '<p class="env-note">Última análise em ' + esc(last.toLocaleString("pt-BR")) +
        ". Clique em “Analisar restrições” para atualizar e ver no mapa.</p>";
    }

    return {
      onShow: function () {
        if (!restored) {
          var p = currentPerimeter();
          if (p) mapApi.fitGeometry(p.geometry);
        }
        restoreOnce();
        renderPerimeterSelect();
        updateProxyChip();
      },
    };
  }

  global.VTEnvModule = { init: init, parseMemorial: parseMemorial };
})(window);
