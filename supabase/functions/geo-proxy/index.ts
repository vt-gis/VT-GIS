// VT GIS — proxy para geoserviços oficiais que não liberam CORS (IMA/SC, DECEA...).
// Só aceita GET para os servidores da lista abaixo e só para usuários logados
// (o token de login é conferido no serviço de autenticação do próprio projeto).

const ALLOWED_HOSTS = new Set([
  "geoseuc.ima.sc.gov.br", // IMA/SC — GeoSEUC
  "pamgia.ibama.gov.br", // IBAMA — PAMGIA
  "siscom.ibama.gov.br", // IBAMA — SISCOM
  "geoserver.funai.gov.br", // FUNAI
  "geoserver.car.gov.br", // SFB — SICAR
  "geoservicos.ibge.gov.br", // IBGE
  "mapasinterativos.ibge.gov.br", // IBGE
  "portal1.snirh.gov.br", // ANA
  "www.snirh.gov.br", // ANA
  "cnuc-mapserv.mma.gov.br", // MMA — CNUC
  "geoaisweb.decea.mil.br", // DECEA/ICA
  "geoportal.sgb.gov.br", // SGB/CPRM
]);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};

function reply(status: number, message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const validTokens = new Map<string, number>();

async function isLoggedIn(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");
  const apikey = req.headers.get("apikey") ?? "";
  if (!token || !apikey || !SUPABASE_URL) return false;
  const until = validTokens.get(token);
  if (until && until > Date.now()) return true;
  const res = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { Authorization: "Bearer " + token, apikey },
  });
  if (!res.ok) return false;
  const user = await res.json();
  if (!user || !user.id) return false;
  validTokens.set(token, Date.now() + 5 * 60 * 1000);
  if (validTokens.size > 500) validTokens.clear();
  return true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "GET") return reply(405, "Somente GET");
  if (!(await isLoggedIn(req))) return reply(401, "Entre no VT GIS para usar as consultas oficiais.");

  const target = new URL(req.url).searchParams.get("url");
  if (!target) return reply(400, "Parâmetro url ausente");

  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return reply(400, "URL inválida");
  }
  if (!/^https?:$/.test(url.protocol) || !ALLOWED_HOSTS.has(url.hostname)) {
    return reply(403, "Servidor não permitido: " + url.hostname);
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 55000);
  try {
    const opts = { headers: { "User-Agent": "VT-GIS/1.0 (proxy)", Accept: "*/*" }, signal: ctl.signal };
    let upstream: Response;
    try {
      upstream = await fetch(url.toString(), opts);
    } catch (err) {
      // Alguns servidores públicos têm certificado inválido: tenta a versão http.
      if (url.protocol !== "https:") throw err;
      const plain = new URL(url.toString());
      plain.protocol = "http:";
      upstream = await fetch(plain.toString(), opts);
    }
    const headers = new Headers(CORS);
    headers.set("Content-Type", upstream.headers.get("content-type") || "application/octet-stream");
    headers.set("Cache-Control", "public, max-age=600");
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (err) {
    return reply(502, "Falha ao consultar " + url.hostname + ": " + String(err));
  } finally {
    clearTimeout(timer);
  }
});
