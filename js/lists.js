(function () {
  "use strict";

  var store = window.VTStore;
  var C = window.VTCommon;
  var esc = C.esc;
  var sortKey = "due";
  var sortDir = 1;

  function $(id) {
    return document.getElementById(id);
  }

  function clientName(s) {
    var c = store.getClientById(s.clientId);
    return c ? c.name : "";
  }

  /* ---------- Abas ---------- */

  function showTab(tab) {
    document.querySelectorAll(".lists__tab").forEach(function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-tab") === tab);
    });
    $("tab-servicos").hidden = tab !== "servicos";
    $("tab-clientes").hidden = tab !== "clientes";
    if (location.hash !== "#" + tab) history.replaceState(null, "", tab === "clientes" ? "#clientes" : location.pathname + location.search);
  }

  /* ---------- Serviços ---------- */

  function fillSelect(sel, rows) {
    rows.forEach(function (r) {
      var o = document.createElement("option");
      o.value = r.id;
      o.textContent = r.label;
      sel.appendChild(o);
    });
  }

  function situacaoMatch(s, f) {
    var n = C.daysUntil(s.dueDate);
    if (f === "ativos") return s.stage !== "concluido";
    if (f === "atrasados") return s.stage !== "concluido" && n !== null && n < 0;
    if (f === "semana") return s.stage !== "concluido" && n !== null && n >= 0 && n <= 7;
    if (f === "exigencias") return s.stage === "exigencias";
    if (f === "concluidos") return s.stage === "concluido";
    return true;
  }

  function stageIndex(id) {
    return store.STAGES.findIndex(function (s) { return s.id === id; });
  }

  function renderServicos() {
    var q = $("f-busca").value.trim().toLowerCase();
    var sit = $("f-situacao").value;
    var et = $("f-etapa").value;
    var tp = $("f-tipo").value;
    var mu = $("f-municipio").value;

    var all = store.getServices();
    $("tab-count-servicos").textContent = "(" + all.length + ")";
    var rows = all
      .map(function (s) {
        return { s: s, code: store.getServiceCode(s.id), client: clientName(s) };
      })
      .filter(function (r) {
        var s = r.s;
        if (sit && !situacaoMatch(s, sit)) return false;
        if (et && s.stage !== et) return false;
        if (tp && s.processType !== tp) return false;
        if (mu && (s.municipality || "") !== mu) return false;
        if (q) {
          var hay = [r.code, s.name, r.client, s.municipality || "", store.processTypeLabel(s.processType)].join(" ").toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        return true;
      });

    rows.sort(function (a, b) {
      var va, vb;
      switch (sortKey) {
        case "code": va = a.code; vb = b.code; break;
        case "name": va = a.s.name; vb = b.s.name; break;
        case "client": va = a.client; vb = b.client; break;
        case "type": va = store.processTypeLabel(a.s.processType); vb = store.processTypeLabel(b.s.processType); break;
        case "municipality": va = a.s.municipality || "~"; vb = b.s.municipality || "~"; break;
        case "stage": va = stageIndex(a.s.stage); vb = stageIndex(b.s.stage); break;
        default: va = a.s.dueDate || "9999"; vb = b.s.dueDate || "9999";
      }
      if (typeof va === "number") return (va - vb) * sortDir;
      return String(va).localeCompare(String(vb), "pt-BR", { numeric: true }) * sortDir;
    });

    $("servicos-empty").hidden = rows.length > 0;
    $("servicos-body").innerHTML = rows
      .map(function (r) {
        var s = r.s;
        var st = store.stageInfo(s.stage);
        var n = C.daysUntil(s.dueDate);
        var dueCls = s.stage === "concluido" ? "" : n !== null && n < 0 ? "is-late" : n !== null && n <= 7 ? "is-soon" : "";
        return (
          '<tr data-id="' + esc(s.id) + '">' +
          '<td class="lists__code">' + esc(r.code) + "</td>" +
          '<td><a href="servico.html?id=' + encodeURIComponent(s.id) + '" class="lists__link">' + esc(s.name) + "</a></td>" +
          "<td>" + esc(r.client || "—") + "</td>" +
          "<td>" + esc(store.processTypeLabel(s.processType)) + "</td>" +
          "<td>" + esc(s.municipality || "—") + "</td>" +
          '<td><select class="lists__stage" data-stage style="border-left:4px solid ' + st.color + '">' +
          store.STAGES.map(function (x) {
            return '<option value="' + x.id + '"' + (x.id === s.stage ? " selected" : "") + ">" + esc(x.label) + "</option>";
          }).join("") +
          "</select></td>" +
          '<td><input type="date" class="lists__due ' + dueCls + '" data-due value="' + esc(s.dueDate || "") + '"></td>' +
          '<td class="lists__actions"><a href="servico.html?id=' + encodeURIComponent(s.id) + '" title="Abrir">Abrir</a>' +
          '<button type="button" data-del title="Excluir serviço">Excluir</button></td>' +
          "</tr>"
        );
      })
      .join("");

    $("servicos-body").querySelectorAll("tr").forEach(function (tr) {
      var id = tr.getAttribute("data-id");
      tr.querySelector("[data-stage]").addEventListener("change", function (e) {
        store.updateService(id, { stage: e.target.value });
        renderServicos();
      });
      tr.querySelector("[data-due]").addEventListener("change", function (e) {
        store.updateService(id, { dueDate: e.target.value || null });
        renderServicos();
      });
      tr.querySelector("[data-del]").addEventListener("click", function () {
        var s = store.getServiceById(id);
        if (!s) return;
        if (!confirm('Excluir o serviço "' + s.name + '"?\n\nPerímetros, análises e documentos anexados serão apagados deste navegador. Esta ação não pode ser desfeita.')) return;
        store.deleteService(id);
        renderServicos();
        renderClientes();
      });
    });

    document.querySelectorAll("th[data-sort]").forEach(function (th) {
      th.classList.toggle("is-sorted", th.getAttribute("data-sort") === sortKey);
      th.classList.toggle("is-desc", th.getAttribute("data-sort") === sortKey && sortDir < 0);
    });
  }

  /* ---------- Clientes ---------- */

  function renderClientes() {
    var q = $("c-busca").value.trim().toLowerCase();
    var services = store.getServices();
    var clients = store.getClients();
    $("tab-count-clientes").textContent = "(" + clients.length + ")";
    var rows = clients.filter(function (c) {
      return !q || (c.name + " " + (c.cpfCnpj || "")).toLowerCase().indexOf(q) >= 0;
    });
    $("clientes-empty").hidden = rows.length > 0;
    $("clientes-body").innerHTML = rows
      .map(function (c) {
        var n = services.filter(function (s) { return s.clientId === c.id; }).length;
        function cell(k, ph) {
          return '<td><input class="lists__cell" data-k="' + k + '" value="' + esc(c[k] || "") + '" placeholder="' + ph + '"></td>';
        }
        return (
          '<tr data-id="' + esc(c.id) + '">' +
          cell("name", "Nome") + cell("cpfCnpj", "—") + cell("phone", "—") + cell("email", "—") +
          '<td><a href="servicos.html?cliente=' + encodeURIComponent(c.id) + '" data-filter-client class="lists__link">' + n + " serviço(s)</a></td>" +
          '<td class="lists__actions">' + (n ? "" : '<button type="button" data-del>Excluir</button>') + "</td></tr>"
        );
      })
      .join("");
    $("clientes-body").querySelectorAll("tr").forEach(function (tr) {
      var id = tr.getAttribute("data-id");
      tr.querySelectorAll("[data-k]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          var upd = {};
          upd[inp.getAttribute("data-k")] = inp.value;
          if (!store.updateClient(id, upd)) {
            alert("O nome do cliente não pode ficar vazio.");
            renderClientes();
          }
        });
      });
      var del = tr.querySelector("[data-del]");
      if (del)
        del.addEventListener("click", function () {
          if (confirm("Excluir este cliente?")) {
            store.deleteClient(id);
            renderClientes();
          }
        });
      tr.querySelector("[data-filter-client]").addEventListener("click", function (e) {
        e.preventDefault();
        var c = store.getClientById(id);
        $("f-busca").value = c ? c.name : "";
        showTab("servicos");
        renderServicos();
      });
    });
  }

  function init() {
    fillSelect($("f-etapa"), store.STAGES);
    fillSelect($("f-tipo"), store.PROCESS_TYPES);
    var muns = {};
    store.getServices().forEach(function (s) {
      if (s.municipality) muns[s.municipality] = true;
    });
    fillSelect(
      $("f-municipio"),
      Object.keys(muns).sort().map(function (m) { return { id: m, label: m }; })
    );

    var params = new URLSearchParams(location.search);
    if (params.get("filtro")) $("f-situacao").value = params.get("filtro");
    if (params.get("etapa")) $("f-etapa").value = params.get("etapa");
    if (params.get("tipo")) $("f-tipo").value = params.get("tipo");
    if (params.get("cliente")) {
      var c = store.getClientById(params.get("cliente"));
      if (c) $("f-busca").value = c.name;
    }

    ["f-busca", "f-situacao", "f-etapa", "f-tipo", "f-municipio"].forEach(function (id) {
      $(id).addEventListener(id === "f-busca" ? "input" : "change", renderServicos);
    });
    $("c-busca").addEventListener("input", renderClientes);
    document.querySelectorAll("th[data-sort]").forEach(function (th) {
      th.addEventListener("click", function () {
        var k = th.getAttribute("data-sort");
        if (sortKey === k) sortDir = -sortDir;
        else {
          sortKey = k;
          sortDir = 1;
        }
        renderServicos();
      });
    });
    document.querySelectorAll(".lists__tab").forEach(function (b) {
      b.addEventListener("click", function () {
        showTab(b.getAttribute("data-tab"));
      });
    });

    renderServicos();
    renderClientes();
    showTab(location.hash === "#clientes" ? "clientes" : "servicos");
  }

  init();
})();
