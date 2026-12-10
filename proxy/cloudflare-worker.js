/**
 * VT GIS — proxy opcional para uso ONLINE (GitHub Pages).
 *
 * O servidor local (scripts/servidor.py, aberto pelo iniciar.bat) já tem proxy.
 * Para usar a análise ambiental completa no site publicado, crie um Worker
 * gratuito na Cloudflare com este código e informe a URL dele no módulo
 * Ambiental → "Configurações de fontes" (ex.: https://vt-proxy.SEU-USUARIO.workers.dev).
 *
 * Só aceita GET para os hosts oficiais abaixo.
 */
const ALLOWED_HOSTS = new Set([
  "geoseuc.ima.sc.gov.br",
  "pamgia.ibama.gov.br",
  "siscom.ibama.gov.br",
  "geoserver.funai.gov.br",
  "geoserver.car.gov.br",
  "geoservicos.ibge.gov.br",
  "mapasinterativos.ibge.gov.br",
  "portal1.snirh.gov.br",
  "www.snirh.gov.br",
  "cnuc-mapserv.mma.gov.br",
  "geoaisweb.decea.mil.br",
  "geoportal.sgb.gov.br",
]);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "GET") return new Response("Método não permitido", { status: 405, headers: CORS });

    const target = new URL(request.url).searchParams.get("url");
    let parsed;
    try {
      parsed = new URL(target);
    } catch (e) {
      return new Response("Parâmetro url inválido", { status: 400, headers: CORS });
    }
    if (!ALLOWED_HOSTS.has(parsed.hostname)) {
      return new Response("Host não permitido", { status: 403, headers: CORS });
    }

    const upstream = await fetch(parsed.toString(), {
      headers: { "User-Agent": "VT-GIS/1.0 (+proxy)" },
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
    const headers = new Headers(CORS);
    headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/octet-stream");
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};
