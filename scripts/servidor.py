#!/usr/bin/env python3
"""
VT GIS — servidor local com proxy para geoserviços oficiais.

Serve os arquivos do projeto (como `python -m http.server`) e expõe
`/proxy?url=<URL>` para buscar dados de órgãos oficiais que não liberam
CORS para o navegador (ex.: GeoServer do IMA/SC). Só hosts da lista
ALLOWED_HOSTS são aceitos, e só requisições GET.

Uso:  python scripts/servidor.py [porta]      (padrão: 8080)
"""

import http.server
import socketserver
import sys
import os
import ssl
import urllib.request
import urllib.error
from urllib.parse import urlparse, parse_qs

ALLOWED_HOSTS = {
    "geoseuc.ima.sc.gov.br",          # IMA/SC — GeoSEUC (UCs estaduais, hidrografia, APP, embargos)
    "pamgia.ibama.gov.br",            # IBAMA — PAMGIA (embargos, UCs, TIs, quilombolas...)
    "siscom.ibama.gov.br",            # IBAMA — SISCOM
    "geoserver.funai.gov.br",         # FUNAI — terras indígenas
    "geoserver.car.gov.br",           # SFB — SICAR
    "geoservicos.ibge.gov.br",        # IBGE — geoserviços
    "mapasinterativos.ibge.gov.br",   # IBGE — ArcGIS
    "portal1.snirh.gov.br",           # ANA — SNIRH
    "www.snirh.gov.br",               # ANA — SNIRH
    "cnuc-mapserv.mma.gov.br",        # MMA — CNUC
    "geoaisweb.decea.mil.br",       # DECEA/ICA — GeoAISWEB
    "geoportal.sgb.gov.br",         # SGB/CPRM
}

TIMEOUT = 60
MAX_BYTES = 80 * 1024 * 1024
USER_AGENT = "VT-GIS/1.0 (+proxy local)"



def _open_legacy(req):
    """Servidores do governo com TLS antigo (ex.: SICAR): tenta sem verificação e,
    se o handshake ainda falhar, com cifras e renegociação legadas."""
    try:
        return urllib.request.urlopen(req, timeout=TIMEOUT, context=ssl._create_unverified_context())
    except urllib.error.URLError as err:
        if not isinstance(getattr(err, "reason", None), ssl.SSLError):
            raise
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    try:
        ctx.set_ciphers("DEFAULT:@SECLEVEL=0")
    except ssl.SSLError:
        pass
    ctx.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
    try:
        ctx.minimum_version = ssl.TLSVersion.TLSv1
    except (ValueError, AttributeError):
        pass
    return urllib.request.urlopen(req, timeout=TIMEOUT, context=ctx)

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.startswith("/proxy"):
            return self._proxy()
        return super().do_GET()

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")

    def _fail(self, code, message):
        body = message.encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _proxy(self):
        query = parse_qs(urlparse(self.path).query)
        target = (query.get("url") or [""])[0]
        parsed = urlparse(target)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return self._fail(400, "Parâmetro url inválido.")
        if parsed.hostname.lower() not in ALLOWED_HOSTS:
            return self._fail(403, "Host não permitido no proxy: " + parsed.hostname)

        req = urllib.request.Request(target, headers={"User-Agent": USER_AGENT})
        ctx = ssl.create_default_context()
        try:
            try:
                resp = urllib.request.urlopen(req, timeout=TIMEOUT, context=ctx)
            except urllib.error.URLError as err:
                # Alguns servidores públicos têm cadeia de certificados incompleta.
                if isinstance(getattr(err, "reason", None), ssl.SSLError):
                    resp = _open_legacy(req)
                else:
                    raise
            with resp:
                data = resp.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    return self._fail(413, "Resposta muito grande.")
                self.send_response(resp.status)
                self._cors()
                self.send_header(
                    "Content-Type", resp.headers.get("Content-Type", "application/octet-stream")
                )
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as err:
            self._fail(err.code, "Servidor de origem respondeu %s." % err.code)
        except Exception as err:  # noqa: BLE001
            self._fail(502, "Falha ao consultar o servidor de origem: %s" % err)

    def log_message(self, fmt, *args):
        if "/proxy" in (self.path or ""):
            sys.stderr.write("[proxy] %s\n" % (fmt % args))


class ThreadedServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(root)
    with ThreadedServer(("127.0.0.1", port), Handler) as httpd:
        print("VT GIS em http://localhost:%d/login.html (proxy em /proxy)" % port)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
