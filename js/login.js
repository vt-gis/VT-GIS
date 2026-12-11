(function () {
  "use strict";

  var C = window.VTCloud;
  var errorEl = document.getElementById("login-error");
  var infoEl = document.getElementById("login-info");
  var subtitle = document.getElementById("login-subtitle");
  var forms = {
    login: document.getElementById("form-login"),
    signup: document.getElementById("form-signup"),
    forgot: document.getElementById("form-forgot"),
    reset: document.getElementById("form-reset"),
  };
  var SUBTITLES = {
    login: "Entre com seu e-mail e senha.",
    signup: "Crie sua conta de acesso.",
    forgot: "Enviaremos um link para você criar uma nova senha.",
    reset: "Defina sua nova senha.",
  };
  var TERMS_VERSION = "2026-12";

  function msg(el, text) {
    el.textContent = text || "";
    el.hidden = !text;
  }
  function error(text) {
    msg(infoEl, "");
    msg(errorEl, text);
  }
  function info(text) {
    msg(errorEl, "");
    msg(infoEl, text);
  }

  function mode(m) {
    Object.keys(forms).forEach(function (k) {
      forms[k].hidden = k !== m;
    });
    subtitle.textContent = SUBTITLES[m];
    msg(errorEl, "");
    msg(infoEl, "");
    var first = forms[m].querySelector("input");
    if (first) first.focus();
  }

  function translate(err) {
    var m = (err && (err.message || err.error_description)) || String(err || "");
    if (/invalid login credentials/i.test(m)) return "E-mail ou senha incorretos.";
    if (/email not confirmed/i.test(m)) return "Confirme seu e-mail antes de entrar (veja a caixa de entrada e o spam).";
    if (/already registered|already been registered/i.test(m)) return "Este e-mail já tem conta. Use \"Entrar\" ou \"Esqueci minha senha\".";
    if (/password should be|weak|at least/i.test(m)) return "Senha fraca: use pelo menos 10 caracteres, com letras e números.";
    if (/rate limit|too many/i.test(m)) return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
    if (/network|fetch/i.test(m)) return "Sem conexão com o servidor. Verifique a internet.";
    return "Não foi possível concluir: " + m;
  }

  function strong(p) {
    return p.length >= 10 && /[A-Za-z]/.test(p) && /\d/.test(p);
  }

  function goApp() {
    var params = new URLSearchParams(window.location.search);
    var target = params.get("return") || "dashboard.html";
    if (target.indexOf("login.html") !== -1 || /^https?:|^\/\//i.test(target)) target = "dashboard.html";
    var baseEl = document.querySelector("base");
    window.location.href = (baseEl ? baseEl.href : "./") + target;
  }

  function busy(form, on) {
    var b = form.querySelector("button[type=submit]");
    if (b) b.disabled = on;
  }

  if (!C) {
    error("Não foi possível carregar o serviço de login. Verifique a internet e recarregue a página.");
    return;
  }

  document.querySelectorAll("[data-mode]").forEach(function (b) {
    b.addEventListener("click", function () {
      mode(b.getAttribute("data-mode"));
    });
  });

  forms.login.addEventListener("submit", function (e) {
    e.preventDefault();
    busy(forms.login, true);
    var email = document.getElementById("login-email").value.trim();
    var pass = document.getElementById("login-pass").value;
    C.signIn(email, pass)
      .then(function (res) {
        if (res.error) throw res.error;
        var pending = sessionStorage.getItem("vt_pending_consent");
        if (pending) {
          sessionStorage.removeItem("vt_pending_consent");
          return C.recordConsent("politica_privacidade", pending);
        }
      })
      .then(goApp)
      .catch(function (err) {
        error(translate(err));
        document.getElementById("login-pass").value = "";
        busy(forms.login, false);
      });
  });

  forms.signup.addEventListener("submit", function (e) {
    e.preventDefault();
    var nome = document.getElementById("signup-name").value.trim();
    var email = document.getElementById("signup-email").value.trim();
    var p1 = document.getElementById("signup-pass").value;
    var p2 = document.getElementById("signup-pass2").value;
    if (!document.getElementById("signup-terms").checked) return error("É preciso aceitar a Política de Privacidade.");
    if (p1 !== p2) return error("As senhas não conferem.");
    if (!strong(p1)) return error("Use pelo menos 10 caracteres, com letras e números.");
    busy(forms.signup, true);
    C.signUp(email, p1, nome)
      .then(function (res) {
        if (res.error) throw res.error;
        if (res.data && res.data.session) {
          return C.recordConsent("politica_privacidade", TERMS_VERSION).then(goApp);
        }
        sessionStorage.setItem("vt_pending_consent", TERMS_VERSION);
        mode("login");
        document.getElementById("login-email").value = email;
        info("Conta criada! Enviamos um e-mail para " + email + ". Clique no link de confirmação e depois entre aqui.");
      })
      .catch(function (err) {
        error(translate(err));
      })
      .finally(function () {
        busy(forms.signup, false);
      });
  });

  forms.forgot.addEventListener("submit", function (e) {
    e.preventDefault();
    var email = document.getElementById("forgot-email").value.trim();
    busy(forms.forgot, true);
    C.resetPassword(email)
      .then(function (res) {
        if (res.error) throw res.error;
        mode("login");
        info("Se houver conta com " + email + ", você receberá um e-mail com o link para criar uma nova senha.");
      })
      .catch(function (err) {
        error(translate(err));
      })
      .finally(function () {
        busy(forms.forgot, false);
      });
  });

  forms.reset.addEventListener("submit", function (e) {
    e.preventDefault();
    var p1 = document.getElementById("reset-pass").value;
    var p2 = document.getElementById("reset-pass2").value;
    if (p1 !== p2) return error("As senhas não conferem.");
    if (!strong(p1)) return error("Use pelo menos 10 caracteres, com letras e números.");
    busy(forms.reset, true);
    C.updatePassword(p1)
      .then(function (res) {
        if (res.error) throw res.error;
        info("Senha alterada. Entrando…");
        setTimeout(goApp, 800);
      })
      .catch(function (err) {
        error(translate(err));
        busy(forms.reset, false);
      });
  });

  var params = new URLSearchParams(window.location.search);
  if (params.get("redefinir") || window.location.hash.indexOf("type=recovery") >= 0) {
    mode("reset");
  } else if (params.get("confirmado")) {
    mode("login");
    info("E-mail confirmado! Agora é só entrar.");
  }
  C.onAuthChange(function (event) {
    if (event === "PASSWORD_RECOVERY") mode("reset");
  });
})();
