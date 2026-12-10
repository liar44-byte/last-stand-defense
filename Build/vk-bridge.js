// VK Games replacement for the Poki Unity bridge + Poki SDK.
//
// Keeps the exact same external API as poki-stub.js so the unmodified Unity
// build runs unchanged, but ads/identity calls are routed through VK Bridge
// (window.vkBridge from vk-bridge-browser.min.js).
//
// FALLBACK: if vkBridge is missing, or any bridge call throws / never resolves
// within 3 seconds, we behave like the offline poki-stub (instant successful
// callbacks) so the game never hangs — works on localhost / GitHub Pages too.
(function () {
  var BRIDGE_STATE = { target: null, ready: false };
  var AD_TIMEOUT_MS = 3000;

  window.unityGame = null;
  window.pokiReady = false;
  window.pokiAdBlock = false;

  // ---- VK Bridge availability ------------------------------------------------
  function vk() {
    return (typeof window.vkBridge !== "undefined" && window.vkBridge &&
      typeof window.vkBridge.send === "function") ? window.vkBridge : null;
  }

  // Promise.race with a timeout so the game never waits on VK forever.
  function vkCall(method, params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var b = vk();
      if (!b) { reject(new Error("vkBridge unavailable")); return; }
      var settled = false;
      var timer = setTimeout(function () {
        if (!settled) { settled = true; reject(new Error("vk timeout")); }
      }, timeoutMs || AD_TIMEOUT_MS);
      try {
        b.send(method, params || {}).then(
          function (data) { if (!settled) { settled = true; clearTimeout(timer); resolve(data); } },
          function (err) { if (!settled) { settled = true; clearTimeout(timer); reject(err); } }
        );
      } catch (e) {
        if (!settled) { settled = true; clearTimeout(timer); reject(e); }
      }
    });
  }

  // ---- Unity message plumbing (same as poki-stub) ----------------------------
  function send(method, payload) {
    if (!window.unityGame || !BRIDGE_STATE.target) return false;
    try {
      if (payload === undefined) window.unityGame.SendMessage(BRIDGE_STATE.target, method);
      else window.unityGame.SendMessage(BRIDGE_STATE.target, method, String(payload));
      return true;
    } catch (e) {
      console.warn("[vk-bridge] SendMessage failed:", method, e);
      return false;
    }
  }

  function flushReady() {
    if (!BRIDGE_STATE.target || !window.unityGame) return false;
    if (send("ready")) {
      BRIDGE_STATE.ready = true;
      return true;
    }
    return false;
  }

  window.initPokiBridge = function (target) {
    BRIDGE_STATE.target = target;
    if (!flushReady()) {
      var tries = 0;
      var timer = setInterval(function () {
        if (flushReady() || ++tries > 600) clearInterval(timer);
      }, 100);
    }
  };

  // ---- Ads via VK native ads --------------------------------------------------
  // commercialBreak: interstitial. Game must continue on ANY error.
  window.commercialBreak = function () {
    vkCall("VKWebAppShowNativeAds", { ad_format: "interstitial" }).then(
      function () { send("commercialBreakCompleted"); },
      function () { send("commercialBreakCompleted"); }
    );
  };

  // rewardedBreak: reward format; "true" only when VK confirms the reward.
  window.rewardedBreak = function () {
    vkCall("VKWebAppShowNativeAds", { ad_format: "reward" }).then(
      function (data) {
        send("rewardedBreakCompleted", data && data.result ? "true" : "false");
      },
      function () { send("rewardedBreakCompleted", "false"); }
    );
  };

  // ---- Identity / sharing -----------------------------------------------------
  window.shareableURL = function () {
    setTimeout(function () { send("shareableURLResolved", window.location.href); }, 0);
  };
  window.getUser = function () {
    setTimeout(function () { send("getUserResolved", "{}"); }, 0);
  };
  window.getToken = function () {
    setTimeout(function () { send("getTokenResolved", ""); }, 0);
  };
  window.login = function () {
    setTimeout(function () { send("loginRejected"); }, 0);
  };

  // ---- Ad preloading ----------------------------------------------------------
  function preloadAds() {
    vkCall("VKWebAppCheckNativeAds", { ad_format: "reward" }, AD_TIMEOUT_MS)
      .catch(function () {});
    vkCall("VKWebAppCheckNativeAds", { ad_format: "interstitial" }, AD_TIMEOUT_MS)
      .catch(function () {});
  }
  preloadAds();
  setInterval(preloadAds, 30000);

  // ---- VKWebAppInit (must fire within 30 s of load) ---------------------------
  vkCall("VKWebAppInit", {}, AD_TIMEOUT_MS).catch(function () {});

  // ---- Poki SDK facade ---------------------------------------------------------
  var noop = function () { return Promise.resolve(); };

  var sdk = {
    init: function () {
      window.pokiReady = true;
      return Promise.resolve();
    },
    gameLoadingStart: noop,
    gameLoadingFinished: function () {
      window.pokiReady = true;
      if (window.unityGame && !BRIDGE_STATE.ready) flushReady();
    },
    gameplayStart: noop,
    gameplayStop: noop,
    commercialBreak: function () {
      window.commercialBreak();
      return Promise.resolve();
    },
    rewardedBreak: function () {
      window.rewardedBreak();
      return Promise.resolve(true);
    },
    happyTime: noop,
    getLanguage: function () { return "ru"; },
    getURLParam: function () { return ""; },
    isAdBlocked: function () { return false; },
    logError: function () {},
    logWarn: function () {},
    customEvent: function () {},
    shareableURL: function () { return Promise.resolve(window.location.href); },
    getUser: function () {
      var b = vk();
      if (b) {
        return vkCall("VKWebAppGetUserInfo", {}, AD_TIMEOUT_MS).catch(function () { return null; });
      }
      return Promise.resolve(null);
    },
    getToken: function () { return Promise.resolve(""); },
    login: function () { return Promise.reject("not in VK"); },
    displayAd: noop,
    destroyAd: noop,
    setDebug: noop,
    setVolume: noop,
    getVolume: function () { return 1; },
    mute: noop,
    unmute: noop,
    isMuted: function () { return false; },
    getStorageItem: function () { return null; },
    setStorageItem: noop,
    removeStorageItem: noop,
    captureError: noop,
  };

  var proxy = new Proxy(sdk, {
    get: function (target, prop) {
      if (prop in target) return target[prop];
      return function () { return Promise.resolve(); };
    },
  });

  window.PokiSDK = proxy;
  window.pokiSDK = proxy;
  window.Poki = proxy;
  window.POKI = proxy;

  // ---- Audio suspend/resume on minimize ----------------------------------------
  // Collect every AudioContext created on the page by wrapping the constructor
  // BEFORE Unity boots (this script loads first in index.html).
  var audioContexts = [];
  function wrapAudioContext(Ctor) {
    if (!Ctor || Ctor.__vkWrapped) return Ctor;
    function WrappedAudioContext() {
      var args = Array.prototype.slice.call(arguments);
      var ctx;
      try {
        ctx = new (Function.prototype.bind.apply(Ctor, [null].concat(args)))();
      } catch (e) {
        ctx = new Ctor();
      }
      audioContexts.push(ctx);
      return ctx;
    }
    WrappedAudioContext.__vkWrapped = true;
    WrappedAudioContext.prototype = Ctor.prototype;
    Object.getOwnPropertyNames(Ctor).forEach(function (name) {
      if (["length", "name", "prototype"].indexOf(name) === -1) {
        try { WrappedAudioContext[name] = Ctor[name]; } catch (e) {}
      }
    });
    return WrappedAudioContext;
  }
  if (typeof window.AudioContext === "function") {
    window.AudioContext = wrapAudioContext(window.AudioContext);
  }
  if (typeof window.webkitAudioContext === "function") {
    window.webkitAudioContext = wrapAudioContext(window.webkitAudioContext);
  }

  // Also grab the Unity WebAudio context if one already exists.
  function collectUnityAudio() {
    var game = window.unityGame;
    if (game && game.Module && game.Module.WebAudioContext && !audioContexts.length) {
      audioContexts.push(game.Module.WebAudioContext);
    }
  }

  function suspendAudio() {
    collectUnityAudio();
    audioContexts.forEach(function (ctx) {
      try { if (ctx && ctx.suspend) ctx.suspend(); } catch (e) {}
    });
  }

  function resumeAudio() {
    audioContexts.forEach(function (ctx) {
      try { if (ctx && ctx.resume) ctx.resume(); } catch (e) {}
    });
  }

  var b = vk();
  if (b && typeof b.subscribe === "function") {
    b.subscribe(function (e) {
      var type = e && e.detail && e.detail.type;
      if (type === "VKWebAppViewHide") suspendAudio();
      if (type === "VKWebAppViewRestore") resumeAudio();
    });
  }

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) suspendAudio();
    else resumeAudio();
  });

  // ---- Unity banner / boot hooks -----------------------------------------------
  window.showBanner = function (msg, type) {
    console.warn("[unity banner]", type, msg);
  };

  window.pokiBoot = function () {
    window.pokiReady = true;
    flushReady();
  };

  // ---- Cloud save: VK Storage <-> Unity IDBFS (IndexedDB "/idbfs") -------------
  // Прогресс привязывается к аккаунту ВК: сейв выгружается в VKWebAppStorage
  // и восстанавливается на любом устройстве до старта Unity.
  var SAVE_KEY = "cw3save_v1";
  var IDB_NAME = "/idbfs";
  var SAVE_POLL_MS = 5000;
  var lastSaveSig = "";

  function b64encode(u8) {
    var s = "";
    for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64decode(b64) {
    var s = atob(b64);
    var u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }

  function openIdbfs() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(IDB_NAME, 21);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("FILE_DATA")) {
          var st = db.createObjectStore("FILE_DATA");
          st.createIndex("timestamp", "timestamp");
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function readSaveFiles() {
    return openIdbfs().then(function (db) {
      return new Promise(function (resolve, reject) {
        var store = db.transaction("FILE_DATA").objectStore("FILE_DATA");
        var out = [];
        var cursorReq = store.openCursor();
        cursorReq.onsuccess = function (ev) {
          var cur = ev.target.result;
          if (cur) {
            var v = cur.value;
            if (v && v.contents && (v.contents.byteLength || 0) > 0) {
              out.push({ k: cur.key, mode: v.mode, contents: b64encode(new Uint8Array(v.contents)) });
            }
            cur.continue();
          } else {
            db.close();
            resolve(out);
          }
        };
        cursorReq.onerror = function () { db.close(); reject(cursorReq.error); };
      });
    });
  }

  function writeSaveFiles(files) {
    return openIdbfs().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("FILE_DATA", "readwrite");
        var store = tx.objectStore("FILE_DATA");
        files.forEach(function (f) {
          store.put({ timestamp: new Date(), mode: f.mode || 33206, contents: b64decode(f.contents) }, f.k);
        });
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    });
  }

  function saveSig(files) {
    var h = 0, s = "";
    files.forEach(function (f) { s += f.k[0] + ":" + f.contents.length + ";"; });
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h + ":" + files.length;
  }

  function uploadSave(files) {
    var payload = JSON.stringify({ t: Date.now(), files: files });
    vkCall("VKWebAppStorageSet", { key: SAVE_KEY, value: payload }, 8000).catch(function () {});
  }

  function pollSave() {
    if (!vk()) return;
    readSaveFiles().then(function (files) {
      if (!files.length) return;
      var sig = saveSig(files);
      if (sig !== lastSaveSig) {
        lastSaveSig = sig;
        uploadSave(files);
      }
    }).catch(function () {});
  }

  // Вызывается из index.html ДО createUnityInstance. true = сейв восстановлен.
  window.vkCloudRestore = function () {
    if (!vk()) return Promise.resolve(false);
    return vkCall("VKWebAppStorageGet", { keys: [SAVE_KEY] }, 8000).then(function (data) {
      var entry = null;
      if (data && data.keys) {
        for (var i = 0; i < data.keys.length; i++) {
          if (data.keys[i].key === SAVE_KEY) entry = data.keys[i];
        }
      }
      if (!entry || !entry.value) return false;
      var parsed = JSON.parse(entry.value);
      if (!parsed || !parsed.files || !parsed.files.length) return false;
      return writeSaveFiles(parsed.files).then(function () { return true; });
    }).catch(function () { return false; });
  };

  // После готовности игры — следим за сейвом и выгружаем изменения.
  var saveTimer = setInterval(function () {
    if (BRIDGE_STATE.ready) pollSave();
  }, SAVE_POLL_MS);
})();
