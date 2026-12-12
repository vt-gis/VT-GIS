/*
 * Laudo de Due Diligence — consolida Registral, Ambiental e Urbanístico
 * com semáforo (verde / amarelo / vermelho).
 */
(function (global) {
  "use strict";

  var ENV_MAX_DAYS = 90;
  var LABEL = { ok: "Conforme", warn: "Atenção", bad: "Restrição", na: "Não avaliado", pend: "Pendência" };

  function C() {
    return global.VTCommon;
  }
  function esc(t) {
    return C().esc(t);
  }

  function envEvaluate(store, service) {
    var env = store.getServiceEnv(service.id) || {};
    var EL = global.VTEnvLayers;
    var checks = [];
    var run = env.lastRun;
    if (!run) {
      checks.push({ id: "env", label: "Restrições ambientais", status: "na", detail: "Análise ambiental ainda não executada (seção Ambiental)." });
    } else {
      var age = -C().daysUntil(run.date.slice(0, 10));
      if (age > ENV_MAX_DAYS) {
        checks.push({ id: "env_age", label: "Atualização da análise ambiental", status: "warn", detail: "Última análise há " + age + " dias — recomenda-se rodar novamente." });
      }
      var anyHit = false;
      (run.summary || []).forEach(function (s) {
        var layer = EL ? EL.get(s.layerId) : null;
        if (!layer || !s.hits || !s.hits.length) return;
        if (layer.severity === "info") return;
        anyHit = true;
        checks.push({
          id: "env_" + s.layerId,
          label: layer.label,
          status: layer.severity === "alta" ? "bad" : "warn",
          detail: s.hits.slice(0, 4).map(function (h) { return h.name + (h.metric ? " (" + h.metric + ")" : ""); }).join("; ") +
            (s.hits.length > 4 ? " e mais " + (s.hits.length - 4) : ""),
        });
      });
      var near = (run.summary || []).filter(function (s) {
        var layer = EL ? EL.get(s.layerId) : null;
        return layer && layer.severity === "alta" && (!s.hits || !s.hits.length) && s.nearby && s.nearby.length;
      });
      if (near.length) {
        checks.push({
          id: "env_near",
          label: "Restrições no entorno",
          status: "warn",
          detail: near.map(function (s) { return (EL.get(s.layerId) || {}).label + ": " + s.nearby[0].name + (s.nearby[0].metric ? " (" + s.nearby[0].metric + ")" : ""); }).join("; "),
        });
      }
      var unavailable = (run.summary || []).filter(function (s) { return s.status !== "ok"; }).length;
      if (!anyHit) {
        checks.push({ id: "env_ok", label: "Sobreposição com camadas oficiais", status: "ok", detail: "Nenhuma sobreposição com camadas de restrição na data da consulta (" + C().formatDate(run.date) + ")." });
      }
      if (unavailable) {
        checks.push({ id: "env_unav", label: "Fontes indisponíveis", status: "warn", detail: unavailable + " camada(s) não responderam na consulta — resultado parcial." });
      }
    }
    var app = env.lastApp;
    if (app) {
      checks.push({
        id: "app",
        label: "Área de Preservação Permanente",
        status: app.areaHa > 0 ? "warn" : "ok",
        detail: app.areaHa > 0
          ? "APP calculada de " + C().fmtNum(app.areaHa, 4) + " ha no imóvel (Lei 12.651/2012)."
          : "Nenhuma APP de hidrografia calculada dentro do imóvel.",
      });
    }
    return { checks: checks };
  }

  function generalChecks(store, service) {
    var checks = [];
    var geom = C().serviceGeometry(service);
    checks.push({
      id: "perimetro",
      label: "Perímetro do imóvel",
      status: geom ? "ok" : "bad",
      detail: geom ? "Área: " + C().fmtArea(C().geodesicArea(geom)) : "Sem perímetro definido — análises espaciais não são possíveis.",
    });
    return { checks: checks };
  }

  function overallOf(checks) {
    if (checks.some(function (c) { return c.status === "bad"; })) return "bad";
    if (checks.some(function (c) { return c.status === "warn" && !c.pending; })) return "warn";
    if (checks.some(function (c) { return c.pending; })) return "pend";
    if (checks.every(function (c) { return c.status === "na"; })) return "na";
    return "ok";
  }

  function build(store, serviceId) {
    var service = store.getServiceById(serviceId);
    var sections = [
      { id: "geral", title: "Imóvel", checks: generalChecks(store, service).checks },
      { id: "registral", title: "Registral & Fundiário", checks: global.VTRegistral ? global.VTRegistral.evaluate(store, service).checks : [] },
      { id: "ambiental", title: "Ambiental", checks: envEvaluate(store, service).checks },
      { id: "urbanistico", title: "Urbanístico", checks: global.VTUrban ? global.VTUrban.evaluate(store, service).checks : [] },
    ];
    sections.forEach(function (s) {
      s.status = overallOf(s.checks);
    });
    var all = [].concat.apply([], sections.map(function (s) { return s.checks; }));
    return { service: service, sections: sections, overall: overallOf(all), date: new Date() };
  }

  var OVERALL_TEXT = {
    ok: "Sem restrições identificadas nas fontes consultadas.",
    warn: "Há pontos de atenção que devem ser tratados antes da operação.",
    bad: "Há restrições relevantes que podem impedir ou condicionar a operação.",
    na: "Avaliação incompleta — execute as análises dos módulos.",
    pend: "Sem restrições identificadas, mas há documentos pendentes no processo.",
  };

  function dot(status) {
    return '<span class="dd-dot dd-dot--' + status + '"></span>';
  }

  function reportHtml(store, dd) {
    var s = dd.service;
    var client = store.getClientById(s.clientId);
    var carimbo = C().carimboDefaults();
    var emp = carimbo.empresa || {};
    var geom = C().serviceGeometry(s);
    var center = C().geometryCenter(geom);
    var code = store.getServiceCode(s.id);

    var css =
      "body{font-family:Inter,Segoe UI,Arial,sans-serif;color:#1f2937;margin:0;background:#f3f4f6}" +
      ".page{max-width:820px;margin:24px auto;background:#fff;padding:40px 48px;box-shadow:0 1px 4px rgba(0,0,0,.08)}" +
      "header{display:flex;align-items:center;gap:16px;border-bottom:2px solid #1f2937;padding-bottom:14px;margin-bottom:20px}" +
      "header img{max-height:56px;max-width:160px;object-fit:contain}" +
      "header .t{flex:1}header h1{font-size:20px;margin:0}header p{margin:2px 0 0;font-size:12px;color:#6b7280}" +
      ".meta{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;font-size:13px;margin-bottom:20px}" +
      ".meta b{color:#6b7280;font-weight:600;font-size:11px;text-transform:uppercase;display:block}" +
      ".overall{display:flex;align-items:center;gap:16px;padding:16px 18px;border-radius:10px;margin-bottom:22px}" +
      ".overall--ok{background:#dcfce7}.overall--warn,.overall--pend{background:#fef3c7}.overall--bad{background:#fee2e2}.overall--na{background:#e5e7eb}" +
      ".overall strong{font-size:18px;display:block}.overall span{font-size:13px}" +
      ".light{display:flex;flex-direction:column;gap:4px;background:#111827;padding:6px;border-radius:10px}" +
      ".light i{width:16px;height:16px;border-radius:50%;background:#374151;display:block}" +
      ".light .r.on{background:#ef4444}.light .y.on{background:#f59e0b}.light .g.on{background:#22c55e}" +
      "h2{font-size:15px;margin:22px 0 8px;display:flex;align-items:center;gap:8px}" +
      "table{width:100%;border-collapse:collapse;font-size:12.5px}td{border-top:1px solid #e5e7eb;padding:7px 6px;vertical-align:top}" +
      "td.l{width:30%;font-weight:600}td.s{width:96px;white-space:nowrap}" +
      ".dd-dot{display:inline-block;width:11px;height:11px;border-radius:50%;margin-right:6px;vertical-align:-1px}" +
      ".dd-dot--ok{background:#22c55e}.dd-dot--warn{background:#f59e0b}.dd-dot--bad{background:#ef4444}.dd-dot--na{background:#9ca3af}.dd-dot--pend{background:#fff;border:2px solid #f59e0b;width:7px;height:7px}" +
      ".foot{margin-top:28px;font-size:11px;color:#6b7280;border-top:1px solid #e5e7eb;padding-top:12px}" +
      ".sign{margin-top:48px;text-align:center;font-size:12px}.sign div{border-top:1px solid #1f2937;width:280px;margin:0 auto 4px}" +
      ".bar{max-width:820px;margin:16px auto 0;text-align:right}.bar button{font:inherit;padding:8px 16px;border-radius:8px;border:0;background:#2d6a4f;color:#fff;cursor:pointer}" +
      "@media print{body{background:#fff}.page{box-shadow:none;margin:0;padding:0 8mm}.bar{display:none}}";

    var light =
      '<div class="light"><i class="r' + (dd.overall === "bad" ? " on" : "") + '"></i><i class="y' + (dd.overall === "warn" || dd.overall === "pend" ? " on" : "") +
      '"></i><i class="g' + (dd.overall === "ok" ? " on" : "") + '"></i></div>';

    var sectionsHtml = dd.sections
      .map(function (sec) {
        return (
          "<h2>" + dot(sec.status) + esc(sec.title) + "</h2><table><tbody>" +
          (sec.checks.length
            ? sec.checks.map(function (c) {
                return '<tr><td class="l">' + esc(c.label) + '</td><td class="s">' + dot(c.pending ? "pend" : c.status) + LABEL[c.pending ? "pend" : c.status] + "</td><td>" + esc(c.detail) + "</td></tr>";
              }).join("")
            : '<tr><td colspan="3">Sem itens avaliados.</td></tr>') +
          "</tbody></table>"
        );
      })
      .join("");

    return (
      '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Laudo de Due Diligence — ' + esc(s.name) +
      "</title><style>" + css + "</style></head><body>" +
      '<div class="bar"><button onclick="window.print()">Imprimir / salvar PDF</button></div>' +
      '<div class="page"><header>' + (emp.logo ? '<img src="' + emp.logo + '" alt="">' : "") +
      '<div class="t"><h1>Laudo de Due Diligence Imobiliária</h1><p>' + esc(emp.razaoSocial || "") +
      (emp.cnpj ? " · CNPJ " + esc(emp.cnpj) : "") + "</p></div><div style=\"text-align:right;font-size:12px\"><b>" + esc(code) +
      "</b><br>" + C().formatDate(dd.date.toISOString()) + "</div></header>" +
      '<div class="meta">' +
      "<div><b>Imóvel / serviço</b>" + esc(s.name) + "</div>" +
      "<div><b>Contratante</b>" + esc(client ? client.name : "—") + (client && client.cpfCnpj ? " — " + esc(client.cpfCnpj) : "") + "</div>" +
      "<div><b>Município</b>" + esc(s.municipality || "—") + " / SC</div>" +
      "<div><b>Área medida</b>" + (geom ? C().fmtArea(C().geodesicArea(geom)) : "—") + "</div>" +
      (center ? "<div><b>Coordenada de referência</b>" + center[1].toFixed(6) + ", " + center[0].toFixed(6) + " (SIRGAS 2000)</div>" : "") +
      "<div><b>Finalidade</b>" + esc(store.processTypeLabel(s.processType)) + "</div>" +
      "</div>" +
      '<div class="overall overall--' + dd.overall + '">' + light + "<div><strong>" +
      { ok: "VERDE", warn: "AMARELO", bad: "VERMELHO", na: "INCOMPLETO", pend: "AMARELO — PENDÊNCIAS" }[dd.overall] + "</strong><span>" + OVERALL_TEXT[dd.overall] + "</span></div></div>" +
      sectionsHtml +
      '<div class="foot"><b>Metodologia e limitações.</b> Consulta automatizada a bases oficiais (IMA/SC, IBAMA, ICMBio, ANA, IBGE, INCRA/SIGEF, SICAR, SGB, DECEA, entre outras) ' +
      "na data indicada em cada análise, cruzada com o perímetro do imóvel e com os dados registrais e urbanísticos informados. " +
      "As bases oficiais têm escalas e datas de atualização próprias; o resultado não substitui certidões, vistoria de campo, consulta de viabilidade " +
      "municipal nem pareceres dos órgãos competentes.</div>" +
      '<div class="foot">Documento gerado automaticamente pelo <b>VT GIS</b> em ' + esc(dd.date.toLocaleString("pt-BR")) +
      ". Por ser produzido de forma automatizada, não constitui laudo pericial, parecer técnico nem documento com responsabilidade técnica.</div>" +
      "</div></body></html>"
    );
  }

  function initUI(serviceId) {
    var store = global.VTStore;
    var root = document.getElementById("dd-root");
    if (!root) return null;
    var preview = document.getElementById("dd-preview");
    var btn = document.getElementById("dd-generate");
    var btnDl = document.getElementById("dd-download");
    var badge = document.getElementById("entregas-badge-dd");

    function refresh() {
      var dd = build(store, serviceId);
      preview.innerHTML =
        '<div class="dd-summary dd-summary--' + dd.overall + '">' + dot(dd.overall) + "<b>" +
        { ok: "Verde", warn: "Amarelo", bad: "Vermelho", na: "Incompleto", pend: "Amarelo (pendências)" }[dd.overall] + "</b> — " + OVERALL_TEXT[dd.overall] + "</div>" +
        '<ul class="dd-sections">' +
        dd.sections.map(function (s) {
          var counts = { ok: 0, warn: 0, bad: 0, na: 0, pend: 0 };
          s.checks.forEach(function (c) { counts[c.pending ? "pend" : c.status]++; });
          return "<li>" + dot(s.status) + "<span>" + esc(s.title) + "</span><small>" +
            [
              counts.bad ? counts.bad + (counts.bad > 1 ? " restrições" : " restrição") : "",
              counts.warn ? counts.warn + (counts.warn > 1 ? " atenções" : " atenção") : "",
              counts.pend ? counts.pend + (counts.pend > 1 ? " pendências" : " pendência") : "",
              counts.na ? counts.na + " n/a" : "",
            ].filter(Boolean).join(" · ") + (!counts.bad && !counts.warn && !counts.na && !counts.pend ? "ok" : "") + "</small></li>";
        }).join("") +
        "</ul>";
      if (badge) {
        badge.hidden = false;
        badge.textContent = { ok: "verde", warn: "amarelo", bad: "vermelho", na: "—", pend: "pendências" }[dd.overall];
      }
      return dd;
    }

    function persist(dd) {
      store.setModuleData(serviceId, "dd", { date: dd.date.toISOString(), overall: dd.overall });
    }

    btn.addEventListener("click", function () {
      var dd = refresh();
      persist(dd);
      var html = reportHtml(store, dd);
      var w = window.open("", "_blank");
      if (!w) {
        alert("O navegador bloqueou a nova janela. Use o botão Baixar.");
        return;
      }
      w.document.open();
      w.document.write(html);
      w.document.close();
    });

    btnDl.addEventListener("click", function () {
      var dd = refresh();
      persist(dd);
      var name = "Laudo_Due_Diligence_" + store.getServiceCode(serviceId) + ".html";
      C().downloadBlob(new Blob([reportHtml(store, dd)], { type: "text/html;charset=utf-8" }), name);
    });

    root.addEventListener("toggle", function () {
      if (root.open) refresh();
    });
    refresh();
    return { refresh: refresh };
  }

  global.VTDueDiligence = { build: build, reportHtml: reportHtml, initUI: initUI, envEvaluate: envEvaluate };
})(window);
