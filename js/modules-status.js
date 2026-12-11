/*
 * VT GIS — situação de cada serviço sob a ótica de cada módulo.
 * Usado pelos painéis dos módulos (modulo.html) e pelos indicadores
 * da barra lateral do serviço.
 */
(function (global) {
  "use strict";

  var ENV_MAX_DAYS = 90;

  var MODULES = {
    topografico: {
      id: "topografico",
      title: "VT Topográfico",
      short: "Topografia",
      color: "#1d4ed8",
      icon: '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M3 20l5-11 4 6 3-4 6 9z"/><circle cx="17" cy="5" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/>',
      secao: "limites",
      sections: ["dados", "desenho", "limites"],
      desc: "Levantamento, desenho e perímetros dos imóveis, com busca de parcelas certificadas no SIGEF.",
    },
    ambiental: {
      id: "ambiental",
      title: "VT Ambiental",
      short: "Ambiental",
      color: "#15803d",
      icon: '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M5 19l7-7"/>',
      secao: "ambiental",
      sections: ["ambiental"],
      desc: "Restrições ambientais (APP, UCs, embargos, risco, espaço aéreo) cruzadas com o perímetro de cada imóvel.",
    },
    registral: {
      id: "registral",
      title: "VT Registral & Fundiário",
      short: "Registral",
      color: "#7e22ce",
      icon: '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path fill="none" stroke="currentColor" stroke-width="1.8" d="M5 17a3 3 0 0 1 3-3h11"/>',
      secao: "registral",
      sections: ["registral"],
      desc: "Matrícula, área registrada × medida, situação SIGEF/CAR e documentos de cada processo.",
    },
    urbanistico: {
      id: "urbanistico",
      title: "VT Urbanístico",
      short: "Urbano",
      color: "#c2410c",
      icon: '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M4 20V10l5-3v13M9 20V5l6 3v12M15 20V10l5-3v13"/>',
      secao: "urbanistico",
      sections: ["urbanistico"],
      desc: "Zoneamento e potencial construtivo em Porto Belo, Bombinhas, Itapema e Tijucas.",
    },
  };

  var ORDER = ["topografico", "ambiental", "registral", "urbanistico"];

  function C() {
    return global.VTCommon;
  }

  function perimeters(service) {
    var list = (service.perimeters || []).filter(function (p) {
      return p.geometry && p.geometry.coordinates;
    });
    if (!list.length && service.geometry && service.geometry.coordinates) list = [{ name: "Perímetro", geometry: service.geometry }];
    return list;
  }

  function vertexCount(geometry) {
    var ring = geometry.coordinates[0] || [];
    var n = ring.length;
    if (n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1]) n--;
    return n;
  }

  /* ---------------- Topográfico ---------------- */
  function topografico(store, s) {
    var pers = perimeters(s);
    var area = pers.reduce(function (t, p) { return t + C().geodesicArea(p.geometry); }, 0);
    var verts = pers.reduce(function (t, p) { return t + vertexCount(p.geometry); }, 0);
    var reg = store.getModuleData(s.id, "registral") || {};
    var sig = reg.sigefLastSearch;
    var state = !pers.length ? (s.stage === "orcamento" ? "na" : "bad") : "ok";
    return {
      state: state,
      label: !pers.length ? "Sem perímetro" : pers.length + " perímetro(s)",
      data: { perimeters: pers.length, areaM2: area, vertices: verts, sigef: sig },
      cells: [
        pers.length ? String(pers.length) : "—",
        pers.length ? C().fmtArea(area) : "—",
        pers.length ? String(verts) : "—",
        sig ? C().formatDate(sig.date) + " (" + sig.count + ")" : "não consultado",
      ],
    };
  }

  /* ---------------- Ambiental ---------------- */
  function ambiental(store, s) {
    var env = s.env || {};
    var run = env.lastRun;
    var app = env.lastApp;
    var hasPer = perimeters(s).length > 0;
    if (!run) {
      return {
        state: hasPer ? "warn" : "na",
        label: hasPer ? "Não analisado" : "Sem perímetro",
        data: { analyzed: false },
        cells: ["—", "—", app ? C().fmtNum(app.areaHa, 4) + " ha" : "—", hasPer ? "Rodar análise" : "Definir perímetro"],
      };
    }
    var EL = global.VTEnvLayers;
    var high = [], mid = [];
    (run.summary || []).forEach(function (r) {
      if (!r.hits || !r.hits.length) return;
      var layer = EL ? EL.get(r.layerId) : null;
      if (!layer || layer.severity === "info") return;
      (layer.severity === "alta" ? high : mid).push(layer.label);
    });
    var age = -C().daysUntil(String(run.date).slice(0, 10));
    var old = age > ENV_MAX_DAYS;
    var state = high.length ? "bad" : mid.length || (app && app.areaHa > 0) || old ? "warn" : "ok";
    return {
      state: state,
      label: high.length ? high.length + " restrição(ões)" : mid.length ? mid.length + " atenção" : "Sem restrições",
      data: { analyzed: true, high: high, mid: mid, old: old, age: age, appHa: app ? app.areaHa : null },
      cells: [
        C().formatDate(run.date) + (old ? " (desatualizada)" : ""),
        high.length || mid.length ? high.concat(mid).slice(0, 3).join("; ") + (high.length + mid.length > 3 ? "…" : "") : "Nenhuma",
        app ? C().fmtNum(app.areaHa, 4) + " ha" : "—",
        high.length ? "Restrição" : mid.length ? "Atenção" : "Conforme",
      ],
    };
  }

  /* ---------------- Registral ---------------- */
  function registral(store, s) {
    var R = global.VTRegistral;
    if (!R) return { state: "na", label: "—", data: {}, cells: ["—", "—", "—", "—"] };
    var ev = R.evaluate(store, s);
    var m = ev.data.matricula;
    var sit = ev.data.situacao;
    var cl = ev.checklist;
    var diff = ev.diffPct;
    var abs = diff === null ? null : Math.abs(diff);
    var state = !m.numero ? "warn" : abs !== null && abs > 5 ? "bad" : cl.done < cl.total || (abs !== null && abs > 1) ? "warn" : "ok";
    function lbl(list, id) {
      var f = list.find(function (x) { return x.id === id; });
      return f && id ? f.label : "—";
    }
    return {
      state: state,
      label: !m.numero ? "Sem matrícula" : abs !== null && abs > 5 ? "Avaliar retificação" : cl.done + "/" + cl.total + " documentos",
      data: { matricula: m.numero, diffPct: diff, done: cl.done, total: cl.total, sigef: sit.sigef, car: sit.car },
      cells: [
        m.numero ? m.numero + (m.cartorio ? " · " + m.cartorio : "") : "—",
        diff === null ? "—" : (diff >= 0 ? "+" : "") + C().fmtNum(diff, 2) + "%",
        cl.done + " de " + cl.total,
        "SIGEF: " + lbl(R.SIGEF_STATUS, sit.sigef) + " · CAR: " + lbl(R.CAR_STATUS, sit.car),
      ],
    };
  }

  /* ---------------- Urbanístico ---------------- */
  function urbanistico(store, s) {
    var U = global.VTUrban;
    var mun = U ? U.municipioByName(s.municipality) : null;
    var mod = store.getModuleData(s.id, "urban") || {};
    var run = mod.lastRun;
    if (!run) {
      return {
        state: mun ? "warn" : "na",
        label: mun ? "Não analisado" : "Fora da base",
        data: { inBase: !!mun },
        cells: [s.municipality || "—", "—", "—", mun ? "Rodar análise" : "Município fora da base"],
      };
    }
    var p = (run.main && run.main.params) || {};
    var bad = (run.flags || []).some(function (f) { return f.status === "bad"; });
    var warn = !run.totals.complete || (run.flags || []).length > 0;
    return {
      state: !run.zones.length || bad ? "bad" : warn ? "warn" : "ok",
      label: run.zones.length ? "Zona " + run.zones.map(function (z) { return z.code; }).join(", ") : "Fora das zonas",
      data: { inBase: true, run: run },
      cells: [
        run.municipio,
        run.zones.length ? run.zones.map(function (z) { return z.code; }).join(", ") : "—",
        run.zones.length ? C().fmtNum(run.totals.construcaoMax, 0) + " m²" + (p.gabarito ? " · " + p.gabarito + " pav." : "") : "—",
        run.totals.complete ? "Parâmetros OK" : "Parâmetros incompletos",
      ],
    };
  }

  var FN = { topografico: topografico, ambiental: ambiental, registral: registral, urbanistico: urbanistico };

  var COLUMNS = {
    topografico: ["Perímetros", "Área medida", "Vértices", "Busca SIGEF"],
    ambiental: ["Última análise", "Restrições encontradas", "APP", "Situação"],
    registral: ["Matrícula", "Diferença de área", "Documentos", "SIGEF / CAR"],
    urbanistico: ["Município", "Zona(s)", "Área construída máx.", "Situação"],
  };

  function status(store, service, moduleId) {
    var fn = FN[moduleId];
    return fn ? fn(store, service) : null;
  }

  function sectionModule(sectionId) {
    var found = null;
    ORDER.forEach(function (id) {
      if (MODULES[id].sections.indexOf(sectionId) >= 0) found = MODULES[id];
    });
    return found;
  }

  global.VTModules = {
    MODULES: MODULES,
    ORDER: ORDER,
    COLUMNS: COLUMNS,
    status: status,
    sectionModule: sectionModule,
  };
})(window);
