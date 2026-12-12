/*
 * VT GIS — Módulo Ambiental: catálogo de camadas oficiais e acesso aos dados.
 *
 * Exibição: WMS (GeoServer) ou "export" de MapServer ArcGIS — imagens, não
 * precisam de CORS. Análise: consultas vetoriais (WFS / ArcGIS query) —
 * diretas quando o órgão libera CORS, ou via proxy (servidor local
 * scripts/servidor.py, ou Worker configurado pelo usuário).
 */
(function (global) {
  "use strict";

  var IMA_WMS = "https://geoseuc.ima.sc.gov.br/geoserver/fatma/wms";
  var IMA_WFS = "https://geoseuc.ima.sc.gov.br/geoserver/fatma/ows";
  var PAMGIA = "https://pamgia.ibama.gov.br/server/rest/services/";
  var FUNAI_WMS = "https://geoserver.funai.gov.br/geoserver/Funai/wms";
  var FUNAI_WFS = "https://geoserver.funai.gov.br/geoserver/ows";
  var SICAR_WMS = "https://geoserver.car.gov.br/geoserver/sicar/wms";
  var SICAR_WFS = "https://geoserver.car.gov.br/geoserver/sicar/ows";

  var SGB = "https://geoportal.sgb.gov.br/server/rest/services/";
  var DECEA_WMS = "https://geoaisweb.decea.mil.br/geoserver/ICA/wms";
  var DECEA_WFS = "https://geoaisweb.decea.mil.br/geoserver/ICA/ows";

  var PROXY_KEY = "vt_env_proxy_url";

  /* Grupos exibidos no painel (ordem). */
  var GROUPS = [
    { id: "app", label: "APP e recursos hídricos" },
    { id: "uc", label: "Unidades de Conservação" },
    { id: "fiscal", label: "Embargos e fiscalização" },
    { id: "territorio", label: "Territórios e patrimônio" },
    { id: "vegetacao", label: "Vegetação e biodiversidade" },
    { id: "fundiario", label: "Fundiário, CAR e mineração" },
    { id: "risco", label: "Geologia e riscos (SGB/CPRM)" },
    { id: "aero", label: "Aeronáutico e drones (DECEA/ANAC)" },
  ];

  function imaLayer(cfg) {
    return Object.assign(
      {
        source: "IMA/SC (GeoSEUC)",
        display: { type: "wms", url: IMA_WMS, layers: cfg.typeNames.join(",") },
        query: { kind: "wfs", url: IMA_WFS, typeNames: cfg.typeNames, cors: false },
      },
      cfg
    );
  }

  function sgbLayer(cfg) {
    var service = SGB + cfg.service + "/MapServer";
    return Object.assign(
      {
        source: "SGB/CPRM",
        display: { type: "arcgis", url: service, layerId: cfg.layerId },
        query: { kind: "arcgis", url: service, layerId: cfg.layerId, cors: true },
      },
      cfg
    );
  }

  function deceaLayer(cfg) {
    return Object.assign(
      {
        source: "DECEA/ICA (GeoAISWEB)",
        display: { type: "wms", url: DECEA_WMS, layers: cfg.typeNames.join(",") },
        query: { kind: "wfs", url: DECEA_WFS, typeNames: cfg.typeNames, cors: false },
      },
      cfg
    );
  }

  function pamgiaLayer(cfg) {
    var service = PAMGIA + encodeURI(cfg.service) + "/MapServer";
    return Object.assign(
      {
        display: { type: "arcgis", url: service, layerId: cfg.layerId },
        query: { kind: "arcgis", url: service, layerId: cfg.layerId, cors: true },
      },
      cfg
    );
  }

  /*
   * analysis: entra no relatório de restrições.
   * proximityKm: além de sobreposição, informa feições a até X km.
   * severity: "alta" | "media" | "info" — peso visual no relatório.
   */
  var LAYERS = [
    /* ---------- APP e recursos hídricos ---------- */
    {
      id: "app_calc",
      group: "app",
      label: "APP calculada (Lei 12.651/2012)",
      source: "Calculada pelo VT GIS",
      computed: true,
      geom: "polygon",
      color: "#0f766e",
      info: "Faixas marginais de cursos d'água, entorno de nascentes e de lagos, calculadas dentro do imóvel a partir da hidrografia oficial.",
    },
    imaLayer({
      id: "ima_hidro",
      group: "app",
      label: "Hidrografia detalhada SC",
      typeNames: ["fatma:ft_hid_trecho_drenagem_l", "fatma:Hidrografia_Unifilar"],
      geom: "line",
      color: "#2563eb",
      analysis: true,
      proximityKm: 0.1,
      severity: "media",
      nameFields: ["Nome", "nome", "NOME", "htd_nm", "nm_curso", "noriocomp"],
      info: "Trechos de drenagem da base cartográfica estadual (mesma base das APPs do IMA) + rios nomeados da EPAGRI. Usada no cálculo de APP.",
    }),
    imaLayer({
      id: "ima_nascentes",
      group: "app",
      label: "Nascentes",
      typeNames: ["fatma:Nascentes_ANA"],
      geom: "point",
      color: "#0ea5e9",
      analysis: true,
      proximityKm: 0.05,
      severity: "media",
      info: "Nascentes (ANA, publicadas pelo IMA). Raio de 50 m de APP.",
    }),
    imaLayer({
      id: "ima_massa",
      group: "app",
      label: "Massas d'água (lagos e represas)",
      typeNames: ["fatma:HID_Massa_Dagua"],
      source: "IMA/SC (mapa) · IBAMA/DNIT (análise)",
      query: {
        kind: "arcgis",
        url: PAMGIA + "01_Publicacoes_Bases/hid_massa_dagua_a/MapServer",
        cors: true,
      },
      geom: "polygon",
      color: "#1d4ed8",
      analysis: true,
      proximityKm: 0.1,
      severity: "media",
      nameFields: ["nome", "NOME"],
    }),
    imaLayer({
      id: "ima_app",
      group: "app",
      label: "APP de hidrografia e nascentes (IMA)",
      typeNames: ["fatma:ft_hidrografia_app", "fatma:ft_nascente_app"],
      query: null,
      geom: "polygon",
      color: "#16a34a",
      info: "Faixas de APP mapeadas pelo IMA — somente visualização (os polígonos estaduais são grandes demais para consulta). Para quantificar, use a APP calculada.",
    }),
    imaLayer({
      id: "ima_umida",
      group: "app",
      label: "Áreas úmidas",
      typeNames: ["fatma:HID_Area_Umida"],
      query: null,
      geom: "polygon",
      color: "#0891b2",
      info: "Somente visualização — o IMA não publica esta camada para consulta vetorial.",
    }),
    pamgiaLayer({
      id: "mangues",
      group: "app",
      label: "Manguezais",
      source: "IBAMA (PAMGIA)",
      service: "01_Publicacoes/mangues_a",
      geom: "polygon",
      color: "#65a30d",
      analysis: true,
      proximityKm: 0.3,
      severity: "alta",
      nameFields: ["nome"],
      info: "Manguezal é APP em toda a extensão (art. 4º, VII).",
    }),
    imaLayer({
      id: "ima_preamar",
      group: "app",
      label: "Linha de preamar / terreno de marinha",
      typeNames: ["fatma:Linha_de_Preamar", "fatma:Linha_terreno_marinha"],
      geom: "line",
      color: "#7c3aed",
      analysis: true,
      proximityKm: 0.033,
      severity: "media",
      info: "Terrenos de marinha: faixa de 33 m a partir da preamar média de 1831 (SPU).",
    }),
    pamgiaLayer({
      id: "rios_dnit",
      group: "app",
      label: "Rios principais (base nacional)",
      source: "IBAMA (PAMGIA) / DNIT",
      service: "01_Publicacoes_Bases/hid_trecho_drenagem_l",
      geom: "line",
      color: "#3b82f6",
      nameFields: ["nome"],
      info: "Escala regional — usada no cálculo de APP só quando a hidrografia do IMA não está disponível.",
    }),

    /* ---------- Unidades de Conservação ---------- */
    pamgiaLayer({
      id: "uc_cnuc",
      group: "uc",
      label: "UCs — Cadastro Nacional (CNUC/MMA)",
      source: "MMA via IBAMA (PAMGIA)",
      service: "BasesSincronizadas/lim_unidades_conservação_mma_a",
      geom: "polygon",
      color: "#15803d",
      analysis: true,
      proximityKm: 3,
      severity: "alta",
      nameFields: ["nome_uc"],
      detailFields: ["categoria", "esfera", "grupo", "org_gestor"],
      info: "Todas as esferas. Raio de 3 km: Res. CONAMA 428/2010 (UC sem zona de amortecimento definida).",
    }),
    imaLayer({
      id: "uc_ima_pi",
      group: "uc",
      label: "UCs de Proteção Integral (IMA)",
      typeNames: ["fatma:Protecao_Integral_CNUC", "fatma:Protecao_Integral_Mun_CNUC"],
      geom: "polygon",
      color: "#166534",
      analysis: true,
      proximityKm: 3,
      severity: "alta",
      nameFields: ["nome_uc", "nome", "NOME"],
    }),
    imaLayer({
      id: "uc_ima_us",
      group: "uc",
      label: "UCs de Uso Sustentável (IMA)",
      typeNames: ["fatma:Uso_Sustentavel_CNUC", "fatma:Uso_Sustentavel_Mun_CNUC"],
      geom: "polygon",
      color: "#4d7c0f",
      analysis: true,
      proximityKm: 3,
      severity: "alta",
      nameFields: ["nome_uc", "nome", "NOME"],
    }),
    imaLayer({
      id: "uc_za",
      group: "uc",
      label: "Zonas de amortecimento",
      typeNames: ["fatma:Zona_Amortecimento"],
      geom: "polygon",
      color: "#ca8a04",
      analysis: true,
      severity: "alta",
      nameFields: ["nome", "NOME", "nome_uc"],
    }),
    imaLayer({
      id: "uc_rppn",
      group: "uc",
      label: "RPPN",
      typeNames: ["fatma:RPPN", "fatma:RPPNE"],
      geom: "polygon",
      color: "#059669",
      analysis: true,
      proximityKm: 1,
      severity: "media",
      nameFields: ["nome", "NOME"],
    }),
    imaLayer({
      id: "uc_corredor",
      group: "uc",
      label: "Corredores ecológicos estaduais",
      typeNames: ["fatma:Corredor_Ecologico_Estadual"],
      geom: "polygon",
      color: "#84cc16",
      analysis: true,
      severity: "media",
      nameFields: ["nome", "NOME"],
    }),

    /* ---------- Embargos e fiscalização ---------- */
    pamgiaLayer({
      id: "emb_ibama",
      group: "fiscal",
      label: "Áreas embargadas — IBAMA",
      source: "IBAMA (PAMGIA)",
      service: "01_Publicacoes_Bases/adm_embargos_ibama_a",
      geom: "polygon",
      color: "#dc2626",
      analysis: true,
      proximityKm: 0.5,
      severity: "alta",
      nameFields: ["num_tad"],
      detailFields: ["des_tad", "municipio", "nome_imovel"],
      namePrefix: "TAD ",
    }),
    pamgiaLayer({
      id: "emb_icmbio",
      group: "fiscal",
      label: "Áreas embargadas — ICMBio",
      source: "ICMBio via IBAMA (PAMGIA)",
      service: "BasesSincronizadas/lim_embargos_icmbio_a",
      geom: "polygon",
      color: "#b91c1c",
      analysis: true,
      proximityKm: 0.5,
      severity: "alta",
      nameFields: ["num_emb"],
      detailFields: ["nome_uc", "desc_infra", "municipio"],
      namePrefix: "Embargo ",
    }),
    imaLayer({
      id: "emb_ima",
      group: "fiscal",
      label: "Áreas embargadas — IMA/SC",
      typeNames: ["fatma:Area_Embargo"],
      geom: "polygon",
      color: "#ef4444",
      analysis: true,
      proximityKm: 0.5,
      severity: "alta",
    }),

    /* ---------- Territórios e patrimônio ---------- */
    {
      id: "funai_ti",
      group: "territorio",
      label: "Terras indígenas",
      source: "FUNAI",
      display: { type: "wms", url: FUNAI_WMS, layers: "Funai:tis_poligonais" },
      query: { kind: "wfs", url: FUNAI_WFS, typeNames: ["Funai:tis_poligonais"], cors: true },
      geom: "polygon",
      color: "#9a3412",
      analysis: true,
      proximityKm: 8,
      severity: "alta",
      nameFields: ["terrai_nom"],
      detailFields: ["etnia_nome", "fase_ti", "municipio_nome"],
      info: "Raio de 8 km: Portaria Interministerial 60/2015 (fora da Amazônia Legal).",
    },
    pamgiaLayer({
      id: "quilombos",
      group: "territorio",
      label: "Territórios quilombolas",
      source: "INCRA via IBAMA (PAMGIA)",
      service: "BasesSincronizadas/lim_quilombos_incra_a",
      geom: "polygon",
      color: "#a16207",
      analysis: true,
      proximityKm: 8,
      severity: "alta",
      nameFields: ["nm_comunid"],
      detailFields: ["fase", "nm_municip"],
    }),
    pamgiaLayer({
      id: "assentamentos",
      group: "territorio",
      label: "Assentamentos da reforma agrária",
      source: "INCRA via IBAMA (PAMGIA)",
      service: "BasesSincronizadas/lim_assentamentos_incra_a",
      geom: "polygon",
      color: "#c2410c",
      analysis: true,
      severity: "media",
      nameFields: ["nome_proje"],
      detailFields: ["municipio", "fase"],
    }),
    pamgiaLayer({
      id: "iphan_sitios",
      group: "territorio",
      label: "Sítios arqueológicos",
      source: "IPHAN via IBAMA (PAMGIA)",
      service: "BasesSincronizadas/lim_sitios_arqueologicos_iphan_a",
      geom: "polygon",
      color: "#78350f",
      analysis: true,
      proximityKm: 0.5,
      severity: "alta",
      nameFields: ["identificacao_bem"],
      detailFields: ["ds_classificacao"],
    }),
    pamgiaLayer({
      id: "cavernas",
      group: "territorio",
      label: "Cavidades naturais (CANIE)",
      source: "ICMBio via IBAMA (PAMGIA)",
      service: "BasesSincronizadas/loc_cavernas_icmbio_p",
      geom: "point",
      color: "#57534e",
      analysis: true,
      proximityKm: 0.25,
      severity: "alta",
      nameFields: ["caverna"],
      detailFields: ["municipio"],
      info: "Raio de 250 m: Res. CONAMA 347/2004.",
    }),

    /* ---------- Vegetação e biodiversidade ---------- */
    pamgiaLayer({
      id: "biomas",
      group: "vegetacao",
      label: "Biomas (IBGE 1:250.000)",
      source: "IBGE via IBAMA (PAMGIA)",
      service: "01_Publicacoes_Bases/biomas_ibge_250k_2019",
      geom: "polygon",
      color: "#a3a3a3",
      analysis: true,
      severity: "info",
      nameFields: ["bioma", "nome", "Bioma", "nom_bioma"],
      info: "Mata Atlântica: regime da Lei 11.428/2006.",
    }),
    imaLayer({
      id: "sos_remanescentes",
      group: "vegetacao",
      label: "Remanescentes florestais (SOS Mata Atlântica)",
      typeNames: ["fatma:Atlas_dos_Remanescentes_Florestais_da_Mata_Atlântica_-_SOS_2016-17"],
      geom: "polygon",
      color: "#166534",
      analysis: true,
      severity: "media",
    }),
    imaLayer({
      id: "areas_prioritarias",
      group: "vegetacao",
      label: "Áreas prioritárias para conservação (MMA 2019)",
      typeNames: ["fatma:Areas_Prioritarias_MMA_SC_2019"],
      geom: "polygon",
      color: "#d97706",
      analysis: true,
      severity: "info",
    }),
    pamgiaLayer({
      id: "floresta_publica",
      group: "vegetacao",
      label: "Florestas públicas (SFB)",
      source: "SFB via IBAMA (PAMGIA)",
      service: "01_Publicacoes_Bases/lim_floresta_publica_a",
      geom: "polygon",
      color: "#14532d",
      analysis: true,
      severity: "media",
      nameFields: ["nome"],
      detailFields: ["categoria", "orgao"],
    }),

    /* ---------- Fundiário, CAR e mineração ---------- */
    {
      id: "sicar",
      group: "fundiario",
      label: "Imóveis no CAR (SICAR)",
      source: "SFB (SICAR)",
      display: { type: "wms", url: SICAR_WMS, layers: "sicar:sicar_imoveis_sc" },
      query: { kind: "wfs", url: SICAR_WFS, typeNames: ["sicar:sicar_imoveis_sc"], cors: true },
      geom: "polygon",
      color: "#ea580c",
      analysis: true,
      severity: "info",
      nameFields: ["cod_imovel"],
      detailFields: ["status_imovel", "condicao", "area", "ind_status", "des_condic", "num_area"],
    },
    pamgiaLayer({
      id: "sigef_privado",
      group: "fundiario",
      label: "Imóveis certificados SIGEF (privados)",
      source: "INCRA via IBAMA (PAMGIA)",
      service: "01_Publicacoes_Bases/lim_imovel_sigef_privado_a",
      geom: "polygon",
      color: "#7c2d12",
      analysis: true,
      severity: "info",
      nameFields: ["nome_area", "parcela_co", "codigo_imo"],
    }),
    pamgiaLayer({
      id: "anm",
      group: "fundiario",
      label: "Processos minerários (ANM)",
      source: "ANM via IBAMA (PAMGIA)",
      service: "BasesSincronizadas/lim_processo_minerarios_anm_a",
      geom: "polygon",
      color: "#6b21a8",
      analysis: true,
      severity: "media",
      nameFields: ["processo"],
      detailFields: ["fase", "subs", "substancia", "uso"],
    }),
    imaLayer({
      id: "cemaden_risco",
      group: "fundiario",
      label: "Áreas de risco (CEMADEN 2018)",
      typeNames: ["fatma:Áreas_de_Risco_CEMADEN-2018"],
      geom: "polygon",
      color: "#be123c",
      analysis: true,
      severity: "media",
    }),

    /* ---------- Geologia e riscos (SGB/CPRM) ---------- */
    sgbLayer({
      id: "sgb_inundacao",
      group: "risco",
      label: "Suscetibilidade a inundação",
      service: "gestaoterritorial/inundacao",
      layerId: 0,
      geom: "polygon",
      color: "#2563eb",
      analysis: true,
      severity: "media",
      nameFields: ["classe"],
      namePrefix: "Classe ",
      detailFields: ["municipio", "projeto"],
      info: "Cartas municipais de suscetibilidade (classes alta, média e baixa).",
    }),
    sgbLayer({
      id: "sgb_enxurrada",
      group: "risco",
      label: "Suscetibilidade a enxurrada",
      service: "gestaoterritorial/enxurrada",
      layerId: 0,
      geom: "polygon",
      color: "#0891b2",
      analysis: true,
      severity: "media",
      nameFields: ["classe"],
      namePrefix: "Classe ",
      detailFields: ["municipio"],
    }),
    sgbLayer({
      id: "sgb_corrida",
      group: "risco",
      label: "Suscetibilidade a corrida de massa",
      service: "gestaoterritorial/corrida_de_massa",
      layerId: 0,
      geom: "polygon",
      color: "#9a3412",
      analysis: true,
      severity: "media",
      nameFields: ["classe"],
      namePrefix: "Classe ",
      detailFields: ["municipio"],
    }),
    sgbLayer({
      id: "sgb_risco",
      group: "risco",
      label: "Setorização de risco geológico",
      service: "gestaoterritorial/risco",
      layerId: 0,
      geom: "polygon",
      color: "#dc2626",
      analysis: true,
      proximityKm: 0.2,
      severity: "alta",
      nameFields: ["num_setor"],
      namePrefix: "Setor ",
      detailFields: ["tipolo_g1", "local", "municipio"],
      info: "Setores de risco alto e muito alto a movimentos de massa e inundações.",
    }),
    sgbLayer({
      id: "sgb_geologia",
      group: "risco",
      label: "Geologia — Santa Catarina (1:500.000)",
      service: "geologia/litoestratigrafia_estados",
      layerId: 16,
      geom: "polygon",
      color: "#a16207",
      analysis: true,
      severity: "info",
      nameFields: ["NOME", "SIGLA"],
      detailFields: ["SIGLA", "LEGENDA"],
    }),
    sgbLayer({
      id: "sgb_siagas",
      group: "risco",
      label: "Poços tubulares (SIAGAS)",
      service: "hidrologia/SIAGAS_MODDAD",
      layerId: 0,
      geom: "point",
      color: "#0e7490",
      analysis: true,
      proximityKm: 0.5,
      severity: "info",
      nameFields: ["idt_ponto"],
      namePrefix: "Poço ",
      detailFields: ["str_municipio"],
    }),

    /* ---------- Aeronáutico e drones (DECEA/ANAC) ---------- */
    deceaLayer({
      id: "aero_aerodromos",
      group: "aero",
      label: "Aeródromos (cadastro ANAC)",
      typeNames: ["ICA:airport"],
      geom: "point",
      color: "#1e3a8a",
      analysis: true,
      proximityKm: 20,
      severity: "media",
      nameFields: ["nome"],
      detailFields: ["localidade_id", "ciad", "tipo"],
      info: "Distância até aeródromos (código ANAC/CIAD). Verifique PBZPA/PZR (Portaria 957/GC3) e as regras de drones (ICA 100-40).",
    }),
    deceaLayer({
      id: "aero_helipontos",
      group: "aero",
      label: "Helipontos",
      typeNames: ["ICA:heliport"],
      geom: "point",
      color: "#4338ca",
      analysis: true,
      proximityKm: 5,
      severity: "media",
      nameFields: ["nome"],
      detailFields: ["localidade_id", "ciad"],
    }),
    deceaLayer({
      id: "aero_eac",
      group: "aero",
      label: "Áreas proibidas, restritas e perigosas",
      typeNames: ["ICA:eac_p", "ICA:eac_r", "ICA:eac_d"],
      geom: "polygon",
      color: "#be123c",
      analysis: true,
      proximityKm: 1,
      severity: "alta",
      nameFields: ["nome"],
      detailFields: ["id", "upperlimit"],
      info: "Espaço aéreo condicionado (AIP ENR 5). Voos de drone sujeitos a coordenação.",
    }),
    deceaLayer({
      id: "aero_ctr",
      group: "aero",
      label: "Zonas de controle (CTR)",
      typeNames: ["ICA:CTR"],
      geom: "polygon",
      color: "#7c3aed",
      analysis: true,
      severity: "media",
      nameFields: ["nam"],
      namePrefix: "CTR ",
      detailFields: ["ident"],
    }),
    deceaLayer({
      id: "aero_atz",
      group: "aero",
      label: "Zonas de tráfego de aeródromo (ATZ)",
      typeNames: ["ICA:ATZ"],
      geom: "polygon",
      color: "#9333ea",
      analysis: true,
      severity: "media",
      nameFields: ["nam"],
      namePrefix: "ATZ ",
      detailFields: ["ident"],
    }),
    deceaLayer({
      id: "aero_tma",
      group: "aero",
      label: "Áreas de controle terminal (TMA)",
      typeNames: ["ICA:TMA"],
      geom: "polygon",
      color: "#a78bfa",
      analysis: true,
      severity: "info",
      nameFields: ["nam"],
      namePrefix: "TMA ",
      detailFields: ["ident"],
    }),
    deceaLayer({
      id: "aero_opea",
      group: "aero",
      label: "Objetos projetados no espaço aéreo (OPEA)",
      typeNames: ["ICA:opea"],
      geom: "point",
      color: "#475569",
      analysis: true,
      proximityKm: 1,
      severity: "info",
      nameFields: ["objectid"],
      detailFields: ["aixm_code", "altura"],
    }),
  ];

  var byId = {};
  LAYERS.forEach(function (l) {
    byId[l.id] = l;
  });

  /* ---------------- Proxy ---------------- */

  function isLocalHost() {
    var h = window.location.hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  }

  function getCustomProxy() {
    try {
      return (localStorage.getItem(PROXY_KEY) || "").trim();
    } catch (e) {
      return "";
    }
  }

  function setCustomProxy(url) {
    try {
      if (url) localStorage.setItem(PROXY_KEY, url.trim());
      else localStorage.removeItem(PROXY_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  function proxyBase() {
    var custom = getCustomProxy();
    if (custom) {
      var base = custom.replace(/\/+$/, "");
      return base + (base.indexOf("?") === -1 ? "/?url=" : "&url=");
    }
    if (isLocalHost()) return window.location.origin + "/proxy?url=";
    var cloud = cloudProxyBase();
    if (cloud) return cloud;
    return null;
  }

  /** Proxy online do VT GIS (função no Supabase), disponível para quem está logado. */
  function cloudProxyBase() {
    var cfg = window.VT_CLOUD_CONFIG;
    var C = window.VTCloud;
    if (!cfg || !C || !C.hasSession || !C.hasSession()) return null;
    return cfg.url.replace(/\/+$/, "") + "/functions/v1/geo-proxy?url=";
  }

  function proxyHeaders(base) {
    var cloud = cloudProxyBase();
    if (!cloud || base !== cloud) return Promise.resolve(null);
    return window.VTCloud.client.auth.getSession().then(function (res) {
      var token = res && res.data && res.data.session ? res.data.session.access_token : "";
      return { Authorization: "Bearer " + token, apikey: window.VT_CLOUD_CONFIG.key };
    });
  }

  function proxyAvailable() {
    return !!proxyBase();
  }

  function ProxyUnavailableError() {
    this.name = "ProxyUnavailableError";
    this.message =
      "Esta fonte exige o proxy: entre com sua conta no VT GIS (ou abra pelo iniciar.bat).";
  }
  ProxyUnavailableError.prototype = Object.create(Error.prototype);

  function fetchWithTimeout(url, ms, headers) {
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, ms || 45000) : null;
    var init = {};
    if (ctl) init.signal = ctl.signal;
    if (headers) init.headers = headers;
    return fetch(url, init).finally(function () {
      if (timer) clearTimeout(timer);
    });
  }

  function parseJsonResponse(res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.text().then(function (text) {
      try {
        return JSON.parse(text);
      } catch (e) {
        var snippet = text.slice(0, 200).replace(/\s+/g, " ");
        throw new Error("Resposta inesperada do servidor: " + snippet);
      }
    });
  }

  /** Busca JSON: direto quando a fonte libera CORS, senão (ou se falhar) via proxy. */
  function fetchJson(url, cors) {
    function viaProxy() {
      var base = proxyBase();
      if (!base) return Promise.reject(new ProxyUnavailableError());
      return proxyHeaders(base).then(function (headers) {
        return fetchWithTimeout(base + encodeURIComponent(url), 60000, headers).then(parseJsonResponse);
      });
    }
    if (!cors) return viaProxy();
    return fetchWithTimeout(url)
      .then(parseJsonResponse)
      .catch(function (err) {
        if (err && err.name === "ProxyUnavailableError") throw err;
        if (proxyAvailable()) return viaProxy();
        throw err;
      });
  }

  /* ---------------- Consultas vetoriais ---------------- */

  var arcLayerIdCache = {};

  function resolveArcLayerId(query) {
    if (query.layerId !== undefined && query.layerId !== null) return Promise.resolve(query.layerId);
    if (arcLayerIdCache[query.url] !== undefined) return Promise.resolve(arcLayerIdCache[query.url]);
    return fetchJson(query.url + "?f=json", query.cors).then(function (info) {
      var id = info && info.layers && info.layers.length ? info.layers[0].id : 0;
      arcLayerIdCache[query.url] = id;
      return id;
    });
  }

  /** bbox = [west, south, east, north] em graus. Retorna GeoJSON FeatureCollection (EPSG:4326). */
  /**
   * Consulta as feições da camada no retângulo. Geometrias gigantes (ex.: linha de
   * preamar do estado inteiro, com ~200 mil vértices) são recortadas no retângulo
   * da consulta — sem isso a análise travava o navegador.
   */
  function queryBbox(layer, bbox, maxFeatures) {
    return queryBboxRaw(layer, bbox, maxFeatures).then(function (fc) {
      return clipLarge(fc, bbox);
    });
  }

  function countVertices(coords) {
    if (!Array.isArray(coords)) return 0;
    if (typeof coords[0] === "number") return 1;
    var n = 0;
    for (var i = 0; i < coords.length; i++) n += countVertices(coords[i]);
    return n;
  }

  function clipLarge(fc, bbox) {
    var turf = window.turf;
    if (!turf || !turf.bboxClip) return fc;
    var dx = (bbox[2] - bbox[0]) * 0.1;
    var dy = (bbox[3] - bbox[1]) * 0.1;
    var box = [bbox[0] - dx, bbox[1] - dy, bbox[2] + dx, bbox[3] + dy];
    var out = [];
    fc.features.forEach(function (f) {
      var t = f.geometry.type;
      if (!/LineString|Polygon/.test(t) || countVertices(f.geometry.coordinates) < 3000) {
        out.push(f);
        return;
      }
      try {
        var c = turf.bboxClip(f, box);
        var coords = c.geometry && c.geometry.coordinates;
        var empty = !coords || !coords.length || countVertices(coords) < 2;
        if (!empty) {
          c.properties = f.properties;
          if (f.id !== undefined) c.id = f.id;
          out.push(c);
        }
      } catch (e) {
        out.push(f);
      }
    });
    return { type: "FeatureCollection", features: out };
  }

  function queryBboxRaw(layer, bbox, maxFeatures) {
    var q = layer.query;
    if (!q) return Promise.resolve({ type: "FeatureCollection", features: [] });
    var limit = maxFeatures || 1000;

    if (q.kind === "arcgis") {
      return resolveArcLayerId(q).then(function (lid) {
        var url =
          q.url + "/" + lid + "/query?where=1%3D1" +
          "&geometry=" + bbox.join(",") +
          "&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects" +
          "&outFields=*&outSR=4326&returnGeometry=true&f=geojson";
        function run(paged) {
          return fetchJson(url + (paged ? "&resultRecordCount=" + limit : ""), q.cors).then(function (fc) {
            if (fc && fc.error) {
              // Alguns serviços (ex.: geologia do SGB) não aceitam paginação.
              if (paged && /pagination/i.test(fc.error.message || "")) return run(false);
              throw new Error(fc.error.message || "Erro no serviço ArcGIS");
            }
            return normalizeFc(fc);
          });
        }
        return run(true);
      });
    }

    if (q.kind === "wfs") {
      var jobs = q.typeNames.map(function (typeName) {
        var url =
          q.url + "?service=WFS&version=1.0.0&request=GetFeature" +
          "&typeName=" + encodeURIComponent(typeName) +
          "&srsName=EPSG:4326&outputFormat=application%2Fjson" +
          "&maxFeatures=" + limit +
          "&bbox=" + bbox.join(",") + ",EPSG:4326";
        return fetchJson(url, q.cors).then(normalizeFc);
      });
      return Promise.all(jobs).then(function (list) {
        var features = [];
        list.forEach(function (fc) {
          features = features.concat(fc.features);
        });
        return { type: "FeatureCollection", features: features };
      });
    }

    return Promise.reject(new Error("Tipo de consulta desconhecido"));
  }

  function normalizeFc(fc) {
    var features = (fc && fc.features) || [];
    return {
      type: "FeatureCollection",
      features: features.filter(function (f) {
        return f && f.geometry && f.geometry.coordinates;
      }),
    };
  }

  /* ---------------- Camadas de exibição (Leaflet) ---------------- */

  var ArcExportLayer = L.TileLayer.extend({
    getTileUrl: function (coords) {
      var bounds = this._tileCoordsToNwSe(coords);
      var crs = this._map.options.crs;
      var nw = crs.project(bounds[0]);
      var se = crs.project(bounds[1]);
      var size = this.getTileSize();
      return (
        this._url + "/export?bbox=" + [nw.x, se.y, se.x, nw.y].join(",") +
        "&bboxSR=3857&imageSR=3857&size=" + size.x + "," + size.y +
        "&dpi=96&format=png32&transparent=true&layers=show:" + this.options.layerId +
        "&f=image"
      );
    },
  });

  function createDisplayLayer(layer, pane) {
    var d = layer.display;
    if (!d) return Promise.resolve(null);
    if (d.type === "wms") {
      return Promise.resolve(
        L.tileLayer.wms(d.url, {
          layers: d.layers,
          format: "image/png",
          transparent: true,
          version: "1.1.1",
          tiled: true,
          pane: pane,
          maxZoom: 21,
          opacity: 0.85,
          attribution: layer.source,
        })
      );
    }
    if (d.type === "arcgis") {
      return resolveArcLayerId({ url: d.url, layerId: d.layerId, cors: true })
        .catch(function () {
          return 0;
        })
        .then(function (lid) {
          return new ArcExportLayer(d.url, {
            layerId: lid,
            pane: pane,
            maxZoom: 21,
            opacity: 0.8,
            attribution: layer.source,
          });
        });
    }
    return Promise.resolve(null);
  }

  function legendUrl(layer) {
    var d = layer.display;
    if (!d || d.type !== "wms") return null;
    var first = d.layers.split(",")[0];
    return (
      d.url + "?service=WMS&version=1.1.1&request=GetLegendGraphic&format=image%2Fpng" +
      "&width=16&height=16&legend_options=fontSize:10;fontAntiAliasing:true&layer=" +
      encodeURIComponent(first)
    );
  }

  /* ---------------- Atributos ---------------- */

  var HIDDEN_ATTR = /^(shape|objectid|objectid_1|gid|fid|ogc_fid|st_area|st_length|st_perimeter|shape_leng|shape_le_1|shape_area|globalid|cpf|cnpj|cpf_cnpj|nome_embargado|autuado|.*_xsi_nil|gml_.*|dt_sync|join_count|target_fid)/i;

  function featureName(layer, props) {
    props = props || {};
    var fields = layer.nameFields || [];
    for (var i = 0; i < fields.length; i += 1) {
      var v = props[fields[i]];
      if (v !== null && v !== undefined && String(v).trim()) {
        return (layer.namePrefix || "") + String(v).trim();
      }
    }
    var keys = Object.keys(props);
    for (var k = 0; k < keys.length; k += 1) {
      if (HIDDEN_ATTR.test(keys[k])) continue;
      if (/nome|name|nm_|denomina/i.test(keys[k]) && props[keys[k]]) return String(props[keys[k]]).trim();
    }
    return layer.label;
  }

  function featureDetails(layer, props) {
    props = props || {};
    var out = [];
    (layer.detailFields || []).forEach(function (f) {
      var v = props[f];
      if (v !== null && v !== undefined && String(v).trim()) out.push(String(v).trim());
    });
    return out.join(" · ");
  }

  function visibleAttributes(props) {
    var rows = [];
    Object.keys(props || {}).forEach(function (k) {
      if (HIDDEN_ATTR.test(k)) return;
      var v = props[k];
      if (v === null || v === undefined || v === "" || typeof v === "object") return;
      rows.push([k, v]);
    });
    return rows.slice(0, 18);
  }

  global.VTEnvLayers = {
    GROUPS: GROUPS,
    LAYERS: LAYERS,
    get: function (id) {
      return byId[id] || null;
    },
    queryBbox: queryBbox,
    fetchJson: fetchJson,
    createDisplayLayer: createDisplayLayer,
    legendUrl: legendUrl,
    featureName: featureName,
    featureDetails: featureDetails,
    visibleAttributes: visibleAttributes,
    proxyAvailable: proxyAvailable,
    isLocalHost: isLocalHost,
    getCustomProxy: getCustomProxy,
    setCustomProxy: setCustomProxy,
    ProxyUnavailableError: ProxyUnavailableError,
  };
})(window);
