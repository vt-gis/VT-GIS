/*
 * VT Registral & Fundiário — dados da matrícula, área registrada × medida,
 * situação SIGEF/CAR e checklist documental por tipo de processo.
 * A parte de avaliação (evaluate) não depende da página e é usada pelo
 * Dashboard e pelo Laudo de Due Diligence.
 */
(function (global) {
  "use strict";

  var DIFF_WARN = 5; // % de diferença que sugere retificação
  var CERT_MAX_DAYS = 30; // certidão de matrícula "atualizada"

  var SIGEF_STATUS = [
    { id: "", label: "Não informado" },
    { id: "nao_aplica", label: "Não se aplica (imóvel urbano)" },
    { id: "nao_iniciado", label: "Não certificado" },
    { id: "em_andamento", label: "Em certificação" },
    { id: "certificado", label: "Certificado" },
  ];

  var CAR_STATUS = [
    { id: "", label: "Não informado" },
    { id: "nao_aplica", label: "Não se aplica (imóvel urbano)" },
    { id: "nao_inscrito", label: "Não inscrito" },
    { id: "ativo", label: "Ativo" },
    { id: "pendente", label: "Pendente / em análise" },
    { id: "cancelado", label: "Cancelado / suspenso" },
  ];

  /* Checklist documental. cat = categoria de documento que marca o item automaticamente. */
  var CHECKLIST = [
    { id: "matricula", label: "Certidão de matrícula atualizada", cat: "matricula", types: "all" },
    { id: "pessoais", label: "Documentos pessoais dos proprietários", cat: "rg_cpf", types: "all" },
    { id: "art", label: "ART / RRT do responsável técnico", cat: "art", types: ["georref", "retificacao", "usucapiao", "reurb", "desmembramento", "licenciamento"] },
    { id: "planta", label: "Planta e memorial descritivo", cat: "planta", types: ["georref", "retificacao", "usucapiao", "reurb", "desmembramento", "licenciamento"] },
    { id: "ccir", label: "CCIR quitado (imóvel rural)", cat: "ccir", types: ["georref", "retificacao", "usucapiao", "desmembramento"], rural: true },
    { id: "itr", label: "ITR / CAFIR — últimos 5 anos (rural)", cat: "itr", types: ["georref", "retificacao", "usucapiao", "desmembramento"], rural: true },
    { id: "car", label: "Recibo de inscrição no CAR (rural)", cat: "car", types: ["georref", "licenciamento", "laudo"], rural: true },
    { id: "anuencia", label: "Anuência dos confrontantes", cat: "anuencia", types: ["georref", "retificacao", "usucapiao"] },
    { id: "iptu", label: "Cadastro imobiliário / IPTU (urbano)", cat: "iptu", types: ["retificacao", "usucapiao", "reurb", "desmembramento", "laudo"], urbano: true },
    { id: "cnd_mun", label: "Certidão negativa de débitos municipais", cat: "cnd", types: ["desmembramento", "laudo"] },
    { id: "onus", label: "Certidão de ônus reais e ações reipersecutórias", cat: "onus", types: ["laudo", "usucapiao"] },
    { id: "distribuidores", label: "Certidões dos distribuidores (cível / federal)", cat: "distribuidores", types: ["usucapiao", "laudo"] },
    { id: "posse", label: "Provas de posse (contratos, contas, IPTU antigos)", cat: "posse", types: ["usucapiao"] },
    { id: "ata", label: "Ata notarial (usucapião extrajudicial)", cat: "ata", types: ["usucapiao"] },
    { id: "titulo", label: "Título aquisitivo (escritura / contrato)", cat: "escritura", types: ["retificacao", "desmembramento", "laudo"] },
    { id: "aprov_mun", label: "Aprovação / viabilidade da Prefeitura", cat: "aprovacao", types: ["desmembramento", "reurb", "licenciamento"] },
    { id: "cadastro_social", label: "Cadastro social dos ocupantes", cat: null, types: ["reurb"] },
    { id: "levantamento", label: "Levantamento planialtimétrico cadastral", cat: "planta", types: ["reurb"] },
    { id: "estudo_amb", label: "Estudo / laudo ambiental", cat: "estudo_amb", types: ["licenciamento", "reurb"] },
    { id: "uso_solo", label: "Certidão de uso e ocupação do solo", cat: "uso_solo", types: ["licenciamento", "desmembramento"] },
  ];

  function C() {
    return global.VTCommon;
  }

  var CAR_CODES = { AT: "Ativo", PE: "Pendente", SU: "Suspenso", CA: "Cancelado" };
  function carStatus(p) {
    var st = p.status_imovel || p.ind_status || "";
    return { code: st, label: CAR_CODES[st] || st, condicao: p.condicao || p.des_condic || "" };
  }
  function carStatusToSituacao(code) {
    return code === "AT" ? "ativo" : code === "PE" ? "pendente" : code === "SU" || code === "CA" ? "cancelado" : "ativo";
  }

  function esc(t) {
    return C().esc(t);
  }

  function defaults() {
    return {
      matricula: {
        numero: "",
        cartorio: "",
        livro: "",
        dataCertidao: "",
        proprietario: "",
        areaRegistrada: null, // m²
        areaUnidade: "m2",
        ccir: "",
        nirf: "",
        inscricaoImobiliaria: "",
        observacoes: "",
      },
      situacao: { sigef: "", sigefCodigo: "", car: "", carCodigo: "" },
      checklist: {},
      areaPerimeter: "__all",
    };
  }

  function getData(store, serviceId) {
    var d = store.getModuleData(serviceId, "registral") || {};
    var base = defaults();
    return {
      matricula: Object.assign(base.matricula, d.matricula || {}),
      situacao: Object.assign(base.situacao, d.situacao || {}),
      checklist: d.checklist || {},
      areaPerimeter: d.areaPerimeter || "__all",
      natureza: d.natureza || "",
      sigefLastSearch: d.sigefLastSearch || null,
      carLastCheck: d.carLastCheck || null,
    };
  }

  function checklistFor(processType) {
    return CHECKLIST.filter(function (it) {
      return it.types === "all" || it.types.indexOf(processType) >= 0;
    });
  }

  function measuredArea(service, perimeterId) {
    var per = (service.perimeters || []).filter(function (p) {
      return p.geometry && p.geometry.coordinates;
    });
    if (!per.length && service.geometry && service.geometry.coordinates) {
      per = [{ id: "_g", name: "Perímetro", geometry: service.geometry }];
    }
    if (!per.length) return null;
    if (perimeterId && perimeterId !== "__all") {
      var one = per.find(function (p) { return p.id === perimeterId; });
      if (one) per = [one];
    }
    return per.reduce(function (s, p) {
      return s + C().geodesicArea(p.geometry);
    }, 0);
  }

  /** Natureza do imóvel: "urbano", "rural" ou "" (indefinido). */
  function natureza(data) {
    if (data.natureza) return data.natureza;
    var sit = data.situacao || {};
    if (sit.car === "nao_aplica" || sit.sigef === "nao_aplica") return "urbano";
    if (sit.car && sit.car !== "nao_aplica") return "rural";
    return "";
  }

  function checklistState(data, docs, processType) {
    var nat = natureza(data);
    var items = checklistFor(processType);
    var docCats = {};
    (docs || []).forEach(function (d) {
      if (d.category) docCats[d.category] = (docCats[d.category] || 0) + 1;
    });
    var rows = items.map(function (it) {
      var st = data.checklist[it.id] || {};
      var auto = !!(it.cat && docCats[it.cat]);
      var autoNa = (nat === "urbano" && it.rural) || (nat === "rural" && it.urbano);
      var na = st.na != null ? !!st.na : autoNa;
      return {
        item: it,
        auto: auto,
        autoNa: autoNa && st.na == null,
        manual: !!st.ok,
        na: na,
        done: !!st.ok || auto || na,
        note: st.note || "",
      };
    });
    var done = rows.filter(function (r) { return r.done; }).length;
    return { rows: rows, done: done, total: rows.length };
  }

  /**
   * Avaliação registral para dashboard / due diligence.
   * Retorna { checks: [{ id, label, status: ok|warn|bad|na, detail }], diffPct, measured, registered, checklist }
   */
  function evaluate(store, service) {
    var data = getData(store, service.id);
    var docs = store.getDocuments(service.id);
    var checks = [];
    var m = data.matricula;

    if (!m.numero) {
      checks.push({ id: "matricula", label: "Matrícula", status: "warn", detail: "Número da matrícula não informado." });
    } else {
      checks.push({
        id: "matricula",
        label: "Matrícula",
        status: "ok",
        detail: "Matrícula nº " + m.numero + (m.cartorio ? " — " + m.cartorio : ""),
      });
    }

    if (m.dataCertidao) {
      var age = -C().daysUntil(m.dataCertidao);
      checks.push({
        id: "certidao",
        label: "Certidão da matrícula",
        status: age > CERT_MAX_DAYS ? "warn" : "ok",
        detail:
          "Emitida em " + C().formatDate(m.dataCertidao) + " (" + age + " dias)" +
          (age > CERT_MAX_DAYS ? " — solicitar certidão atualizada." : "."),
      });
    }

    var measured = measuredArea(service, data.areaPerimeter);
    var registered = m.areaRegistrada ? Number(m.areaRegistrada) : null;
    var diffPct = null;
    if (measured && registered) {
      diffPct = ((measured - registered) / registered) * 100;
      var abs = Math.abs(diffPct);
      checks.push({
        id: "area",
        label: "Área registrada × medida",
        status: abs > DIFF_WARN ? "bad" : abs > 1 ? "warn" : "ok",
        detail:
          "Registrada " + C().fmtArea(registered) + "; medida " + C().fmtArea(measured) +
          " (" + (diffPct >= 0 ? "+" : "") + C().fmtNum(diffPct, 2) + "%)" +
          (abs > DIFF_WARN ? " — diferença relevante: avaliar retificação de área (Lei 6.015/73, arts. 212–213)." : ""),
      });
    } else {
      checks.push({
        id: "area",
        label: "Área registrada × medida",
        status: "na",
        detail: !registered ? "Área da matrícula não informada." : "Sem perímetro medido.",
      });
    }

    var sig = data.situacao.sigef;
    if (sig && sig !== "nao_aplica") {
      checks.push({
        id: "sigef",
        label: "Certificação SIGEF",
        status: sig === "certificado" ? "ok" : sig === "em_andamento" ? "warn" : "bad",
        detail: (SIGEF_STATUS.find(function (s) { return s.id === sig; }) || {}).label +
          (data.situacao.sigefCodigo ? " — " + data.situacao.sigefCodigo : ""),
      });
    }
    var sl = (store.getModuleData(service.id, "registral") || {}).sigefLastCheck;
    if (sl && sl.overlaps && sl.overlaps.length) {
      var partial = sl.overlaps.filter(function (o) { return !(o.pctImovel > 95 && o.pctParcela > 95); });
      if (partial.length) {
        checks.push({
          id: "sigef_sobrep",
          label: "Sobreposição com parcela certificada",
          status: "bad",
          detail: partial.map(function (o) { return o.nome + " (" + C().fmtNum(o.pctImovel, 1) + "% do imóvel)"; }).join("; ") +
            " — verificar se é área certificada de terceiro.",
        });
      }
    }
    var car = data.situacao.car;
    if (car && car !== "nao_aplica") {
      checks.push({
        id: "car",
        label: "Cadastro Ambiental Rural",
        status: car === "ativo" ? "ok" : car === "pendente" ? "warn" : "bad",
        detail: (CAR_STATUS.find(function (s) { return s.id === car; }) || {}).label +
          (data.situacao.carCodigo ? " — " + data.situacao.carCodigo : ""),
      });
    }

    var cl = checklistState(data, docs, service.processType);
    checks.push({
      id: "checklist",
      label: "Checklist documental",
      status: cl.done === cl.total ? "ok" : "warn",
      pending: cl.done < cl.total,
      detail:
        cl.done + " de " + cl.total + " itens" +
        (cl.done < cl.total
          ? " — faltam: " + cl.rows.filter(function (r) { return !r.done; }).map(function (r) { return r.item.label; }).join("; ")
          : ""),
    });

    return { checks: checks, diffPct: diffPct, measured: measured, registered: registered, checklist: cl, data: data };
  }

  /* ======================= Interface (página do serviço) ======================= */

  function init(opts) {
    var store = global.VTStore;
    var serviceId = opts.serviceId;
    var root = document.getElementById("section-registral");
    if (!root) return null;

    function service() {
      return store.getServiceById(serviceId);
    }

    function save(data) {
      var prev = store.getModuleData(serviceId, "registral") || {};
      store.setModuleData(serviceId, "registral", Object.assign(prev, data));
    }

    function options(list, value) {
      return list
        .map(function (o) {
          return '<option value="' + esc(o.id) + '"' + (o.id === value ? " selected" : "") + ">" + esc(o.label) + "</option>";
        })
        .join("");
    }

    function acc(id, title, icon, body, open) {
      return (
        '<details class="servico-accordion reg-acc" id="' + id + '"' + (open ? " open" : "") + ">" +
        '<summary class="servico-accordion__head"><span class="servico-accordion__icon" aria-hidden="true">' + icon +
        '</span><span class="servico-accordion__label">' + title +
        '</span><span class="servico-accordion__chev" aria-hidden="true"></span></summary>' +
        '<div class="servico-accordion__body">' + body + "</div></details>"
      );
    }

    var ICON_BOOK = '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path fill="none" stroke="currentColor" stroke-width="1.6" d="M5 17a3 3 0 0 1 3-3h11"/></svg>';
    var ICON_AREA = '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M4 6l7-2 9 4-2 11-12 1z"/></svg>';
    var ICON_SHIELD = '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/></svg>';
    var ICON_CHECK = '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M6 4h12v16H6z"/><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M9 9l1.5 1.5L13 8M9 15l1.5 1.5L13 14"/></svg>';

    function field(label, name, value, attrs) {
      return (
        '<label class="reg-field"><span>' + label + "</span>" +
        '<input data-m="' + name + '" value="' + esc(value == null ? "" : value) + '" ' + (attrs || "") + "></label>"
      );
    }

    function renderAll() {
      var d = getData(store, serviceId);
      var m = d.matricula;
      var regDisplay =
        m.areaRegistrada == null || m.areaRegistrada === ""
          ? ""
          : m.areaUnidade === "ha"
          ? String(+(m.areaRegistrada / 10000).toFixed(6)).replace(".", ",")
          : String(+Number(m.areaRegistrada).toFixed(2)).replace(".", ",");

      var matBody =
        '<div class="reg-grid">' +
        field("Nº da matrícula", "numero", m.numero, 'placeholder="Ex.: 12.345"') +
        field("Cartório (RI)", "cartorio", m.cartorio, 'placeholder="Ex.: RI de Porto Belo"') +
        field("Livro / folha", "livro", m.livro, 'placeholder="Livro 2"') +
        field("Data da certidão", "dataCertidao", m.dataCertidao, 'type="date"') +
        '<label class="reg-field reg-field--wide"><span>Proprietário(s) na matrícula</span><input data-m="proprietario" value="' + esc(m.proprietario) + '"></label>' +
        '<label class="reg-field"><span>Área registrada</span><input data-area value="' + esc(regDisplay) + '" inputmode="decimal" placeholder="0,00"></label>' +
        '<label class="reg-field"><span>Unidade</span><select data-unit><option value="m2"' + (m.areaUnidade !== "ha" ? " selected" : "") + '>m²</option><option value="ha"' + (m.areaUnidade === "ha" ? " selected" : "") + ">ha</option></select></label>" +
        '<label class="reg-field"><span>Natureza do imóvel</span><select data-nat>' +
        '<option value=""' + (!d.natureza ? " selected" : "") + ">Automático" + (natureza(d) ? " (" + natureza(d) + ")" : "") + "</option>" +
        '<option value="urbano"' + (d.natureza === "urbano" ? " selected" : "") + ">Urbano</option>" +
        '<option value="rural"' + (d.natureza === "rural" ? " selected" : "") + ">Rural</option></select></label>" +
        field("CCIR / SNCR", "ccir", m.ccir, 'placeholder="Rural"') +
        field("NIRF (ITR)", "nirf", m.nirf, 'placeholder="Rural"') +
        field("Inscrição imobiliária", "inscricaoImobiliaria", m.inscricaoImobiliaria, 'placeholder="Urbano (IPTU)"') +
        '<label class="reg-field reg-field--wide"><span>Observações (ônus, averbações, gravames)</span><textarea data-m="observacoes" rows="3">' + esc(m.observacoes) + "</textarea></label>" +
        "</div>";

      var svc = service();
      var pers = (svc.perimeters || []).filter(function (p) { return p.geometry && p.geometry.coordinates; });
      var perOpts =
        '<option value="__all"' + (d.areaPerimeter === "__all" ? " selected" : "") + ">Soma de todos os perímetros</option>" +
        pers.map(function (p) {
          return '<option value="' + esc(p.id) + '"' + (d.areaPerimeter === p.id ? " selected" : "") + ">" + esc(p.name) + "</option>";
        }).join("");
      var areaBody =
        '<label class="reg-field reg-field--wide"><span>Perímetro medido</span><select data-per>' + perOpts + "</select></label>" +
        '<div id="reg-area-result"></div>';

      var sitBody =
        '<div class="reg-grid">' +
        '<label class="reg-field"><span>SIGEF / INCRA</span><select data-s="sigef">' + options(SIGEF_STATUS, d.situacao.sigef) + "</select></label>" +
        '<label class="reg-field"><span>Código da parcela SIGEF</span><input data-s="sigefCodigo" value="' + esc(d.situacao.sigefCodigo) + '"></label>' +
        '<label class="reg-field"><span>CAR</span><select data-s="car">' + options(CAR_STATUS, d.situacao.car) + "</select></label>" +
        '<label class="reg-field"><span>Código do CAR</span><input data-s="carCodigo" value="' + esc(d.situacao.carCodigo) + '" placeholder="SC-0000000-…"></label>' +
        "</div>" +
        '<div class="reg-actions">' +
        '<button type="button" class="draw-tools-btn" id="reg-check-car">Consultar CAR sobre o imóvel</button>' +
        '<button type="button" class="draw-tools-btn draw-tools-btn--ghost" id="reg-check-sigef">Verificar parcelas SIGEF sobre o imóvel</button>' +
        "</div>" +
        '<div id="reg-car-result" class="sigef-search__status" hidden></div>' +
        '<div id="reg-sigef-result" class="sigef-search__status" hidden></div>';

      var clBody = '<div id="reg-checklist"></div>';

      root.innerHTML =
        acc("reg-acc-mat", "Dados da matrícula", ICON_BOOK, matBody, true) +
        acc("reg-acc-area", "Área registrada × medida", ICON_AREA, areaBody, true) +
        acc("reg-acc-sit", "Situação SIGEF / CAR", ICON_SHIELD, sitBody, false) +
        acc("reg-acc-cl", "Checklist documental", ICON_CHECK, clBody, true);

      bind();
      renderArea();
      renderChecklist();
    }

    function parseNum(v) {
      var s = String(v || "").trim();
      if (!s) return null;
      if (s.indexOf(",") >= 0) s = s.replace(/\./g, "").replace(",", ".");
      var n = parseFloat(s);
      return isFinite(n) ? n : null;
    }

    function bind() {
      root.querySelectorAll("[data-m]").forEach(function (el) {
        el.addEventListener("change", function () {
          var d = getData(store, serviceId);
          d.matricula[el.getAttribute("data-m")] = el.value.trim();
          save({ matricula: d.matricula });
          renderArea();
        });
      });
      var areaIn = root.querySelector("[data-area]");
      var unitSel = root.querySelector("[data-unit]");
      function saveArea() {
        var d = getData(store, serviceId);
        var n = parseNum(areaIn.value);
        d.matricula.areaUnidade = unitSel.value;
        d.matricula.areaRegistrada = n == null ? null : unitSel.value === "ha" ? n * 10000 : n;
        save({ matricula: d.matricula });
        renderArea();
      }
      areaIn.addEventListener("change", saveArea);
      unitSel.addEventListener("change", saveArea);

      root.querySelector("[data-nat]").addEventListener("change", function (e) {
        save({ natureza: e.target.value });
        renderChecklist();
      });

      root.querySelector("[data-per]").addEventListener("change", function (e) {
        save({ areaPerimeter: e.target.value });
        renderArea();
      });

      root.querySelectorAll("[data-s]").forEach(function (el) {
        el.addEventListener("change", function () {
          var d = getData(store, serviceId);
          d.situacao[el.getAttribute("data-s")] = el.value.trim();
          save({ situacao: d.situacao });
        });
      });

      document.getElementById("reg-check-sigef").addEventListener("click", checkSigef);
      document.getElementById("reg-check-car").addEventListener("click", checkCar);
    }

    function renderArea() {
      var out = document.getElementById("reg-area-result");
      if (!out) return;
      var ev = evaluate(store, service());
      var a = ev.checks.find(function (c) { return c.id === "area"; });
      if (!ev.measured) {
        out.innerHTML = '<p class="reg-note">Desenhe ou importe o perímetro em <b>Limites</b> para comparar com a área da matrícula.</p>';
        return;
      }
      if (!ev.registered) {
        out.innerHTML =
          '<div class="reg-area"><div><span>Área medida</span><strong>' + C().fmtArea(ev.measured) + "</strong></div></div>" +
          '<p class="reg-note">Informe a área registrada em <b>Dados da matrícula</b> para calcular a diferença.</p>';
        return;
      }
      var diffM2 = ev.measured - ev.registered;
      out.innerHTML =
        '<div class="reg-area reg-area--' + a.status + '">' +
        "<div><span>Registrada</span><strong>" + C().fmtArea(ev.registered) + "</strong></div>" +
        "<div><span>Medida</span><strong>" + C().fmtArea(ev.measured) + "</strong></div>" +
        "<div><span>Diferença</span><strong>" + (diffM2 >= 0 ? "+" : "") + C().fmtNum(diffM2, 2) + " m² (" +
        (ev.diffPct >= 0 ? "+" : "") + C().fmtNum(ev.diffPct, 2) + "%)</strong></div></div>" +
        '<p class="reg-note">' +
        (a.status === "bad"
          ? "Diferença acima de " + DIFF_WARN + "%: recomenda-se avaliar <b>retificação de área</b> (Lei 6.015/73, arts. 212–213) antes de averbações, desmembramento ou venda."
          : a.status === "warn"
          ? "Diferença pequena, mas acima de 1%. Confira a descrição tabular da matrícula e os confrontantes."
          : "Área medida compatível com a registrada.") +
        "</p>";
    }

    function renderChecklist() {
      var box = document.getElementById("reg-checklist");
      if (!box) return;
      var svc = service();
      var d = getData(store, serviceId);
      var cl = checklistState(d, store.getDocuments(serviceId), svc.processType);
      var pct = cl.total ? Math.round((cl.done / cl.total) * 100) : 0;
      box.innerHTML =
        '<p class="reg-note">Itens para <b>' + esc(store.processTypeLabel(svc.processType)) +
        "</b>. Altere o tipo de processo no topo do painel. Itens com 📎 foram reconhecidos pelos documentos anexados (em Dados → Documentos), conforme o tipo escolhido no anexo.</p>" +
        '<div class="reg-progress"><div style="width:' + pct + '%"></div></div>' +
        '<p class="reg-progress__label">' + cl.done + " de " + cl.total + " (" + pct + "%)</p>" +
        '<ul class="reg-cl">' +
        cl.rows
          .map(function (r) {
            return (
              '<li class="reg-cl__item' + (r.done ? " is-done" : "") + (r.na ? " is-na" : "") + '">' +
              '<label><input type="checkbox" data-cl="' + r.item.id + '"' + (r.manual || r.auto ? " checked" : "") + (r.auto ? " disabled" : "") + "> " +
              esc(r.item.label) + (r.auto ? ' <span class="reg-cl__auto" title="Documento anexado">📎</span>' : "") +
              (r.autoNa ? ' <span class="reg-cl__auto" title="Não se aplica pela natureza do imóvel">(não se aplica)</span>' : "") + "</label>" +
              '<button type="button" class="reg-cl__na" data-na="' + r.item.id + '" title="Marcar como não se aplica">' + (r.na ? "aplica" : "n/a") + "</button>" +
              "</li>"
            );
          })
          .join("") +
        "</ul>";
      box.querySelectorAll("[data-cl]").forEach(function (cb) {
        cb.addEventListener("change", function () {
          var dd = getData(store, serviceId);
          var id = cb.getAttribute("data-cl");
          dd.checklist[id] = Object.assign({}, dd.checklist[id] || {}, { ok: cb.checked });
          save({ checklist: dd.checklist });
          renderChecklist();
        });
      });
      box.querySelectorAll("[data-na]").forEach(function (b) {
        b.addEventListener("click", function () {
          var dd = getData(store, serviceId);
          var id = b.getAttribute("data-na");
          var cur = dd.checklist[id] || {};
          var row = checklistState(dd, store.getDocuments(serviceId), service().processType).rows.find(function (r) { return r.item.id === id; });
          dd.checklist[id] = Object.assign({}, cur, { na: !(row && row.na) });
          save({ checklist: dd.checklist });
          renderChecklist();
        });
      });
    }

    /* ---------- SIGEF: parcelas certificadas sobre o imóvel ---------- */

    var SIGEF_PUBLIC = {
      id: "sigef_publico",
      query: {
        kind: "arcgis",
        url: "https://pamgia.ibama.gov.br/server/rest/services/01_Publicacoes_Bases/lim_imovel_sigef_publico_a/MapServer",
        cors: true,
      },
    };
    var sigefLayer = null;

    function clearSigefLayer() {
      var mapApi = global.VTServicoMap;
      if (sigefLayer && mapApi) mapApi.map.removeLayer(sigefLayer);
      sigefLayer = null;
    }

    function sigefName(p) {
      return p.nome_area || p.parcela_co || p.codigo_imo || "Parcela SIGEF";
    }

    function checkSigef() {
      var out = document.getElementById("reg-sigef-result");
      var EL = global.VTEnvLayers;
      var geom = C().serviceGeometry(service());
      out.hidden = false;
      if (!geom) {
        out.textContent = "Defina o perímetro do imóvel em Limites antes de verificar o SIGEF.";
        return;
      }
      if (!EL || !EL.get("sigef_privado")) {
        out.textContent = "Camadas oficiais indisponíveis.";
        return;
      }
      var perF = { type: "Feature", geometry: geom, properties: {} };
      var perArea = C().geodesicArea(geom);
      var bb = global.turf.bbox(perF);
      var pad = 0.0015;
      var bbox = [bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad];
      out.textContent = "Consultando parcelas certificadas no SIGEF (INCRA)…";
      Promise.all([
        EL.queryBbox(EL.get("sigef_privado"), bbox, 200).catch(function () { return null; }),
        EL.queryBbox(SIGEF_PUBLIC, bbox, 200).catch(function () { return null; }),
      ]).then(function (r) {
        if (!r[0] && !r[1]) {
          out.textContent = "Não foi possível consultar o SIGEF agora. Tente novamente em instantes.";
          return;
        }
        var feats = [].concat(r[0] ? r[0].features : [], r[1] ? r[1].features : []);
        var list = feats
          .map(function (f) {
            var inter = 0;
            try {
              var x = global.turf.intersect(perF, f);
              inter = x ? global.turf.area(x) : 0;
            } catch (e) {
              inter = 0;
            }
            var fa = 0;
            try { fa = global.turf.area(f); } catch (e) { fa = 0; }
            return { f: f, inter: inter, pctImovel: perArea ? (inter / perArea) * 100 : 0, pctParcela: fa ? (inter / fa) * 100 : 0 };
          });
        var over = list.filter(function (h) { return h.inter > 1; }).sort(function (a, b) { return b.inter - a.inter; });
        var neighbors = list.filter(function (h) { return h.inter <= 1; });

        // Mapa: parcelas sobrepostas em vermelho, vizinhas em marrom.
        clearSigefLayer();
        var mapApi = global.VTServicoMap;
        if (mapApi && feats.length) {
          sigefLayer = L.geoJSON({ type: "FeatureCollection", features: feats }, {
            style: function (f) {
              var hit = over.some(function (h) { return h.f === f; });
              return hit
                ? { color: "#dc2626", weight: 2, fillColor: "#ef4444", fillOpacity: 0.18 }
                : { color: "#7c2d12", weight: 1.5, dashArray: "4 4", fillOpacity: 0.04 };
            },
            onEachFeature: function (f, layer) {
              layer.bindTooltip(esc(sigefName(f.properties || {})), { sticky: true });
            },
          }).addTo(mapApi.map);
        }

        var mod = store.getModuleData(serviceId, "registral") || {};
        mod.sigefLastCheck = {
          date: new Date().toISOString(),
          overlaps: over.map(function (h) {
            return { nome: sigefName(h.f.properties || {}), codigo: (h.f.properties || {}).parcela_co || "", m2: h.inter, pctImovel: h.pctImovel, pctParcela: h.pctParcela };
          }),
          neighbors: neighbors.length,
        };
        store.setModuleData(serviceId, "registral", mod);

        if (!over.length) {
          out.innerHTML =
            "<b>Nenhuma parcela certificada sobre o imóvel.</b>" +
            (neighbors.length ? " " + neighbors.length + " parcela(s) certificada(s) vizinha(s) aparecem tracejadas no mapa — úteis para identificar confrontantes." : "") +
            ' <button type="button" class="reg-car__use" id="reg-sigef-mark-no">marcar "Não certificado"</button>';
          var b0 = document.getElementById("reg-sigef-mark-no");
          if (b0) b0.addEventListener("click", function () {
            var dd = getData(store, serviceId);
            dd.situacao.sigef = "nao_iniciado";
            save({ situacao: dd.situacao });
            renderAll();
            document.getElementById("reg-acc-sit").open = true;
          });
          return;
        }
        out.innerHTML =
          "<b>" + over.length + " parcela(s) certificada(s) sobre o imóvel:</b><ul class=\"reg-car\">" +
          over.slice(0, 8).map(function (h, i) {
            var p = h.f.properties || {};
            var same = h.pctImovel > 95 && h.pctParcela > 95;
            return (
              "<li><b>" + esc(sigefName(p)) + "</b>" + (p.registro_m ? " · matrícula " + esc(p.registro_m) : "") + (p.status ? " · " + esc(p.status) : "") +
              " · " + C().fmtNum(h.inter, 2) + " m² (" + C().fmtNum(h.pctImovel, 1) + "% do imóvel)" +
              (same
                ? ' <span class="reg-tag reg-tag--ok">coincide com o imóvel</span> <button type="button" class="reg-car__use" data-sig="' + i + '">usar</button>'
                : ' <span class="reg-tag reg-tag--bad">sobreposição</span>') +
              "</li>"
            );
          }).join("") +
          "</ul>" +
          (over.some(function (h) { return !(h.pctImovel > 95 && h.pctParcela > 95); })
            ? '<p class="reg-note"><b>Atenção:</b> há parcela certificada que cobre apenas parte do imóvel. Se não for o próprio imóvel, é <b>sobreposição com área certificada de terceiro</b> — o SIGEF não aceita nova certificação sobreposta; verifique a descrição e os confrontantes.</p>'
            : "");
        out.querySelectorAll("[data-sig]").forEach(function (b) {
          b.addEventListener("click", function () {
            var h = over[+b.getAttribute("data-sig")];
            var dd = getData(store, serviceId);
            dd.situacao.sigef = "certificado";
            dd.situacao.sigefCodigo = (h.f.properties || {}).parcela_co || sigefName(h.f.properties || {});
            save({ situacao: dd.situacao });
            renderAll();
            document.getElementById("reg-acc-sit").open = true;
          });
        });
      });
    }

    function checkCar() {
      var out = document.getElementById("reg-car-result");
      var EL = global.VTEnvLayers;
      var svc = service();
      var geom = C().serviceGeometry(svc);
      out.hidden = false;
      if (!geom) {
        out.textContent = "Defina o perímetro do imóvel em Limites antes de consultar o CAR.";
        return;
      }
      if (!EL || !EL.get("sicar")) {
        out.textContent = "Camadas oficiais indisponíveis.";
        return;
      }
      var ring = geom.coordinates[0];
      var bbox = [Infinity, Infinity, -Infinity, -Infinity];
      ring.forEach(function (c) {
        bbox[0] = Math.min(bbox[0], c[0]); bbox[1] = Math.min(bbox[1], c[1]);
        bbox[2] = Math.max(bbox[2], c[0]); bbox[3] = Math.max(bbox[3], c[1]);
      });
      out.textContent = "Consultando o SICAR…";
      EL.queryBbox(EL.get("sicar"), bbox, 100)
        .then(function (fc) {
          var perF = { type: "Feature", geometry: geom, properties: {} };
          var perArea = C().geodesicArea(geom);
          var hits = (fc.features || [])
            .map(function (f) {
              var inter = 0;
              try {
                var x = global.turf.intersect(perF, f);
                inter = x ? global.turf.area(x) : 0;
              } catch (e) {
                inter = 0;
              }
              return { f: f, inter: inter };
            })
            .filter(function (h) { return h.inter > 1; })
            .sort(function (a, b) { return b.inter - a.inter; });
          var mod = store.getModuleData(serviceId, "registral") || {};
          mod.carLastCheck = {
            date: new Date().toISOString(),
            hits: hits.map(function (h) {
              return {
                codigo: h.f.properties.cod_imovel || "",
                status: carStatus(h.f.properties).label,
                pctImovel: perArea ? (h.inter / perArea) * 100 : 0,
              };
            }),
          };
          store.setModuleData(serviceId, "registral", mod);
          if (!hits.length) {
            out.innerHTML = "Nenhum cadastro do CAR sobrepõe o perímetro. Se o imóvel for rural, ele provavelmente <b>não está inscrito</b>.";
            return;
          }
          out.innerHTML =
            "<b>" + hits.length + " cadastro(s) do CAR sobre o imóvel:</b><ul class=\"reg-car\">" +
            hits
              .slice(0, 8)
              .map(function (h) {
                var p = h.f.properties || {};
                var cod = p.cod_imovel || "—";
                var cs = carStatus(p);
                return (
                  "<li><code>" + esc(cod) + "</code> · " + esc(cs.label) + (cs.condicao ? " (" + esc(cs.condicao) + ")" : "") + " · cobre " +
                  C().fmtNum((h.inter / perArea) * 100, 1) + '% do imóvel <button type="button" class="reg-car__use" data-car="' + esc(cod) + '" data-car-st="' + esc(cs.code) + '">usar</button></li>'
                );
              })
              .join("") +
            "</ul>" +
            (hits.length > 1 ? '<p class="reg-note">Mais de um CAR sobre o mesmo imóvel indica <b>sobreposição</b> a ser resolvida.</p>' : "");
          out.querySelectorAll("[data-car]").forEach(function (b) {
            b.addEventListener("click", function () {
              var dd = getData(store, serviceId);
              dd.situacao.carCodigo = b.getAttribute("data-car");
              dd.situacao.car = carStatusToSituacao(b.getAttribute("data-car-st"));
              save({ situacao: dd.situacao });
              renderAll();
              document.getElementById("reg-acc-sit").open = true;
            });
          });
        })
        .catch(function (err) {
          out.textContent = "Não foi possível consultar o SICAR: " + (err && err.message ? err.message : err);
        });
    }

    renderAll();
    document.addEventListener("vt:perimeters-changed", renderAll);
    global.addEventListener("vt:documents-changed", renderChecklist);
    global.addEventListener("vt:service-meta-changed", renderChecklist);

    return {
      refresh: renderAll,
      onHide: clearSigefLayer,
    };
  }

  global.VTRegistral = {
    CHECKLIST: CHECKLIST,
    SIGEF_STATUS: SIGEF_STATUS,
    CAR_STATUS: CAR_STATUS,
    evaluate: evaluate,
    getData: getData,
    init: init,
  };
})(window);
