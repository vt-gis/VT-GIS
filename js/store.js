(function (global) {
  "use strict";

  var STORAGE_KEY = "vt_gis_data_v1";
  var AUTH_KEY = "vt_gis_auth_session";
  var DB_NAME = "vt_gis_files";
  var DB_VERSION = 1;

  /* Tipos antigos (mantidos para compatibilidade). */
  var SERVICE_TYPES = ["Georreferenciamento", "CAR", "Laudo técnico", "Regularização", "Outro"];

  var PROCESS_TYPES = [
    { id: "georref", label: "Georreferenciamento (SIGEF)" },
    { id: "retificacao", label: "Retificação de área" },
    { id: "usucapiao", label: "Usucapião" },
    { id: "reurb", label: "REURB" },
    { id: "desmembramento", label: "Desmembramento / Unificação" },
    { id: "licenciamento", label: "Licenciamento ambiental" },
    { id: "laudo", label: "Laudo / Due diligence" },
    { id: "outro", label: "Outro" },
  ];

  var STAGES = [
    { id: "orcamento", label: "Orçamento", color: "#94a3b8" },
    { id: "contratado", label: "Contratado", color: "#6366f1" },
    { id: "campo", label: "Campo", color: "#0ea5e9" },
    { id: "escritorio", label: "Escritório", color: "#14b8a6" },
    { id: "protocolado", label: "Protocolado", color: "#f59e0b" },
    { id: "exigencias", label: "Exigências", color: "#ef4444" },
    { id: "concluido", label: "Concluído", color: "#22c55e" },
  ];

  var LEGACY_TYPE_MAP = {
    Georreferenciamento: "georref",
    CAR: "licenciamento",
    "Laudo técnico": "laudo",
    Regularização: "retificacao",
  };

  function processTypeLabel(id) {
    var t = PROCESS_TYPES.find(function (p) { return p.id === id; });
    return t ? t.label : "Outro";
  }

  function stageInfo(id) {
    return STAGES.find(function (s) { return s.id === id; }) || STAGES[1];
  }

  function normalizeService(s) {
    if (!s.processType) s.processType = LEGACY_TYPE_MAP[s.type] || "outro";
    if (!s.stage) s.stage = "contratado";
    if (s.dueDate === undefined) s.dueDate = null;
    return s;
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { clients: [], services: [] };
      var data = JSON.parse(raw);
      return {
        clients: Array.isArray(data.clients) ? data.clients : [],
        services: Array.isArray(data.services) ? data.services.map(normalizeService) : [],
      };
    } catch (err) {
      console.error("VT GIS store", err);
      return { clients: [], services: [] };
    }
  }

  function save(data) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      alert(
        "Não foi possível salvar: o armazenamento do navegador está cheio.\n" +
          "Faça um backup no Dashboard e remova serviços ou arquivos antigos."
      );
      throw err;
    }
    try {
      global.dispatchEvent(new CustomEvent("vt:data-changed"));
    } catch (e) {
      /* ignore */
    }
  }

  function cloud() {
    return global.VTCloud && global.VTCloud.user && global.VTCloud.user() ? global.VTCloud : null;
  }

  function uid(prefix) {
    return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function findService(data, serviceId) {
    return data.services.find(function (s) {
      return s.id === serviceId;
    }) || null;
  }

  /* ---------------- IndexedDB (arquivos e dados grandes) ---------------- */

  var dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error("IndexedDB indisponível neste navegador"));
        return;
      }
      var req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("files")) db.createObjectStore("files");
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      };
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
    return dbPromise;
  }

  function idbRequest(storeName, mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(storeName, mode);
        var st = tx.objectStore(storeName);
        var req = fn(st);
        var result;
        if (req) {
          req.onsuccess = function () {
            result = req.result;
          };
        }
        tx.oncomplete = function () {
          resolve(result);
        };
        tx.onerror = function () {
          reject(tx.error);
        };
        tx.onabort = function () {
          reject(tx.error);
        };
      });
    });
  }

  function idbGet(storeName, key) {
    return idbRequest(storeName, "readonly", function (st) {
      return st.get(key);
    });
  }
  function idbPut(storeName, key, value) {
    return idbRequest(storeName, "readwrite", function (st) {
      return st.put(value, key);
    });
  }
  function idbDel(storeName, key) {
    return idbRequest(storeName, "readwrite", function (st) {
      return st.delete(key);
    });
  }
  function idbKeys(storeName) {
    return idbRequest(storeName, "readonly", function (st) {
      return st.getAllKeys();
    });
  }
  function idbClear(storeName) {
    return idbRequest(storeName, "readwrite", function (st) {
      return st.clear();
    });
  }

  function base64ToBlob(b64, mime) {
    var bin = atob(b64 || "");
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || "application/octet-stream" });
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result || "");
        resolve(s.indexOf(",") >= 0 ? s.split(",")[1] : s);
      };
      r.onerror = function () {
        reject(r.error);
      };
      r.readAsDataURL(blob);
    });
  }

  /** Move documentos antigos (base64 dentro do localStorage) para o IndexedDB. */
  var migration = null;
  function migrateDocuments() {
    if (migration) return migration;
    var data = load();
    var pending = [];
    data.services.forEach(function (s) {
      (s.documents || []).forEach(function (d) {
        if (d.data) pending.push({ service: s.id, doc: d });
      });
    });
    if (!pending.length) {
      migration = Promise.resolve(0);
      return migration;
    }
    migration = Promise.all(
      pending.map(function (p) {
        return idbPut("files", p.doc.id, base64ToBlob(p.doc.data, p.doc.mimeType));
      })
    )
      .then(function () {
        var fresh = load();
        fresh.services.forEach(function (s) {
          (s.documents || []).forEach(function (d) {
            if (d.data) {
              delete d.data;
              d.stored = "idb";
            }
          });
        });
        save(fresh);
        return pending.length;
      })
      .catch(function (err) {
        console.warn("VT GIS: migração de documentos não concluída", err);
        migration = null;
        return 0;
      });
    return migration;
  }

  function vtLocalKeys() {
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf("vt_") === 0 && k !== AUTH_KEY && !/^vt_gis_(owner|cloud_)/.test(k)) keys.push(k);
    }
    return keys;
  }

  var store = {
    SERVICE_TYPES: SERVICE_TYPES,
    PROCESS_TYPES: PROCESS_TYPES,
    STAGES: STAGES,
    processTypeLabel: processTypeLabel,
    stageInfo: stageInfo,

    getClients: function () {
      return load().clients.slice().sort(function (a, b) {
        return a.name.localeCompare(b.name, "pt-BR");
      });
    },

    getServices: function () {
      return load().services.slice();
    },

    getServiceById: function (serviceId) {
      return findService(load(), serviceId);
    },

    getClientById: function (clientId) {
      return load().clients.find(function (c) {
        return c.id === clientId;
      }) || null;
    },

    updateClient: function (clientId, updates) {
      var data = load();
      var c = data.clients.find(function (x) { return x.id === clientId; });
      if (!c) return null;
      ["name", "cpfCnpj", "phone", "email", "notes"].forEach(function (k) {
        if (updates[k] !== undefined) c[k] = String(updates[k] || "").trim();
      });
      if (!c.name) return null;
      save(data);
      return c;
    },

    deleteClient: function (clientId) {
      var data = load();
      if (data.services.some(function (s) { return s.clientId === clientId; })) return false;
      data.clients = data.clients.filter(function (c) { return c.id !== clientId; });
      save(data);
      return true;
    },

    getServiceCode: function (serviceId) {
      var services = load().services.slice().sort(function (a, b) {
        return new Date(a.createdAt) - new Date(b.createdAt);
      });
      var index = services.findIndex(function (s) {
        return s.id === serviceId;
      });
      if (index < 0) return "SRV-0000";
      return "SRV-" + String(index + 1).padStart(4, "0");
    },

    addClient: function (name, cpfCnpj) {
      var trimmed = (name || "").trim();
      if (!trimmed) return null;
      var data = load();
      var client = {
        id: uid("cli"),
        name: trimmed,
        cpfCnpj: (cpfCnpj || "").trim(),
        createdAt: new Date().toISOString(),
      };
      data.clients.push(client);
      save(data);
      return client;
    },

    findClientByName: function (name) {
      var normalized = (name || "").trim().toLowerCase();
      if (!normalized) return null;
      return load().clients.find(function (c) {
        return c.name.toLowerCase() === normalized;
      }) || null;
    },

    addService: function (payload) {
      var data = load();
      var now = new Date().toISOString();
      var service = normalizeService({
        id: uid("srv"),
        clientId: payload.clientId,
        type: payload.type || "Outro",
        processType: payload.processType || null,
        stage: payload.stage || "contratado",
        dueDate: payload.dueDate || null,
        municipality: (payload.municipality || "").trim(),
        name: (payload.name || "").trim() || "Serviço",
        notes: (payload.notes || "").trim(),
        geometry: payload.geometry || null,
        documents: [],
        stageHistory: [{ stage: payload.stage || "contratado", date: now }],
        createdAt: now,
        updatedAt: now,
      });
      data.services.push(service);
      save(data);
      return service;
    },

    /** Atualiza campos gerais do serviço (nome, tipo de processo, etapa, prazo, município, observações). */
    updateService: function (serviceId, updates) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service) return null;
      if (updates.name !== undefined) service.name = String(updates.name || "").trim() || service.name;
      if (updates.processType !== undefined) service.processType = updates.processType || "outro";
      if (updates.dueDate !== undefined) service.dueDate = updates.dueDate || null;
      if (updates.municipality !== undefined) service.municipality = String(updates.municipality || "").trim();
      if (updates.notes !== undefined) service.notes = String(updates.notes || "").trim();
      if (updates.stage !== undefined && updates.stage !== service.stage) {
        service.stage = updates.stage;
        if (!Array.isArray(service.stageHistory)) service.stageHistory = [];
        service.stageHistory.push({ stage: updates.stage, date: new Date().toISOString() });
      }
      service.updatedAt = new Date().toISOString();
      save(data);
      return service;
    },

    /** Dados de módulos (registral, urbanístico…) gravados dentro do serviço. */
    getModuleData: function (serviceId, key) {
      var service = findService(load(), serviceId);
      return service && service.modules && service.modules[key] ? service.modules[key] : null;
    },

    setModuleData: function (serviceId, key, value) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service) return null;
      if (!service.modules) service.modules = {};
      service.modules[key] = value;
      service.updatedAt = new Date().toISOString();
      save(data);
      return value;
    },

    updateServiceGeometry: function (serviceId, geometry) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service) return null;
      service.geometry = geometry;
      save(data);
      return service;
    },

    getPerimeters: function (serviceId) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service) return [];
      if (!Array.isArray(service.perimeters)) service.perimeters = [];
      if (!service.perimeters.length && service.geometry && service.geometry.coordinates) {
        service.perimeters.push({
          id: uid("per"),
          name: "Perímetro principal",
          geometry: service.geometry,
          visible: true,
          createdAt: new Date().toISOString(),
        });
        save(data);
      }
      return service.perimeters.slice();
    },

    addPerimeter: function (serviceId, payload) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service) return null;
      if (!Array.isArray(service.perimeters)) service.perimeters = [];

      var perimeter = {
        id: uid("per"),
        name: (payload.name || "").trim() || "Perímetro",
        geometry: payload.geometry || null,
        visible: payload.visible !== false,
        createdAt: new Date().toISOString(),
      };
      service.perimeters.push(perimeter);
      if (service.perimeters.length === 1 && perimeter.geometry) {
        service.geometry = perimeter.geometry;
      }
      save(data);
      return perimeter;
    },

    updatePerimeter: function (serviceId, perimeterId, updates) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service || !Array.isArray(service.perimeters)) return null;
      var perimeter = service.perimeters.find(function (p) {
        return p.id === perimeterId;
      });
      if (!perimeter) return null;
      if (updates.name !== undefined) perimeter.name = (updates.name || "").trim() || perimeter.name;
      if (updates.visible !== undefined) perimeter.visible = !!updates.visible;
      if (updates.geometry !== undefined) perimeter.geometry = updates.geometry;
      if (updates.memorialText !== undefined) {
        perimeter.memorialText = updates.memorialText;
        perimeter.memorialCustom = updates.memorialCustom !== undefined ? !!updates.memorialCustom : !!updates.memorialText;
      }
      if (updates.memorialCustom !== undefined) perimeter.memorialCustom = !!updates.memorialCustom;
      if (updates.generalNotes !== undefined) {
        perimeter.generalNotes = Array.isArray(updates.generalNotes) ? updates.generalNotes : [];
      }
      if (service.perimeters[0] && service.perimeters[0].id === perimeterId && perimeter.geometry) {
        service.geometry = perimeter.geometry;
      }
      save(data);
      return perimeter;
    },

    deletePerimeter: function (serviceId, perimeterId) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service || !Array.isArray(service.perimeters)) return false;
      var before = service.perimeters.length;
      service.perimeters = service.perimeters.filter(function (p) {
        return p.id !== perimeterId;
      });
      if (service.perimeters.length === before) return false;
      service.geometry =
        service.perimeters.length && service.perimeters[0].geometry ? service.perimeters[0].geometry : null;
      save(data);
      return true;
    },

    deleteService: function (serviceId) {
      var data = load();
      var service = findService(data, serviceId);
      if (service) {
        (service.documents || []).forEach(function (d) {
          idbDel("files", d.id).catch(function () {});
          if (cloud()) cloud().deleteFile(d.id).catch(function () {});
        });
      }
      data.services = data.services.filter(function (s) {
        return s.id !== serviceId;
      });
      save(data);
    },

    getServiceEnv: function (serviceId) {
      var service = findService(load(), serviceId);
      return service && service.env ? service.env : null;
    },

    updateServiceEnv: function (serviceId, env) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service) return null;
      service.env = env;
      save(data);
      return service.env;
    },

    /* ---------------- Documentos (arquivo no IndexedDB, ficha no localStorage) ---------------- */

    getDocuments: function (serviceId) {
      var service = findService(load(), serviceId);
      if (!service) return [];
      return (service.documents || []).map(function (d) {
        var copy = Object.assign({}, d);
        delete copy.data;
        return copy;
      });
    },

    /** payload: { name, mimeType, size, blob (File/Blob) | data (base64), category }. Retorna Promise<doc>. */
    addDocument: function (serviceId, payload) {
      var blob = payload.blob || (payload.data ? base64ToBlob(payload.data, payload.mimeType) : null);
      if (!blob) return Promise.reject(new Error("Arquivo vazio"));
      var doc = {
        id: uid("doc"),
        name: (payload.name || "").trim() || "Documento",
        mimeType: payload.mimeType || blob.type || "application/octet-stream",
        size: payload.size || blob.size || 0,
        category: payload.category || "",
        stored: "idb",
        createdAt: new Date().toISOString(),
      };
      return idbPut("files", doc.id, blob)
        .then(function () {
          if (!cloud()) return;
          return cloud().uploadFile(doc.id, blob).catch(function (err) {
            idbDel("files", doc.id).catch(function () {});
            throw new Error("não foi possível enviar para a nuvem (" + (err && err.message ? err.message : err) + ")");
          });
        })
        .then(function () {
        var data = load();
        var service = findService(data, serviceId);
        if (!service) throw new Error("Serviço não encontrado");
        if (!Array.isArray(service.documents)) service.documents = [];
        service.documents.push(doc);
        save(data);
        return doc;
      });
    },

    updateDocument: function (serviceId, documentId, updates) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service) return null;
      var doc = (service.documents || []).find(function (d) { return d.id === documentId; });
      if (!doc) return null;
      if (updates.name !== undefined) doc.name = String(updates.name || "").trim() || doc.name;
      if (updates.category !== undefined) doc.category = updates.category || "";
      save(data);
      return doc;
    },

    /** Promise<Blob|null> */
    getDocumentBlob: function (serviceId, documentId) {
      var service = findService(load(), serviceId);
      var doc = service && (service.documents || []).find(function (d) { return d.id === documentId; });
      if (!doc) return Promise.resolve(null);
      if (doc.data) return Promise.resolve(base64ToBlob(doc.data, doc.mimeType));
      return idbGet("files", documentId).then(function (blob) {
        if (blob) return blob;
        if (!cloud()) return null;
        return cloud().downloadFile(documentId).then(function (remote) {
          if (remote) idbPut("files", documentId, remote).catch(function () {});
          return remote || null;
        });
      });
    },

    deleteDocument: function (serviceId, documentId) {
      var data = load();
      var service = findService(data, serviceId);
      if (!service || !Array.isArray(service.documents)) return false;
      var before = service.documents.length;
      service.documents = service.documents.filter(function (d) {
        return d.id !== documentId;
      });
      if (service.documents.length === before) return false;
      save(data);
      idbDel("files", documentId).catch(function () {});
      if (cloud()) cloud().deleteFile(documentId).catch(function () {});
      return true;
    },

    migrateDocuments: migrateDocuments,

    /* ---------------- Dados grandes de configuração (ex.: zoneamento municipal) ---------------- */

    kvGet: function (key) {
      return idbGet("kv", key).then(function (v) {
        if (v !== undefined && v !== null) return v;
        if (!cloud()) return v;
        return cloud().kvGet(key).then(function (remote) {
          if (remote !== null && remote !== undefined) idbPut("kv", key, remote).catch(function () {});
          return remote;
        });
      });
    },
    kvSet: function (key, value) {
      return idbPut("kv", key, value).then(function () {
        if (cloud()) return cloud().kvSet(key, value);
      });
    },
    kvDel: function (key) {
      return idbDel("kv", key).then(function () {
        if (cloud()) return cloud().kvDel(key);
      });
    },
    kvKeys: function () {
      return idbKeys("kv");
    },

    /* Usados pela sincronização inicial com a nuvem. */
    _localFiles: function () {
      return idbKeys("files").then(function (keys) {
        return Promise.all(
          (keys || []).map(function (k) {
            return idbGet("files", k).then(function (b) {
              return b ? { id: k, blob: b } : null;
            });
          })
        ).then(function (l) {
          return l.filter(Boolean);
        });
      });
    },
    _localKv: function () {
      return idbKeys("kv").then(function (keys) {
        return Promise.all(
          (keys || []).map(function (k) {
            return idbGet("kv", k).then(function (v) {
              return { key: k, value: v };
            });
          })
        );
      });
    },

    /* ---------------- Backup ---------------- */

    /** Uso aproximado do armazenamento. Promise<{ localBytes, usage, quota }> */
    storageUsage: function () {
      var localBytes = 0;
      vtLocalKeys().forEach(function (k) {
        localBytes += (localStorage.getItem(k) || "").length * 2;
      });
      var est =
        global.navigator && navigator.storage && navigator.storage.estimate
          ? navigator.storage.estimate()
          : Promise.resolve({});
      return est.then(function (e) {
        return { localBytes: localBytes, usage: e.usage || 0, quota: e.quota || 0 };
      });
    },

    /** Gera o objeto de backup completo (dados, carimbo, arquivos e camadas). */
    exportBackup: function () {
      var local = {};
      return migrateDocuments()
        .then(function () {
          vtLocalKeys().forEach(function (k) {
            local[k] = localStorage.getItem(k);
          });
          return Promise.all([idbKeys("files"), idbKeys("kv")]);
        })
        .then(function (keys) {
          var fileJobs = (keys[0] || []).map(function (k) {
            return idbGet("files", k).then(function (blob) {
              if (!blob) return null;
              return blobToBase64(blob).then(function (b64) {
                return { id: k, mimeType: blob.type, data: b64 };
              });
            });
          });
          var kvJobs = (keys[1] || []).map(function (k) {
            return idbGet("kv", k).then(function (v) {
              return { key: k, value: v };
            });
          });
          return Promise.all([Promise.all(fileJobs), Promise.all(kvJobs)]);
        })
        .then(function (res) {
          return {
            app: "VT GIS",
            format: "vt-gis-backup",
            version: 2,
            exportedAt: new Date().toISOString(),
            localStorage: local,
            files: res[0].filter(Boolean),
            kv: res[1],
          };
        });
    },

    /** Substitui TODOS os dados deste navegador pelo conteúdo do backup. */
    importBackup: function (backup) {
      if (!backup || backup.format !== "vt-gis-backup" || !backup.localStorage) {
        return Promise.reject(new Error("Arquivo não é um backup do VT GIS."));
      }
      return Promise.all([idbClear("files"), idbClear("kv")])
        .then(function () {
          vtLocalKeys().forEach(function (k) {
            localStorage.removeItem(k);
          });
          Object.keys(backup.localStorage).forEach(function (k) {
            if (k === AUTH_KEY) return;
            localStorage.setItem(k, backup.localStorage[k]);
          });
          var jobs = (backup.files || []).map(function (f) {
            var blob = base64ToBlob(f.data, f.mimeType);
            return idbPut("files", f.id, blob).then(function () {
              if (cloud()) return cloud().uploadFile(f.id, blob).catch(function () {});
            });
          });
          (backup.kv || []).forEach(function (e) {
            jobs.push(
              idbPut("kv", e.key, e.value).then(function () {
                if (cloud()) return cloud().kvSet(e.key, e.value).catch(function () {});
              })
            );
          });
          return Promise.all(jobs);
        })
        .then(function () {
          migration = null;
          return migrateDocuments();
        })
        .then(function () {
          var d = load();
          return { clients: d.clients.length, services: d.services.length, files: (backup.files || []).length };
        });
    },
  };

  global.VTStore = store;

  // Migração silenciosa dos documentos antigos para o IndexedDB.
  setTimeout(function () {
    migrateDocuments();
  }, 300);
})(window);
