# Browser Presenter Side App

> **For developers only:** The source and build instructions below are for developers. Regular users should download the app from the Releases page.

This tray app receives the Browser Presenter preview and serves a live overlay for streaming software. It can show slide text, enabled backgrounds, and enabled foreground images, videos, or YouTube videos; audio and screen sharing are not sent.

## Download and use

1. Download the latest `.dmg` from the [Releases page](https://github.com/Keylightgithub/Public_Browser_Presenter_Side_App/releases/latest).
2. Open the `.dmg` and move the Side App to your Applications folder.
3. Open Browser Presenter and assign a **Windows → Looks** column to a unique **Side App** output.
4. Open **Settings → Side App**, sync the selected outputs, and enable broadcasting.
5. Use `http://localhost:8080` when Browser Presenter and the Side App are on the same computer.
6. Add the selected overlay URL from the Side App tray menu as a browser source in your streaming software.
7. To control slides from a phone on the same network, open the tray menu's **Remote Control** submenu and copy its local-network URL. Keep the Browser Presenter sidepanel open while controlling.

The tray menu lists only the Side App outputs assigned in Browser Presenter. Use the local-network overlay URL when your streaming software is on another computer.

## Develop or run from source

1. Install Node.js.
2. From this folder, run `npm install`.
3. Run `npm start`.
4. To package the app for the current platform, run `npm run dist`.

The Side App version is synchronized from the Browser Presenter extension's `manifest.json` before `npm start`, `npm run dist`, and `npm run release`. Change the extension manifest version and the Side App package/lock versions will update automatically. You can also run `npm run sync-version` directly.

The hub listens on port `8080`, announces itself over Bonjour, and provides `/ping`, `/configure`, `/update`, `/current`, `/overlay`, `/remote-control`, and `/assets` endpoints. The tray menu shows only outputs selected in Browser Presenter. Overlay URLs select an output with `?outputId=side-app-1` (through `side-app-5`); the single remote-control URL controls the slide list across outputs and needs no output ID. The transparent overlay updates live and uses the selected Looks column's text content mode, visibility, font, alignment, margins, shadow, outline, green-screen setting, and enabled background and foreground layers. The remote-control page mirrors the slide list and lets a phone select slides. Remote HTTP(S) media is loaded directly; YouTube videos are embedded in the overlay; local extension assets are served by the hub, with a 100 MiB per-asset and 300 MiB total in-memory limit. Uploaded assets are cleared when the Side App exits.

The HTTP server is available to devices on the local network so a streaming computer or phone can connect. Use it only on a trusted network; the overlay, text relay, and remote-control page do not require a login.
