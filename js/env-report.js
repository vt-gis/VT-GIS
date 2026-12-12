/*
 * VT GIS — Relatório de restrições ambientais (A4, pronto para imprimir/salvar PDF).
 * Monta um documento paginado com sumário executivo, semáforo, gráficos,
 * mapas temáticos gerados pelo sistema e o quadro completo de verificações.
 */
(function (global) {
  "use strict";

  var PAGE_UNITS = 36; // capacidade aproximada de linhas da tabela por página

  /* ---------------- Formatação ---------------- */

  function esc(t) {
    return String(t == null ? "" : t)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function num(v, d) {
    return Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
  }
  function area(m2) {
    if (m2 == null || isNaN(m2)) return "—";
    if (m2 < 10000) return num(m2, 1) + " m²";
    return num(m2 / 10000, 4) + " ha";
  }
  function dist(m) {
    if (m < 1000) return num(m, 0) + " m";
    return num(m / 1000, 2) + " km";
  }
  function pct(v) {
    return num(v, 1) + "%";
  }
  function metric(h) {
    if (h.kind === "area") return area(h.areaM2) + " (" + pct(h.pct) + " do imóvel)";
    if (h.kind === "length") return num(h.lengthM, 1) + " m dentro do imóvel";
    if (h.kind === "point") return h.count + " ocorrência(s) no imóvel";
    if (h.kind === "near") return "a " + dist(h.distanceM);
    return "";
  }

  /* ---------------- Classificação ---------------- */

  function statusOf(r) {
    if (r.status !== "ok") return "na";
    if (r.hits.length) return r.layer.severity === "alta" ? "bad" : r.layer.severity === "info" ? "info" : "warn";
    if (r.nearby.length) return r.layer.severity === "alta" ? "warn" : "near";
    return "ok";
  }

  var STATUS_TXT = {
    bad: "Sobrepõe",
    warn: "Atenção",
    info: "Informativo",
    near: "Próximo",
    ok: "Sem ocorrência",
    na: "Não consultada",
  };

  /* Textos de referência por tema (orientativos). */
  var THEME_TEXT = {
    localizacao: "Imóvel sobre imagem de satélite (Esri World Imagery), com os vértices numerados do perímetro analisado.",
    app:
      "Faixas marginais de cursos d'água naturais perenes e intermitentes, entorno de nascentes e de lagos, conforme o art. 4º da Lei Federal 12.651/2012 (Código Florestal). Intervenções em APP só são admitidas nos casos de utilidade pública, interesse social ou baixo impacto (art. 8º).",
    uc:
      "Unidades de conservação federais, estaduais e municipais (CNUC/MMA e IMA/SC). Empreendimentos a até 3 km de UC sem zona de amortecimento definida podem depender de ciência ou autorização do órgão gestor (Resolução CONAMA 428/2010).",
    restricoes:
      "Síntese das áreas com restrição mapeadas sobre o imóvel (APP, unidades de conservação, zonas de amortecimento e áreas embargadas) e a área remanescente sem restrição mapeada.",
    decl_pct:
      "Declividade calculada a partir do modelo digital de elevação SRTM (~30 m), nas classes de relevo da Embrapa. Lei 6.766/1979: não é permitido o parcelamento do solo urbano em terrenos com declividade igual ou superior a 30%, salvo exigências específicas. Lei 12.651/2012: encostas acima de 45° são APP.",
    decl_graus:
      "Declividade em graus conforme o Código Florestal: 25° a 45° é área de uso restrito (art. 11) e acima de 45° é APP (art. 4º, V).",
    uso_solo:
      "Uso e cobertura do solo segundo o MapBiomas 2018 (base disponibilizada pelo IMA/SC), classificado a partir de imagens Landsat (30 m). As áreas por classe foram medidas pelo sistema dentro do perímetro e são aproximadas na escala da base. Vegetação nativa no bioma Mata Atlântica tem a supressão regida pela Lei 11.428/2006.",
    inundacao:
      "Carta de suscetibilidade a inundação do Serviço Geológico do Brasil (SGB/CPRM). Indica a propensão natural do terreno a ser atingido por inundações, a considerar no projeto de drenagem e de implantação.",
    hidrografia: "Rede hidrográfica utilizada na análise.",
    hipsometria: "Elevação do terreno a partir do modelo SRTM.",
  };

  /* ---------------- Gráficos (SVG) ---------------- */

  function donut(parts, centerTop, centerBottom) {
    var total = parts.reduce(function (s, p) { return s + p.value; }, 0) || 1;
    var r = 62, c = 2 * Math.PI * r, acc = 0;
    var arcs = parts
      .filter(function (p) { return p.value > 0; })
      .map(function (p) {
        var len = (p.value / total) * c;
        var seg =
          '<circle r="' + r + '" cx="80" cy="80" fill="none" stroke="' + p.color + '" stroke-width="26" stroke-dasharray="' +
          len + " " + (c - len) + '" stroke-dashoffset="' + -acc + '" transform="rotate(-90 80 80)"/>';
        acc += len;
        return seg;
      })
      .join("");
    return (
      '<svg viewBox="0 0 160 160" class="donut"><circle r="' + r + '" cx="80" cy="80" fill="none" stroke="#eef2f0" stroke-width="26"/>' +
      arcs +
      '<text x="80" y="76" text-anchor="middle" class="donut__big">' + esc(centerTop) + "</text>" +
      '<text x="80" y="96" text-anchor="middle" class="donut__small">' + esc(centerBottom) + "</text></svg>"
    );
  }

  function hbars(rows, unit) {
    var max = Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([1]));
    return (
      '<div class="hbars">' +
      rows
        .map(function (r) {
          var w = Math.max(0, (r.value / max) * 100);
          return (
            '<div class="hbar"><span class="hbar__label">' + esc(r.label) + '</span><span class="hbar__track"><i style="width:' +
            w + "%;background:" + r.color + '"></i></span><span class="hbar__value">' + esc(unit(r.value)) + "</span></div>"
          );
        })
        .join("") +
      "</div>"
    );
  }

  /* Proximidade: barra até o limite de referência (marcador) */
  function proximity(rows) {
    return (
      '<div class="prox">' +
      rows
        .map(function (r) {
          var scale = r.ref * 2;
          var pos = Math.min(100, (r.distance / scale) * 100);
          var inside = r.distance <= r.ref;
          return (
            '<div class="prox__row"><div class="prox__label"><b>' + esc(r.label) + "</b><small>" + esc(r.name) + "</small></div>" +
            '<div class="prox__track"><span class="prox__ref" style="left:50%"><em>' + esc(dist(r.ref)) + " (ref.)</em></span>" +
            '<i class="prox__fill ' + (inside ? "is-in" : "is-out") + '" style="width:' + pos + '%"></i></div>' +
            '<div class="prox__value ' + (inside ? "is-in" : "") + '">' + esc(dist(r.distance)) + "</div></div>"
          );
        })
        .join("") +
      "</div>"
    );
  }

  /* ---------------- Legenda HTML a partir da legenda dos mapas ---------------- */

  function legendHtml(items) {
    return (
      '<ul class="legend">' +
      (items || [])
        .map(function (it) {
          if (it.kind === "header") return '<li class="legend__h">' + esc(it.label) + "</li>";
          var sw;
          if (it.kind === "point") sw = '<i class="sw sw--pt" style="background:' + (it.color || "#e86a8a") + '"></i>';
          else if (it.kind === "line") sw = '<i class="sw sw--ln" style="border-top:3px ' + (it.dash && it.dash.length ? "dashed" : "solid") + " " + it.color + '"></i>';
          else if (it.kind === "perimeter") sw = '<i class="sw sw--per"' + (it.color ? ' style="background:' + it.color + '66"' : "") + "></i>";
          else sw = '<i class="sw" style="background:' + it.color + ";opacity:" + (it.alpha == null ? 1 : Math.max(0.35, it.alpha)) + '"></i>';
          return "<li>" + sw + "<span>" + esc(it.label) + "</span></li>";
        })
        .join("") +
      "</ul>"
    );
  }

  /* ---------------- Montagem ---------------- */

  function build(d) {
    var a = d.analysis;
    var results = a.results;
    var perM2 = a.perimeterAreaM2;
    var app = a.app;
    var appM2 = app ? app.areaHa * 10000 : 0;
    var appPct = perM2 ? (appM2 / perM2) * 100 : 0;
    var date = a.date instanceof Date ? a.date : new Date(a.date);

    var classified = results.map(function (r) { return { r: r, st: statusOf(r) }; });
    var bad = classified.filter(function (x) { return x.st === "bad"; });
    var warn = classified.filter(function (x) { return x.st === "warn"; });
    var near = classified.filter(function (x) { return x.st === "near"; });
    var info = classified.filter(function (x) { return x.st === "info"; });
    var na = classified.filter(function (x) { return x.st === "na"; });
    var okCount = results.length - na.length;

    var level = bad.length ? "bad" : warn.length || appM2 > 0.5 ? "warn" : "ok";
    var VERDICT = {
      bad: { t: "Restrições relevantes", s: "Há sobreposição com áreas de maior relevância ambiental. A ocupação depende de análise e, possivelmente, de manifestação dos órgãos competentes." },
      warn: { t: "Pontos de atenção", s: "Não há impedimento de maior relevância nas bases consultadas, mas existem restrições parciais ou ocorrências próximas que devem ser consideradas no projeto e no licenciamento." },
      ok: { t: "Sem restrições mapeadas", s: "Nenhuma restrição ambiental foi encontrada sobre o imóvel nas bases oficiais consultadas." },
    }[level];

    /* Principais achados (texto automático) */
    var findings = [];
    if (app) {
      findings.push({
        st: appM2 > 0.5 ? "warn" : "ok",
        t: appM2 > 0.5
          ? "APP de " + area(appM2) + " (" + pct(appPct) + " do imóvel) — " + (app.counts.rios ? app.counts.rios + " trecho(s) de curso d'água" : "") +
            (app.counts.nascentes ? ", " + app.counts.nascentes + " nascente(s)" : "") + (app.counts.lagos ? ", " + app.counts.lagos + " lago(s)" : "") + "."
          : "Nenhuma APP de recursos hídricos calculada dentro do imóvel.",
      });
    }
    bad.concat(warn).forEach(function (x) {
      var h = x.r.hits[0] || x.r.nearby[0];
      if (!h) return;
      findings.push({ st: x.st, t: x.r.layer.label + ": " + h.name + " — " + metric(h) + (x.r.hits.length > 1 ? " (+" + (x.r.hits.length - 1) + ")" : "") + "." });
    });
    info.forEach(function (x) {
      var h = x.r.hits[0];
      if (h && /miner|inunda|bioma|TMA|terminal/i.test(x.r.layer.label + " " + x.r.layer.id)) {
        findings.push({ st: "info", t: x.r.layer.label + ": " + h.name + " — " + metric(h) + "." });
      }
    });
    near
      .filter(function (x) { return x.r.layer.group === "uc" || x.r.layer.group === "territorio"; })
      .slice(0, 3)
      .forEach(function (x) {
        var n = x.r.nearby[0];
        findings.push({ st: "near", t: x.r.layer.label + ": " + n.name + " a " + dist(n.distanceM) + " do imóvel." });
      });
    if (na.length) findings.push({ st: "na", t: na.length + " base(s) não responderam no momento da consulta: " + na.map(function (x) { return x.r.layer.label; }).join(", ") + "." });

    /* Proximidade a áreas sensíveis */
    var PROX = [
      { group: "uc", ref: 3000, label: "Unidades de conservação" },
      { ids: ["funai_ti"], ref: 8000, label: "Terras indígenas" },
      { ids: ["quilombos"], ref: 8000, label: "Territórios quilombolas" },
      { ids: ["cavernas"], ref: 250, label: "Cavidades naturais" },
      { ids: ["aero_aerodromos"], ref: 3000, label: "Aeródromos" },
      { ids: ["iphan_sitios"], ref: 500, label: "Sítios arqueológicos" },
      { ids: ["aero_helipontos"], ref: 1000, label: "Helipontos" },
    ];
    var proxRows = [];
    PROX.forEach(function (p) {
      var best = null;
      results.forEach(function (r) {
        var match = p.group ? r.layer.group === p.group : p.ids.some(function (id) { return r.layer.id.indexOf(id) === 0 || r.layer.id === id; });
        if (!match || r.status !== "ok") return;
        if (r.hits.length) best = { distance: 0, name: r.hits[0].name };
        r.nearby.forEach(function (n) {
          if (!best || n.distanceM < best.distance) best = { distance: n.distanceM, name: n.name };
        });
      });
      if (best) proxRows.push({ label: p.label, ref: p.ref, distance: best.distance, name: best.name });
    });

    /* Composição da área */
    var maps = d.maps || [];
    var coverMap = maps.find(function (m) { return m.id === "capa" && m.jpeg; });
    var restrMap = maps.find(function (m) { return m.id === "restricoes" && m.quadro; });
    var parts = [
      { label: "APP", value: appM2, color: "#65a30d" },
      { label: "Área sem APP", value: Math.max(0, perM2 - appM2), color: "#cbd5e1" },
    ];

    var svc = d.service || {};
    var per = a.perimeter || {};
    var emp = (d.carimbo && d.carimbo.empresa) || {};
    var logo = emp.logo || d.logoUrl;
    var center = d.centerUtm;

    var pages = [];

    /* ===== Página 1: capa + sumário executivo ===== */
    pages.push(
      '<section class="page page--cover">' +
      '<header class="cover">' +
      (logo ? '<img class="cover__logo" src="' + esc(logo) + '" alt="">' : "") +
      '<div class="cover__txt"><span class="cover__kicker">Relatório de</span><h1>Restrições Ambientais</h1>' +
      "<p>Triagem geoespacial do imóvel com bases oficiais</p></div>" +
      '<div class="cover__code"><b>' + esc(d.code) + "</b><span>" + esc(date.toLocaleDateString("pt-BR")) + "</span></div></header>" +
      '<div class="facts">' +
      fact("Imóvel", svc.name || per.name || "—") +
      fact("Contratante", d.client ? d.client.name : "—") +
      fact("Município", (svc.municipality || d.municipio || "—") + " / SC") +
      fact("Área do perímetro", area(perM2)) +
      fact("Perímetro analisado", (per.name || "—") + " · " + (per.geometry ? per.geometry.coordinates[0].length - 1 : "—") + " vértices") +
      fact("Coordenada central", center ? "E " + num(center[0], 0) + " · N " + num(center[1], 0) + " (UTM " + center[2] + "S)" : "—") +
      "</div>" +
      '<div class="verdict verdict--' + level + '">' +
      '<div class="light"><i class="r"></i><i class="y"></i><i class="g"></i></div>' +
      "<div><span class=\"verdict__k\">Resultado da triagem</span><strong>" + esc(VERDICT.t) + "</strong><p>" + esc(VERDICT.s) + "</p></div></div>" +
      '<div class="kpis">' +
      kpi("APP no imóvel", app ? area(appM2) : "—", app ? pct(appPct) + " da área" : "não calculada", appM2 > 0.5 ? "warn" : "ok") +
      kpi("Área sem APP", app ? area(Math.max(0, perM2 - appM2)) : "—", app ? pct(100 - appPct) + " da área" : "", "ok") +
      kpi("Sobreposições", String(bad.length + warn.length), bad.length ? bad.length + " de maior relevância" : "camadas com restrição", bad.length ? "bad" : warn.length ? "warn" : "ok") +
      kpi("Ocorrências próximas", String(near.length), "no entorno de referência", near.length ? "near" : "ok") +
      kpi("Bases consultadas", okCount + " / " + results.length, na.length ? na.length + " indisponível(is)" : "todas responderam", na.length ? "na" : "ok") +
      "</div>" +
      '<div class="two">' +
      '<div class="card"><h3>Composição da área</h3><div class="donut-wrap">' +
      donut(parts, app ? pct(appPct) : "—", "em APP") +
      '<ul class="donut-leg">' + parts.map(function (p) {
        return '<li><i style="background:' + p.color + '"></i>' + esc(p.label) + "<b>" + area(p.value) + "</b></li>";
      }).join("") + "</ul></div></div>" +
      '<div class="card"><h3>Principais achados</h3><ul class="findings">' +
      findings.slice(0, 5).map(function (f) {
        var t = f.t.length > 120 ? f.t.slice(0, 117).replace(/\s+\S*$/, "") + "…" : f.t;
        return '<li class="f f--' + f.st + '"><i></i><span>' + esc(t) + "</span></li>";
      }).join("") +
      (findings.length > 5 ? '<li class="more">+ ' + (findings.length - 5) + " outro(s) item(ns) no quadro completo de verificações</li>" : "") +
      "</ul></div></div>" +
      (coverMap
        ? '<div class="card cover-map"><h3>Situação do imóvel</h3><img src="' + coverMap.jpeg + '" alt=""></div>'
        : "") +
      "</section>"
    );

    /* ===== Páginas de mapas ===== */
    var secNo = 1;
    maps.forEach(function (m) {
      if (m.error || !m.jpeg || m.id === "capa") return;
      if (m.id !== "localizacao" && m.legend) {
        m.legend = m.legend.filter(function (it) { return !(it.kind === "point" && /^v[ée]rtices?$/i.test(it.label || "")); });
      }
      var extra = "";
      if (m.id === "app" && app) {
        extra =
          '<table class="mini"><thead><tr><th>Componente</th><th>Parâmetro</th><th>Área no imóvel</th></tr></thead><tbody>' +
          "<tr><td>Cursos d'água (" + app.counts.rios + " trechos)</td><td>" + app.params.riverWidth + " m</td><td>" + area(app.byType.rios * 10000) + "</td></tr>" +
          "<tr><td>Nascentes (" + app.counts.nascentes + ")</td><td>raio " + app.params.springRadius + " m</td><td>" + area(app.byType.nascentes * 10000) + "</td></tr>" +
          "<tr><td>Lagos e represas (" + app.counts.lagos + ")</td><td>" + app.params.lakeWidth + " m</td><td>" + area(app.byType.lagos * 10000) + "</td></tr>" +
          '<tr class="tot"><td colspan="2">Total de APP (sem dupla contagem)</td><td>' + area(appM2) + " · " + pct(appPct) + "</td></tr></tbody></table>" +
          (app.notes && app.notes.length ? '<p class="small">' + app.notes.map(esc).join(" · ") + "</p>" : "");
      } else if (m.quadro) {
        extra =
          '<table class="mini"><tbody>' +
          m.quadro.map(function (q) {
            return "<tr" + (q.bold ? ' class="tot"' : "") + "><td>" + esc(q.label) + "</td><td>" + esc(q.value) + "</td></tr>";
          }).join("") +
          "</tbody></table>";
      }
      if (m.stats && m.stats.areas) {
        var tot = m.stats.areas.reduce(function (s, v) { return s + v; }, 0) || 1;
        extra +=
          "<h4>Distribuição no imóvel</h4>" +
          hbars(
            m.stats.labels.map(function (l, i) { return { label: l, value: m.stats.areas[i], color: m.stats.colors[i] }; }),
            function (v) { return area(v) + " · " + pct((v / tot) * 100); }
          );
      }
      var related = findingsForMap(m.id, classified);
      var vt = null;
      if (m.id === "localizacao") {
        vt = vertexTable(per, center, perM2);
        if (vt) related = "";
      }
      if (m.id === "uso_solo" && m.stats && m.stats.areas.length) {
        extra = landUseSummary(m.stats) + extra;
      }
      if (vt) {
        pages.push(
          '<section class="page">' +
          sectionHead(secNo++, m.title) +
          '<figure class="map"><img src="' + m.jpeg + '" alt=""></figure>' +
          '<div class="map-info map-info--loc"><div class="map-info__legend"><h4>Legenda</h4>' + legendHtml(m.legend) +
          '<p class="small" style="margin-top:8px">' + esc(THEME_TEXT.localizacao) + "</p>" + vt.summary + "</div>" +
          '<div class="map-info__text"><h4>Quadro de coordenadas dos vértices</h4>' + vt.first + "</div></div>" +
          "</section>"
        );
        vt.rest.forEach(function (html) {
          pages.push('<section class="page">' + sectionHead(null, "Quadro de coordenadas dos vértices (continuação)") + html + "</section>");
        });
        return;
      }
      pages.push(
        '<section class="page">' +
        sectionHead(secNo++, m.title) +
        '<figure class="map"><img src="' + m.jpeg + '" alt=""></figure>' +
        '<div class="map-info"><div class="map-info__legend"><h4>Legenda</h4>' + legendHtml(m.legend) + "</div>" +
        '<div class="map-info__text"><p>' + esc(THEME_TEXT[m.id] || "") + "</p>" + related + extra + "</div></div>" +
        (m.base && m.base.length ? '<p class="src">Fonte: ' + m.base.map(esc).join("; ") + "</p>" : "") +
        "</section>"
      );
    });

    /* ===== Proximidade + quadro completo ===== */
    var groups = (global.VTEnvLayers && global.VTEnvLayers.GROUPS) || [];
    var rows = [];
    groups.forEach(function (g) {
      var list = classified.filter(function (x) { return x.r.layer.group === g.id; });
      if (!list.length) return;
      rows.push({ group: g.label, units: 1.3 });
      list.forEach(function (x) {
        var items = x.r.hits.length ? x.r.hits : x.r.nearby;
        var shown = items.slice(0, 3);
        rows.push({ x: x, items: shown, more: items.length - shown.length, units: Math.max(1, shown.length * 0.8 + 0.4) });
      });
    });

    var proxBlock = proxRows.length
      ? '<div class="card card--flat"><h3>Distância a áreas sensíveis</h3><p class="small">Barra até a distância encontrada; o marcador indica a distância de referência normativa ou de cautela. Em vermelho: dentro da distância de referência.</p>' +
        proximity(proxRows) + "</div>"
      : "";

    var chunks = [];
    var cur = [], used = proxRows.length ? 6 + proxRows.length * 1.6 : 2;
    rows.forEach(function (row) {
      if (used + row.units > PAGE_UNITS && cur.length) {
        chunks.push(cur);
        cur = [];
        used = 0;
      }
      cur.push(row);
      used += row.units;
    });
    if (cur.length) chunks.push(cur);

    chunks.forEach(function (chunk, i) {
      pages.push(
        '<section class="page">' +
        (i === 0 ? sectionHead(secNo++, "Quadro completo de verificações") + proxBlock : sectionHead(null, "Quadro completo de verificações (continuação)")) +
        '<table class="checks"><thead><tr><th style="width:30%">Camada</th><th style="width:14%">Situação</th><th>Ocorrências</th><th style="width:20%">Fonte</th></tr></thead><tbody>' +
        chunk.map(function (row) {
          if (row.group) return '<tr class="grp"><td colspan="4">' + esc(row.group) + "</td></tr>";
          var x = row.x;
          var occ = row.items.length
            ? row.items.map(function (h) { return "<div>" + esc(h.name) + ' <span class="m">' + esc(metric(h)) + "</span></div>"; }).join("") +
              (row.more > 0 ? '<div class="m">+ ' + row.more + " outra(s)</div>" : "")
            : x.st === "na"
            ? '<span class="m">' + (x.r.status === "proxy" ? "Requer login" : "Serviço indisponível no momento") + "</span>"
            : '<span class="m">—</span>';
          return (
            "<tr><td>" + esc(x.r.layer.label) + '</td><td><span class="pill pill--' + x.st + '">' + STATUS_TXT[x.st] + "</span></td><td>" + occ +
            '</td><td class="m">' + esc(x.r.layer.source) + "</td></tr>"
          );
        }).join("") +
        "</tbody></table></section>"
      );
    });

    /* ===== Recomendações, metodologia e assinatura ===== */
    var recs = recommendations(classified, app, appPct, maps);
    pages.push(
      '<section class="page">' +
      sectionHead(secNo++, "Recomendações e próximos passos") +
      '<ol class="recs">' + recs.map(function (t) { return "<li>" + t + "</li>"; }).join("") + "</ol>" +
      sectionHead(secNo++, "Metodologia e limitações") +
      '<div class="method"><p>A triagem cruza o perímetro do imóvel com geoserviços públicos oficiais consultados em ' + esc(date.toLocaleString("pt-BR")) +
      ": IMA/SC (GeoSEUC), IBAMA (PAMGIA), ICMBio, MMA (CNUC), FUNAI, INCRA, IPHAN, ANM, SFB (SICAR), IBGE, ANA, SGB/CPRM e DECEA (GeoAISWEB). " +
      "As APPs foram calculadas pelo sistema a partir da hidrografia oficial, com as faixas do art. 4º da Lei 12.651/2012 informadas na análise. " +
      "A declividade usa o modelo SRTM (~30 m) e o uso do solo, o MapBiomas.</p>" +
      "<p>Distâncias de referência: 3 km de unidade de conservação (CONAMA 428/2010), 8 km de terras indígenas e quilombolas (Portaria Interministerial 60/2015) e 250 m de cavidades (CONAMA 347/2004).</p>" +
      "<p>Os resultados dependem da escala, da precisão e da data de atualização de cada base. Este relatório é uma triagem técnica preliminar: não substitui vistoria de campo, levantamento planialtimétrico, certidões oficiais nem a manifestação do órgão ambiental competente.</p></div>" +
      '<div class="sign"><div class="sign__brand"><span class="sign__logo">VT</span><div><b>VT GIS</b><small>Plataforma de geoinformação</small></div></div>' +
      "<p>Documento gerado automaticamente pelo <b>VT GIS</b> em " + esc(date.toLocaleString("pt-BR")) +
      ", a partir do cruzamento do perímetro informado com bases públicas oficiais. Por ser produzido de forma automatizada, não constitui laudo, parecer técnico nem documento com responsabilidade técnica.</p>" +
      '<span class="sign__code">Código do relatório: ' + esc(d.code) + "-" + esc(String(date.getTime()).slice(-6)) + "</span>" +
      "</div></section>"
    );

    var total = pages.length;
    var body = pages
      .map(function (p, i) {
        return p.replace(
          /<\/section>$/,
          '<footer class="pf"><span>' + esc(emp.razaoSocial || "VT GIS") + " · Relatório de restrições ambientais</span><span>" + esc(d.code) +
            " · " + esc(svc.name || "") + "</span><span>Página " + (i + 1) + " de " + total + "</span></footer></section>"
        );
      })
      .join("");

    return (
      '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório de restrições ambientais — ' + esc(d.code) + " — " + esc(svc.name || "") + "</title>" +
      "<style>" + CSS + "</style></head><body>" +
      '<div class="toolbar"><span>Para gerar o PDF: clique em <b>Salvar PDF</b> e escolha <b>“Salvar como PDF”</b> no destino.</span><button onclick="window.print()">Salvar PDF / Imprimir</button></div>' +
      body +
      "</body></html>"
    );
  }

  /* Quadro de coordenadas UTM dos vértices (SIRGAS 2000) com distâncias ao vértice seguinte. */
  function vertexTable(per, center, areaM2) {
    try {
      if (!per || !per.geometry || !global.proj4) return null;
      var ring = per.geometry.type === "MultiPolygon" ? per.geometry.coordinates[0][0] : per.geometry.coordinates[0];
      var n = ring.length - 1;
      if (n < 3) return null;
      var zone = center ? center[2] : Math.floor((ring[0][0] + 180) / 6) + 1;
      var def = "+proj=utm +zone=" + zone + " +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs";
      var pts = [];
      for (var i = 0; i < n; i += 1) pts.push(global.proj4("EPSG:4326", def, [ring[i][0], ring[i][1]]));
      var rows = pts.map(function (p, i) {
        var q = pts[(i + 1) % n];
        var d = Math.sqrt(Math.pow(q[0] - p[0], 2) + Math.pow(q[1] - p[1], 2));
        return { v: "V" + (i + 1), e: p[0], nn: p[1], to: "V" + (((i + 1) % n) + 1), d: d };
      });
      var perim = rows.reduce(function (s, r) { return s + r.d; }, 0);
      function table(list) {
        return (
          '<table class="vtx"><thead><tr><th>Vértice</th><th>E (m)</th><th>N (m)</th><th>Até</th><th>Dist. (m)</th></tr></thead><tbody>' +
          list.map(function (r) {
            return "<tr><td><b>" + r.v + "</b></td><td>" + num(r.e, 3) + "</td><td>" + num(r.nn, 3) + "</td><td>" + r.to + "</td><td>" + num(r.d, 2) + "</td></tr>";
          }).join("") +
          "</tbody></table>"
        );
      }
      function cols(list, perCol, ncols) {
        var out = [];
        for (var i = 0; i < list.length; i += perCol) out.push(list.slice(i, i + perCol));
        return '<div class="vtx-cols vtx-cols--' + ncols + '">' + out.map(table).join("") + "</div>";
      }
      var FIRST_ROWS = 16;
      var firstList = rows.slice(0, FIRST_ROWS * 2);
      var first = firstList.length <= FIRST_ROWS ? table(firstList) : cols(firstList, FIRST_ROWS, 2);
      var rest = [];
      var PAGE_ROWS = 46;
      for (var k = FIRST_ROWS * 2; k < rows.length; k += PAGE_ROWS * 3) {
        rest.push(cols(rows.slice(k, k + PAGE_ROWS * 3), PAGE_ROWS, 3));
      }
      var summary =
        '<div class="vtx-sum"><div><span>Vértices</span><b>' + n + "</b></div><div><span>Área</span><b>" + num(areaM2, 2) + " m² · " + num(areaM2 / 10000, 4) + " ha</b></div><div><span>Perímetro</span><b>" + num(perim, 2) +
        " m</b></div><div><span>Sistema</span><b>SIRGAS 2000 · UTM " + zone + "S</b></div></div>";
      if (rest.length) summary += '<p class="small">Quadro continua na página seguinte.</p>';
      return { first: first, rest: rest, summary: summary };
    } catch (e) {
      return null;
    }
  }

  var NATURAL_RE = /flor|mangue|campo|campestre|savan|restinga|alagad|pantan|natural|apicum|duna|praia|rio|lago|oceano|água|agua|afloramento/i;

  function landUseSummary(st) {
    var tot = st.areas.reduce(function (a, b) { return a + b; }, 0) || 1;
    var nat = 0;
    st.labels.forEach(function (l, i) {
      if (NATURAL_RE.test(l) && !/silvicultura|aquicultura/i.test(l)) nat += st.areas[i];
    });
    var ant = tot - nat;
    var main = st.labels[0];
    return (
      '<div class="lu"><div class="lu__bar"><i style="width:' + (nat / tot) * 100 + '%;background:#15803d"></i><i style="width:' + (ant / tot) * 100 +
      '%;background:#d97706"></i></div><div class="lu__leg"><span><i style="background:#15803d"></i>Cobertura natural <b>' + area(nat) + " · " + pct((nat / tot) * 100) +
      '</b></span><span><i style="background:#d97706"></i>Uso antrópico <b>' + area(ant) + " · " + pct((ant / tot) * 100) + "</b></span></div>" +
      '<p class="small">Classe predominante no imóvel: <b>' + esc(main) + "</b> (" + pct((st.areas[0] / tot) * 100) + ").</p></div>"
    );
  }

  function fact(k, v) {
    return '<div class="fact"><span>' + esc(k) + "</span><b>" + esc(v) + "</b></div>";
  }
  function kpi(k, v, s, st) {
    return '<div class="kpi kpi--' + st + '"><span>' + esc(k) + "</span><b>" + esc(v) + "</b><small>" + esc(s) + "</small></div>";
  }
  function sectionHead(n, title) {
    return '<div class="sh">' + (n ? "<i>" + String(n).padStart(2, "0") + "</i>" : "") + "<h2>" + esc(title) + "</h2></div>";
  }

  function findingsForMap(id, classified) {
    var groupsFor = { app: ["app"], uc: ["uc"], restricoes: ["uc", "fiscal"], inundacao: ["risco"], uso_solo: ["vegetacao"] };
    var gs = groupsFor[id];
    if (!gs) return "";
    var list = classified.filter(function (x) {
      return gs.indexOf(x.r.layer.group) >= 0 && (x.r.hits.length || x.r.nearby.length) && x.st !== "na";
    });
    if (id === "inundacao") list = list.filter(function (x) { return /inunda/i.test(x.r.layer.label); });
    if (!list.length) return '<p class="ok-line">✓ Nenhuma ocorrência nas camadas deste tema.</p>';
    return (
      '<ul class="findings findings--sm">' +
      list.slice(0, 5).map(function (x) {
        var h = x.r.hits[0] || x.r.nearby[0];
        return '<li class="f f--' + x.st + '"><i></i><span><b>' + esc(x.r.layer.label) + ":</b> " + esc(h.name) + " — " + esc(metric(h)) + "</span></li>";
      }).join("") +
      "</ul>"
    );
  }

  function recommendations(classified, app, appPct, maps) {
    var recs = [];
    function has(re) {
      return classified.some(function (x) { return x.r.hits.length && re.test(x.r.layer.id + " " + x.r.layer.label); });
    }
    function nearOf(re) {
      return classified.some(function (x) { return !x.r.hits.length && x.r.nearby.length && re.test(x.r.layer.id + " " + x.r.layer.label); });
    }
    if (app && app.areaHa > 0) {
      recs.push(
        "<b>APP de " + num(appPct, 1) + "% do imóvel.</b> Confirmar em campo a existência, o regime (perene ou intermitente) e a largura dos cursos d'água, e ajustar o projeto às faixas de APP. Intervenções só nos casos do art. 8º da Lei 12.651/2012, com autorização do órgão ambiental."
      );
    }
    if (classified.some(function (x) { return x.r.layer.group === "uc" && (x.r.hits.length || x.r.nearby.length); })) {
      recs.push("<b>Unidades de conservação no entorno.</b> Verificar o plano de manejo e a zona de amortecimento; em licenciamentos a até 3 km de UC, prever a ciência ou autorização do órgão gestor (CONAMA 428/2010).");
    }
    if (has(/miner|anm/i)) {
      recs.push("<b>Processo minerário (ANM) sobre o imóvel.</b> Consultar a fase e a titularidade no SIGMINE/ANM; títulos minerários podem gerar conflito de uso do solo.");
    }
    if (has(/inunda/i)) {
      recs.push("<b>Suscetibilidade a inundação.</b> Considerar cotas de implantação, drenagem pluvial e áreas de escoamento no projeto; consultar a defesa civil municipal.");
    }
    if (has(/aero_tma|terminal/i) || nearOf(/aero_/i)) {
      recs.push("<b>Espaço aéreo.</b> O imóvel está em área de controle de tráfego aéreo e/ou próximo a aeródromos e helipontos. Edificações e equipamentos altos podem precisar de análise do DECEA (objetos projetados no espaço aéreo — OPEA).");
    }
    if (has(/emb_|embarg/i)) {
      recs.push("<b>Área embargada.</b> Obter certidões dos órgãos autuantes e verificar a situação do embargo antes de qualquer intervenção.");
    }
    var decl = maps.find(function (m) { return m.id === "decl_pct" && m.stats; });
    if (decl) {
      var steep = decl.stats.areas.slice(3).reduce(function (s, v) { return s + v; }, 0);
      if (steep > 1) recs.push("<b>Declividade acentuada (&gt; 20%) em " + area(steep) + ".</b> Verificar restrições de parcelamento (Lei 6.766/1979, 30%) e de APP de encosta (&gt; 45°).");
    }
    if (classified.some(function (x) { return x.st === "na"; })) {
      recs.push("<b>Bases indisponíveis.</b> Repetir a consulta das camadas não respondidas antes de concluir a análise.");
    }
    recs.push("Confirmar as informações com certidões oficiais, vistoria de campo e consulta prévia ao órgão ambiental competente (IMA/SC ou órgão municipal) para o enquadramento do licenciamento.");
    return recs;
  }

  /* ---------------- Estilos ---------------- */

  var CSS = [
    "@page{size:A4;margin:0}",
    "*{box-sizing:border-box}",
    "html,body{margin:0;padding:0;background:#e9ecef;font-family:'Segoe UI',Inter,Roboto,Arial,sans-serif;color:#1f2a37;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
    ".toolbar{position:sticky;top:0;z-index:5;display:flex;justify-content:center;align-items:center;gap:16px;padding:10px;background:#14532d;color:#e7f5ec;font-size:13px}",
    ".toolbar button{font:inherit;font-weight:700;padding:8px 16px;border:0;border-radius:8px;background:#fff;color:#14532d;cursor:pointer}",
    ".page{position:relative;width:210mm;height:297mm;margin:12px auto;background:#fff;padding:14mm 14mm 18mm;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.12);page-break-after:always;break-after:page}",
    ".pf{position:absolute;left:14mm;right:14mm;bottom:8mm;display:flex;justify-content:space-between;font-size:8.5px;color:#7b8794;border-top:1px solid #e5e9ee;padding-top:5px}",
    /* capa */
    ".cover{display:flex;align-items:center;gap:16px;margin:-14mm -14mm 7mm;padding:12mm 14mm 10mm;background:linear-gradient(120deg,#14532d,#166534 55%,#15803d);color:#fff}",
    ".cover__logo{height:58px;max-width:140px;object-fit:contain;background:#fff;border-radius:10px;padding:6px}",
    ".cover__txt{flex:1}.cover__kicker{font-size:12px;letter-spacing:.14em;text-transform:uppercase;opacity:.8}",
    ".cover h1{margin:2px 0 4px;font-size:27px;letter-spacing:-.01em}.cover p{margin:0;font-size:12.5px;opacity:.85}",
    ".cover__code{text-align:right;font-size:11px;opacity:.95}.cover__code b{display:block;font-size:15px}",
    ".facts{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 14px;margin-bottom:6mm}",
    ".fact span{display:block;font-size:9px;text-transform:uppercase;letter-spacing:.06em;color:#7b8794}.fact b{font-size:12px;font-weight:600}",
    ".verdict{display:flex;align-items:center;gap:16px;padding:12px 16px;border-radius:12px;margin-bottom:5mm;border:1px solid}",
    ".verdict--ok{background:#f0fdf4;border-color:#bbf7d0}.verdict--warn{background:#fffbeb;border-color:#fde68a}.verdict--bad{background:#fef2f2;border-color:#fecaca}",
    ".verdict strong{display:block;font-size:18px;margin:1px 0 3px}.verdict p{margin:0;font-size:11px;line-height:1.45;color:#374151}",
    ".verdict__k{font-size:9px;text-transform:uppercase;letter-spacing:.08em;color:#6b7280}",
    ".light{display:flex;flex-direction:column;gap:5px;padding:7px;border-radius:12px;background:#1f2937}",
    ".light i{width:17px;height:17px;border-radius:50%;background:#4b5563;display:block}",
    ".verdict--bad .light .r{background:#ef4444;box-shadow:0 0 8px #ef4444}.verdict--warn .light .y{background:#f59e0b;box-shadow:0 0 8px #f59e0b}.verdict--ok .light .g{background:#22c55e;box-shadow:0 0 8px #22c55e}",
    ".kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:7px;margin-bottom:5mm}",
    ".kpi{border:1px solid #e5e9ee;border-top:4px solid #94a3b8;border-radius:10px;padding:8px 9px}",
    ".kpi span{display:block;font-size:8.5px;text-transform:uppercase;letter-spacing:.05em;color:#6b7280}.kpi b{display:block;font-size:15px;margin:3px 0 1px}.kpi small{font-size:9px;color:#6b7280}",
    ".kpi--ok{border-top-color:#22c55e}.kpi--warn{border-top-color:#f59e0b}.kpi--bad{border-top-color:#ef4444}.kpi--near{border-top-color:#3b82f6}.kpi--na{border-top-color:#94a3b8}",
    ".two{display:grid;grid-template-columns:.9fr 1.1fr;gap:10px}",
    ".card{border:1px solid #e5e9ee;border-radius:12px;padding:10px 12px}.card h3{margin:0 0 8px;font-size:12.5px}.card--flat{margin-bottom:5mm}",
    ".donut-wrap{display:flex;align-items:center;gap:10px}.donut{width:120px;height:120px;flex-shrink:0}",
    ".donut__big{font-size:22px;font-weight:700;fill:#1f2a37}.donut__small{font-size:11px;fill:#6b7280}",
    ".donut-leg{list-style:none;margin:0;padding:0;font-size:10.5px;flex:1}.donut-leg li{display:grid;grid-template-columns:10px 1fr;gap:2px 6px;align-items:center;margin:6px 0}.donut-leg i{width:10px;height:10px;border-radius:3px}.donut-leg b{grid-column:2;font-size:12px;white-space:nowrap}",
    ".cover-map{margin-top:10px}.cover-map img{display:block;width:100%;height:auto;border-radius:8px}",
    ".page--cover .two .card{height:64mm;overflow:hidden}.findings .more{font-size:9.5px;color:#6b7280;padding-left:17px}",
    ".map-info--loc{grid-template-columns:.62fr 1.38fr}",
    ".vtx{width:100%;border-collapse:collapse;font-size:10px;font-variant-numeric:tabular-nums}.vtx th{font-size:8.5px;text-transform:uppercase;color:#6b7280;text-align:right;padding:3px 4px;border-bottom:1.5px solid #d1d5db}",
    ".vtx td{text-align:right;padding:4px 5px;border-bottom:1px solid #eef1f4}.vtx th:first-child,.vtx td:first-child{text-align:left}.vtx tr:nth-child(even) td{background:#f8fafb}",
    ".vtx-cols{display:grid;gap:10px}.vtx-cols--2{grid-template-columns:1fr 1fr}.vtx-cols--3{grid-template-columns:1fr 1fr 1fr}",
    ".vtx-sum{display:grid;grid-template-columns:1fr;gap:6px;margin-top:10px}.vtx-sum div{border:1px solid #e5e9ee;border-radius:8px;padding:6px 8px}.vtx-sum span{display:block;font-size:8px;text-transform:uppercase;color:#6b7280;letter-spacing:.05em}.vtx-sum b{font-size:11px}",
    ".lu{margin:2px 0 8px}.lu__bar{display:flex;height:14px;border-radius:7px;overflow:hidden;background:#f1f5f9;margin-bottom:5px}.lu__bar i{display:block;height:100%}",
    ".lu__leg{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:9.5px}.lu__leg span{display:flex;align-items:center;gap:5px}.lu__leg i{width:9px;height:9px;border-radius:2px;display:inline-block}",
    ".findings{list-style:none;margin:0;padding:0}.f{display:flex;gap:8px;font-size:10.5px;line-height:1.4;margin-bottom:6px}",
    ".f i{flex-shrink:0;width:9px;height:9px;border-radius:50%;margin-top:3px;background:#94a3b8}",
    ".f--bad i{background:#ef4444}.f--warn i{background:#f59e0b}.f--near i{background:#3b82f6}.f--ok i{background:#22c55e}.f--info i{background:#8b5cf6}",
    ".findings--sm .f{font-size:10px;margin-bottom:4px}",
    /* seções */
    ".sh{display:flex;align-items:center;gap:10px;margin:0 0 4mm;padding-bottom:6px;border-bottom:2px solid #dcfce7}",
    ".sh i{font-style:normal;font-weight:800;font-size:12px;color:#fff;background:#15803d;border-radius:7px;padding:3px 7px}",
    ".sh h2{margin:0;font-size:16px;color:#14532d}",
    ".map{margin:0 0 4mm;border:1px solid #d1d5db;border-radius:8px;overflow:hidden}.map img{display:block;width:100%;height:auto}",
    ".map-info{display:grid;grid-template-columns:.85fr 1.15fr;gap:12px}",
    ".map-info h4,.card h4{margin:0 0 5px;font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:#6b7280}",
    ".map-info__text p{margin:0 0 6px;font-size:10.5px;line-height:1.5}",
    ".legend{list-style:none;margin:0;padding:0;font-size:9.5px}.legend li{display:flex;align-items:center;gap:6px;margin:3px 0}",
    ".legend__h{font-weight:700;color:#374151;margin-top:6px!important}",
    ".sw{display:inline-block;width:18px;height:11px;border-radius:2px;flex-shrink:0;border:1px solid rgba(0,0,0,.25)}",
    ".sw--pt{width:10px;height:10px;border-radius:50%;margin:0 4px}.sw--ln{height:0;border:0;width:18px}.sw--per{border:2px dashed #111;background:transparent}",
    ".mini{width:100%;border-collapse:collapse;font-size:10px;margin:6px 0}.mini th,.mini td{padding:4px 6px;border-bottom:1px solid #eef1f4;text-align:left}",
    ".mini th{font-size:9px;text-transform:uppercase;color:#6b7280}.mini .tot td{font-weight:700;background:#f0fdf4}",
    ".small{font-size:9.5px;color:#6b7280;line-height:1.45}.src{position:absolute;bottom:13mm;left:14mm;right:14mm;margin:0;font-size:8.5px;color:#7b8794}",
    ".ok-line{color:#15803d;font-size:10.5px;font-weight:600}",
    ".hbars{display:flex;flex-direction:column;gap:4px}.hbar{display:grid;grid-template-columns:42% 1fr 32%;gap:6px;align-items:center;font-size:9.5px}",
    ".hbar__track{height:9px;background:#f1f5f9;border-radius:5px;overflow:hidden}.hbar__track i{display:block;height:100%;border-radius:5px}.hbar__value{text-align:right;color:#374151}",
    ".prox{display:flex;flex-direction:column;gap:8px}.prox__row{display:grid;grid-template-columns:34% 1fr 13%;gap:10px;align-items:center}",
    ".prox__label b{display:block;font-size:10.5px}.prox__label small{font-size:9px;color:#6b7280;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".prox__track{position:relative;height:12px;background:#f1f5f9;border-radius:6px}",
    ".prox__fill{position:absolute;left:0;top:0;bottom:0;border-radius:6px}.prox__fill.is-in{background:#ef4444}.prox__fill.is-out{background:#22c55e}",
    ".prox__ref{position:absolute;top:-4px;bottom:-4px;width:0;border-left:2px dashed #111}.prox__ref em{position:absolute;top:-13px;left:-26px;font-size:8px;font-style:normal;color:#374151;white-space:nowrap}",
    ".prox__value{font-size:11px;font-weight:700;text-align:right}.prox__value.is-in{color:#dc2626}",
    ".checks{width:100%;border-collapse:collapse;font-size:9.5px}.checks th{text-align:left;font-size:8.5px;text-transform:uppercase;letter-spacing:.05em;color:#6b7280;padding:5px 6px;border-bottom:2px solid #e5e9ee}",
    ".checks td{padding:5px 6px;border-bottom:1px solid #eef1f4;vertical-align:top;line-height:1.35}.checks .grp td{background:#f0fdf4;color:#14532d;font-weight:700;font-size:10px;padding-top:7px}",
    ".m{color:#6b7280}",
    ".pill{display:inline-block;padding:2px 7px;border-radius:999px;font-size:8.5px;font-weight:700;white-space:nowrap}",
    ".pill--bad{background:#fee2e2;color:#b91c1c}.pill--warn{background:#fef3c7;color:#b45309}.pill--near{background:#dbeafe;color:#1d4ed8}",
    ".pill--ok{background:#dcfce7;color:#15803d}.pill--na{background:#f1f5f9;color:#64748b}.pill--info{background:#ede9fe;color:#6d28d9}",
    ".recs{margin:0 0 6mm;padding-left:18px;font-size:11px;line-height:1.55}.recs li{margin-bottom:6px}",
    ".method p{font-size:10.5px;line-height:1.55;margin:0 0 6px;color:#374151}",
    ".sign{position:absolute;bottom:24mm;left:14mm;right:14mm;border:1px solid #d1fae5;background:#f0fdf4;border-radius:12px;padding:12px 16px;font-size:10px;color:#374151}",
    ".sign__brand{display:flex;align-items:center;gap:10px;margin-bottom:6px}.sign__brand b{display:block;font-size:14px;color:#14532d}.sign__brand small{font-size:9px;color:#6b7280}",
    ".sign__logo{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,#14532d,#16a34a);color:#fff;font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center}",
    ".sign p{margin:0 0 6px;line-height:1.5}.sign__code{font-size:8.5px;color:#6b7280;font-family:Consolas,monospace}",
    "@media print{html,body{background:#fff}.toolbar{display:none}.page{margin:0;box-shadow:none}}",
  ].join("");

  global.VTEnvReport = { build: build };
})(window);
