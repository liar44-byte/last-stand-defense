# VK deploy build - "Posledniy rubezh: Oborona" (chaotic-war-3)

Static Unity WebGL deploy bundle for VK Games. No server code needed besides
serving static files over HTTP (wasm/streaming assets require http(s), not file://).

## Layout

```
DeployWeb/
  index.html                    - entry; loads Build/vk-bridge-browser.min.js + Build/vk-bridge.js
  Build/
    *.loader.js / *.framework.js.br / *.data.br / *.wasm.br   - Unity build (patched RU build)
    vk-bridge-browser.min.js   - official VK Bridge UMD (window.vkBridge)
    vk-bridge.js               - our bridge: same external API as Build/poki-stub.js
    poki-stub.js               - old offline stub (kept, unused by index.html)
  StreamingAssets/             - game bundles (served statically)
  serve.mjs                    - local static server, port 8082
  .nojekyll                    - GitHub Pages passthrough
```

## Bridge (Build/vk-bridge.js)

Drop-in replacement for the Poki bridge with the SAME window-level API:

- window.initPokiBridge(target)      - stores Unity receiver object, sends SendMessage(target,"ready")
                                       with retry loop (100 ms, up to 60 s) until window.unityGame exists.
- window.commercialBreak()           - VKWebAppShowNativeAds {ad_format:"interstitial"};
                                       ALWAYS ends with "commercialBreakCompleted" (ok OR error).
- window.rewardedBreak()             - VKWebAppShowNativeAds {ad_format:"reward"};
                                       "rewardedBreakCompleted","true" only when data.result is set,
                                       else "false".
- window.shareableURL/getUser/getToken/login - resolved like the offline stub
                                       (shareableURLResolved=location.href, getUserResolved="{}",
                                       getTokenResolved="", loginRejected).
- window.PokiSDK (+pokiSDK/Poki/POKI proxies) - same facade; ads map to VK native ads,
                                       getLanguage()="ru", everything else noop/Promise.resolve.
- window.pokiBoot()                  - flushes "ready", called by index.html after Unity boots.
- VKWebAppInit                       - fired at script load (VK requires it within 30 s).
- Ad preload                         - VKWebAppCheckNativeAds for "reward" and "interstitial"
                                       at start and every 30 s (errors ignored).
- Audio suspend/resume               - window.AudioContext / webkitAudioContext constructors are
                                       wrapped BEFORE Unity loads; vkBridge.subscribe catches
                                       VKWebAppViewHide/Restore and document.visibilitychange
                                       suspends/resumes all collected contexts (plus
                                       unityGame.Module.WebAudioContext).

## Fallback

If window.vkBridge is missing, or any VK call throws / does not resolve within
3 seconds, the bridge degrades to the offline poki-stub behaviour: every callback
fires instantly with a safe success value. The game NEVER blocks waiting for an
ad callback. This keeps the bundle playable on localhost / GitHub Pages outside VK.

## Ad spots (game-side)

- commercialBreak -> VK interstitial (level transitions / game over)
- rewardedBreak   -> VK reward video (player grants in-game bonus; result checked from VK payload)

## Local check

```
node serve.mjs        # http://localhost:8082/
```
