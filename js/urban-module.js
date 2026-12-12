/*
 * VT Urbanístico — zoneamento municipal (Porto Belo, Bombinhas, Itapema, Tijucas).
 * A camada de zoneamento é importada uma vez por município (SHP/KML/GeoJSON) e
 * guardada no navegador (IndexedDB), junto com a tabela de parâmetros por zona.
 * Para cada imóvel o módulo detecta a(s) zona(s) e calcula o potencial construtivo.
 */
(function (global) {
  "use strict";

  var MUNICIPIOS = [
    { id: "porto_belo", nome: "Porto Belo", leis: "https://leismunicipais.com.br/prefeitura/sc/porto-belo" },
    { id: "bombinhas", nome: "Bombinhas", leis: "https://leismunicipais.com.br/prefeitura/sc/bombinhas" },
    { id: "itapema", nome: "Itapema", leis: "https://leismunicipais.com.br/prefeitura/sc/itapema" },
    { id: "tijucas", nome: "Tijucas", leis: "https://leismunicipais.com.br/prefeitura/sc/tijucas" },
  ];

  var PARAMS = [
    { id: "to", label: "Taxa de ocupação", unit: "%" },
    { id: "ca", label: "Coef. aproveitamento", unit: "×" },
    { id: "gabarito", label: "Gabarito", unit: "pav." },
    { id: "altura", label: "Altura máxima", unit: "m" },
    { id: "recFrontal", label: "Recuo frontal", unit: "m" },
    { id: "recLateral", label: "Afastamento lateral", unit: "m" },
    { id: "recFundos", label: "Afastamento de fundos", unit: "m" },
    { id: "perm", label: "Taxa de permeabilidade", unit: "%" },
    { id: "loteMin", label: "Lote mínimo", unit: "m²" },
    { id: "testadaMin", label: "Testada mínima", unit: "m" },
  ];

  var PALETTE = ["#e11d48", "#2563eb", "#16a34a", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#65a30d", "#ea580c", "#4f46e5", "#0d9488", "#b45309"];

  function C() {
    return global.VTCommon;
  }
  function esc(t) {
    return C().esc(t);
  }

  function norm(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
  }

  function municipioByName(name) {
    var n = norm(name);
    return MUNICIPIOS.find(function (m) {
      return norm(m.nome) === n;
    }) || null;
  }

  function colorFor(code) {
    var h = 0;
    String(code).split("").forEach(function (ch) {
      h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    });
    return PALETTE[h % PALETTE.length];
  }

  function zoningKey(munId) {
    return "urban_zoning_" + munId;
  }
  function paramsKey(munId) {
    return "urban_params_" + munId;
  }

  /* ---------------- Leitura de arquivos de zoneamento ---------------- */

  function readBuffer(file) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
      r.readAsArrayBuffer(file);
    });
  }
  function readText(file) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result || "")); };
      r.onerror = function () { rej(r.error); };
      r.readAsText(file);
    });
  }

  function loadJSZip() {
    if (global.JSZip) return Promise.resolve(global.JSZip);
    return import("https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm").then(function (m) {
      return m.default || m;
    });
  }

  function kmlToFc(text) {
    var doc = new DOMParser().parseFromString(text, "text/xml");
    var feats = [];
    function ringOf(node) {
      return (node.textContent || "")
        .trim()
        .split(/\s+/)
        .map(function (t) {
          var p = t.split(",");
          return [parseFloat(p[0]), parseFloat(p[1])];
        })
        .filter(function (c) { return isFinite(c[0]) && isFinite(c[1]); });
    }
    doc.querySelectorAll("Placemark").forEach(function (pm) {
      var props = {};
      var nm = pm.querySelector("name");
      if (nm) props.name = nm.textContent.trim();
      pm.querySelectorAll("ExtendedData Data, ExtendedData SimpleData").forEach(function (d) {
        var key = d.getAttribute("name");
        var v = d.querySelector("value") ? d.querySelector("value").textContent : d.textContent;
        if (key) props[key] = String(v || "").trim();
      });
      var polys = [];
      pm.querySelectorAll("Polygon").forEach(function (pg) {
        var outer = pg.querySelector("outerBoundaryIs coordinates") || pg.querySelector("coordinates");
        if (!outer) return;
        var rings = [ringOf(outer)];
        pg.querySelectorAll("innerBoundaryIs coordinates").forEach(function (ib) {
          rings.push(ringOf(ib));
        });
        if (rings[0].length >= 4) polys.push(rings);
      });
      if (!polys.length) return;
      feats.push({
        type: "Feature",
        properties: props,
        geometry: polys.length === 1 ? { type: "Polygon", coordinates: polys[0] } : { type: "MultiPolygon", coordinates: polys },
      });
    });
    return { type: "FeatureCollection", features: feats };
  }

  function reprojectIfNeeded(fc) {
    var first = null;
    fc.features.some(function (f) {
      var g = f.geometry;
      if (!g) return false;
      first = g.type === "Polygon" ? g.coordinates[0][0] : g.type === "MultiPolygon" ? g.coordinates[0][0][0] : null;
      return !!first;
    });
    if (!first || (Math.abs(first[0]) <= 180 && Math.abs(first[1]) <= 90)) return fc;
    if (!global.proj4) throw new Error("Coordenadas projetadas e proj4 indisponível.");
    var from = "+proj=utm +zone=22 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs";
    function tr(c) {
      return global.proj4(from, "EPSG:4326", [c[0], c[1]]);
    }
    fc.features.forEach(function (f) {
      var g = f.geometry;
      if (g.type === "Polygon") g.coordinates = g.coordinates.map(function (r) { return r.map(tr); });
      else if (g.type === "MultiPolygon") g.coordinates = g.coordinates.map(function (p) { return p.map(function (r) { return r.map(tr); }); });
    });
    return fc;
  }

  function onlyPolygons(fc) {
    var out = [];
    (fc.features || []).forEach(function (f) {
      if (f && f.geometry && /Polygon/.test(f.geometry.type)) out.push({ type: "Feature", properties: f.properties || {}, geometry: f.geometry });
    });
    return { type: "FeatureCollection", features: out };
  }

  function parseZoningFile(file) {
    var name = file.name.toLowerCase();
    if (/\.(geo)?json$/.test(name)) {
      return readText(file).then(function (t) {
        return reprojectIfNeeded(onlyPolygons(JSON.parse(t)));
      });
    }
    if (/\.kml$/.test(name)) {
      return readText(file).then(function (t) {
        return onlyPolygons(kmlToFc(t));
      });
    }
    if (/\.(zip|kmz)$/.test(name)) {
      return readBuffer(file).then(function (buf) {
        return loadJSZip()
          .then(function (JSZip) { return JSZip.loadAsync(buf); })
          .then(function (zip) {
            var names = Object.keys(zip.files);
            var kml = names.find(function (n) { return /\.kml$/i.test(n); });
            var hasShp = names.some(function (n) { return /\.shp$/i.test(n); });
            if (hasShp) {
              if (!global.shp) throw new Error("Biblioteca de shapefile não carregada.");
              return global.shp(buf).then(function (res) {
                var list = Array.isArray(res) ? res : [res];
                var feats = [];
                list.forEach(function (fc) { feats = feats.concat(fc.features || []); });
                return reprojectIfNeeded(onlyPolygons({ type: "FeatureCollection", features: feats }));
              });
            }
            if (kml) return zip.files[kml].async("text").then(function (t) { return onlyPolygons(kmlToFc(t)); });
            throw new Error("O arquivo compactado não contém shapefile (.shp) nem KML.");
          });
      });
    }
    return Promise.reject(new Error("Use shapefile compactado (.zip), KML/KMZ ou GeoJSON."));
  }

  function attributeNames(fc) {
    var counts = {};
    fc.features.slice(0, 200).forEach(function (f) {
      Object.keys(f.properties || {}).forEach(function (k) {
        counts[k] = (counts[k] || 0) + 1;
      });
    });
    return Object.keys(counts);
  }

  function guessZoneField(fc) {
    var names = attributeNames(fc);
    var pref = ["zona", "zoneamento", "sigla", "zone", "cod_zona", "codigo", "name", "nome", "descricao"];
    for (var i = 0; i < pref.length; i++) {
      var hit = names.find(function (n) { return norm(n) === pref[i]; });
      if (hit) return hit;
    }
    var partial = names.find(function (n) { return /zon|sigla/i.test(n); });
    return partial || names[0] || "";
  }

  function zoneCodes(zoning) {
    var set = {};
    zoning.fc.features.forEach(function (f) {
      var v = String((f.properties || {})[zoning.zoneField] || "").trim() || "(sem código)";
      set[v] = true;
    });
    return Object.keys(set).sort(function (a, b) { return a.localeCompare(b, "pt-BR", { numeric: true }); });
  }

  /* ---------------- Análise ---------------- */

  function safeIntersect(a, b) {
    try {
      return global.turf.intersect(a, b);
    } catch (e) {
      return null;
    }
  }

  function areaOf(f) {
    return f ? global.turf.area(f) : 0;
  }

  /**
   * opts.appGeometry: APP calculada no módulo Ambiental (descontada da área aproveitável).
   * Resultado "bruto" = parâmetros sobre a área total; "líquido" = descontando APP e
   * aplicando os afastamentos da zona predominante em todo o contorno (estimativa conservadora).
   */
  function analyze(zoning, params, perGeometry, opts) {
    opts = opts || {};
    var turf = global.turf;
    var lot = { type: "Feature", properties: {}, geometry: perGeometry };
    var lotArea = turf.area(lot);
    var bb = turf.bbox(lot);
    var app = opts.appGeometry ? { type: "Feature", properties: {}, geometry: opts.appGeometry } : null;
    var appInLot = app ? safeIntersect(lot, app) : null;
    var byZone = {};
    var appByZone = {};
    zoning.fc.features.forEach(function (f) {
      var fb = f.bbox || (f.bbox = turf.bbox(f));
      if (fb[0] > bb[2] || fb[2] < bb[0] || fb[1] > bb[3] || fb[3] < bb[1]) return;
      var inter = safeIntersect(lot, f);
      if (!inter) return;
      var a = turf.area(inter);
      if (a < 0.5) return;
      var code = String((f.properties || {})[zoning.zoneField] || "").trim() || "(sem código)";
      byZone[code] = (byZone[code] || 0) + a;
      if (appInLot) appByZone[code] = (appByZone[code] || 0) + areaOf(safeIntersect(inter, appInLot));
    });
    var zones = Object.keys(byZone)
      .map(function (code) {
        var p = (params.zones || {})[code] || null;
        var appM2 = Math.min(appByZone[code] || 0, byZone[code]);
        return {
          code: code,
          areaM2: byZone[code],
          pct: lotArea ? (byZone[code] / lotArea) * 100 : 0,
          appM2: appM2,
          netM2: byZone[code] - appM2,
          params: p,
        };
      })
      .sort(function (a, b) { return b.areaM2 - a.areaM2; });

    var covered = zones.reduce(function (s, z) { return s + z.areaM2; }, 0);
    var tot = { ocupMax: 0, construcaoMax: 0, permMin: 0, complete: true };
    var net = { appM2: appInLot ? areaOf(appInLot) : 0, hasApp: !!app, ocupTO: 0, construcaoCA: 0 };
    zones.forEach(function (z) {
      var p = z.params || {};
      if (p.to == null || p.ca == null) tot.complete = false;
      if (p.to != null) {
        tot.ocupMax += (z.areaM2 * p.to) / 100;
        net.ocupTO += (z.netM2 * p.to) / 100;
      }
      if (p.ca != null) {
        tot.construcaoMax += z.areaM2 * p.ca;
        net.construcaoCA += z.netM2 * p.ca;
      }
      if (p.perm != null) tot.permMin += (z.areaM2 * p.perm) / 100;
    });
    var main = zones[0] || null;
    var mp = (main && main.params) || {};

    // Área implantável: lote reduzido pelos afastamentos e sem a APP.
    var setback = Math.max(mp.recFrontal || 0, mp.recLateral || 0, mp.recFundos || 0);
    var envelope = lot;
    if (setback > 0) {
      try {
        envelope = turf.buffer(lot, -setback, { units: "meters" });
      } catch (e) {
        envelope = null;
      }
      if (envelope && !(envelope.geometry && envelope.geometry.coordinates && envelope.geometry.coordinates.length)) envelope = null;
    }
    var buildable = envelope;
    if (buildable && appInLot) {
      try {
        buildable = turf.difference(buildable, appInLot);
      } catch (e) {
        /* mantém o envelope */
      }
    }
    net.setback = setback;
    net.netArea = lotArea - net.appM2;
    net.buildableM2 = areaOf(buildable);
    net.buildableGeometry = buildable ? buildable.geometry : null;
    net.ocupMax = Math.min(net.ocupTO, net.buildableM2);
    net.construcaoMax = net.construcaoCA;
    if (mp.gabarito != null) net.construcaoMax = Math.min(net.construcaoMax, net.ocupMax * mp.gabarito);

    var flags = [];
    if (!zones.length) flags.push({ status: "bad", text: "O imóvel não intercepta nenhuma zona da camada importada." });
    if (zones.length > 1) flags.push({ status: "warn", text: "Imóvel em " + zones.length + " zonas — parâmetros aplicados proporcionalmente à área de cada zona." });
    if (lotArea && covered / lotArea < 0.98 && zones.length) flags.push({ status: "warn", text: C().fmtNum((1 - covered / lotArea) * 100, 1) + "% do imóvel fora das zonas mapeadas." });
    var missing = zones.filter(function (z) { return !z.params || z.params.to == null || z.params.ca == null; }).map(function (z) { return z.code; });
    if (missing.length) flags.push({ status: "warn", text: "Sem parâmetros (TO/CA) para: " + missing.join(", ") + "." });
    if (main && mp.loteMin && lotArea < mp.loteMin) {
      flags.push({ status: "warn", text: "Área do imóvel abaixo do lote mínimo da zona " + main.code + " (" + C().fmtNum(mp.loteMin) + " m²)." });
    }
    if (!app) {
      flags.push({ status: "warn", text: "APP não calculada: o potencial líquido não desconta áreas de preservação. Calcule a APP no módulo Ambiental e refaça a análise." });
    } else if (net.appM2 > 0.5) {
      flags.push({
        status: "warn",
        text: "APP de " + C().fmtNum(net.appM2, 2) + " m² (" + C().fmtNum((net.appM2 / lotArea) * 100, 1) + "% do imóvel) descontada do potencial líquido.",
      });
    }
    if (setback > 0 && !net.buildableM2) {
      flags.push({ status: "bad", text: "Com afastamentos de " + C().fmtNum(setback, 2) + " m e a APP, não sobra área implantável no lote." });
    }
    return { lotArea: lotArea, zones: zones, totals: tot, net: net, main: main, flags: flags, missing: missing };
  }

  /** Avaliação para Due Diligence (usa a última análise salva no serviço). */
  function evaluate(store, service) {
    var mod = store.getModuleData(service.id, "urban");
    var run = mod && mod.lastRun;
    if (!run) {
      var mun = municipioByName(service.municipality);
      return {
        checks: [
          {
            id: "urb",
            label: "Zoneamento urbano",
            status: "na",
            detail: mun ? "Análise urbanística ainda não executada." : "Município fora da base urbanística (Porto Belo, Bombinhas, Itapema, Tijucas).",
          },
        ],
        run: null,
      };
    }
    var checks = [];
    var zonesTxt = run.zones.map(function (z) { return z.code + " (" + C().fmtNum(z.pct, 1) + "%)"; }).join(", ");
    checks.push({
      id: "urb_zona",
      label: "Zoneamento (" + run.municipio + ")",
      status: run.zones.length ? (run.zones.length > 1 ? "warn" : "ok") : "bad",
      detail: run.zones.length ? "Zona(s): " + zonesTxt : "Imóvel fora das zonas mapeadas.",
    });
    if (run.zones.length) {
      checks.push({
        id: "urb_pot",
        label: "Potencial construtivo",
        status: run.totals.complete ? "ok" : "warn",
        detail:
          (run.net
            ? "Potencial líquido (sem APP e com afastamentos): ocupação " + C().fmtNum(run.net.ocupMax, 0) + " m², área construída " +
              C().fmtNum(run.net.construcaoMax, 0) + " m² · bruto (área total): " + C().fmtNum(run.totals.construcaoMax, 0) + " m²"
            : "Ocupação máx. " + C().fmtNum(run.totals.ocupMax, 0) + " m²; área construída máx. " + C().fmtNum(run.totals.construcaoMax, 0) + " m²") +
          (run.main && run.main.params && run.main.params.gabarito ? "; gabarito " + run.main.params.gabarito + " pav." : "") +
          (run.totals.complete ? "" : " (parâmetros incompletos)"),
      });
    }
    (run.flags || []).forEach(function (f, i) {
      if (f.status === "bad") checks.push({ id: "urb_flag" + i, label: "Urbanístico", status: "bad", detail: f.text });
    });
    return { checks: checks, run: run };
  }

  /* ======================= Interface ======================= */

  function init(opts) {
    var store = global.VTStore;
    var serviceId = opts.serviceId;
    var root = document.getElementById("section-urbanistico");
    if (!root) return null;
    var state = { munId: null, zoning: null, params: { zones: {}, lei: "" }, layer: null, showLayer: true, editZone: null, lastRun: null };

    function service() {
      return store.getServiceById(serviceId);
    }

    function mapApi() {
      return global.VTServicoMap;
    }

    function getMod() {
      return store.getModuleData(serviceId, "urban") || {};
    }
    function setMod(patch) {
      store.setModuleData(serviceId, "urban", Object.assign(getMod(), patch));
    }

    function pickMunicipio() {
      var mod = getMod();
      if (mod.munId) return mod.munId;
      var m = municipioByName(service().municipality);
      return m ? m.id : MUNICIPIOS[0].id;
    }

    function loadMunData(munId) {
      return Promise.all([store.kvGet(zoningKey(munId)), store.kvGet(paramsKey(munId))]).then(function (r) {
        state.zoning = r[0] || null;
        state.params = r[1] || { zones: {}, lei: "" };
        if (!state.params.zones) state.params.zones = {};
      });
    }

    function saveParams() {
      state.params.updatedAt = new Date().toISOString();
      return store.kvSet(paramsKey(state.munId), state.params);
    }

    function removeLayer() {
      if (state.layer && mapApi()) mapApi().map.removeLayer(state.layer);
      state.layer = null;
    }

    function drawLayer() {
      removeLayer();
      if (!state.zoning || !state.showLayer || !mapApi()) return;
      var zf = state.zoning.zoneField;
      state.layer = L.geoJSON(state.zoning.fc, {
        style: function (f) {
          var code = String((f.properties || {})[zf] || "");
          return { color: colorFor(code), weight: 1, fillColor: colorFor(code), fillOpacity: 0.18 };
        },
        onEachFeature: function (f, layer) {
          var code = String((f.properties || {})[zf] || "(sem código)");
          var p = state.params.zones[code];
          layer.bindTooltip(code, { sticky: true });
          layer.bindPopup(
            "<strong>Zona " + esc(code) + "</strong>" +
              (p && p.nome ? "<div>" + esc(p.nome) + "</div>" : "") +
              (p
                ? "<div>TO " + (p.to != null ? p.to + "%" : "—") + " · CA " + (p.ca != null ? p.ca : "—") +
                  " · " + (p.gabarito != null ? p.gabarito + " pav." : "gabarito —") + "</div>"
                : "<div><i>Parâmetros não cadastrados</i></div>")
          );
        },
      });
      state.layer.addTo(mapApi().map);
      state.layer.bringToBack();
    }

    function acc(id, title, body, open) {
      return (
        '<details class="servico-accordion urb-acc" id="' + id + '"' + (open ? " open" : "") + ">" +
        '<summary class="servico-accordion__head"><span class="servico-accordion__icon" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M4 20V9l5-3v14M9 20V6l6 3v11M15 20V9l5-3v14"/></svg>' +
        '</span><span class="servico-accordion__label">' + title +
        '</span><span class="servico-accordion__chev" aria-hidden="true"></span></summary>' +
        '<div class="servico-accordion__body">' + body + "</div></details>"
      );
    }

    function render() {
      var mun = MUNICIPIOS.find(function (m) { return m.id === state.munId; });
      var z = state.zoning;
      var svcMun = service().municipality;
      var outside = svcMun && !municipioByName(svcMun);

      var munOpts = MUNICIPIOS.map(function (m) {
        return '<option value="' + m.id + '"' + (m.id === state.munId ? " selected" : "") + ">" + esc(m.nome) + "</option>";
      }).join("");

      var layerBody =
        (outside
          ? '<div class="env-msg">O imóvel está em <b>' + esc(svcMun) + "</b>, fora dos municípios da base urbanística. Você ainda pode escolher um município abaixo.</div>"
          : "") +
        '<label class="reg-field reg-field--wide"><span>Município</span><select id="urb-mun">' + munOpts + "</select></label>" +
        (z
          ? '<div class="urb-layer-ok"><b>' + z.fc.features.length + " polígonos</b> · " + zoneCodes(z).length + " zonas<br><small>" +
            esc(z.fileName) + " · importado em " + C().formatDate(z.importedAt) + "</small></div>" +
            '<label class="reg-field reg-field--wide"><span>Atributo com o código da zona</span><select id="urb-field">' +
            attributeNames(z.fc).map(function (n) {
              return '<option value="' + esc(n) + '"' + (n === z.zoneField ? " selected" : "") + ">" + esc(n) + "</option>";
            }).join("") +
            "</select></label>" +
            '<label class="envp-check"><input type="checkbox" id="urb-show"' + (state.showLayer ? " checked" : "") + "> Mostrar zoneamento no mapa</label>"
          : '<p class="reg-note">Ainda não há camada de zoneamento de <b>' + esc(mun.nome) +
            "</b>. Você pode <b>informar a zona do imóvel</b> (pela consulta de viabilidade ou certidão de uso do solo) ou importar o mapa de zoneamento — ele fica salvo na sua conta e vale para todos os serviços do município.</p>" +
            '<label class="reg-field reg-field--wide"><span>Zona do imóvel (informada manualmente)</span><input id="urb-manual-zone" value="' +
            esc(getMod().manualZone || "") + '" placeholder="Ex.: ZR-2"></label>') +
        '<label class="point-group-upload urb-upload"><input type="file" id="urb-file" accept=".zip,.kml,.kmz,.geojson,.json" hidden>' +
        '<span class="point-group-upload__text">' + (z ? "Substituir camada" : "Importar zoneamento") + " (SHP .zip, KML/KMZ, GeoJSON)</span></label>" +
        '<div id="urb-import-status" class="sigef-search__status" hidden></div>' +
        '<p class="reg-note">Legislação: <a href="' + mun.leis + '" target="_blank" rel="noopener">Leis Municipais — ' + esc(mun.nome) + " ↗</a>. " +
        "Confira sempre a versão vigente do Plano Diretor e da lei de uso e ocupação do solo.</p>" +
        (z ? '<button type="button" class="reg-link-danger" id="urb-remove">Remover camada deste município</button>' : "");

      var paramsBody = "";
      var manualCode = !z && getMod().manualZone;
      if (!z && !manualCode) {
        paramsBody = '<p class="reg-note">Informe a zona do imóvel ou importe a camada de zoneamento para cadastrar os parâmetros.</p>';
      } else {
        var codes = z ? zoneCodes(z) : [manualCode];
        if (!z && !state.editZone) state.editZone = manualCode;
        var filled = codes.filter(function (c) { var p = state.params.zones[c]; return p && p.to != null && p.ca != null; }).length;
        paramsBody =
          '<label class="reg-field reg-field--wide"><span>Lei de referência</span><input id="urb-lei" value="' + esc(state.params.lei || "") +
          '" placeholder="Ex.: LC nº ___/____ — Uso e ocupação do solo"></label>' +
          '<p class="reg-note">' + filled + " de " + codes.length + " zonas com TO e CA cadastrados. Clique numa zona para editar.</p>" +
          '<div class="urb-zones">' +
          codes.map(function (c) {
            var p = state.params.zones[c];
            var ok = p && p.to != null && p.ca != null;
            return '<button type="button" class="urb-zone' + (ok ? " is-ok" : "") + (state.editZone === c ? " is-active" : "") +
              '" data-zone="' + esc(c) + '"><i style="background:' + colorFor(c) + '"></i>' + esc(c) + "</button>";
          }).join("") +
          "</div>" +
          '<div id="urb-zone-form"></div>' +
          '<div class="reg-actions">' +
          '<button type="button" class="draw-tools-btn draw-tools-btn--ghost" id="urb-csv-out">Exportar tabela (CSV)</button>' +
          '<label class="draw-tools-btn draw-tools-btn--ghost urb-csv-in">Importar tabela (CSV)<input type="file" id="urb-csv-in" accept=".csv,.txt" hidden></label>' +
          "</div>";
      }

      var pers = (service().perimeters || []).filter(function (p) { return p.geometry && p.geometry.coordinates; });
      var mod = getMod();
      var anBody = !pers.length
        ? '<p class="reg-note">Defina o perímetro do imóvel em <b>Limites</b>.</p>'
        : '<label class="reg-field reg-field--wide"><span>Imóvel</span><select id="urb-per">' +
          pers.map(function (p) {
            return '<option value="' + esc(p.id) + '"' + (mod.perimeterId === p.id ? " selected" : "") + ">" + esc(p.name) + "</option>";
          }).join("") +
          "</select></label>" +
          '<button type="button" class="draw-tools-btn" id="urb-run"' + (z || getMod().manualZone ? "" : " disabled") + ">" +
          (z ? "Identificar zona e calcular potencial" : "Calcular potencial") + "</button>" +
          '<div id="urb-result"></div>';

      root.innerHTML =
        acc("urb-acc-layer", "Zoneamento municipal", layerBody, !z) +
        acc("urb-acc-params", "Parâmetros por zona", paramsBody, !z && !!getMod().manualZone) +
        acc("urb-acc-run", "Análise do imóvel", anBody, !!z || !!getMod().manualZone);

      bind();
      renderZoneForm();
      if (mod.lastRun && mod.lastRun.munId === state.munId) renderResult(mod.lastRun);
    }

    function bind() {
      document.getElementById("urb-mun").addEventListener("change", function (e) {
        switchMunicipio(e.target.value, true);
      });
      var fileIn = document.getElementById("urb-file");
      fileIn.addEventListener("change", function () {
        var f = fileIn.files && fileIn.files[0];
        if (f) importFile(f);
        fileIn.value = "";
      });
      var fieldSel = document.getElementById("urb-field");
      if (fieldSel) {
        fieldSel.addEventListener("change", function () {
          state.zoning.zoneField = fieldSel.value;
          store.kvSet(zoningKey(state.munId), state.zoning).then(function () {
            drawLayer();
            render();
          });
        });
      }
      var show = document.getElementById("urb-show");
      if (show) {
        show.addEventListener("change", function () {
          state.showLayer = show.checked;
          drawLayer();
        });
      }
      var rm = document.getElementById("urb-remove");
      if (rm) {
        rm.addEventListener("click", function () {
          if (!confirm("Remover a camada de zoneamento deste município do navegador? A tabela de parâmetros é mantida.")) return;
          store.kvDel(zoningKey(state.munId)).then(function () {
            state.zoning = null;
            removeLayer();
            render();
          });
        });
      }
      var manual = document.getElementById("urb-manual-zone");
      if (manual) {
        manual.addEventListener("change", function () {
          var v = manual.value.trim().toUpperCase();
          setMod({ manualZone: v || null });
          state.editZone = v || null;
          render();
        });
      }
      var lei = document.getElementById("urb-lei");
      if (lei) lei.addEventListener("change", function () { state.params.lei = lei.value.trim(); saveParams(); });
      root.querySelectorAll("[data-zone]").forEach(function (b) {
        b.addEventListener("click", function () {
          state.editZone = b.getAttribute("data-zone");
          root.querySelectorAll("[data-zone]").forEach(function (x) { x.classList.toggle("is-active", x === b); });
          renderZoneForm();
        });
      });
      var csvOut = document.getElementById("urb-csv-out");
      if (csvOut) csvOut.addEventListener("click", exportCsv);
      var csvIn = document.getElementById("urb-csv-in");
      if (csvIn) csvIn.addEventListener("change", function () {
        var f = csvIn.files && csvIn.files[0];
        if (f) importCsv(f);
        csvIn.value = "";
      });
      var per = document.getElementById("urb-per");
      if (per) per.addEventListener("change", function () { setMod({ perimeterId: per.value }); });
      var run = document.getElementById("urb-run");
      if (run) run.addEventListener("click", runAnalysis);
    }

    function renderZoneForm() {
      var box = document.getElementById("urb-zone-form");
      if (!box) return;
      var code = state.editZone;
      if (!code) {
        box.innerHTML = "";
        return;
      }
      var p = state.params.zones[code] || {};
      box.innerHTML =
        '<div class="urb-form"><div class="urb-form__title">Zona <b>' + esc(code) + "</b></div>" +
        '<label class="reg-field reg-field--wide"><span>Nome da zona</span><input data-p="nome" value="' + esc(p.nome || "") + '" placeholder="Ex.: Zona Residencial 1"></label>' +
        '<div class="reg-grid">' +
        PARAMS.map(function (d) {
          return '<label class="reg-field"><span>' + d.label + " (" + d.unit + ')</span><input data-p="' + d.id + '" inputmode="decimal" value="' +
            (p[d.id] != null ? String(p[d.id]).replace(".", ",") : "") + '"></label>';
        }).join("") +
        "</div>" +
        '<label class="reg-field reg-field--wide"><span>Usos permitidos / observações</span><textarea data-p="usos" rows="2">' + esc(p.usos || "") + "</textarea></label>" +
        "</div>";
      box.querySelectorAll("[data-p]").forEach(function (el) {
        el.addEventListener("change", function () {
          var k = el.getAttribute("data-p");
          var cur = state.params.zones[code] || {};
          if (k === "nome" || k === "usos") cur[k] = el.value.trim();
          else {
            var s = el.value.trim().replace(/\./g, "").replace(",", ".");
            if (el.value.indexOf(",") < 0) s = el.value.trim();
            var n = parseFloat(s);
            cur[k] = isFinite(n) ? n : null;
          }
          state.params.zones[code] = cur;
          saveParams().then(function () {
            var btn = root.querySelector('[data-zone="' + CSS.escape(code) + '"]');
            if (btn) btn.classList.toggle("is-ok", cur.to != null && cur.ca != null);
            drawLayer();
          });
        });
      });
    }

    function importFile(file) {
      var st = document.getElementById("urb-import-status");
      st.hidden = false;
      st.textContent = "Lendo " + file.name + "…";
      parseZoningFile(file)
        .then(function (fc) {
          if (!fc.features.length) throw new Error("Nenhum polígono encontrado no arquivo.");
          var zoning = {
            munId: state.munId,
            fileName: file.name,
            importedAt: new Date().toISOString(),
            zoneField: guessZoneField(fc),
            fc: fc,
          };
          return store.kvSet(zoningKey(state.munId), zoning).then(function () {
            state.zoning = zoning;
            drawLayer();
            render();
            if (state.layer && mapApi()) {
              try { mapApi().map.fitBounds(state.layer.getBounds()); } catch (e) { /* ignore */ }
            }
          });
        })
        .catch(function (err) {
          st.textContent = "Não foi possível importar: " + (err && err.message ? err.message : err);
        });
    }

    function exportCsv() {
      var codes = state.zoning ? zoneCodes(state.zoning) : getMod().manualZone ? [getMod().manualZone] : [];
      var head = ["zona", "nome"].concat(PARAMS.map(function (p) { return p.id; })).concat(["usos"]);
      var lines = [head.join(";")];
      codes.forEach(function (c) {
        var p = state.params.zones[c] || {};
        lines.push(
          [c, p.nome || ""]
            .concat(PARAMS.map(function (d) { return p[d.id] != null ? String(p[d.id]).replace(".", ",") : ""; }))
            .concat([(p.usos || "").replace(/[;\n\r]+/g, " ")])
            .join(";")
        );
      });
      var mun = MUNICIPIOS.find(function (m) { return m.id === state.munId; });
      C().downloadBlob(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), "Parametros_zoneamento_" + mun.nome.replace(/\s+/g, "_") + ".csv");
    }

    function importCsv(file) {
      readText(file).then(function (text) {
        var rows = text.replace(/^﻿/, "").split(/\r?\n/).filter(function (l) { return l.trim(); });
        if (rows.length < 2) return alert("CSV vazio.");
        var sep = rows[0].indexOf(";") >= 0 ? ";" : ",";
        var head = rows[0].split(sep).map(function (h) { return norm(h); });
        var iz = head.indexOf("zona");
        if (iz < 0) return alert('O CSV precisa de uma coluna "zona".');
        var n = 0;
        rows.slice(1).forEach(function (line) {
          var cols = line.split(sep);
          var code = String(cols[iz] || "").trim();
          if (!code) return;
          var cur = state.params.zones[code] || {};
          head.forEach(function (h, i) {
            var v = String(cols[i] || "").trim();
            if (h === "nome" || h === "usos") { if (v) cur[h] = v; return; }
            var def = PARAMS.find(function (p) { return norm(p.id) === h; });
            if (!def || v === "") return;
            var num = parseFloat(v.replace(/\./g, "").replace(",", "."));
            if (v.indexOf(",") < 0) num = parseFloat(v);
            if (isFinite(num)) cur[def.id] = num;
          });
          state.params.zones[code] = cur;
          n++;
        });
        saveParams().then(function () {
          alert(n + " zona(s) atualizada(s).");
          render();
          document.getElementById("urb-acc-params").open = true;
        });
      });
    }

    function runAnalysis() {
      var perId = document.getElementById("urb-per").value;
      var per = (service().perimeters || []).find(function (p) { return p.id === perId; });
      var zoning = effectiveZoning(per);
      if (!per || !zoning) return;
      var env = store.getServiceEnv(serviceId) || {};
      var appGeom = env.lastApp && env.lastApp.geometry && (!env.lastApp.perimeterId || env.lastApp.perimeterId === per.id) ? env.lastApp.geometry : null;
      var res = analyze(zoning, state.params, per.geometry, { appGeometry: appGeom });
      var mun = MUNICIPIOS.find(function (m) { return m.id === state.munId; });
      var run = {
        date: new Date().toISOString(),
        munId: state.munId,
        municipio: mun.nome,
        lei: state.params.lei || "",
        perimeterId: per.id,
        perimeterName: per.name,
        lotArea: res.lotArea,
        zones: res.zones.map(function (z) {
          return { code: z.code, areaM2: z.areaM2, pct: z.pct, params: z.params };
        }),
        main: res.main ? { code: res.main.code, params: res.main.params } : null,
        totals: res.totals,
        net: {
          appM2: res.net.appM2,
          hasApp: res.net.hasApp,
          setback: res.net.setback,
          netArea: res.net.netArea,
          buildableM2: res.net.buildableM2,
          ocupMax: res.net.ocupMax,
          construcaoMax: res.net.construcaoMax,
        },
        manual: !!zoning.manual,
        flags: res.flags,
      };
      drawBuildable(res.net.buildableGeometry);
      setMod({ lastRun: run, perimeterId: per.id, munId: state.munId });
      renderResult(run);
    }

    function renderResult(run) {
      var box = document.getElementById("urb-result");
      if (!box) return;
      if (!run.zones.length) {
        box.innerHTML = '<div class="env-msg is-error">O imóvel não está sobre nenhuma zona da camada importada. Confira o município e a camada.</div>';
        return;
      }
      var p = (run.main && run.main.params) || {};
      function v(x, unit) {
        return x == null ? "—" : C().fmtNum(x, x % 1 ? 2 : 0) + (unit ? " " + unit : "");
      }
      box.innerHTML =
        '<div class="urb-result">' +
        '<div class="urb-result__zones">' +
        run.zones.map(function (z) {
          return '<div class="urb-zone-row"><i style="background:' + colorFor(z.code) + '"></i><b>' + esc(z.code) + "</b>" +
            (z.params && z.params.nome ? " — " + esc(z.params.nome) : "") +
            '<span>' + C().fmtNum(z.areaM2, 2) + " m² · " + C().fmtNum(z.pct, 1) + "%</span></div>";
        }).join("") +
        "</div>" +
        potencialHtml(run) +
        '<table class="urb-table"><tbody>' +
        "<tr><td>Zona predominante</td><td>" + esc(run.main.code) + "</td></tr>" +
        "<tr><td>Gabarito</td><td>" + v(p.gabarito, "pav.") + (p.altura != null ? " / " + v(p.altura, "m") : "") + "</td></tr>" +
        "<tr><td>Recuo frontal</td><td>" + v(p.recFrontal, "m") + "</td></tr>" +
        "<tr><td>Afastamentos lateral / fundos</td><td>" + v(p.recLateral, "m") + " / " + v(p.recFundos, "m") + "</td></tr>" +
        "<tr><td>Lote mínimo / testada</td><td>" + v(p.loteMin, "m²") + " / " + v(p.testadaMin, "m") + "</td></tr>" +
        (p.usos ? "<tr><td>Usos</td><td>" + esc(p.usos) + "</td></tr>" : "") +
        "</tbody></table>" +
        (run.flags.length
          ? '<ul class="urb-flags">' + run.flags.map(function (f) { return '<li class="is-' + f.status + '">' + esc(f.text) + "</li>"; }).join("") + "</ul>"
          : "") +
        '<p class="reg-note">Estimativa preliminar com base na camada e na tabela cadastradas' +
        (run.lei ? " (" + esc(run.lei) + ")" : "") +
        ". Não substitui a consulta de viabilidade da Prefeitura. Calculado em " + C().formatDate(run.date) + ".</p></div>";
    }

    function potencialHtml(run) {
      var n = run.net;
      function m2(x) {
        return C().fmtNum(x || 0, 2) + " m²";
      }
      if (!n) {
        return (
          '<div class="reg-area"><div><span>Área do imóvel</span><strong>' + C().fmtArea(run.lotArea) + "</strong></div>" +
          "<div><span>Projeção máx. (TO)</span><strong>" + m2(run.totals.ocupMax) + "</strong></div>" +
          "<div><span>Área construída máx. (CA)</span><strong>" + m2(run.totals.construcaoMax) + "</strong></div></div>"
        );
      }
      return (
        '<table class="urb-pot"><thead><tr><th></th><th>Bruto<small>área total</small></th><th>Líquido<small>sem APP' +
        (n.setback ? " e com afastamentos" : "") + "</small></th></tr></thead><tbody>" +
        "<tr><td>Área considerada</td><td>" + m2(run.lotArea) + "</td><td>" + m2(n.netArea) + "</td></tr>" +
        "<tr><td>Área implantável</td><td>—</td><td>" + m2(n.buildableM2) + "</td></tr>" +
        "<tr><td>Projeção máx. (TO)</td><td>" + m2(run.totals.ocupMax) + "</td><td><b>" + m2(n.ocupMax) + "</b></td></tr>" +
        "<tr><td>Área construída máx.</td><td>" + m2(run.totals.construcaoMax) + "</td><td><b>" + m2(n.construcaoMax) + "</b></td></tr>" +
        "<tr><td>Área permeável mín.</td><td>" + m2(run.totals.permMin) + "</td><td>—</td></tr>" +
        "</tbody></table>" +
        '<p class="reg-note">Líquido: desconta a APP' + (n.hasApp ? " (" + m2(n.appM2) + ")" : " (não calculada)") +
        (n.setback ? ", aplica afastamento de " + C().fmtNum(n.setback, 2) + " m em todo o contorno (o maior recuo da zona, por segurança)" : "") +
        " e limita a área construída à projeção × gabarito. A área implantável aparece tracejada no mapa.</p>"
      );
    }

    var buildableLayer = null;
    function drawBuildable(geom) {
      if (buildableLayer && mapApi()) mapApi().map.removeLayer(buildableLayer);
      buildableLayer = null;
      if (!geom || !mapApi()) return;
      buildableLayer = L.geoJSON(geom, {
        style: { color: "#c2410c", weight: 2, dashArray: "6 5", fillColor: "#fb923c", fillOpacity: 0.18 },
      }).bindTooltip("Área implantável estimada");
      buildableLayer.addTo(mapApi().map);
    }

    /** Camada importada ou, sem ela, a zona informada manualmente cobrindo o imóvel. */
    function effectiveZoning(per) {
      if (state.zoning) return state.zoning;
      var code = getMod().manualZone;
      if (!code || !per) return null;
      return {
        manual: true,
        zoneField: "zona",
        fc: { type: "FeatureCollection", features: [{ type: "Feature", properties: { zona: code }, geometry: per.geometry }] },
      };
    }

    function switchMunicipio(munId, persist) {
      state.munId = munId;
      state.editZone = null;
      if (persist) setMod({ munId: munId });
      return loadMunData(munId).then(function () {
        drawLayer();
        render();
      });
    }

    switchMunicipio(pickMunicipio(), false);

    global.addEventListener("vt:service-meta-changed", function () {
      var mod = getMod();
      if (mod.munId) return;
      var m = municipioByName(service().municipality);
      if (m && m.id !== state.munId) switchMunicipio(m.id, false);
    });
    document.addEventListener("vt:perimeters-changed", function () { render(); });

    return {
      onShow: function () {
        drawLayer();
      },
      onHide: function () {
        removeLayer();
        drawBuildable(null);
      },
    };
  }

  global.VTUrban = {
    MUNICIPIOS: MUNICIPIOS,
    PARAMS: PARAMS,
    municipioByName: municipioByName,
    evaluate: evaluate,
    analyze: analyze,
    init: init,
  };
})(window);
