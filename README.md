# Browser Presenter Side App

This tray app receives the Browser Presenter preview and serves a live overlay for streaming software. It can show slide text, enabled backgrounds, and enabled foreground images, videos, or YouTube videos; audio and screen sharing are not sent.

## Run from source

1. Install Node.js.
2. From this folder, run `npm install`.
3. Run `npm start`.
4. In Browser Presenter, open **Windows → Looks** and assign a column to a unique **Side App** output.
5. Open **Settings → Stream Text** to sync the selected outputs with the hub, then enable broadcasting with the toggle. While enabled, preview updates are sent automatically; disabling the toggle stops further updates. While Browser Presenter is open, it retries the hub connection and re-syncs outputs after the Side App starts or restarts.
6. Use `http://localhost:8080` for Browser Presenter on the same computer, or copy the local-network URL from the tray menu if the hub is on another computer.
7. Add one of the selected Side App overlay URLs from the tray menu as a browser source in your streaming software. Use the network URL if the streaming software is on another computer.

The Side App version is synchronized from the Browser Presenter extension's `manifest.json` before `npm start`, `npm run dist`, and `npm run release`. Change the extension manifest version and the Side App package/lock versions will update automatically. You can also run `npm run sync-version` directly.

The hub listens on port `8080`, announces itself over Bonjour, and provides `/ping`, `/configure`, `/update`, `/current`, `/overlay`, and `/assets` endpoints. The tray menu shows only outputs selected in Browser Presenter. Overlay URLs select an output with `?outputId=side-app-1` (through `side-app-5`). The transparent overlay updates live and uses the selected Looks column's text content mode, visibility, font, alignment, margins, shadow, outline, green-screen setting, and enabled background and foreground layers. Remote HTTP(S) media is loaded directly; YouTube videos are embedded in the overlay; local extension assets are served by the hub, with a 100 MiB per-asset and 300 MiB total in-memory limit. Uploaded assets are cleared when the Side App exits.

The HTTP server is available to devices on the local network so a streaming computer can load the overlay. Use it only on a trusted network; the overlay and text relay do not require a login.

To package the app for the current platform, run `npm run dist`.
