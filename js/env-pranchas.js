/*
 * VT GIS — Módulo Ambiental: geração de plantas (pranchas) para Entregas.
 * Composição em canvas (A4/A3 paisagem): título, mapa com grade UTM, situação,
 * legenda, norte, escala, rodapé técnico e logos do carimbo. Exporta PDF e PNG.
 */
(function (global) {
  "use strict";

  var ENV = global.VTEnvLayers;
  var AN = global.VTEnvAnalysis;
  var turf = global.turf;

  /* Página: 3508 × 2480 px (A4 @ 300 dpi; A3 @ 212 dpi — mesma proporção √2). */
  var PAGE_W = 3508;
  var PAGE_H = 2480;
  var LAY = {
    titleY: 112,
    frame: { x: 95, y: 196, w: 2606, h: 2191 },
    col: { x: 2729, w: 734 },
    inset: { y: 196, h: 694 },
    legend: { y: 958, maxH: 700 },
  };
  var FONT = "Arial, Helvetica, sans-serif";
  var ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
  var TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
  var IMA_WMS = "https://geoseuc.ima.sc.gov.br/geoserver/fatma/wms";

  var THEMES = [
    { id: "localizacao", title: "LOCALIZAÇÃO DA ÁREA DE ESTUDO", label: "Localização da área de estudo" },
    { id: "hidrografia", title: "HIDROGRAFIA", label: "Hidrografia" },
    { id: "app", title: "CARACTERIZAÇÃO DAS APPs CONFORME CÓDIGO FLORESTAL", label: "APPs (Código Florestal)" },
    { id: "uc", title: "UNIDADES DE CONSERVAÇÃO", label: "Unidades de Conservação" },
    { id: "restricoes", title: "RESTRIÇÕES AMBIENTAIS", label: "Restrições ambientais (quadro de áreas)" },
    { id: "decl_graus", title: "DECLIVIDADE CONFORME CLASSIFICAÇÃO DO CÓDIGO FLORESTAL", label: "Declividade — Código Florestal (graus)" },
    { id: "decl_pct", title: "DECLIVIDADE CONFORME CLASSIFICAÇÃO EMBRAPA", label: "Declividade — Embrapa (%)" },
    { id: "hipsometria", title: "HIPSOMETRIA", label: "Hipsometria" },
    { id: "uso_solo", title: "USO E COBERTURA DO SOLO (MAPBIOMAS)", label: "Uso do solo (MapBiomas)", needsProxy: true },
    { id: "inundacao", title: "SUSCETIBILIDADE A INUNDAÇÃO", label: "Suscetibilidade a inundação (SGB/CPRM)" },
  ];

  /* ------------------------------------------------------------------ */
  /* Utilidades                                                          */
  /* ------------------------------------------------------------------ */

  function merc(lon, lat) {
    var x = (lon * 20037508.34) / 180;
    var y = Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) * 6378137;
    return [x, y];
  }

  function unmerc(x, y) {
    var lon = (x / 20037508.34) * 180;
    var lat = (Math.atan(Math.exp(y / 6378137)) * 360) / Math.PI - 90;
    return [lon, lat];
  }

  function fmtNum(v, d) {
    return Number(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function fmtM2(m2) {
    return fmtNum(m2, 2) + " m²";
  }

  function loadImage(src, cross) {
    return new Promise(function (resolve) {
      var img = new Image();
      if (cross) img.crossOrigin = "anonymous";
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = src;
    });
  }

  function proxyUrl(url) {
    var custom = ENV.getCustomProxy();
    if (custom) {
      var base = custom.replace(/\/+$/, "");
      return base + (base.indexOf("?") === -1 ? "/?url=" : "&url=") + encodeURIComponent(url);
    }
    if (ENV.isLocalHost()) return window.location.origin + "/proxy?url=" + encodeURIComponent(url);
    return null;
  }

  /** Proxy online (Supabase) para quem está logado: baixa a imagem com o token e devolve um blob local. */
  function cloudProxyBase() {
    var cfg = window.VT_CLOUD_CONFIG;
    var C = window.VTCloud;
    if (!cfg || !C || !C.hasSession || !C.hasSession()) return null;
    return cfg.url.replace(/\/+$/, "") + "/functions/v1/geo-proxy?url=";
  }

  function loadProxiedImage(url) {
    var p = proxyUrl(url);
    if (p) return loadImage(p, true);
    var base = cloudProxyBase();
    if (!base) return Promise.resolve(null);
    return window.VTCloud.client.auth
      .getSession()
      .then(function (res) {
        var token = res && res.data && res.data.session ? res.data.session.access_token : "";
        return fetch(base + encodeURIComponent(url), {
          headers: { Authorization: "Bearer " + token, apikey: window.VT_CLOUD_CONFIG.key },
        });
      })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.blob();
      })
      .then(function (b) {
        if (!/^image\//.test(b.type || "image/png")) throw new Error("not image");
        return loadImage(URL.createObjectURL(b), false);
      })
      .catch(function () {
        return null;
      });
  }

  function safe(fn, fallback) {
    try {
      var r = fn();
      return r === undefined || r === null ? fallback : r;
    } catch (e) {
      return fallback;
    }
  }

  function utmDef(zone) {
    return "+proj=utm +zone=" + zone + " +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs";
  }

  function emptyFc() {
    return { type: "FeatureCollection", features: [] };
  }

  /* ------------------------------------------------------------------ */
  /* Vista do mapa                                                       */
  /* ------------------------------------------------------------------ */

  function makeView(perFeature, frame) {
    var b = turf.bbox(perFeature);
    var p0 = merc(b[0], b[1]);
    var p1 = merc(b[2], b[3]);
    var w = p1[0] - p0[0];
    var h = p1[1] - p0[1];
    var pad = 0.22;
    w = Math.max(w * (1 + 2 * pad), 60);
    h = Math.max(h * (1 + 2 * pad), 60);
    var res = Math.max(w / frame.w, h / frame.h, 0.08);
    var cx = (p0[0] + p1[0]) / 2;
    var cy = (p0[1] + p1[1]) / 2;
    var view = {
      frame: frame,
      res: res,
      minX: cx - (frame.w * res) / 2,
      maxY: cy + (frame.h * res) / 2,
    };
    view.maxX = view.minX + frame.w * res;
    view.minY = view.maxY - frame.h * res;
    var sw = unmerc(view.minX, view.minY);
    var ne = unmerc(view.maxX, view.maxY);
    view.bboxLL = [sw[0], sw[1], ne[0], ne[1]];
    var c = unmerc(cx, cy);
    view.center = c;
    view.groundRes = res * Math.cos((c[1] * Math.PI) / 180);
    view.zone = Math.floor((c[0] + 180) / 6) + 1;
    view.px = function (lon, lat) {
      var m = merc(lon, lat);
      return [frame.x + (m[0] - view.minX) / res, frame.y + (view.maxY - m[1]) / res];
    };
    return view;
  }

  /* ------------------------------------------------------------------ */
  /* Desenho vetorial                                                    */
  /* ------------------------------------------------------------------ */

  function tracePolygon(ctx, view, rings) {
    rings.forEach(function (ring) {
      ring.forEach(function (c, i) {
        var p = view.px(c[0], c[1]);
        if (i === 0) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
      });
      ctx.closePath();
    });
  }

  function drawGeometry(ctx, view, g, st) {
    if (!g) return;
    var t = g.type;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (t === "Polygon" || t === "MultiPolygon") {
      var polys = t === "Polygon" ? [g.coordinates] : g.coordinates;
      ctx.beginPath();
      polys.forEach(function (rings) { tracePolygon(ctx, view, rings); });
      if (st.fill) {
        ctx.globalAlpha = st.fillAlpha === undefined ? 1 : st.fillAlpha;
        ctx.fillStyle = st.fill;
        ctx.fill("evenodd");
        ctx.globalAlpha = 1;
      }
      if (st.hatch) {
        ctx.save();
        ctx.clip("evenodd");
        drawHatch(ctx, view.frame, st.hatch);
        ctx.restore();
      }
      if (st.stroke) {
        ctx.strokeStyle = st.stroke;
        ctx.lineWidth = st.width || 3;
        ctx.setLineDash(st.dash || []);
        ctx.stroke();
      }
    } else if (t === "LineString" || t === "MultiLineString") {
      var lines = t === "LineString" ? [g.coordinates] : g.coordinates;
      ctx.beginPath();
      lines.forEach(function (line) {
        line.forEach(function (c, i) {
          var p = view.px(c[0], c[1]);
          if (i === 0) ctx.moveTo(p[0], p[1]);
          else ctx.lineTo(p[0], p[1]);
        });
      });
      if (st.halo) {
        ctx.strokeStyle = st.halo;
        ctx.lineWidth = (st.width || 3) + 4;
        ctx.stroke();
      }
      ctx.strokeStyle = st.stroke || "#000";
      ctx.lineWidth = st.width || 3;
      ctx.setLineDash(st.dash || []);
      ctx.stroke();
    } else if (t === "Point" || t === "MultiPoint") {
      var pts = t === "Point" ? [g.coordinates] : g.coordinates;
      pts.forEach(function (c) {
        var p = view.px(c[0], c[1]);
        ctx.beginPath();
        ctx.arc(p[0], p[1], st.radius || 10, 0, Math.PI * 2);
        ctx.fillStyle = st.fill || "#000";
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = st.stroke || "#fff";
        ctx.stroke();
      });
    }
    ctx.restore();
  }

  function drawFc(ctx, view, fc, st) {
    (fc.features || []).forEach(function (f) { drawGeometry(ctx, view, f.geometry, st); });
  }

  /** Cursos d'água: permanentes contínuos, intermitentes tracejados. */
  function drawRivers(ctx, view, fc, st, includeTemporary) {
    (fc.features || []).forEach(function (f) {
      var temp = AN.isTemporary(f);
      if (temp && includeTemporary === false) return;
      drawGeometry(ctx, view, f.geometry, temp ? Object.assign({}, st, { dash: [18, 12], halo: null }) : st);
    });
  }

  function riverLegend(fc, view, color, includeTemporary) {
    var items = [{ kind: "line", label: "Cursos d'água perenes", color: color, width: 6 }];
    var hasTemp = (fc.features || []).some(function (f) { return AN.isTemporary(f); });
    if (hasTemp && includeTemporary !== false) items.push({ kind: "line", label: "Cursos d'água intermitentes", color: color, width: 6, dash: [14, 9] });
    return items;
  }

  function drawHatch(ctx, frame, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (var x = frame.x - frame.h; x < frame.x + frame.w; x += 16) {
      ctx.moveTo(x, frame.y + frame.h);
      ctx.lineTo(x + frame.h, frame.y);
    }
    ctx.stroke();
  }

  function haloText(ctx, text, x, y, size, color, align, bold) {
    ctx.save();
    ctx.font = (bold === false ? "" : "bold ") + size + "px " + FONT;
    ctx.textAlign = align || "left";
    ctx.textBaseline = "middle";
    ctx.lineWidth = Math.max(4, size / 5);
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color || "#fff";
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function ringCenterPx(view, ring, n) {
    var x = 0, y = 0;
    for (var i = 0; i < n; i += 1) {
      var q = view.px(ring[i][0], ring[i][1]);
      x += q[0];
      y += q[1];
    }
    return [x / n, y / n];
  }

  function drawPerimeter(ctx, view, per, opts) {
    var g = per.geometry;
    drawGeometry(ctx, view, g, { stroke: "#ffffff", width: 9 });
    drawGeometry(ctx, view, g, { stroke: "#111111", width: 6, dash: [26, 14] });
    if (opts.vertices) {
      var ring = g.coordinates[0];
      var n = ring.length - 1;
      var labelled = [];
      for (var i = 0; i < n; i += 1) {
        var p = view.px(ring[i][0], ring[i][1]);
        var crowded = labelled.some(function (q) {
          return Math.abs(q[0] - p[0]) < 70 && Math.abs(q[1] - p[1]) < 45;
        });
        ctx.beginPath();
        ctx.arc(p[0], p[1], 11, 0, Math.PI * 2);
        ctx.fillStyle = "#e86a8a";
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#5b1426";
        ctx.stroke();
        if (opts.labels && n <= 60 && !crowded) {
          var lbl = (opts.numberOnly ? "" : "V") + (i + 1);
          if (opts.outward) {
            var cxy = ringCenterPx(view, ring, n);
            var dx = p[0] - cxy[0], dy = p[1] - cxy[1];
            var len = Math.sqrt(dx * dx + dy * dy) || 1;
            var off = 34;
            haloText(ctx, lbl, p[0] + (dx / len) * off, p[1] + (dy / len) * off, opts.labelSize || 30, "#fff", dx >= 0 ? "left" : "right", true);
          } else {
            haloText(ctx, lbl, p[0] + 18, p[1] - 18, opts.labelSize || 30, "#fff", "left");
          }
          labelled.push(p);
        }
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Basemap (tiles) e WMS                                               */
  /* ------------------------------------------------------------------ */

  var tileCache = {};

  /** Tile "Map data not yet available" da Esri: cinza uniforme (~#cccccc) com texto. */
  function isPlaceholderTile(img) {
    try {
      var c = document.createElement("canvas");
      c.width = 32;
      c.height = 32;
      var cx = c.getContext("2d");
      cx.drawImage(img, 0, 0, 32, 32);
      var d = cx.getImageData(0, 0, 32, 32).data;
      var grey = 0;
      for (var i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i] - 204) < 14 && Math.abs(d[i + 1] - 204) < 14 && Math.abs(d[i + 2] - 204) < 14) grey += 1;
      }
      return grey / (d.length / 4) > 0.6;
    } catch (e) {
      return false;
    }
  }

  function tileUrl(template, z, x, y) {
    return template.replace("{z}", z).replace("{x}", x).replace("{y}", y);
  }

  function getTile(url) {
    if (!tileCache[url]) tileCache[url] = loadImage(url, true);
    return tileCache[url];
  }

  function drawTiles(ctx, view, template) {
    var initial = 156543.03392804097;
    var origin = 20037508.342789244;
    var zMax = Math.min(19, Math.max(1, Math.ceil(Math.log2(initial / view.res))));

    function tileRange(zz) {
      var size = (initial * 256) / Math.pow(2, zz);
      return {
        size: size,
        x0: Math.floor((view.minX + origin) / size),
        x1: Math.floor((view.maxX + origin) / size),
        y0: Math.floor((origin - view.maxY) / size),
        y1: Math.floor((origin - view.minY) / size),
      };
    }

    // Escolhe o maior zoom com imagem real no centro do mapa.
    var cxm = (view.minX + view.maxX) / 2;
    var cym = (view.minY + view.maxY) / 2;
    function probe(z) {
      var size = (initial * 256) / Math.pow(2, z);
      var tx = Math.floor((cxm + origin) / size);
      var ty = Math.floor((origin - cym) / size);
      return getTile(tileUrl(template, z, tx, ty)).then(function (img) {
        if ((!img || isPlaceholderTile(img)) && z > 14) return probe(z - 1);
        return z;
      });
    }

    return probe(zMax).then(function (z) {
      var r = tileRange(z);
      while ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > 240 && z > 1) {
        z -= 1;
        r = tileRange(z);
      }
      var jobs = [];
      for (var tx = r.x0; tx <= r.x1; tx += 1) {
        for (var ty = r.y0; ty <= r.y1; ty += 1) {
          (function (tx, ty) {
            jobs.push(
              getTile(tileUrl(template, z, tx, ty)).then(function (img) {
                if (!img) return;
                var mx = tx * r.size - origin;
                var my = origin - ty * r.size;
                var px = view.frame.x + (mx - view.minX) / view.res;
                var py = view.frame.y + (view.maxY - my) / view.res;
                var sz = r.size / view.res;
                ctx.drawImage(img, px, py, sz + 0.6, sz + 0.6);
              })
            );
          })(tx, ty);
        }
      }
      return Promise.all(jobs);
    });
  }

  function fetchWmsImage(view, layers, scale) {
    var w = Math.round(view.frame.w / (scale || 1));
    var h = Math.round(view.frame.h / (scale || 1));
    var url =
      IMA_WMS + "?service=WMS&version=1.1.1&request=GetMap&styles=&format=image%2Fpng&transparent=true" +
      "&srs=EPSG:3857&layers=" + encodeURIComponent(layers) +
      "&bbox=" + [view.minX, view.minY, view.maxX, view.maxY].join(",") +
      "&width=" + w + "&height=" + h;
    return loadProxiedImage(url);
  }

  function fetchLegendImage(layer) {
    var url =
      IMA_WMS + "?service=WMS&version=1.1.1&request=GetLegendGraphic&format=image%2Fpng&width=28&height=22" +
      "&legend_options=fontName:Arial;fontSize:13;fontAntiAliasing:true;dpi:180&layer=" + encodeURIComponent(layer);
    return loadProxiedImage(url);
  }

  /* ------------------------------------------------------------------ */
  /* MDE (Terrarium / SRTM)                                              */
  /* ------------------------------------------------------------------ */

  var demTiles = {};

  function demTile(z, x, y) {
    var key = z + "/" + x + "/" + y;
    if (!demTiles[key]) {
      demTiles[key] = loadImage(TERRARIUM.replace("{z}", z).replace("{x}", x).replace("{y}", y), true).then(function (img) {
        if (!img) return null;
        var c = document.createElement("canvas");
        c.width = 256;
        c.height = 256;
        var cx = c.getContext("2d");
        cx.drawImage(img, 0, 0);
        return cx.getImageData(0, 0, 256, 256).data;
      });
    }
    return demTiles[key];
  }

  function tileXY(lon, lat, z) {
    var n = Math.pow(2, z);
    var x = ((lon + 180) / 360) * n;
    var r = (lat * Math.PI) / 180;
    var y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
    return [x, y];
  }

  /** Grade de elevação em UTM sobre o bbox do imóvel. */
  function buildDem(perFeature, zone) {
    var Z = 15;
    var b = turf.bbox(perFeature);
    var padDeg = 0.0006;
    var t0 = tileXY(b[0] - padDeg, b[3] + padDeg, Z);
    var t1 = tileXY(b[2] + padDeg, b[1] - padDeg, Z);
    var jobs = [];
    var tiles = {};
    for (var tx = Math.floor(t0[0]); tx <= Math.floor(t1[0]); tx += 1) {
      for (var ty = Math.floor(t0[1]); ty <= Math.floor(t1[1]); ty += 1) {
        (function (tx, ty) {
          jobs.push(demTile(Z, tx, ty).then(function (d) { tiles[tx + "/" + ty] = d; }));
        })(tx, ty);
      }
    }
    return Promise.all(jobs).then(function () {
      function rawAt(px, py) {
        var tx = Math.floor(px / 256);
        var ty = Math.floor(py / 256);
        var d = tiles[tx + "/" + ty];
        if (!d) return NaN;
        var ix = Math.min(255, Math.max(0, Math.floor(px - tx * 256)));
        var iy = Math.min(255, Math.max(0, Math.floor(py - ty * 256)));
        var i = (iy * 256 + ix) * 4;
        return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
      }
      function elev(lon, lat) {
        var t = tileXY(lon, lat, Z);
        var px = t[0] * 256 - 0.5;
        var py = t[1] * 256 - 0.5;
        var x0 = Math.floor(px);
        var y0 = Math.floor(py);
        var fx = px - x0;
        var fy = py - y0;
        return (
          rawAt(x0, y0) * (1 - fx) * (1 - fy) + rawAt(x0 + 1, y0) * fx * (1 - fy) +
          rawAt(x0, y0 + 1) * (1 - fx) * fy + rawAt(x0 + 1, y0 + 1) * fx * fy
        );
      }

      var def = utmDef(zone);
      var c0 = proj4("EPSG:4326", def, [b[0], b[1]]);
      var c1 = proj4("EPSG:4326", def, [b[2], b[3]]);
      var c2 = proj4("EPSG:4326", def, [b[0], b[3]]);
      var c3 = proj4("EPSG:4326", def, [b[2], b[1]]);
      var E0 = Math.min(c0[0], c2[0]) - 10;
      var E1 = Math.max(c1[0], c3[0]) + 10;
      var N0 = Math.min(c0[1], c3[1]) - 10;
      var N1 = Math.max(c1[1], c2[1]) + 10;
      var cell = Math.max(2, Math.max(E1 - E0, N1 - N0) / 320);
      var nx = Math.ceil((E1 - E0) / cell) + 1;
      var ny = Math.ceil((N1 - N0) / cell) + 1;
      var z = new Float32Array(nx * ny);
      for (var j = 0; j < ny; j += 1) {
        for (var i = 0; i < nx; i += 1) {
          var ll = proj4(def, "EPSG:4326", [E0 + i * cell, N0 + j * cell]);
          z[j * nx + i] = elev(ll[0], ll[1]);
        }
      }
      return { E0: E0, N0: N0, cell: cell, nx: nx, ny: ny, z: z, def: def };
    });
  }

  function demDerivatives(dem) {
    var nx = dem.nx;
    var ny = dem.ny;
    var z = dem.z;
    var c = dem.cell;
    var slope = new Float32Array(nx * ny);
    var shade = new Float32Array(nx * ny);
    var az = (315 * Math.PI) / 180;
    var alt = (45 * Math.PI) / 180;
    function at(i, j) {
      i = Math.min(nx - 1, Math.max(0, i));
      j = Math.min(ny - 1, Math.max(0, j));
      return z[j * nx + i];
    }
    for (var j = 0; j < ny; j += 1) {
      for (var i = 0; i < nx; i += 1) {
        var dzdx = ((at(i + 1, j + 1) + 2 * at(i + 1, j) + at(i + 1, j - 1)) - (at(i - 1, j + 1) + 2 * at(i - 1, j) + at(i - 1, j - 1))) / (8 * c);
        var dzdy = ((at(i - 1, j + 1) + 2 * at(i, j + 1) + at(i + 1, j + 1)) - (at(i - 1, j - 1) + 2 * at(i, j - 1) + at(i + 1, j - 1))) / (8 * c);
        var s = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy));
        slope[j * nx + i] = s;
        var aspect = Math.atan2(dzdy, -dzdx);
        var hs = Math.cos(alt) * Math.cos(s) + Math.sin(alt) * Math.sin(s) * Math.cos(az - (Math.PI / 2 - aspect));
        shade[j * nx + i] = Math.max(0, hs);
      }
    }
    return { slope: slope, shade: shade };
  }

  /** Desenha uma grade (valores por célula) recortada no perímetro. Retorna área (m²) por classe. */
  function drawRaster(ctx, view, dem, perFeature, classify, colors, shade) {
    var areas = colors.map(function () { return 0; });
    ctx.save();
    ctx.beginPath();
    tracePolygon(ctx, view, perFeature.geometry.type === "Polygon" ? perFeature.geometry.coordinates : perFeature.geometry.coordinates[0]);
    ctx.clip("evenodd");

    function toPx(E, N) {
      var ll = proj4(dem.def, "EPSG:4326", [E, N]);
      return view.px(ll[0], ll[1]);
    }
    var Ea = dem.E0;
    var Na = dem.N0;
    var Eb = dem.E0 + 1000;
    var Nb = dem.N0 + 1000;
    var p0 = toPx(Ea, Na);
    var pE = toPx(Eb, Na);
    var pN = toPx(Ea, Nb);
    var a = (pE[0] - p0[0]) / 1000;
    var b = (pE[1] - p0[1]) / 1000;
    var c = (pN[0] - p0[0]) / 1000;
    var d = (pN[1] - p0[1]) / 1000;
    var e = p0[0] - a * Ea - c * Na;
    var f = p0[1] - b * Ea - d * Na;
    ctx.setTransform(a, b, c, d, e, f);

    var cell = dem.cell;
    var half = cell / 2;
    var cellArea = cell * cell;
    var off = document.createElement("canvas");
    off.width = dem.nx;
    off.height = dem.ny;
    var octx = off.getContext("2d");
    var img = octx.createImageData(dem.nx, dem.ny);
    var rgb = colors.map(function (hex) {
      var h = hex.replace("#", "");
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    });
    for (var j = 0; j < dem.ny; j += 1) {
      for (var i = 0; i < dem.nx; i += 1) {
        var k = j * dem.nx + i;
        var cls = classify(k);
        if (cls < 0) continue;
        var col = rgb[cls];
        var f = 1;
        if (shade) f = 0.78 + 0.32 * shade[k];
        var o = ((dem.ny - 1 - j) * dem.nx + i) * 4;
        img.data[o] = Math.min(255, col[0] * f);
        img.data[o + 1] = Math.min(255, col[1] * f);
        img.data[o + 2] = Math.min(255, col[2] * f);
        img.data[o + 3] = 235;
        var ll = proj4(dem.def, "EPSG:4326", [dem.E0 + i * cell, dem.N0 + j * cell]);
        if (turf.booleanPointInPolygon(ll, perFeature)) areas[cls] += cellArea;
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.translate(dem.E0 - half, dem.N0 + (dem.ny - 1) * cell + half);
    ctx.scale(cell, -cell);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0);
    ctx.restore();
    return areas;
  }

  /* ------------------------------------------------------------------ */
  /* Moldura: grade UTM, norte, escala, situação, legenda, rodapé        */
  /* ------------------------------------------------------------------ */

  function drawGrid(ctx, view) {
    var fr = view.frame;
    var def = utmDef(view.zone);
    function toUtm(px, py) {
      var mx = view.minX + (px - fr.x) * view.res;
      var my = view.maxY - (py - fr.y) * view.res;
      var ll = unmerc(mx, my);
      return proj4("EPSG:4326", def, ll);
    }
    function toPx(E, N) {
      var ll = proj4(def, "EPSG:4326", [E, N]);
      return view.px(ll[0], ll[1]);
    }
    var corners = [toUtm(fr.x, fr.y), toUtm(fr.x + fr.w, fr.y), toUtm(fr.x, fr.y + fr.h), toUtm(fr.x + fr.w, fr.y + fr.h)];
    var Emin = Math.min.apply(null, corners.map(function (c) { return c[0]; }));
    var Emax = Math.max.apply(null, corners.map(function (c) { return c[0]; }));
    var Nmin = Math.min.apply(null, corners.map(function (c) { return c[1]; }));
    var Nmax = Math.max.apply(null, corners.map(function (c) { return c[1]; }));
    var steps = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000];
    var span = Math.max(Emax - Emin, Nmax - Nmin);
    var step = steps.find(function (s) { return span / s <= 5.5; }) || 50000;

    ctx.save();
    ctx.beginPath();
    ctx.rect(fr.x, fr.y, fr.w, fr.h);
    ctx.clip();
    ctx.strokeStyle = "rgba(150,150,130,0.75)";
    ctx.lineWidth = 2;
    var E;
    var N;
    for (E = Math.ceil(Emin / step) * step; E <= Emax; E += step) {
      ctx.beginPath();
      for (var t = 0; t <= 20; t += 1) {
        var p = toPx(E, Nmin + ((Nmax - Nmin) * t) / 20);
        if (t === 0) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
      }
      ctx.stroke();
    }
    for (N = Math.ceil(Nmin / step) * step; N <= Nmax; N += step) {
      ctx.beginPath();
      for (var u = 0; u <= 20; u += 1) {
        var q = toPx(Emin + ((Emax - Emin) * u) / 20, N);
        if (u === 0) ctx.moveTo(q[0], q[1]);
        else ctx.lineTo(q[0], q[1]);
      }
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.fillStyle = "#222";
    ctx.font = "34px " + FONT;
    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    var Nbottom = toUtm(fr.x + fr.w / 2, fr.y + fr.h)[1];
    for (E = Math.ceil(Emin / step) * step; E <= Emax; E += step) {
      var pb = toPx(E, Nbottom);
      if (pb[0] < fr.x + 40 || pb[0] > fr.x + fr.w - 40) continue;
      ctx.fillText(String(Math.round(E)), pb[0], fr.y + fr.h + 14);
      ctx.fillRect(pb[0] - 1.5, fr.y + fr.h, 3, 12);
    }
    var Eleft = toUtm(fr.x, fr.y + fr.h / 2)[0];
    for (N = Math.ceil(Nmin / step) * step; N <= Nmax; N += step) {
      var pl = toPx(Eleft, N);
      if (pl[1] < fr.y + 60 || pl[1] > fr.y + fr.h - 60) continue;
      ctx.save();
      ctx.translate(fr.x - 16, pl[1]);
      ctx.rotate(-Math.PI / 2);
      ctx.textBaseline = "bottom";
      ctx.fillText(String(Math.round(N)), 0, 0);
      ctx.restore();
      ctx.fillRect(fr.x - 12, pl[1] - 1.5, 12, 3);
    }
    ctx.restore();
  }

  function drawNorth(ctx, cx, cy, size) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111";
    ctx.beginPath();
    ctx.arc(0, size * 0.12, size * 0.32, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(-size * 0.22, size * 0.5);
    ctx.lineTo(0, size * 0.3);
    ctx.closePath();
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(size * 0.22, size * 0.5);
    ctx.lineTo(0, size * 0.3);
    ctx.closePath();
    ctx.fillStyle = "#222";
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#111";
    ctx.font = "54px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText("N", 0, -size * 0.58);
    ctx.restore();
  }

  function drawScale(ctx, view, x, y, maxW) {
    var gr = view.groundRes;
    var opts = [4, 8, 12, 20, 40, 60, 80, 100, 200, 400, 600, 800, 1000, 2000, 4000, 10000, 20000];
    var total = opts[0];
    opts.forEach(function (o) {
      if (o / gr <= maxW) total = o;
    });
    var wpx = total / gr;
    var x0 = x - wpx / 2;
    var seg = wpx / 4;
    var km = total >= 2000;
    ctx.save();
    for (var i = 0; i < 4; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? "#111" : "#fff";
      ctx.fillRect(x0 + i * seg, y, seg, 26);
    }
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 3;
    ctx.strokeRect(x0, y, wpx, 26);
    ctx.fillStyle = "#111";
    ctx.font = "34px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    var step = seg < 120 ? 2 : 1;
    for (var k = 0; k <= 4; k += step) {
      var v = (total * k) / 4;
      var label = km ? fmtNum(v / 1000, v % 1000 ? 1 : 0) : fmtNum(v, v % 1 ? 1 : 0);
      if (k === 4) label += km ? " km" : " m";
      ctx.fillText(label, x0 + k * seg, y - 8);
    }
    ctx.restore();
  }

  var municipiosPromise = null;
  function loadMunicipios() {
    if (!municipiosPromise) {
      municipiosPromise = fetch("geojason/_web/Municipios_SC.geojson")
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    return municipiosPromise;
  }

  function drawInset(ctx, box, centroid, munis) {
    ctx.save();
    ctx.fillStyle = "#c9cdf6";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    var target = null;
    if (munis) {
      target = munis.features.find(function (f) {
        return safe(function () { return turf.booleanPointInPolygon(centroid, f); }, false);
      });
    }
    var bb;
    if (target) {
      bb = turf.bbox(target);
      var dx = (bb[2] - bb[0]) * 1.1 + 0.05;
      var dy = (bb[3] - bb[1]) * 1.1 + 0.05;
      bb = [bb[0] - dx, bb[1] - dy, bb[2] + dx, bb[3] + dy];
    } else {
      bb = [centroid[0] - 0.4, centroid[1] - 0.3, centroid[0] + 0.4, centroid[1] + 0.3];
    }
    var m0 = merc(bb[0], bb[1]);
    var m1 = merc(bb[2], bb[3]);
    var res = Math.max((m1[0] - m0[0]) / box.w, (m1[1] - m0[1]) / box.h);
    var cx = (m0[0] + m1[0]) / 2;
    var cy = (m0[1] + m1[1]) / 2;
    var v = {
      frame: box,
      res: res,
      minX: cx - (box.w * res) / 2,
      maxY: cy + (box.h * res) / 2,
    };
    v.px = function (lon, lat) {
      var m = merc(lon, lat);
      return [box.x + (m[0] - v.minX) / res, box.y + (v.maxY - m[1]) / res];
    };
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    if (munis) {
      munis.features.forEach(function (f) {
        var fb = turf.bbox(f);
        if (fb[2] < bb[0] - 0.5 || fb[0] > bb[2] + 0.5 || fb[3] < bb[1] - 0.5 || fb[1] > bb[3] + 0.5) return;
        drawGeometry(ctx, v, f.geometry, {
          fill: f === target ? "#a9a9a9" : "#e4e4e4",
          stroke: "#333",
          width: f === target ? 3.5 : 1.6,
        });
      });
    }
    var pin = v.px(centroid[0], centroid[1]);
    if (target) {
      var tc = turf.centerOfMass(target).geometry.coordinates;
      var lp = v.px(tc[0], tc[1]);
      ctx.save();
      ctx.font = "bold 40px " + FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 8;
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      var tw = ctx.measureText(target.properties.NM_MUN).width;
      var tx = Math.abs(lp[0] - pin[0]) < tw / 2 + 40 && Math.abs(lp[1] - pin[1]) < 90 ? pin[0] - tw / 2 - 45 : lp[0];
      ctx.strokeText(target.properties.NM_MUN, tx, lp[1]);
      ctx.fillStyle = "#333";
      ctx.fillText(target.properties.NM_MUN, tx, lp[1]);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(pin[0], pin[1]);
    ctx.fillStyle = "#d4121d";
    ctx.strokeStyle = "#7a0a10";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-26, -34, -26, -70, 0, -70);
    ctx.bezierCurveTo(26, -70, 26, -34, 0, 0);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -48, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.restore();
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 3;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.restore();
    return target ? target.properties.NM_MUN : "";
  }

  function wrapText(ctx, text, maxW) {
    var words = String(text).split(/\s+/);
    var lines = [];
    var line = "";
    words.forEach(function (w) {
      var test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    });
    if (line) lines.push(line);
    return lines;
  }

  function drawLegendSymbol(ctx, item, x, y, w, h) {
    ctx.save();
    var cy = y + h / 2;
    if (item.kind === "point") {
      ctx.beginPath();
      ctx.arc(x + w / 2, cy, 11, 0, Math.PI * 2);
      ctx.fillStyle = item.color || "#e86a8a";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = item.stroke || "#5b1426";
      ctx.stroke();
    } else if (item.kind === "line") {
      ctx.beginPath();
      ctx.moveTo(x + 4, cy);
      ctx.lineTo(x + w - 4, cy);
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.width || 5;
      ctx.setLineDash(item.dash || []);
      ctx.stroke();
    } else if (item.kind === "perimeter") {
      ctx.setLineDash([16, 9]);
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#111";
      if (item.color) {
        ctx.globalAlpha = item.alpha || 0.5;
        ctx.fillStyle = item.color;
        ctx.fillRect(x + 4, y + 6, w - 8, h - 12);
        ctx.globalAlpha = 1;
      }
      ctx.strokeRect(x + 4, y + 6, w - 8, h - 12);
    } else if (item.kind === "fill") {
      ctx.globalAlpha = item.alpha === undefined ? 1 : item.alpha;
      ctx.fillStyle = item.color;
      ctx.fillRect(x + 4, y + 6, w - 8, h - 12);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
      ctx.strokeStyle = item.stroke || "#444";
      ctx.strokeRect(x + 4, y + 6, w - 8, h - 12);
    }
    ctx.restore();
  }

  function drawLegend(ctx, box, title, items) {
    var pad = 30;
    var size = 38;
    var rowH = 66;
    var symW = 100;
    ctx.save();
    ctx.font = size + "px " + FONT;
    var textW = box.w - pad * 2 - symW - 20;

    function measure(sz) {
      ctx.font = sz + "px " + FONT;
      var total = 110;
      items.forEach(function (it) {
        if (it.kind === "image") {
          total += Math.min(it.img.height * (box.w - pad * 2) / it.img.width, 520) + 16;
          return;
        }
        if (it.kind === "header") {
          total += sz * 1.6;
          return;
        }
        var lines = wrapText(ctx, it.label, textW);
        total += Math.max(rowH * (sz / 38), lines.length * sz * 1.18 + 18);
      });
      return total;
    }
    while (size > 24 && measure(size) > box.maxH) {
      size -= 2;
    }
    var height = Math.min(box.maxH, measure(size));
    rowH = 66 * (size / 38);
    ctx.fillStyle = "#fff";
    ctx.fillRect(box.x, box.y, box.w, height);
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 3;
    ctx.strokeRect(box.x, box.y, box.w, height);
    ctx.fillStyle = "#111";
    ctx.font = (size + 8) + "px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(title, box.x + box.w / 2, box.y + 26);

    var yy = box.y + 100;
    items.forEach(function (it) {
      ctx.textAlign = "left";
      if (it.kind === "image") {
        var iw = box.w - pad * 2;
        var ih = Math.min((it.img.height * iw) / it.img.width, 520);
        var scale = Math.min(iw / it.img.width, ih / it.img.height, 2.2);
        ctx.drawImage(it.img, box.x + pad, yy, it.img.width * scale, it.img.height * scale);
        yy += it.img.height * scale + 16;
        return;
      }
      if (it.kind === "header") {
        ctx.font = "bold " + size + "px " + FONT;
        ctx.textBaseline = "top";
        ctx.fillText(it.label, box.x + pad, yy + 6);
        yy += size * 1.6;
        return;
      }
      ctx.font = size + "px " + FONT;
      var lines = wrapText(ctx, it.label, textW);
      var h = Math.max(rowH, lines.length * size * 1.18 + 18);
      drawLegendSymbol(ctx, it, box.x + pad, yy + (h - 48) / 2, symW, 48);
      ctx.fillStyle = "#111";
      ctx.textBaseline = "middle";
      var ty = yy + h / 2 - ((lines.length - 1) * size * 1.18) / 2;
      lines.forEach(function (ln, i) {
        ctx.fillText(ln, box.x + pad + symW + 20, ty + i * size * 1.18);
      });
      yy += h;
    });
    ctx.restore();
    return box.y + height;
  }

  function drawFooter(ctx, x, y, w, lines) {
    ctx.save();
    ctx.fillStyle = "#111";
    ctx.font = "31px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    var yy = y;
    lines.forEach(function (ln) {
      wrapText(ctx, ln, w - 20).forEach(function (part) {
        ctx.fillText(part, x + w / 2, yy);
        yy += 37;
      });
    });
    ctx.restore();
    return yy;
  }

  function drawLogos(ctx, x, y, w, maxH, logos) {
    if (!logos.length) return;
    var gap = 30;
    var widths = logos.map(function (img) { return (img.width / img.height) * maxH; });
    var total = widths.reduce(function (a, b) { return a + b; }, 0) + gap * (logos.length - 1);
    var scale = total > w ? w / total : 1;
    var cx = x + (w - total * scale) / 2;
    logos.forEach(function (img, i) {
      var lw = widths[i] * scale;
      ctx.drawImage(img, cx, y + (maxH - maxH * scale) / 2, lw, maxH * scale);
      cx += lw + gap * scale;
    });
  }

  function drawQuadro(ctx, rows, x, y, w) {
    ctx.save();
    var rowH = 62;
    var headH = 84;
    var h = headH + rowH * (rows.length + 1);
    ctx.fillStyle = "#fff";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = "#111";
    ctx.font = "bold 40px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("QUADRO DE ÁREAS", x + w / 2, y + headH / 2);
    var col = w * 0.72;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + headH);
    ctx.lineTo(x + w, y + headH);
    ctx.moveTo(x + col, y + headH);
    ctx.lineTo(x + col, y + h);
    ctx.stroke();
    ctx.font = "bold 32px " + FONT;
    ctx.fillText("DESCRIÇÃO", x + col / 2, y + headH + rowH / 2);
    ctx.fillText("ÁREA", x + col + (w - col) / 2, y + headH + rowH / 2);
    ctx.font = "31px " + FONT;
    rows.forEach(function (r, i) {
      var yy = y + headH + rowH * (i + 1);
      ctx.beginPath();
      ctx.moveTo(x, yy);
      ctx.lineTo(x + w, yy);
      ctx.stroke();
      ctx.font = (r.bold ? "bold " : "") + "31px " + FONT;
      ctx.fillText(r.label, x + col / 2, yy + rowH / 2);
      ctx.fillText(r.value, x + col + (w - col) / 2, yy + rowH / 2);
    });
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /* Dados                                                               */
  /* ------------------------------------------------------------------ */

  function makeLoader(perFeature, view) {
    var cache = {};
    var notes = [];
    function q(id, bbox) {
      var key = id + "|" + (bbox ? "p" : "f");
      if (!cache[key]) {
        cache[key] = ENV.queryBbox(ENV.get(id), bbox || view.bboxLL, 4000).catch(function () { return null; });
      }
      return cache[key];
    }
    var api = {
      notes: notes,
      hydro: function () {
        if (!cache.hydro) {
          cache.hydro = Promise.all([q("ima_hidro"), q("ima_nascentes"), q("ima_massa")]).then(function (r) {
            var rivers = r[0];
            var src = "IMA/SC";
            if (!rivers) {
              return q("rios_dnit").then(function (d) {
                notes.push("Hidrografia de escala regional (DNIT/IBAMA) — abra pelo servidor local para a base detalhada do IMA/SC.");
                return { rivers: d || emptyFc(), springs: r[1] || emptyFc(), lakes: r[2] || emptyFc(), source: "DNIT/IBAMA" };
              });
            }
            return { rivers: rivers, springs: r[1] || emptyFc(), lakes: r[2] || emptyFc(), source: src };
          });
        }
        return cache.hydro;
      },
      app: function (params) {
        if (!cache.app) {
          cache.app = api.hydro().then(function (h) {
            var frameFeat = turf.bboxPolygon(view.bboxLL);
            var inputs = { rivers: h.rivers, springs: h.springs, lakes: h.lakes };
            return {
              frame: AN.computeApp(frameFeat, inputs, params),
              inside: AN.computeApp(perFeature, inputs, params),
              source: h.source,
            };
          });
        }
        return cache.app;
      },
      ucs: function () {
        if (!cache.ucs) {
          cache.ucs = Promise.all([q("uc_ima_pi"), q("uc_ima_us"), q("uc_za"), q("uc_cnuc")]).then(function (r) {
            var imaOk = r[0] || r[1];
            if (!imaOk) notes.push("UCs estaduais do IMA indisponíveis sem proxy — usado o CNUC/MMA.");
            return { pi: r[0] || emptyFc(), us: r[1] || emptyFc(), za: r[2] || emptyFc(), cnuc: imaOk ? emptyFc() : r[3] || emptyFc(), imaOk: !!imaOk };
          });
        }
        return cache.ucs;
      },
      embargos: function () {
        if (!cache.emb) {
          cache.emb = Promise.all([q("emb_ibama"), q("emb_icmbio"), q("emb_ima")]).then(function (r) {
            var fs = [];
            r.forEach(function (fc) { if (fc) fs = fs.concat(fc.features); });
            return { type: "FeatureCollection", features: fs };
          });
        }
        return cache.emb;
      },
      dem: function () {
        if (!cache.dem) cache.dem = buildDem(perFeature, view.zone).then(function (dem) {
          var der = demDerivatives(dem);
          dem.slope = der.slope;
          dem.shade = der.shade;
          return dem;
        });
        return cache.dem;
      },
    };
    return api;
  }

  function namesOf(fc, fields) {
    var set = {};
    (fc.features || []).forEach(function (f) {
      var p = f.properties || {};
      for (var i = 0; i < fields.length; i += 1) {
        if (p[fields[i]]) {
          set[String(p[fields[i]]).trim()] = true;
          break;
        }
      }
    });
    return Object.keys(set);
  }

  function clipFcToFrame(fc, view) {
    var bb = view.bboxLL;
    return {
      type: "FeatureCollection",
      features: (fc.features || []).filter(function (f) {
        var b = safe(function () { return turf.bbox(f); }, null);
        return b && !(b[2] < bb[0] || b[0] > bb[2] || b[3] < bb[1] || b[1] > bb[3]);
      }),
    };
  }

  function areaInside(perFeature, fc) {
    var parts = [];
    (fc.features || []).forEach(function (f) {
      var g = f.geometry;
      var polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      polys.forEach(function (c) {
        var inter = safe(function () { return turf.intersect(perFeature, turf.polygon(c)); }, null);
        if (inter) parts.push(inter);
      });
    });
    var u = parts.reduce(function (acc, cur) {
      if (!acc) return cur;
      return safe(function () { return turf.union(acc, cur); }, acc);
    }, null);
    return { geom: u, m2: u ? turf.area(u) : 0 };
  }

  /* ------------------------------------------------------------------ */
  /* Temas                                                               */
  /* ------------------------------------------------------------------ */

  var HYDRO_STYLE = { stroke: "#56d6f2", width: 4.5, halo: "rgba(0,60,90,0.55)" };
  var SPRING_STYLE = { fill: "#0ea5e9", stroke: "#fff", radius: 10 };
  var LAKE_STYLE = { fill: "#3b82f6", fillAlpha: 0.45, stroke: "#1d4ed8", width: 2 };
  var APP_STYLE = { fill: "#22c55e", fillAlpha: 0.6, stroke: "#15803d", width: 2 };

  var PER_ITEMS = function (per, fillColor) {
    return [
      { kind: "point", label: "Vértices" },
      { kind: "perimeter", label: per.name ? "Imóvel — " + per.name : "Perímetro do imóvel", color: fillColor, alpha: 0.45 },
    ];
  };

  var THEME_RENDER = {
    localizacao: function (ctx, view, data, per, perFeature) {
      drawGeometry(ctx, view, per.geometry, { fill: "#f5f53a", fillAlpha: 0.42 });
      return Promise.resolve({ legend: PER_ITEMS(per, "#f5f53a"), base: [] });
    },

    hidrografia: function (ctx, view, data, per) {
      return data.hydro().then(function (h) {
        drawFc(ctx, view, clipFcToFrame(h.lakes, view), LAKE_STYLE);
        var rv = clipFcToFrame(h.rivers, view);
        drawRivers(ctx, view, rv, HYDRO_STYLE, true);
        drawFc(ctx, view, clipFcToFrame(h.springs, view), SPRING_STYLE);
        var items = PER_ITEMS(per).concat(riverLegend(rv, view, HYDRO_STYLE.stroke, true));
        if (clipFcToFrame(h.springs, view).features.length) items.push({ kind: "point", label: "Nascentes", color: SPRING_STYLE.fill, stroke: "#fff" });
        if (clipFcToFrame(h.lakes, view).features.length) items.push({ kind: "fill", label: "Massas d'água", color: LAKE_STYLE.fill, alpha: 0.6 });
        return { legend: items, base: ["Hidrografia: " + h.source] };
      });
    },

    app: function (ctx, view, data, per, perFeature, opts) {
      return data.app(opts.appParams).then(function (a) {
        if (a.frame.geometry) drawGeometry(ctx, view, a.frame.geometry, APP_STYLE);
        return data.hydro().then(function (h) {
          var rv = clipFcToFrame(h.rivers, view);
          drawRivers(ctx, view, rv, HYDRO_STYLE, opts.appParams.includeTemporary);
          drawFc(ctx, view, clipFcToFrame(h.springs, view), SPRING_STYLE);
          var p = a.inside.params;
          return {
            legend: PER_ITEMS(per).concat(riverLegend(rv, view, HYDRO_STYLE.stroke, opts.appParams.includeTemporary)).concat([
              { kind: "fill", label: "APP (Lei 12.651/2012) — rios " + p.riverWidth + " m, nascentes " + p.springRadius + " m", color: APP_STYLE.fill, alpha: 0.7 },
            ]),
            base: ["Hidrografia: " + a.source],
            quadro: [
              { label: "Área do imóvel", value: fmtM2(turf.area(perFeature)) },
              { label: "APP no imóvel", value: fmtM2(a.inside.areaHa * 10000) },
            ],
          };
        });
      });
    },

    uc: function (ctx, view, data, per) {
      return data.ucs().then(function (u) {
        var items = [];
        var za = clipFcToFrame(u.za, view);
        var pi = clipFcToFrame(u.pi, view);
        var us = clipFcToFrame(u.us, view);
        var cn = clipFcToFrame(u.cnuc, view);
        drawFc(ctx, view, us, { fill: "#65a30d", fillAlpha: 0.6, stroke: "#365314", width: 2 });
        drawFc(ctx, view, cn, { fill: "#4d7c0f", fillAlpha: 0.6, stroke: "#1a2e05", width: 2 });
        drawFc(ctx, view, pi, { fill: "#4d7c0f", fillAlpha: 0.72, stroke: "#1a2e05", width: 2 });
        drawFc(ctx, view, za, { fill: "#ef4444", fillAlpha: 0.65, stroke: "#7f1d1d", width: 2 });
        function nm(fc, prefix) {
          var names = namesOf(fc, ["nome_uc", "nome", "NOME", "Nome", "NOME_UC"]);
          return prefix + (names.length ? " — " + names.slice(0, 2).join("; ") + (names.length > 2 ? "…" : "") : "");
        }
        if (pi.features.length) items.push({ kind: "fill", label: nm(pi, "UC de Proteção Integral"), color: "#4d7c0f", alpha: 0.8 });
        if (us.features.length) items.push({ kind: "fill", label: nm(us, "UC de Uso Sustentável"), color: "#65a30d", alpha: 0.7 });
        if (cn.features.length) items.push({ kind: "fill", label: nm(cn, "Unidade de Conservação (CNUC)"), color: "#4d7c0f", alpha: 0.7 });
        if (za.features.length) items.push({ kind: "fill", label: nm(za, "Zona de Amortecimento"), color: "#ef4444", alpha: 0.75 });
        if (!items.length) items.push({ kind: "header", label: "Nenhuma UC no enquadramento" });
        return {
          legend: PER_ITEMS(per).concat(items),
          base: [u.imaOk ? "UCs: IMA/SC (GeoSEUC)" : "UCs: CNUC/MMA"],
        };
      });
    },

    restricoes: function (ctx, view, data, per, perFeature, opts) {
      return Promise.all([data.app(opts.appParams), data.ucs(), data.embargos(), data.hydro()]).then(function (r) {
        var a = r[0];
        var u = r[1];
        var emb = r[2];
        var h = r[3];
        var ucAll = { type: "FeatureCollection", features: u.pi.features.concat(u.us.features, u.cnuc.features) };
        drawFc(ctx, view, clipFcToFrame(ucAll, view), { fill: "#4d7c0f", fillAlpha: 0.55, stroke: "#1a2e05", width: 2 });
        drawFc(ctx, view, clipFcToFrame(u.za, view), { fill: "#ef4444", fillAlpha: 0.6, stroke: "#7f1d1d", width: 2 });
        drawFc(ctx, view, clipFcToFrame(emb, view), { fill: "#a855f7", fillAlpha: 0.55, stroke: "#581c87", width: 3 });
        if (a.frame.geometry) drawGeometry(ctx, view, a.frame.geometry, { fill: "#a3e635", fillAlpha: 0.65, stroke: "#4d7c0f", width: 2 });
        var rvR = clipFcToFrame(h.rivers, view);
        drawRivers(ctx, view, rvR, { stroke: "#1d4ed8", width: 5 }, opts.appParams.includeTemporary);

        var perM2 = turf.area(perFeature);
        var appIn = a.inside.geometry ? { type: "Feature", properties: {}, geometry: a.inside.geometry } : null;
        var zaIn = areaInside(perFeature, u.za);
        var ucIn = areaInside(perFeature, ucAll);
        var embIn = areaInside(perFeature, emb);
        var union = [appIn, zaIn.geom, ucIn.geom, embIn.geom].reduce(function (acc, cur) {
          if (!cur) return acc;
          if (!acc) return cur;
          return safe(function () { return turf.union(acc, cur); }, acc);
        }, null);
        var restrM2 = union ? turf.area(union) : 0;

        var items = PER_ITEMS(per).concat(riverLegend(rvR, view, "#1d4ed8", opts.appParams.includeTemporary)).concat([{ kind: "fill", label: "APP", color: "#a3e635", alpha: 0.8 }]);
        if (clipFcToFrame(u.za, view).features.length) items.push({ kind: "fill", label: "Zona de Amortecimento", color: "#ef4444", alpha: 0.7 });
        if (clipFcToFrame(ucAll, view).features.length) items.push({ kind: "fill", label: "Unidade de Conservação", color: "#4d7c0f", alpha: 0.7 });
        if (clipFcToFrame(emb, view).features.length) items.push({ kind: "fill", label: "Área embargada", color: "#a855f7", alpha: 0.7 });

        var quadro = [
          { label: "Área do imóvel", value: fmtM2(perM2) },
          { label: "Área de Preservação Permanente — APP", value: fmtM2(a.inside.areaHa * 10000) },
        ];
        if (zaIn.m2 > 0.5) quadro.push({ label: "Zona de Amortecimento", value: fmtM2(zaIn.m2) });
        if (ucIn.m2 > 0.5) quadro.push({ label: "Unidade de Conservação", value: fmtM2(ucIn.m2) });
        if (embIn.m2 > 0.5) quadro.push({ label: "Área embargada", value: fmtM2(embIn.m2) });
        quadro.push({ label: "Área sem restrições mapeadas", value: fmtM2(Math.max(0, perM2 - restrM2)), bold: true });
        return {
          legend: items,
          base: ["Hidrografia: " + a.source, u.imaOk ? "UCs: IMA/SC" : "UCs: CNUC/MMA", "Embargos: IBAMA/ICMBio/IMA"],
          quadro: quadro,
        };
      });
    },

    decl_graus: function (ctx, view, data, per, perFeature) {
      return data.dem().then(function (dem) {
        var colors = ["#8bd346", "#f2e34c", "#e8784a"];
        var areas = drawRaster(ctx, view, dem, perFeature, function (k) {
          var d = (dem.slope[k] * 180) / Math.PI;
          return d < 25 ? 0 : d < 45 ? 1 : 2;
        }, colors, dem.shade);
        var labels = ["0 – 25°", "25 – 45° (uso restrito, art. 11)", "Acima de 45° (APP, art. 4º, V)"];
        return {
          stats: { kind: "declividade_graus", labels: labels, areas: areas, colors: colors },
          legend: PER_ITEMS(per).concat([{ kind: "header", label: "Declividade em graus" }]).concat(colors.map(function (c, i) {
            return { kind: "fill", label: labels[i] + " — " + fmtM2(areas[i]), color: c, alpha: 0.9 };
          })),
          base: ["MDE: SRTM ~30 m (AWS Terrain Tiles)"],
        };
      });
    },

    decl_pct: function (ctx, view, data, per, perFeature) {
      return data.dem().then(function (dem) {
        var colors = ["#5cc94a", "#8fdc52", "#cdf05c", "#f7d555", "#f2a24b", "#e0603a"];
        var bounds = [3, 8, 20, 45, 75];
        var areas = drawRaster(ctx, view, dem, perFeature, function (k) {
          var p = Math.tan(dem.slope[k]) * 100;
          for (var i = 0; i < bounds.length; i += 1) if (p < bounds[i]) return i;
          return 5;
        }, colors, dem.shade);
        var labels = ["0 – 3% (Plano)", "3 – 8% (Suave ondulado)", "8 – 20% (Ondulado)", "20 – 45% (Forte ondulado)", "45 – 75% (Montanhoso)", "Acima de 75% (Escarpado)"];
        return {
          stats: { kind: "declividade_pct", labels: labels, areas: areas, colors: colors },
          legend: PER_ITEMS(per).concat([{ kind: "header", label: "Declividade em porcentagem" }]).concat(colors.map(function (c, i) {
            return { kind: "fill", label: labels[i] + " — " + fmtM2(areas[i]), color: c, alpha: 0.9 };
          })),
          base: ["MDE: SRTM ~30 m (AWS Terrain Tiles)"],
        };
      });
    },

    hipsometria: function (ctx, view, data, per, perFeature) {
      return data.dem().then(function (dem) {
        var min = Infinity;
        var max = -Infinity;
        for (var k = 0; k < dem.z.length; k += 1) {
          var v = dem.z[k];
          if (!isFinite(v)) continue;
          if (v < min) min = v;
          if (v > max) max = v;
        }
        var stepOpts = [1, 2, 5, 10, 20, 25, 50, 100, 200];
        var step = stepOpts.find(function (s) { return (max - min) / s <= 7; }) || 200;
        var start = Math.floor(min / step) * step;
        var n = Math.max(1, Math.ceil((max - start) / step));
        var palette = ["#fdf3c7", "#f9dca9", "#f5c27a", "#f0a44d", "#dd7a2c", "#b8521a", "#8a3410", "#5f230a"];
        var colors = palette.slice(0, n);
        var areas = drawRaster(ctx, view, dem, perFeature, function (k) {
          var e = dem.z[k];
          if (!isFinite(e)) return -1;
          return Math.min(n - 1, Math.max(0, Math.floor((e - start) / step)));
        }, colors, dem.shade);
        return {
          legend: PER_ITEMS(per).concat([{ kind: "header", label: "Elevação em metros" }]).concat(colors.map(function (c, i) {
            return { kind: "fill", label: (start + i * step) + " – " + (start + (i + 1) * step) + " m", color: c, alpha: 1 };
          })),
          base: ["MDE: SRTM ~30 m (AWS Terrain Tiles)"],
        };
      });
    },

    inundacao: function (ctx, view, data, per, perFeature) {
      return ENV.queryBbox(ENV.get("sgb_inundacao"), view.bboxLL, 4000)
        .catch(function () { return null; })
        .then(function (fc) {
          var items = PER_ITEMS(per);
          if (!fc) {
            items.push({ kind: "header", label: "Serviço do SGB indisponível" });
            return { legend: items, base: ["Suscetibilidade: SGB/CPRM"] };
          }
          var classes = [
            { key: "baixa", label: "Baixa", color: "#55e02a" },
            { key: "média", label: "Média", color: "#f2f23a" },
            { key: "media", label: "Média", color: "#f2f23a" },
            { key: "alta", label: "Alta", color: "#ef5a2a" },
          ];
          var seen = {};
          var areas = {};
          classes.forEach(function (c) {
            var sub = {
              type: "FeatureCollection",
              features: fc.features.filter(function (f) {
                return String((f.properties || {}).classe || "").toLowerCase() === c.key;
              }),
            };
            if (!sub.features.length) return;
            drawFc(ctx, view, sub, { fill: c.color, fillAlpha: 0.55, stroke: "rgba(0,0,0,0.35)", width: 1.5 });
            seen[c.label] = c.color;
            areas[c.label] = (areas[c.label] || 0) + areaInside(perFeature, sub).m2;
          });
          var labels = Object.keys(seen);
          if (!labels.length) {
            items.push({ kind: "header", label: "Sem carta de suscetibilidade do SGB nesta área" });
          } else {
            items.push({ kind: "header", label: "Suscetibilidade a inundação" });
            ["Baixa", "Média", "Alta"].forEach(function (l) {
              if (seen[l]) items.push({ kind: "fill", label: l + " — " + fmtM2(areas[l] || 0) + " no imóvel", color: seen[l], alpha: 0.8 });
            });
          }
          return { legend: items, base: ["Suscetibilidade a inundação: SGB/CPRM"] };
        });
    },

    uso_solo: function (ctx, view, data, per, perFeature) {
      return Promise.all([
        fetchWmsImage(view, "fatma:ft_mapbiomas2018", 2),
        fetchLegendImage("fatma:ft_mapbiomas2018"),
        fetchMapbiomasLegend(),
      ]).then(function (r) {
        var items = PER_ITEMS(per);
        var stats = null;
        if (r[0]) {
          ctx.save();
          ctx.globalAlpha = 0.62;
          ctx.drawImage(r[0], view.frame.x, view.frame.y, view.frame.w, view.frame.h);
          ctx.restore();
          var cls = classifyRaster(r[0], view, per, perFeature, r[2]);
          if (cls) {
            items.push({ kind: "header", label: "Classes de uso e cobertura" });
            cls.frame.forEach(function (c) {
              items.push({
                kind: "fill",
                color: c.color,
                alpha: 0.75,
                label: c.label + (c.inside > 0 ? " — " + fmtM2(c.inside) + " no imóvel" : ""),
              });
            });
            stats = {
              kind: "uso_solo",
              labels: cls.inside.map(function (c) { return c.label; }),
              areas: cls.inside.map(function (c) { return c.inside; }),
              colors: cls.inside.map(function (c) { return c.color; }),
            };
          } else if (r[1]) {
            items.push({ kind: "image", img: r[1] });
          }
        } else {
          items.push({ kind: "header", label: "Camada indisponível (entre com sua conta ou use o iniciar.bat)" });
        }
        return { legend: items, base: ["Uso do solo: MapBiomas 2018 (IMA/SC)"], stats: stats };
      });
    },
  };

  /* ------------------------------------------------------------------ */
  /* Montagem da prancha                                                 */
  /* ------------------------------------------------------------------ */

  function renderSheet(theme, per, perFeature, view, data, ctxInfo, opts) {
    var canvas = document.createElement("canvas");
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    // Canvas em memória comum (CPU): evita que o navegador descarte a prancha
    // da placa de vídeo quando várias folhas grandes são geradas em sequência
    // (isso deixava a imagem inteira preta).
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var fr = view.frame;

    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.strokeStyle = "#9ca3af";
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, PAGE_W - 20, PAGE_H - 20);

    ctx.fillStyle = "#111";
    ctx.font = "bold 104px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    var title = theme.title;
    while (ctx.measureText(title).width > PAGE_W - 200) {
      ctx.font = "bold " + (parseInt(ctx.font.match(/(\d+)px/)[1], 10) - 4) + "px " + FONT;
    }
    ctx.fillText(title, PAGE_W / 2, LAY.titleY);

    ctx.save();
    ctx.beginPath();
    ctx.rect(fr.x, fr.y, fr.w, fr.h);
    ctx.clip();
    ctx.fillStyle = "#dfe7d8";
    ctx.fillRect(fr.x, fr.y, fr.w, fr.h);

    return drawTiles(ctx, view, ESRI)
      .then(function () {
        return THEME_RENDER[theme.id](ctx, view, data, per, perFeature, opts);
      })
      .then(function (res) {
        drawPerimeter(ctx, view, per, { vertices: true, labels: opts.labelVertices });
        if (res.quadro) {
          var qw = 1240;
          drawQuadro(ctx, res.quadro, fr.x + fr.w - qw - 40, fr.y + 40, qw);
        }
        ctx.restore();
        drawGrid(ctx, view);
        ctx.strokeStyle = "#111";
        ctx.lineWidth = 4;
        ctx.strokeRect(fr.x, fr.y, fr.w, fr.h);

        var col = LAY.col;
        var munName = drawInset(ctx, { x: col.x, y: LAY.inset.y, w: col.w, h: LAY.inset.h }, ctxInfo.centroid, ctxInfo.munis);
        var legendBottom = drawLegend(ctx, { x: col.x, y: LAY.legend.y, w: col.w, maxH: LAY.legend.maxH }, "LEGENDA", res.legend);
        var northY = Math.max(legendBottom + 215, 1800);
        drawNorth(ctx, col.x + col.w / 2, northY, 150);
        var scaleY = northY + 150;
        drawScale(ctx, view, col.x + col.w / 2, scaleY, col.w - 120);

        var baseParts = (res.base || []).concat(opts.baseExtra ? [opts.baseExtra] : []);
        var lines = [
          "Projeção Universal Transversa de Mercator,",
          "Datum SIRGAS 2000, Fuso " + view.zone + " Sul.",
          "Base Cartográfica: " + (baseParts.length ? baseParts.join("; ") : "VT GIS") + ".",
        ];
        if (ctxInfo.autor) lines.push("Elaboração: " + ctxInfo.autor);
        if (ctxInfo.registro) lines.push(ctxInfo.registro);
        lines.push("Data: " + new Date().toLocaleDateString("pt-BR"));
        var footY = drawFooter(ctx, col.x, scaleY + 60, col.w, lines);
        var logoH = Math.min(120, PAGE_H - 60 - footY);
        if (logoH > 40) drawLogos(ctx, col.x, PAGE_H - 50 - logoH, col.w, logoH, ctxInfo.logos);

        if (data.notes.length && opts.showNotes !== false) {
          ctx.save();
          ctx.font = "26px " + FONT;
          ctx.fillStyle = "#6b7280";
          ctx.textAlign = "left";
          ctx.textBaseline = "top";
          ctx.fillText("Obs.: " + data.notes[0], fr.x, fr.y + fr.h + 60);
          ctx.restore();
        }
        return { canvas: canvas, municipio: munName };
      });
  }

  /** A prancha começa com fundo branco; se o canto vier transparente/preto, o canvas foi perdido. */
  function sheetLooksBlank(canvas) {
    try {
      var cx = canvas.getContext("2d", { willReadFrequently: true });
      var pts = [[4, 4], [PAGE_W - 5, 4], [4, PAGE_H - 5], [PAGE_W / 2, 30]];
      return pts.every(function (p) {
        var d = cx.getImageData(p[0], p[1], 1, 1).data;
        return d[3] === 0 || (d[0] < 10 && d[1] < 10 && d[2] < 10);
      });
    } catch (e) {
      return false;
    }
  }

  function pause(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  function renderSheetChecked(theme, per, perFeature, view, data, info, opts, attempt) {
    attempt = attempt || 1;
    return renderSheet(theme, per, perFeature, view, data, info, opts).then(function (res) {
      if (!sheetLooksBlank(res.canvas)) return res;
      res.canvas.width = 0;
      res.canvas.height = 0;
      if (attempt >= 3) {
        throw new Error("O navegador ficou sem memória para desenhar esta prancha. Feche outras abas e gere novamente.");
      }
      // Dá tempo para o navegador liberar memória e tenta de novo.
      return pause(800 * attempt).then(function () {
        return renderSheetChecked(theme, per, perFeature, view, data, info, opts, attempt + 1);
      });
    });
  }

  function readCarimbo() {
    var cfg = {};
    try {
      cfg = JSON.parse(localStorage.getItem("vt_gis_carimbo_config") || "{}");
    } catch (e) {
      cfg = {};
    }
    var companies = cfg.companies || [];
    var resps = cfg.responsaveis || [];
    var selEmp = document.getElementById("entregas-carimbo-empresa");
    var selResp = document.getElementById("entregas-carimbo-responsavel");
    var empId = (selEmp && selEmp.value) || cfg.defaultEmpresaId || "";
    var respId = (selResp && selResp.value) || cfg.defaultResponsavelId || "";
    var emp = companies.find(function (c) { return c.id === empId; }) || null;
    var resp = resps.find(function (r) { return r.id === respId; }) || resps[0] || null;
    var logoCompanies = emp ? [emp] : companies;
    var logoUrls = logoCompanies.map(function (c) { return c.logo; }).filter(Boolean).slice(0, 3);
    return Promise.all(logoUrls.map(function (u) { return loadImage(u, false); })).then(function (imgs) {
      var registro = "";
      if (resp) {
        registro = [resp.titulo, resp.crea ? "CREA " + resp.crea : ""].filter(Boolean).join(" — ");
      } else if (emp && emp.crea) {
        registro = "CREA " + emp.crea;
      }
      return {
        autor: resp ? resp.nome : emp ? emp.razaoSocial : "",
        registro: registro,
        logos: imgs.filter(Boolean),
      };
    });
  }

  /**
   * Gera as pranchas.
   * opts: { perimeter, themes: [ids], labelVertices, baseExtra, appParams, onProgress }
   */
  function generate(opts) {
    var per = opts.perimeter;
    var perFeature = AN.perimeterFeature(per.geometry);
    if (!perFeature) return Promise.reject(new Error("Perímetro inválido."));
    var view = makeView(perFeature, LAY.frame);
    var data = makeLoader(perFeature, view);
    var themes = THEMES.filter(function (t) { return opts.themes.indexOf(t.id) !== -1; });
    var centroid = turf.centroid(perFeature).geometry.coordinates;
    var progress = opts.onProgress || function () {};

    return Promise.all([loadMunicipios(), readCarimbo()]).then(function (r) {
      var info = Object.assign({ munis: r[0], centroid: centroid }, r[1]);
      var out = [];
      var chain = Promise.resolve();
      themes.forEach(function (t, i) {
        chain = chain.then(function () {
          progress(i, themes.length, t.label);
          return renderSheetChecked(t, per, perFeature, view, data, info, opts)
            .then(function (res) {
              // Compacta e libera o canvas (várias pranchas em 300 dpi estouram a memória do navegador).
              var c = res.canvas;
              var th = document.createElement("canvas");
              th.width = 420;
              th.height = 297;
              th.getContext("2d").drawImage(c, 0, 0, 420, 297);
              var sheet = {
                theme: t,
                jpeg: c.toDataURL("image/jpeg", 0.92),
                thumb: th.toDataURL("image/jpeg", 0.8),
                municipio: res.municipio,
              };
              c.width = 0;
              c.height = 0;
              out.push(sheet);
            })
            .catch(function (err) {
              out.push({ theme: t, error: err && err.message ? err.message : String(err) });
            });
        });
      });
      return chain.then(function () {
        progress(themes.length, themes.length, "");
        return { sheets: out, notes: data.notes };
      });
    });
  }

  var jsPdfPromise = null;
  function loadJsPdf() {
    if (global.jspdf && global.jspdf.jsPDF) return Promise.resolve(global.jspdf.jsPDF);
    if (!jsPdfPromise) {
      jsPdfPromise = new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
        s.onload = function () { resolve(global.jspdf.jsPDF); };
        s.onerror = function () { reject(new Error("Não foi possível carregar o gerador de PDF.")); };
        document.head.appendChild(s);
      });
    }
    return jsPdfPromise;
  }

  function toPdf(sheets, format) {
    return loadJsPdf().then(function (JsPDF) {
      var size = format === "a3" ? [420, 297] : [297, 210];
      var doc = new JsPDF({ orientation: "landscape", unit: "mm", format: format === "a3" ? "a3" : "a4", compress: true });
      sheets.filter(function (s) { return s.jpeg; }).forEach(function (s, i) {
        if (i > 0) doc.addPage(format === "a3" ? "a3" : "a4", "landscape");
        doc.addImage(s.jpeg, "JPEG", 0, 0, size[0], size[1], undefined, "FAST");
      });
      return doc.output("blob");
    });
  }


  /* ------------------------------------------------------------------ */
  /* Interface (Entregas → Plantas ambientais)                           */
  /* ------------------------------------------------------------------ */

  function initUI(serviceId) {
    var store = global.VTStore;
    var root = document.getElementById("envp-root");
    if (!root || !store) return null;
    var selPer = document.getElementById("envp-perimeter");
    var themesEl = document.getElementById("envp-themes");
    var selFmt = document.getElementById("envp-format");
    var chkLabels = document.getElementById("envp-labels");
    var inpBase = document.getElementById("envp-base");
    var btn = document.getElementById("envp-generate");
    var status = document.getElementById("envp-status");
    var results = document.getElementById("envp-results");
    var badge = document.getElementById("entregas-badge-plantas-amb");
    var lastSheets = null;

    themesEl.innerHTML = THEMES.map(function (t) {
      return (
        '<label class="envp-theme"><input type="checkbox" value="' + t.id + '" checked> <span>' + t.label +
        (t.needsProxy ? ' <em>(servidor local)</em>' : "") + "</span></label>"
      );
    }).join("");

    function esc(t) {
      return String(t || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    function refresh() {
      var list = store.getPerimeters(serviceId).filter(function (p) { return p.geometry && p.geometry.coordinates; });
      var env = store.getServiceEnv(serviceId) || {};
      var cur = selPer.value || env.perimeterId;
      selPer.innerHTML = list.map(function (p) {
        return '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>";
      }).join("");
      if (cur && list.some(function (p) { return p.id === cur; })) selPer.value = cur;
      btn.disabled = !list.length;
      root.classList.toggle("is-empty", !list.length);
    }

    function setStatus(text, kind) {
      status.hidden = !text;
      status.textContent = text || "";
      status.className = "sigef-search__status" + (kind ? " is-" + kind : "");
    }

    function fileBase() {
      return "plantas-ambientais-" + store.getServiceCode(serviceId);
    }

    function download(blob, name) {
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    function renderResults(sheets) {
      var ok = sheets.filter(function (s) { return s.jpeg; });
      if (badge) {
        badge.hidden = !ok.length;
        badge.textContent = ok.length;
      }
      results.hidden = false;
      results.innerHTML =
        '<div class="envp-actions"><button type="button" class="draw-tools-btn" id="envp-pdf">Baixar PDF (' + ok.length + " prancha" + (ok.length === 1 ? "" : "s") + ")</button></div>" +
        '<div class="envp-grid">' +
        sheets.map(function (s, i) {
          if (!s.jpeg) {
            return '<div class="envp-card is-error"><strong>' + esc(s.theme.label) + "</strong><span>Falhou: " + esc(s.error) + "</span></div>";
          }
          return (
            '<div class="envp-card"><img alt="" src="' + s.thumb + '" data-open="' + i + '" title="Abrir em tamanho real">' +
            "<strong>" + esc(s.theme.label) + "</strong>" +
            '<button type="button" class="env-chip-btn" data-png="' + i + '">JPG</button></div>'
          );
        }).join("") +
        "</div>";
      results.querySelector("#envp-pdf").addEventListener("click", function () {
        var b = this;
        b.disabled = true;
        setStatus("Montando PDF…");
        toPdf(sheets, selFmt.value)
          .then(function (blob) {
            download(blob, fileBase() + ".pdf");
            setStatus("");
          })
          .catch(function (err) { setStatus(err.message, "error"); })
          .finally(function () { b.disabled = false; });
      });
      results.querySelectorAll("[data-png]").forEach(function (b) {
        b.addEventListener("click", function () {
          var s = sheets[Number(b.getAttribute("data-png"))];
          fetch(s.jpeg).then(function (r) { return r.blob(); }).then(function (blob) {
            download(blob, fileBase() + "-" + s.theme.id + ".jpg");
          });
        });
      });
      results.querySelectorAll("[data-open]").forEach(function (img) {
        img.addEventListener("click", function () {
          var s = sheets[Number(img.getAttribute("data-open"))];
          var w = window.open("", "_blank");
          if (!w) return;
          w.document.write('<title>' + esc(s.theme.label) + '</title><body style="margin:0;background:#333"><img style="width:100%" src="' + s.jpeg + '"></body>');
          w.document.close();
        });
      });
    }

    btn.addEventListener("click", function () {
      var per = store.getPerimeters(serviceId).find(function (p) { return p.id === selPer.value; });
      var themes = Array.prototype.slice.call(themesEl.querySelectorAll("input:checked")).map(function (i) { return i.value; });
      if (!per || !themes.length) {
        setStatus("Escolha o perímetro e ao menos um tema.", "warn");
        return;
      }
      var env = store.getServiceEnv(serviceId) || {};
      btn.disabled = true;
      results.hidden = true;
      generate({
        perimeter: per,
        themes: themes,
        labelVertices: chkLabels.checked,
        baseExtra: inpBase.value.trim(),
        appParams: { riverWidth: env.riverWidth || 30, lakeWidth: env.lakeWidth || 50, includeTemporary: env.includeTemporary !== false },
        onProgress: function (i, n, label) {
          setStatus(i < n ? "Gerando " + (i + 1) + " de " + n + ": " + label + "…" : "Finalizando…");
        },
      })
        .then(function (res) {
          lastSheets = res.sheets;
          var failed = res.sheets.filter(function (s) { return !s.jpeg; }).length;
          setStatus(
            (res.sheets.length - failed) + " prancha(s) gerada(s)" + (failed ? ", " + failed + " com falha" : "") +
              (res.notes.length ? ". " + res.notes.join(" ") : "."),
            failed ? "warn" : ""
          );
          renderResults(res.sheets);
        })
        .catch(function (err) { setStatus(err.message || String(err), "error"); })
        .finally(function () { btn.disabled = false; });
    });

    document.addEventListener("vt:perimeters-changed", refresh);
    refresh();
    return { refresh: refresh };
  }

  /* ------------------------------------------------------------------ */
  /* Mapas para o relatório (só o mapa, sem carimbo)                     */
  /* ------------------------------------------------------------------ */

  /* Legenda do MapBiomas (cores e nomes das classes), lida do GeoServer do IMA. */
  var MAPBIOMAS_FALLBACK = [
    ["Formação Florestal", "#006400"], ["Mangue", "#687537"], ["Floresta Plantada", "#935132"],
    ["Formação Campestre - Campos", "#B8AF4F"], ["Outra Formação não Florestal", "#BDB76B"], ["Pastagem", "#FFD966"],
    ["Cultivo Anual e Perene - Agricultura", "#D5A6BD"], ["Mosaico de Agricultura ou Pastagem", "#FFEFC3"],
    ["Praia e Duna", "#DD7E6B"], ["Infraestrutura Urbana", "#AF2A2A"], ["Outra Área não Vegetada", "#FF99FF"],
    ["Mineração", "#8A2BE2"], ["Apicum", "#968C46"], ["Rio, Lago e Oceano", "#0000FF"],
  ];
  var mapbiomasLegendCache = null;

  function hexRgb(h) {
    h = String(h || "").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function fetchMapbiomasLegend() {
    if (mapbiomasLegendCache) return mapbiomasLegendCache;
    var url = IMA_WMS + "?service=WMS&version=1.1.1&request=GetLegendGraphic&format=application/json&layer=fatma:ft_mapbiomas2018";
    var entries = [];
    function walk(o) {
      if (!o || typeof o !== "object") return;
      if (Array.isArray(o)) return o.forEach(walk);
      if (o.symbolizers && (o.title || o.name)) {
        o.symbolizers.forEach(function (sy) {
          var k = sy && Object.keys(sy)[0];
          var fill = k && sy[k] && sy[k].fill;
          if (fill) entries.push({ label: String(o.title || o.name).replace(/^[\d.]+\s+/, ""), color: fill });
        });
        return;
      }
      if (o.color && (o.label || o.quantity !== undefined) && /^#?[0-9a-f]{3,6}$/i.test(String(o.color))) {
        entries.push({ label: String(o.label || "Classe " + o.quantity), color: "#" + String(o.color).replace("#", "") });
      }
      Object.keys(o).forEach(function (k) { walk(o[k]); });
    }
    mapbiomasLegendCache = (ENV.proxyAvailable() ? ENV.fetchJson(url, false) : Promise.reject(new Error("sem proxy")))
      .then(function (j) {
        walk(j);
        entries = entries.filter(function (e) { return !/^(nodata|sem dado|no data)/i.test(e.label); });
        if (!entries.length) throw new Error("legenda vazia");
        return entries;
      })
      .catch(function () {
        return MAPBIOMAS_FALLBACK.map(function (e) { return { label: e[0], color: e[1] }; });
      });
    return mapbiomasLegendCache;
  }

  /** Classifica os pixels do raster por cor (legenda) e mede a área de cada classe dentro do imóvel. */
  function classifyRaster(img, view, per, perFeature, legend) {
    try {
      var w = img.naturalWidth || img.width;
      var h = img.naturalHeight || img.height;
      if (!w || !h || !legend || !legend.length) return null;
      var c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      var cx = c.getContext("2d", { willReadFrequently: true });
      cx.drawImage(img, 0, 0, w, h);
      var px = cx.getImageData(0, 0, w, h).data;
      var m = document.createElement("canvas");
      m.width = w;
      m.height = h;
      var mx = m.getContext("2d", { willReadFrequently: true });
      var sx = w / view.frame.w;
      var sy = h / view.frame.h;
      mx.fillStyle = "#000";
      var polys = per.geometry.type === "MultiPolygon" ? per.geometry.coordinates : [per.geometry.coordinates];
      mx.beginPath();
      polys.forEach(function (poly) {
        poly.forEach(function (ring) {
          ring.forEach(function (pt, i) {
            var q = view.px(pt[0], pt[1]);
            var X = (q[0] - view.frame.x) * sx;
            var Y = (q[1] - view.frame.y) * sy;
            if (i) mx.lineTo(X, Y); else mx.moveTo(X, Y);
          });
          mx.closePath();
        });
      });
      mx.fill("evenodd");
      var mask = mx.getImageData(0, 0, w, h).data;
      var pal = legend.map(function (e) { return hexRgb(e.color); });
      var frameCount = legend.map(function () { return 0; });
      var inCount = legend.map(function () { return 0; });
      var inTotal = 0;
      var memo = {};
      for (var i = 0; i < px.length; i += 4) {
        var inside = mask[i + 3] > 127;
        if (inside) inTotal += 1;
        if (px[i + 3] < 100) continue;
        var key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
        var k = memo[key];
        if (k === undefined) {
          var best = -1;
          var bd = 2600;
          for (var j = 0; j < pal.length; j += 1) {
            var dr = px[i] - pal[j][0], dg = px[i + 1] - pal[j][1], db = px[i + 2] - pal[j][2];
            var d = dr * dr + dg * dg + db * db;
            if (d < bd) { bd = d; best = j; }
          }
          k = memo[key] = best;
        }
        if (k < 0) continue;
        frameCount[k] += 1;
        if (inside) inCount[k] += 1;
      }
      c.width = c.height = m.width = m.height = 0;
      var perArea = turf.area(perFeature);
      var totalFrame = frameCount.reduce(function (a, b) { return a + b; }, 0);
      if (!totalFrame) return null;
      var list = legend.map(function (e, j) {
        return {
          label: e.label,
          color: e.color,
          frame: frameCount[j],
          inside: inTotal ? (inCount[j] / inTotal) * perArea : 0,
        };
      });
      return {
        frame: list
          .filter(function (e) { return e.frame / totalFrame > 0.004 || e.inside > 0; })
          .sort(function (a, b) { return b.frame - a.frame; }),
        inside: list
          .filter(function (e) { return e.inside > 0.5; })
          .sort(function (a, b) { return b.inside - a.inside; }),
      };
    } catch (e) {
      return null;
    }
  }

  var MAP_W = 2200;
  var MAP_H = 1800;

  function drawMapOverlays(ctx, view) {
    // Norte (canto superior direito) e escala (canto inferior esquerdo) sobre fundo branco.
    ctx.save();
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(view.frame.w - 110, 120, 82, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(30, view.frame.h - 130, 620, 100);
    ctx.restore();
    drawNorth(ctx, view.frame.w - 110, 135, 120);
    drawScale(ctx, view, 340, view.frame.h - 70, 540);
  }

  function renderMapOnce(theme, per, perFeature, view, data, opts) {
    var canvas = document.createElement("canvas");
    canvas.width = view.frame.w;
    canvas.height = view.frame.h;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#dfe7d8";
    ctx.fillRect(0, 0, view.frame.w, view.frame.h);
    return drawTiles(ctx, view, ESRI)
      .then(function () {
        return THEME_RENDER[theme.id](ctx, view, data, per, perFeature, opts);
      })
      .then(function (res) {
        drawPerimeter(ctx, view, per, {
          vertices: theme.id === "localizacao" && !opts.coverMap,
          labels: theme.id === "localizacao" && !opts.coverMap,
          outward: true,
          numberOnly: false,
          labelSize: 40,
        });
        if (opts.coverMap) {
          var cc = turf.centroid(perFeature).geometry.coordinates;
          var cp = view.px(cc[0], cc[1]);
          var bb = turf.bbox(perFeature);
          var a1 = view.px(bb[0], bb[1]);
          var a2 = view.px(bb[2], bb[3]);
          var rr = Math.max(46, Math.sqrt(Math.pow(a2[0] - a1[0], 2) + Math.pow(a2[1] - a1[1], 2)) / 2 + 26);
          ctx.save();
          ctx.beginPath();
          ctx.arc(cp[0], cp[1], rr, 0, Math.PI * 2);
          ctx.lineWidth = 12;
          ctx.strokeStyle = "rgba(255,255,255,0.9)";
          ctx.stroke();
          ctx.lineWidth = 6;
          ctx.strokeStyle = "#dc2626";
          ctx.stroke();
          ctx.restore();
          haloText(ctx, (per.name || "Imóvel"), cp[0] + rr + 16, cp[1] - rr * 0.6, 40, "#fff", "left", true);
        }
        drawMapOverlays(ctx, view);
        var px = ctx.getImageData(4, 4, 1, 1).data;
        var blank = px[3] === 0 || (px[0] < 10 && px[1] < 10 && px[2] < 10);
        if (blank) throw new Error("blank");
        var jpeg = canvas.toDataURL("image/jpeg", 0.86);
        canvas.width = 0;
        canvas.height = 0;
        return {
          id: theme.id,
          title: theme.label,
          jpeg: jpeg,
          legend: (res && res.legend) || [],
          quadro: (res && res.quadro) || null,
          base: (res && res.base) || [],
          stats: (res && res.stats) || null,
        };
      });
  }

  /**
   * Gera os mapas temáticos usados no relatório ambiental.
   * opts: { perimeter, themes: [ids], appParams, onProgress }
   */
  function renderReportMaps(opts) {
    var per = opts.perimeter;
    var perFeature = AN.perimeterFeature(per.geometry);
    if (!perFeature) return Promise.reject(new Error("Perímetro inválido."));
    var view = makeView(perFeature, { x: 0, y: 0, w: MAP_W, h: MAP_H });
    var data = makeLoader(perFeature, view);
    var themes = THEMES.filter(function (t) { return opts.themes.indexOf(t.id) !== -1; });
    var progress = opts.onProgress || function () {};
    var out = [];
    var chain = Promise.resolve();
    themes.forEach(function (t, i) {
      chain = chain.then(function () {
        progress(i, themes.length, t.label);
        var attempt = function (n) {
          return renderMapOnce(t, per, perFeature, view, data, opts).catch(function (err) {
            if (n < 3 && err && err.message === "blank") {
              return new Promise(function (r) { setTimeout(r, 700 * n); }).then(function () { return attempt(n + 1); });
            }
            throw err;
          });
        };
        return attempt(1)
          .then(function (m) { out.push(m); })
          .catch(function (err) {
            out.push({ id: t.id, title: t.label, error: err && err.message ? err.message : String(err) });
          });
      });
    });
    if (opts.cover) {
      chain = chain.then(function () {
        // Mapa de situação para a capa: enquadramento mais amplo, no formato exato do quadro.
        var ext = turf.bbox(perFeature);
        var diag = turf.distance([ext[0], ext[1]], [ext[2], ext[3]], { units: "meters" });
        var ctxFeature = turf.buffer(perFeature, Math.max(700, diag * 3), { units: "meters" });
        var cv = makeView(ctxFeature, { x: 0, y: 0, w: opts.cover.w, h: opts.cover.h });
        return renderMapOnce({ id: "localizacao", label: "Situação" }, per, perFeature, cv, data, { coverMap: true })
          .then(function (m) { m.id = "capa"; out.push(m); })
          .catch(function () { /* sem mapa de capa */ });
      });
    }
    return chain.then(function () {
      progress(themes.length, themes.length, "");
      return { maps: out, notes: data.notes, view: { zone: view.zone, center: view.center } };
    });
  }

  global.VTEnvPranchas = {
    renderReportMaps: renderReportMaps,
    THEMES: THEMES,
    generate: generate,
    toPdf: toPdf,
    initUI: initUI,
  };
})(window);
