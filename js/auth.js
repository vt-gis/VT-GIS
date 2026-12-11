/*
 * VT GIS — controle de acesso.
 * O login é feito no Supabase (senha guardada com hash no servidor, nunca no código).
 * Esta página só confere se existe sessão; a validação real acontece no servidor
 * a cada leitura/gravação (Row Level Security).
 */
(function (global) {
  "use strict";

  function appBase() {
    var baseEl = document.querySelector("base");
    return baseEl ? baseEl.href : "./";
  }

  function cloud() {
    return global.VTCloud || null;
  }

  var auth = {
    isAuthenticated: function () {
      return !!(cloud() && cloud().hasSession());
    },

    getUser: function () {
      var u = cloud() && cloud().user();
      return u ? u.email : null;
    },

    logout: function () {
      var done = function () {
        window.location.href = appBase() + "login.html";
      };
      if (!cloud()) return done();
      cloud().signOut().then(done, done);
    },

    requireAuth: function () {
      if (!auth.isAuthenticated()) {
        var page = window.location.pathname.split("/").pop() + window.location.search;
        var url = appBase() + "login.html";
        if (page && page.indexOf("login.html") < 0) url += "?return=" + encodeURIComponent(page);
        window.location.replace(url);
        return;
      }
      cloud().startSync();
    },

    redirectIfAuthenticated: function () {
      var params = new URLSearchParams(window.location.search);
      if (params.get("redefinir") || window.location.hash.indexOf("type=recovery") >= 0) return;
      if (!auth.isAuthenticated()) return;
      var target = params.get("return") || "dashboard.html";
      if (target.indexOf("login.html") !== -1 || /^https?:|^\/\//i.test(target)) target = "dashboard.html";
      window.location.replace(appBase() + target);
    },
  };

  global.VTAuth = auth;
})(window);
