/* Utilidades comuns do VT GIS (datas, prazos, município do imóvel, backup). */
(function (global) {
  "use strict";

  function esc(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function todayIso() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  /** Dias até a data (yyyy-mm-dd). Negativo = atrasado. */
  function daysUntil(isoDate) {
    if (!isoDate) return null;
    var p = String(isoDate).slice(0, 10).split("-");
    var target = new Date(+p[0], +p[1] - 1, +p[2]);
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target - today) / 86400000);
  }

  function formatDate(isoDate) {
    if (!isoDate) return "—";
    var s = String(isoDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      var p = s.split("-");
      return p[2] + "/" + p[1] + "/" + p[0];
    }
    var d = new Date(s);
    if (isNaN(d)) return "—";
    return d.toLocaleDateString("pt-BR");
  }

  function dueLabel(isoDate) {
    var n = daysUntil(isoDate);
    if (n === null) return "";
    if (n < 0) return "atrasado " + -n + (n === -1 ? " dia" : " dias");
    if (n === 0) return "vence hoje";
    if (n === 1) return "vence amanhã";
    return "em " + n + " dias";
  }

  /* ---------- Município a partir de uma coordenada ---------- */

  var munisPromise = null;
  function loadMunicipios() {
    if (!munisPromise) {
      munisPromise = fetch("geojason/_web/Municipios_SC.geojson")
        .then(function (r) {
          return r.ok ? r.json() : null;
        })
        .catch(function () {
          return null;
        });
    }
    return munisPromise;
  }

  function pointInRing(x, y, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function pointInGeometry(x, y, geom) {
    if (!geom) return false;
    var polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
    return polys.some(function (poly) {
      if (!pointInRing(x, y, poly[0])) return false;
      for (var h = 1; h < poly.length; h++) if (pointInRing(x, y, poly[h])) return false;
      return true;
    });
  }

  /** Promise<string|null> com o nome do município de SC que contém o ponto. */
  function municipalityAt(lon, lat) {
    return loadMunicipios().then(function (fc) {
      if (!fc || !fc.features) return null;
      var hit = fc.features.find(function (f) {
        return pointInGeometry(lon, lat, f.geometry);
      });
      return hit ? hit.properties.NM_MUN : null;
    });
  }

  /** Centro aproximado (média dos vértices) de um polígono GeoJSON. */
  function geometryCenter(geometry) {
    if (!geometry || !geometry.coordinates) return null;
    var ring = geometry.type === "MultiPolygon" ? geometry.coordinates[0][0] : geometry.coordinates[0];
    if (!ring || !ring.length) return null;
    var sx = 0, sy = 0, n = 0;
    ring.forEach(function (c) {
      sx += c[0];
      sy += c[1];
      n++;
    });
    return n ? [sx / n, sy / n] : null;
  }

  /** Geometria principal de um serviço (1º perímetro ou geometria antiga). */
  function serviceGeometry(service) {
    if (!service) return null;
    if (Array.isArray(service.perimeters)) {
      var p = service.perimeters.find(function (x) {
        return x.geometry && x.geometry.coordinates;
      });
      if (p) return p.geometry;
    }
    return service.geometry && service.geometry.coordinates ? service.geometry : null;
  }

  /* ---------- Área geodésica (mesmo método do turf.area) ---------- */

  var EARTH_R = 6378137;
  function rad(d) {
    return (d * Math.PI) / 180;
  }
  function ringAreaGeo(coords) {
    var total = 0;
    var n = coords.length;
    if (n <= 2) return 0;
    for (var i = 0; i < n; i++) {
      var lower, middle, upper;
      if (i === n - 2) {
        lower = n - 2; middle = n - 1; upper = 0;
      } else if (i === n - 1) {
        lower = n - 1; middle = 0; upper = 1;
      } else {
        lower = i; middle = i + 1; upper = i + 2;
      }
      var p1 = coords[lower], p2 = coords[middle], p3 = coords[upper];
      total += (rad(p3[0]) - rad(p1[0])) * Math.sin(rad(p2[1]));
    }
    return Math.abs((total * EARTH_R * EARTH_R) / 2);
  }
  function polygonAreaGeo(poly) {
    var a = 0;
    poly.forEach(function (ring, idx) {
      a += idx === 0 ? ringAreaGeo(ring) : -ringAreaGeo(ring);
    });
    return a;
  }
  /** Área em m² de um Polygon/MultiPolygon GeoJSON (graus). */
  function geodesicArea(geometry) {
    if (!geometry || !geometry.coordinates) return 0;
    if (geometry.type === "Polygon") return polygonAreaGeo(geometry.coordinates);
    if (geometry.type === "MultiPolygon") {
      return geometry.coordinates.reduce(function (s, p) {
        return s + polygonAreaGeo(p);
      }, 0);
    }
    return 0;
  }

  function fmtNum(n, dec) {
    if (n === null || n === undefined || isNaN(n)) return "—";
    return Number(n).toLocaleString("pt-BR", { minimumFractionDigits: dec || 0, maximumFractionDigits: dec || 0 });
  }

  function fmtArea(m2) {
    if (m2 === null || m2 === undefined || isNaN(m2)) return "—";
    if (m2 >= 10000) return fmtNum(m2, 2) + " m² (" + fmtNum(m2 / 10000, 4) + " ha)";
    return fmtNum(m2, 2) + " m²";
  }

  /* ---------- Carimbo (empresa / responsável padrão) ---------- */

  function carimboDefaults() {
    try {
      var cfg = JSON.parse(localStorage.getItem("vt_gis_carimbo_config") || "{}");
      var companies = cfg.companies || [];
      var resp = cfg.responsaveis || [];
      var emp = companies.find(function (c) { return c.id === cfg.defaultEmpresaId; }) || companies[0] || null;
      var rt = resp.find(function (r) { return r.id === cfg.defaultResponsavelId; }) || resp[0] || null;
      return { empresa: emp, responsavel: rt };
    } catch (e) {
      return { empresa: null, responsavel: null };
    }
  }

  /* ---------- Backup ---------- */

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 5000);
  }

  function exportBackup() {
    var store = global.VTStore;
    return store.exportBackup().then(function (backup) {
      var json = JSON.stringify(backup);
      var name = "VT_GIS_backup_" + todayIso() + ".json";
      downloadBlob(new Blob([json], { type: "application/json" }), name);
      try {
        localStorage.setItem("vt_gis_last_backup", new Date().toISOString());
      } catch (e) {
        /* ignore */
      }
      return { name: name, bytes: json.length, services: (JSON.parse(backup.localStorage.vt_gis_data_v1 || "{}").services || []).length };
    });
  }

  function importBackupFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        try {
          resolve(JSON.parse(String(r.result || "")));
        } catch (e) {
          reject(new Error("O arquivo não é um JSON válido."));
        }
      };
      r.onerror = function () {
        reject(r.error);
      };
      r.readAsText(file);
    }).then(function (obj) {
      return global.VTStore.importBackup(obj);
    });
  }

  function lastBackupDate() {
    try {
      return localStorage.getItem("vt_gis_last_backup");
    } catch (e) {
      return null;
    }
  }

  global.VTCommon = {
    esc: esc,
    todayIso: todayIso,
    daysUntil: daysUntil,
    formatDate: formatDate,
    dueLabel: dueLabel,
    loadMunicipios: loadMunicipios,
    municipalityAt: municipalityAt,
    geometryCenter: geometryCenter,
    serviceGeometry: serviceGeometry,
    pointInGeometry: pointInGeometry,
    downloadBlob: downloadBlob,
    geodesicArea: geodesicArea,
    fmtNum: fmtNum,
    fmtArea: fmtArea,
    carimboDefaults: carimboDefaults,
    exportBackup: exportBackup,
    importBackupFile: importBackupFile,
    lastBackupDate: lastBackupDate,
  };
})(window);
