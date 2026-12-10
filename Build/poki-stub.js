// Offline replacement for the Poki Unity bridge + Poki SDK.
//
// This mirrors the bridge in Poki's unity-2020 loader template, so the unmodified
// Unity build runs exactly as it does inside the Poki frame — only without ads,
// analytics and online services. Every SDK call resolves immediately and every
// bridge callback reports success, which is what the game waits for.
(function () {
  var BRIDGE_STATE = { target: null, ready: false };

  window.unityGame = null;
  window.pokiReady = false; // Poki SDK considered initialised
  window.pokiAdBlock = false;

  function send(method, payload) {
    if (!window.unityGame || !BRIDGE_STATE.target) return false;
    try {
      if (payload === undefined) window.unityGame.SendMessage(BRIDGE_STATE.target, method);
      else window.unityGame.SendMessage(BRIDGE_STATE.target, method, String(payload));
      return true;
    } catch (e) {
      console.warn("[poki-stub] SendMessage failed:", method, e);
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

  // Called by Unity C# (PokiUnitySDK) with the name of the GameObject that
  // receives the bridge callbacks ("ready", "commercialBreakCompleted", ...).
  window.initPokiBridge = function (target) {
    BRIDGE_STATE.target = target;
    if (!flushReady()) {
      // The instance may not exist yet right after startup — retry briefly.
      var tries = 0;
      var timer = setInterval(function () {
        if (flushReady() || ++tries > 600) clearInterval(timer);
      }, 100);
    }
  };

  window.commercialBreak = function () {
    setTimeout(function () { send("commercialBreakCompleted"); }, 0);
  };
  window.rewardedBreak = function () {
    setTimeout(function () { send("rewardedBreakCompleted", "true"); }, 0);
  };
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
    getUser: function () { return Promise.resolve(null); },
    getToken: function () { return Promise.resolve(""); },
    login: function () { return Promise.reject("offline"); },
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

  // Unknown future SDK calls resolve quietly instead of breaking the game.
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

  // Unity WebGL error overlay hook.
  window.showBanner = function (msg, type) {
    console.warn("[unity banner]", type, msg);
  };

  // Called by index.html once the Unity instance exists.
  window.pokiBoot = function () {
    window.pokiReady = true;
    flushReady();
  };
})();
