/*
 * VT GIS — Módulo Ambiental: análise espacial (Turf.js).
 * Sobreposição imóvel × camadas, distâncias e cálculo de APP (Lei 12.651/2012).
 */
(function (global) {
  "use strict";

  var turf = global.turf;

  /* Faixas de APP para cursos d'água (art. 4º, I). */
  var RIVER_WIDTH_CLASSES = [
    { value: 30, label: "Até 10 m de largura → 30 m" },
    { value: 50, label: "10 a 50 m → 50 m" },
    { value: 100, label: "50 a 200 m → 100 m" },
    { value: 200, label: "200 a 600 m → 200 m" },
    { value: 500, label: "Acima de 600 m → 500 m" },
  ];

  var LAKE_CLASSES = [
    { value: 50, label: "Rural, até 20 ha de espelho → 50 m" },
    { value: 100, label: "Rural, acima de 20 ha → 100 m" },
    { value: 30, label: "Zona urbana → 30 m" },
  ];

  var SPRING_RADIUS = 50;

  function closeRing(ring) {
    if (!ring.length) return ring;
    var a = ring[0];
    var b = ring[ring.length - 1];
    if (a[0] !== b[0] || a[1] !== b[1]) return ring.concat([a]);
    return ring;
  }

  function perimeterFeature(geometry) {
    if (!geometry || !geometry.coordinates) return null;
    if (geometry.type === "MultiPolygon") {
      return turf.multiPolygon(
        geometry.coordinates.map(function (poly) {
          return poly.map(closeRing);
        })
      );
    }
    var rings = geometry.coordinates.map(closeRing).filter(function (r) {
      return r.length >= 4;
    });
    if (!rings.length) return null;
    return turf.polygon(rings);
  }

  /** bbox [w,s,e,n] ampliado em metros. */
  function expandedBbox(feature, meters) {
    var b = turf.bbox(feature);
    var lat = (b[1] + b[3]) / 2;
    var dLat = meters / 111320;
    var dLng = meters / (111320 * Math.cos((lat * Math.PI) / 180));
    return [b[0] - dLng, b[1] - dLat, b[2] + dLng, b[3] + dLat];
  }

  function safe(fn, fallback) {
    try {
      var r = fn();
      return r === undefined ? fallback : r;
    } catch (e) {
      return fallback;
    }
  }

  function polygonParts(geometry) {
    if (!geometry) return [];
    if (geometry.type === "Polygon") return [turf.polygon(geometry.coordinates)];
    if (geometry.type === "MultiPolygon") {
      return geometry.coordinates.map(function (c) {
        return turf.polygon(c);
      });
    }
    return [];
  }

  function intersectPolygon(perimeter, geometry) {
    var parts = polygonParts(geometry);
    var pieces = [];
    parts.forEach(function (p) {
      var inter = safe(function () {
        return turf.intersect(perimeter, p);
      }, null);
      if (inter) pieces.push(inter);
    });
    if (!pieces.length) return null;
    return pieces.reduce(function (acc, cur) {
      if (!acc) return cur;
      return safe(function () {
        return turf.union(acc, cur);
      }, acc);
    }, null);
  }

  function boundaryLines(geometry) {
    var lines = [];
    function addRings(rings) {
      rings.forEach(function (r) {
        if (r.length >= 2) lines.push(turf.lineString(r));
      });
    }
    if (geometry.type === "Polygon") addRings(geometry.coordinates);
    else if (geometry.type === "MultiPolygon") geometry.coordinates.forEach(addRings);
    else if (geometry.type === "LineString") lines.push(turf.lineString(geometry.coordinates));
    else if (geometry.type === "MultiLineString") {
      geometry.coordinates.forEach(function (c) {
        if (c.length >= 2) lines.push(turf.lineString(c));
      });
    }
    return lines;
  }

  function perimeterVertices(perimeter) {
    var pts = [];
    turf.coordEach(perimeter, function (c) {
      pts.push(turf.point(c));
    });
    return pts;
  }

  /** Menor distância (m) entre o perímetro e uma geometria que não o intersecta. */
  function distanceTo(perimeter, geometry) {
    var best = Infinity;
    var verts = perimeterVertices(perimeter);
    if (geometry.type === "Point" || geometry.type === "MultiPoint") {
      var permLines = boundaryLines(perimeter.geometry);
      var pts = geometry.type === "Point" ? [geometry.coordinates] : geometry.coordinates;
      pts.forEach(function (c) {
        permLines.forEach(function (ln) {
          var d = turf.pointToLineDistance(turf.point(c), ln, { units: "meters" });
          if (d < best) best = d;
        });
      });
      return best;
    }
    boundaryLines(geometry).forEach(function (ln) {
      verts.forEach(function (v) {
        var d = turf.pointToLineDistance(v, ln, { units: "meters" });
        if (d < best) best = d;
      });
    });
    // Recíproco: vértices da feição até o contorno do imóvel (pega feições pequenas).
    var permBoundary = boundaryLines(perimeter.geometry);
    var count = 0;
    turf.coordEach(geometry, function (c) {
      if (count++ > 4000) return;
      permBoundary.forEach(function (ln) {
        var d = turf.pointToLineDistance(turf.point(c), ln, { units: "meters" });
        if (d < best) best = d;
      });
    });
    return best;
  }

  /** Comprimento (m) de uma linha dentro do perímetro. */
  function lengthInside(perimeter, geometry) {
    var lines = boundaryLines(geometry);
    var splitter = turf.polygonToLine(perimeter);
    var total = 0;
    var insideParts = [];
    lines.forEach(function (ln) {
      var pieces = safe(function () {
        var fc = turf.lineSplit(ln, splitter);
        return fc.features.length ? fc.features : [ln];
      }, [ln]);
      pieces.forEach(function (seg) {
        var len = turf.length(seg, { units: "meters" });
        if (len <= 0) return;
        var mid = turf.along(seg, len / 2000, { units: "kilometers" });
        if (turf.booleanPointInPolygon(mid, perimeter)) {
          total += len;
          insideParts.push(seg.geometry.coordinates);
        }
      });
    });
    return {
      meters: total,
      geometry: insideParts.length ? { type: "MultiLineString", coordinates: insideParts } : null,
    };
  }

  function pointsInside(perimeter, geometry) {
    var pts = geometry.type === "Point" ? [geometry.coordinates] : geometry.coordinates || [];
    return pts.filter(function (c) {
      return turf.booleanPointInPolygon(turf.point(c), perimeter);
    });
  }

  /**
   * Avalia as feições de uma camada contra o perímetro.
   * Retorna { hits: [...], nearby: [...] } — hits = sobrepõe/está dentro; nearby = até proximityKm.
   */
  function evaluateLayer(layer, fc, perimeter, perimeterAreaM2) {
    var hits = [];
    var nearby = [];
    var proximityM = (layer.proximityKm || 0) * 1000;
    var VT = global.VTEnvLayers;

    fc.features.forEach(function (f) {
      var g = f.geometry;
      var props = f.properties || {};
      var base = {
        name: VT.featureName(layer, props),
        details: VT.featureDetails(layer, props),
        properties: props,
      };

      if (g.type === "Polygon" || g.type === "MultiPolygon") {
        var inter = intersectPolygon(perimeter, g);
        var areaM2 = inter ? turf.area(inter) : 0;
        if (areaM2 > 0.5) {
          hits.push(Object.assign(base, {
            kind: "area",
            areaM2: areaM2,
            pct: perimeterAreaM2 > 0 ? (areaM2 / perimeterAreaM2) * 100 : 0,
            geometry: inter.geometry,
          }));
          return;
        }
        if (proximityM > 0) {
          var d = safe(function () { return distanceTo(perimeter, g); }, Infinity);
          if (d <= proximityM) nearby.push(Object.assign(base, { kind: "near", distanceM: d }));
        }
        return;
      }

      if (g.type === "LineString" || g.type === "MultiLineString") {
        var li = safe(function () { return lengthInside(perimeter, g); }, { meters: 0 });
        if (li.meters > 0.5) {
          hits.push(Object.assign(base, { kind: "length", lengthM: li.meters, geometry: li.geometry }));
          return;
        }
        if (proximityM > 0) {
          var dl = safe(function () { return distanceTo(perimeter, g); }, Infinity);
          if (dl <= proximityM) nearby.push(Object.assign(base, { kind: "near", distanceM: dl }));
        }
        return;
      }

      if (g.type === "Point" || g.type === "MultiPoint") {
        var inside = pointsInside(perimeter, g);
        if (inside.length) {
          hits.push(Object.assign(base, {
            kind: "point",
            count: inside.length,
            geometry: { type: "MultiPoint", coordinates: inside },
          }));
          return;
        }
        if (proximityM > 0) {
          var dp = safe(function () { return distanceTo(perimeter, g); }, Infinity);
          if (dp <= proximityM) nearby.push(Object.assign(base, { kind: "near", distanceM: dp }));
        }
      }
    });

    // Agrupa acertos com o mesmo nome (ex.: polígonos fragmentados da mesma UC).
    var merged = {};
    var order = [];
    hits.forEach(function (h) {
      var key = h.kind + "|" + h.name;
      if (!merged[key]) {
        merged[key] = h;
        order.push(key);
        return;
      }
      var m = merged[key];
      if (h.kind === "area") {
        m.areaM2 += h.areaM2;
        m.pct += h.pct;
      } else if (h.kind === "length") {
        m.lengthM += h.lengthM;
      } else if (h.kind === "point") {
        m.count += h.count;
      }
      m.extraGeometries = (m.extraGeometries || []).concat([h.geometry]);
    });
    var nearMap = {};
    nearby.forEach(function (n) {
      if (merged["area|" + n.name] || merged["length|" + n.name] || merged["point|" + n.name]) return;
      if (!nearMap[n.name] || nearMap[n.name].distanceM > n.distanceM) nearMap[n.name] = n;
    });

    return {
      hits: order.map(function (k) { return merged[k]; }),
      nearby: Object.keys(nearMap)
        .map(function (k) { return nearMap[k]; })
        .sort(function (a, b) { return a.distanceM - b.distanceM; }),
    };
  }

  /* ---------------- APP ---------------- */

  function collectLines(fc, clipBbox) {
    var coords = [];
    (fc.features || []).forEach(function (f) {
      var g = f.geometry;
      var list = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
      list.forEach(function (c) {
        if (c.length < 2) return;
        var clipped = safe(function () {
          return turf.bboxClip(turf.lineString(c), clipBbox).geometry;
        }, null);
        if (!clipped) return;
        if (clipped.type === "LineString" && clipped.coordinates.length >= 2) coords.push(clipped.coordinates);
        if (clipped.type === "MultiLineString") {
          clipped.coordinates.forEach(function (cc) {
            if (cc.length >= 2) coords.push(cc);
          });
        }
      });
    });
    return coords;
  }

  function collectPoints(fc) {
    var pts = [];
    (fc.features || []).forEach(function (f) {
      var g = f.geometry;
      if (g.type === "Point") pts.push(g.coordinates);
      if (g.type === "MultiPoint") pts = pts.concat(g.coordinates);
    });
    return pts;
  }

  function collectPolygons(fc) {
    var polys = [];
    (fc.features || []).forEach(function (f) {
      polygonParts(f.geometry).forEach(function (p) {
        polys.push(p);
      });
    });
    return polys;
  }

  function unionAll(list) {
    return list.reduce(function (acc, cur) {
      if (!cur) return acc;
      if (!acc) return cur;
      return safe(function () { return turf.union(acc, cur); }, acc);
    }, null);
  }

  /**
   * Calcula a APP dentro do imóvel.
   * inputs: { rivers: FC, springs: FC, lakes: FC }
   * params: { riverWidth: 30, lakeWidth: 50 }
   */
  function computeApp(perimeter, inputs, params) {
    var riverW = Number(params.riverWidth) || 30;
    var lakeW = Number(params.lakeWidth) || 50;
    var clip = expandedBbox(perimeter, Math.max(riverW, lakeW, SPRING_RADIUS) + 50);
    var parts = { rios: null, nascentes: null, lagos: null };
    var stats = { rios: 0, nascentes: 0, lagos: 0 };

    var riverFc = inputs.rivers || { features: [] };
    if (params.includeTemporary === false) {
      riverFc = {
        type: "FeatureCollection",
        features: riverFc.features.filter(function (f) {
          return !isTemporary(f);
        }),
      };
    }
    var lines = collectLines(riverFc, clip);
    if (lines.length) {
      var riverBuf = safe(function () {
        return turf.buffer(turf.multiLineString(lines), riverW, { units: "meters", steps: 8 });
      }, null);
      parts.rios = riverBuf;
      stats.rios = lines.length;
    }

    var springs = collectPoints(inputs.springs || { features: [] }).filter(function (c) {
      return c[0] >= clip[0] && c[0] <= clip[2] && c[1] >= clip[1] && c[1] <= clip[3];
    });
    if (springs.length) {
      parts.nascentes = safe(function () {
        return turf.buffer(turf.multiPoint(springs), SPRING_RADIUS, { units: "meters", steps: 16 });
      }, null);
      stats.nascentes = springs.length;
    }

    var lakes = collectPolygons(inputs.lakes || { features: [] }).filter(function (p) {
      return safe(function () { return turf.booleanIntersects(p, turf.bboxPolygon(clip)); }, false);
    });
    if (lakes.length) {
      var lakeUnion = unionAll(lakes);
      var lakeBuf = safe(function () {
        return turf.buffer(lakeUnion, lakeW, { units: "meters", steps: 8 });
      }, null);
      if (lakeBuf) {
        parts.lagos = safe(function () { return turf.difference(lakeBuf, lakeUnion); }, lakeBuf);
      }
      stats.lagos = lakes.length;
    }

    function inside(feature) {
      if (!feature) return null;
      return intersectPolygon(perimeter, feature.geometry);
    }

    var insideParts = {
      rios: inside(parts.rios),
      nascentes: inside(parts.nascentes),
      lagos: inside(parts.lagos),
    };
    var total = unionAll([insideParts.rios, insideParts.nascentes, insideParts.lagos]);

    function ha(f) {
      return f ? turf.area(f) / 10000 : 0;
    }

    return {
      geometry: total ? total.geometry : null,
      areaHa: ha(total),
      byType: {
        rios: ha(insideParts.rios),
        nascentes: ha(insideParts.nascentes),
        lagos: ha(insideParts.lagos),
      },
      counts: stats,
      params: { riverWidth: riverW, lakeWidth: lakeW, springRadius: SPRING_RADIUS, includeTemporary: params.includeTemporary !== false },
    };
  }

  /** Trecho de drenagem temporário/intermitente (EDGV: regime 3 ou 4). */
  function isTemporary(f) {
    var p = (f && f.properties) || {};
    var r = p.htd_regime !== undefined ? p.htd_regime : p.regime !== undefined ? p.regime : p.Regime;
    if (r === 3 || r === 4 || r === "3" || r === "4") return true;
    return typeof r === "string" && /tempor|intermit/i.test(r);
  }

  global.VTEnvAnalysis = {
    isTemporary: isTemporary,
    RIVER_WIDTH_CLASSES: RIVER_WIDTH_CLASSES,
    LAKE_CLASSES: LAKE_CLASSES,
    SPRING_RADIUS: SPRING_RADIUS,
    perimeterFeature: perimeterFeature,
    expandedBbox: expandedBbox,
    evaluateLayer: evaluateLayer,
    computeApp: computeApp,
  };
})(window);
