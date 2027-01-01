const express = require('express');
const http = require('http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { WebSocket, WebSocketServer } = require('ws');
const { compareVersions } = require('./version_utils');
const APP_VERSION = require('./package.json').version;

const REMOTE_CONTROL_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:">
  <meta name="theme-color" content="#202124">
  <title>Browser Presenter Remote Control</title>
  <link rel="stylesheet" href="/remote-control.css">
  <style>
    :root {
      color-scheme: dark;
      --primary-bg: #202124;
      --text-color: #e8eaed;
      --primary-color: #8ab4f8;
      --secondary-color: #9aa0a6;
      --border-color: #5f6368;
      --slide-bg: #303134;
      --subtle-hover-bg: #3c4043;
      --font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-family: var(--font-family);
      background: var(--primary-bg);
      color: var(--text-color);
      font-size: 16px;
    }
    * { box-sizing: border-box; }
    html, body { width: 100%; height: 100%; height: 100dvh; margin: 0; overflow: hidden; }
    body { display: flex; flex-direction: column; }
    #connection-status { min-height: 24px; padding: 4px 10px; color: #9aa0a6; font-size: 13px; }
    #connection-status.error { color: #f28b82; }
    #slides-output { min-height: 0; flex: 1; overflow: hidden; }
    #slide-view-switcher-banner {
      display: grid; grid-template-columns: minmax(0, 1fr) minmax(80px, 0.8fr) minmax(0, 1fr);
      align-items: center; gap: 12px; width: 100%; height: auto; min-height: 54px; padding: 5px 10px;
      background: var(--primary-bg); border-bottom: 1px solid var(--border-color); box-shadow: none;
    }
    #slide-view-dropdown, #slide-search-input {
      width: 100%; min-width: 0; max-width: 100%; height: 40px; padding: 4px 8px;
      border: 1px solid var(--border-color); border-radius: 4px; background: var(--slide-bg);
      color: var(--text-color); font: inherit;
    }
    #line-clamp-slider { width: 100%; min-width: 0; height: 24px; accent-color: #8ab4f8; }
    #slides-output.grid-view #slides-list {
      min-height: 0; flex: 1; display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); align-content: start;
      overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;
      padding: 10px 8px 18px;
    }
    #slides-output.show-all-lines:not(.show-translation) .slide-content,
    #slides-output.show-all-lines:not(.show-original) .slide-translation { display: block; overflow: visible; }
    @media (hover: hover) {
      body.dark-mode .slide:hover:not(.active) { background-color: var(--subtle-hover-bg); }
    }
    @media (hover: none) {
      body.dark-mode .slide:hover:not(.active) { background-color: var(--slide-bg); }
    }
    body.dark-mode .slide.active {
      background-color: rgba(138, 180, 248, 0.24);
      border: 1px solid rgba(138, 180, 248, 0.75);
      border-left-width: 5px; border-left-color: var(--primary-color);
      box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35);
    }
    .empty-message { padding: 8px; color: #9aa0a6; }
    @media (max-width: 430px) {
      #slide-view-switcher-banner {
        grid-template-columns: minmax(0, 1fr) minmax(84px, 1fr) minmax(0, 1fr);
        gap: 6px; padding-inline: 8px;
      }
      #slide-view-dropdown, #slide-search-input { height: 36px; padding-inline: 6px; font-size: 14px; }
      #slides-output.grid-view #slides-list { grid-template-columns: minmax(0, 1fr); }
    }
  </style>
</head>
<body class="dark-mode">
  <div id="connection-status" role="status">Connecting to Side App…</div>
  <main id="slides-output" class="output-container grid-view">
    <div id="slide-view-switcher-banner">
      <select id="slide-view-dropdown" aria-label="Slide content view mode">
        <option value="both">Both</option>
        <option value="original">Text 1</option>
        <option value="translation">Text 2</option>
      </select>
      <input type="range" id="line-clamp-slider" min="0" max="1" value="1" title="Line Clamp" aria-label="Slide preview line limit">
      <input id="slide-search-input" type="search" placeholder="🔎 search" aria-label="Search slide text" autocomplete="off">
    </div>
    <div id="slides-list"></div>
  </main>
  <script type="module" src="/remote-control.js"></script>
</body>
</html>`;

const MAX_ASSET_BYTES = 100 * 1024 * 1024;
const MAX_TOTAL_ASSET_BYTES = 300 * 1024 * 1024;
const MAX_REMOTE_SLIDE_BYTES = 8 * 1024 * 1024;

const OVERLAY_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' http: https:; media-src 'self' http: https:; frame-src https://www.youtube.com https://www.youtube-nocookie.com; connect-src 'self' ws:;">
  <title>Browser Presenter Overlay</title>
  <style>
    html, body {
      width: 100%;
      height: 100%;
      margin: 0;
      background: transparent;
      overflow: hidden;
    }

    body {
      box-sizing: border-box;
      position: relative;
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: 0;
      color: white;
      font: 5vmin/1.2 Arial, sans-serif;
      text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.8);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      text-align: center;
    }
    #background-layer, #media-image, #media-video, #media-youtube {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    #background-layer {
      z-index: 0;
    }
    #media-image, #media-video, #media-youtube {
      z-index: 1;
    }
    #media-youtube {
      inset: 0;
      width: 100%;
      height: 100%;
      border: 0;
      pointer-events: none;
    }
    #display {
      position: relative;
      z-index: 2;
      width: 100%;
    }
    .timeline-overlay {
      position: absolute;
      bottom: 20px;
      left: 5%;
      width: 90%;
      height: 8px;
      background-color: rgba(255, 255, 255, 0.3);
      border-radius: 4px;
      z-index: 2;
      pointer-events: none;
      overflow: hidden;
      display: none;
    }
    .timeline-progress {
      width: 0%;
      height: 100%;
      background-color: white;
      border-radius: 4px;
      transition: width 0.1s linear;
    }
    .timeline-overlay.yt-timeline .timeline-progress {
      background-color: #ff0000;
      box-shadow: 0 0 10px rgba(255, 0, 0, 0.5);
    }
  </style>
</head>
<body>
  <img id="background-layer" alt="">
  <img id="media-image" alt="">
  <video id="media-video" muted playsinline loop></video>
  <audio id="media-audio" loop></audio>
  <iframe id="media-youtube" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>
  <div id="timeline-overlay" class="timeline-overlay"><div id="timeline-progress" class="timeline-progress"></div></div>
  <div id="display"></div>
  <script>
    const display = document.getElementById('display');
    const backgroundLayer = document.getElementById('background-layer');
    const mediaImage = document.getElementById('media-image');
    const mediaVideo = document.getElementById('media-video');
    const mediaAudio = document.getElementById('media-audio');
    const mediaYoutube = document.getElementById('media-youtube');
    const timelineOverlay = document.getElementById('timeline-overlay');
    const timelineProgress = document.getElementById('timeline-progress');
    const outputId = new URLSearchParams(location.search).get('outputId') || 'side-app-1';
    let youtubeReady = false;
    let pendingYoutubeState = null;
    let youtubePlayback = {
      videoId: '',
      currentTime: 0,
      duration: 0,
      volume: 100,
      paused: true,
      audioEnabled: false,
      systemTime: 0
    };
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const setTimelineProgress = (currentTime, duration) => {
      if (duration > 0 && Number.isFinite(currentTime)) {
        const pct = clamp((currentTime / duration) * 100, 0, 100);
        timelineProgress.style.width = pct + '%';
      } else {
        timelineProgress.style.width = '0%';
      }
    };
    const setTimelineVisible = (visible, isYoutube = false) => {
      timelineOverlay.classList.toggle('yt-timeline', !!isYoutube);
      timelineOverlay.style.display = visible ? 'block' : 'none';
    };
    mediaVideo.addEventListener('timeupdate', () => {
      if (mediaVideo.style.display !== 'none' && mediaVideo.duration) {
        setTimelineProgress(mediaVideo.currentTime, mediaVideo.duration);
      }
    });
    const syncMediaElementState = (element, sourceUrl, playbackState, isVisible) => {
      const hasSource = !!sourceUrl;
      const isNewSource = element.dataset.source !== sourceUrl;
      if (isNewSource) {
        element.pause();
        element.dataset.source = sourceUrl;
        if (hasSource) {
          element.src = sourceUrl;
          element.load();
        } else {
          element.removeAttribute('src');
        }
      }
      if (!hasSource) return;

      const targetVolume = clamp(Number.isFinite(playbackState?.volume) ? playbackState.volume : 1, 0, 1);
      element.volume = targetVolume;
      const targetTime = Math.max(0, Number.isFinite(playbackState?.currentTime) ? playbackState.currentTime : 0);
      const shouldPause = playbackState?.paused === true;

      const applyPlayback = () => {
        if (element.readyState >= 1 && (isNewSource || Math.abs(element.currentTime - targetTime) > 0.6)) {
          try {
            element.currentTime = targetTime;
          } catch {}
        }
        if (shouldPause || !isVisible) {
          if (!element.paused) element.pause();
        } else {
          if (element.paused && element.ended) element.currentTime = 0;
          if (element.paused) {
            element.play().catch((error) => console.error('Could not play overlay media:', error));
          }
        }
      };

      if (element.readyState < 1) {
        element.addEventListener('loadedmetadata', applyPlayback, { once: true });
      } else {
        applyPlayback();
      }
    };
    const syncYoutubeState = () => {
      const youtubeState = pendingYoutubeState;
      if (!youtubeReady || !youtubeState || !youtubeState.videoId) return;
      const now = Date.now();
      const isNewVideo = youtubePlayback.videoId !== youtubeState.videoId;
      const wasPaused = youtubePlayback.paused;
      const wasAudioEnabled = youtubePlayback.audioEnabled;
      const targetVolume = clamp(Math.round(Number.isFinite(youtubeState.volume) ? youtubeState.volume : 100), 0, 100);
      const expectedTime = youtubePlayback.paused
        ? youtubePlayback.currentTime
        : youtubePlayback.currentTime + (now - youtubePlayback.systemTime) / 1000;
      const drift = Math.abs(youtubeState.currentTime - expectedTime);
      const commands = [];
      if (isNewVideo || drift > 1.5) {
        commands.push({ func: 'seekTo', args: [youtubeState.currentTime, true] });
      }
      if (isNewVideo || wasPaused !== youtubeState.paused) {
        commands.push({ func: youtubeState.paused ? 'pauseVideo' : 'playVideo', args: [] });
      }
      if (isNewVideo || wasAudioEnabled !== youtubeState.audioEnabled) {
        commands.push({ func: youtubeState.audioEnabled ? 'unMute' : 'mute', args: [] });
      }
      if (isNewVideo || youtubePlayback.volume !== targetVolume) {
        commands.push({ func: 'setVolume', args: [targetVolume] });
      }
      commands.forEach(command => {
        mediaYoutube.contentWindow.postMessage(JSON.stringify({
          event: 'command',
          func: command.func,
          args: command.args
        }), 'https://www.youtube-nocookie.com');
      });
      youtubePlayback = {
        videoId: youtubeState.videoId,
        currentTime: youtubeState.currentTime,
        duration: youtubeState.duration || 0,
        volume: targetVolume,
        paused: youtubeState.paused,
        audioEnabled: youtubeState.audioEnabled,
        systemTime: now
      };
    };
    mediaYoutube.addEventListener('load', () => {
      youtubeReady = true;
      mediaYoutube.contentWindow.postMessage(JSON.stringify({ event: 'listening' }), 'https://www.youtube-nocookie.com');
      syncYoutubeState();
    });
    const setImageSource = (element, url, visible) => {
      if (element.dataset.source !== url) {
        element.dataset.source = url;
        if (url) element.src = url;
        else element.removeAttribute('src');
      }
      element.style.display = url && visible ? 'block' : 'none';
    };
    const setState = (state) => {
      const style = state.style || {};
      display.textContent = style.visible === false ? '' : (typeof state.text === 'string' ? state.text : '');
      display.style.display = style.visible === false ? 'none' : 'block';
      display.style.fontSize = (Number.isFinite(style.fontSize) ? style.fontSize : 5) + 'vmin';
      display.style.fontFamily = style.fontFamily || 'Arial, sans-serif';
      display.style.fontWeight = style.textBold ? 'bold' : 'normal';
      display.style.textShadow = style.textShadow === false
        ? 'none'
        : '2px 2px 12px rgba(0, 0, 0, ' + (Number.isFinite(style.shadowDarkness) ? style.shadowDarkness : 0.7) + '), 0 0 15px rgba(0, 0, 0, ' + (Number.isFinite(style.shadowDarkness) ? style.shadowDarkness : 0.7) + ')';
      display.style.webkitTextStroke = style.textOutline ? (Number.isFinite(style.outlineWidth) ? style.outlineWidth : 0.7) + 'px black' : '';
      document.body.style.display = 'flex';
      document.body.style.justifyContent = style.slideAlign === 'top'
        ? 'flex-start'
        : style.slideAlign === 'bottom'
          ? 'flex-end'
          : 'center';
      document.body.style.paddingLeft = ((Number.isFinite(style.sideMargin) ? style.sideMargin : 30) * 9 / 16) + '%';
      document.body.style.paddingRight = document.body.style.paddingLeft;
      document.body.style.backgroundColor = style.greenScreen ? '#00ff00' : 'transparent';
      setImageSource(backgroundLayer, state.backgroundUrl || '', style.backgroundVisible === true && !style.greenScreen);
      backgroundLayer.style.objectFit = style.backgroundZoom ? 'cover' : 'contain';
      const dimmer = Number.isFinite(style.bgDimmer) ? style.bgDimmer : 0;
      backgroundLayer.style.filter = dimmer ? 'brightness(' + (1 - dimmer / 100) + ')' : '';

      const mediaUrl = typeof state.mediaUrl === 'string' ? state.mediaUrl : '';
      const audioUrl = typeof state.audioUrl === 'string' ? state.audioUrl : '';
      const mediaVisible = style.mediaVisible === true && !style.greenScreen;
      const timelineVisible = style.timelineVisible === true && mediaVisible;
      const audioEnabled = style.audioEnabled === true;
      mediaVideo.muted = !audioEnabled;
      mediaAudio.muted = !audioEnabled;
      if (state.mediaKind === 'youtube' && state.youtubeState?.videoId) {
        // This Side App embed is intentionally separate from presenter-window YouTube playback.
        setImageSource(mediaImage, '', false);
        mediaVideo.pause();
        if (mediaVideo.hasAttribute('src')) mediaVideo.removeAttribute('src');
        mediaVideo.dataset.source = '';
        mediaVideo.style.display = 'none';
        const youtubeState = { ...state.youtubeState, audioEnabled };
        pendingYoutubeState = youtubeState;
        const source = youtubeState.videoId;
        if (mediaYoutube.dataset.source !== source) {
          youtubeReady = false;
          mediaYoutube.dataset.source = source;
          youtubePlayback = { videoId: '', currentTime: 0, duration: 0, volume: 100, paused: true, audioEnabled: false, systemTime: 0 };
          const start = Math.max(0, Math.floor(youtubeState.currentTime || 0));
          mediaYoutube.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(source)
            + '?autoplay=1&mute=' + (audioEnabled ? '0' : '1') + '&rel=0&controls=0&disablekb=1&fs=0&iv_load_policy=3'
            + '&modestbranding=1&playsinline=1&enablejsapi=1&autohide=1&showinfo=0'
            + '&origin=' + encodeURIComponent(location.origin) + '&vq=hd1080&start=' + start;
        }
        mediaYoutube.style.display = mediaVisible ? 'block' : 'none';
        syncYoutubeState();
        setTimelineVisible(timelineVisible && youtubeState.duration > 0, true);
        if (youtubeState.duration > 0) {
          setTimelineProgress(youtubeState.currentTime, youtubeState.duration);
        }
      } else if (state.mediaKind === 'video' && mediaUrl) {
        mediaYoutube.removeAttribute('src');
        mediaYoutube.dataset.source = '';
        mediaYoutube.style.display = 'none';
        pendingYoutubeState = null;
        setImageSource(mediaImage, '', false);
        mediaVideo.style.display = mediaVisible ? 'block' : 'none';
        mediaVideo.loop = style.mediaLoop === true;
        syncMediaElementState(mediaVideo, mediaUrl, state.mediaState, mediaVisible);
        setTimelineVisible(timelineVisible, false);
        if (mediaVideo.duration) {
          setTimelineProgress(mediaVideo.currentTime, mediaVideo.duration);
        } else {
          setTimelineProgress(0, 0);
        }
      } else {
        mediaYoutube.removeAttribute('src');
        mediaYoutube.dataset.source = '';
        mediaYoutube.style.display = 'none';
        pendingYoutubeState = null;
        mediaVideo.pause();
        if (mediaVideo.hasAttribute('src')) mediaVideo.removeAttribute('src');
        mediaVideo.dataset.source = '';
        mediaVideo.style.display = 'none';
        setTimelineVisible(false, false);
        setTimelineProgress(0, 0);
        setImageSource(mediaImage, state.mediaKind === 'audio' ? '' : mediaUrl, mediaVisible);
      }

      const effectiveAudioUrl = audioUrl || (state.mediaKind === 'audio' ? mediaUrl : '');
      const effectiveAudioState = audioUrl
        ? state.audioState
        : (state.mediaKind === 'audio' ? state.mediaState : null);
      mediaAudio.loop = effectiveAudioState ? effectiveAudioState.loop === true : style.mediaLoop === true;
      syncMediaElementState(mediaAudio, effectiveAudioUrl, effectiveAudioState, !style.greenScreen);
    };
    const stateUrl = '/current?outputId=' + encodeURIComponent(outputId);
    const fetchCurrent = () => fetch(stateUrl, { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('Could not load current text.');
        return response.json();
      })
      .then(setState)
      .catch((error) => console.error('Could not load current text:', error));

    const connectSocket = () => {
      const socketProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(socketProtocol + '//' + location.host + '/?outputId=' + encodeURIComponent(outputId));
      socket.addEventListener('message', (event) => {
        try {
          setState(JSON.parse(event.data));
        } catch (error) {
          console.error('Received an invalid text update:', error);
        }
      });
      socket.addEventListener('open', fetchCurrent);
      socket.addEventListener('close', () => setTimeout(connectSocket, 1000));
      socket.addEventListener('error', () => socket.close());
    };

    fetchCurrent();
    connectSocket();
    setInterval(fetchCurrent, 500);
  </script>
</body>
</html>`;

const EXTENSION_ORIGIN_PATTERN = /^chrome-extension:\/\/[a-p]{32}$/;
const DEFAULT_OUTPUT_STYLE = Object.freeze({
  visible: true,
  fontSize: 5,
  fontFamily: '',
  textBold: false,
  slideAlign: 'middle',
  sideMargin: 30,
  textShadow: true,
  shadowDarkness: 0.7,
  textOutline: false,
  outlineWidth: 0.7,
  greenScreen: false,
  audioEnabled: false
});

function isValidOutputId(outputId) {
  return typeof outputId === 'string' && /^side-app-[1-5]$/.test(outputId);
}

function isAssetLayerUrl(value, outputId, layer) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value, 'http://localhost');
    return url.origin === 'http://localhost' &&
      url.pathname === `/assets/${outputId}/${layer}` &&
      !url.username &&
      !url.password;
  } catch {
    return false;
  }
}

function isValidLayerUrl(value, outputId, layer) {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string') return false;
  if (isAssetLayerUrl(value, outputId, layer)) return true;

  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function boundedNumber(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function normalizeYoutubeState(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || typeof value.videoId !== 'string' ||
      !/^[A-Za-z0-9_-]{11}$/.test(value.videoId)) return null;

  return {
    videoId: value.videoId,
    currentTime: boundedNumber(value.currentTime, 0, 0, 86400),
    duration: boundedNumber(value.duration, 0, 0, 86400),
    volume: boundedNumber(value.volume, 100, 0, 100),
    paused: value.paused !== false
  };
}

function normalizeMediaPlaybackState(value, includeLoop = false) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') return null;

  const normalized = {
    currentTime: boundedNumber(value.currentTime, 0, 0, 86400),
    paused: value.paused !== false,
    volume: boundedNumber(value.volume, 1, 0, 1)
  };
  if (includeLoop) {
    normalized.loop = value.loop === true;
  }
  return normalized;
}

function normalizeStyle(style = {}) {
  return {
    visible: style.visible !== false,
    backgroundVisible: style.backgroundVisible === true,
    backgroundZoom: style.backgroundZoom === true,
    bgDimmer: boundedNumber(style.bgDimmer, 0, 0, 90),
    mediaVisible: style.mediaVisible === true,
    mediaLoop: style.mediaLoop === true,
    timelineVisible: style.timelineVisible === true,
    audioEnabled: style.audioEnabled === true,
    fontSize: boundedNumber(style.fontSize, DEFAULT_OUTPUT_STYLE.fontSize, 1, 100),
    fontFamily: typeof style.fontFamily === 'string' ? style.fontFamily.slice(0, 128) : '',
    textBold: style.textBold === true,
    slideAlign: ['top', 'middle', 'bottom'].includes(style.slideAlign) ? style.slideAlign : 'middle',
    sideMargin: boundedNumber(style.sideMargin, DEFAULT_OUTPUT_STYLE.sideMargin, 0, 45),
    textShadow: style.textShadow !== false,
    shadowDarkness: boundedNumber(style.shadowDarkness, DEFAULT_OUTPUT_STYLE.shadowDarkness, 0, 1),
    textOutline: style.textOutline === true,
    outlineWidth: boundedNumber(style.outlineWidth, DEFAULT_OUTPUT_STYLE.outlineWidth, 0, 20),
    greenScreen: style.greenScreen === true
  };
}

function isValidRemoteSlideList(slides) {
  return Array.isArray(slides) &&
    slides.length <= 1000 &&
    Buffer.byteLength(JSON.stringify(slides), 'utf8') <= MAX_REMOTE_SLIDE_BYTES &&
    slides.every(slide =>
      slide &&
      typeof slide.text === 'string' &&
      typeof slide.translation === 'string'
    );
}

function createHubServer({
  onOutputAssignmentsChange = () => {},
  onUpdateRequirementChange = () => {}
} = {}) {
  const app = express();
  const server = http.createServer(app);
  const webSocketServer = new WebSocketServer({ server });
  const instanceId = randomUUID();
  const outputStates = new Map();
  let remoteSlideState = { slides: [], activeSlideIndex: -1 };
  const assets = new Map();
  const configuredOutputIds = new Set();
  const getAssetKey = (outputId, layer) => `${outputId}/${layer}`;
  const getAssetPath = (outputId, layer) => `/assets/${outputId}/${layer}`;
  const broadcastOutputState = (outputId, state) => {
    const message = JSON.stringify(state);
    webSocketServer.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN && client.outputId === outputId) {
        client.send(message);
      }
    });
  };
  const clearOutputState = (outputId) => ({
    text: '',
    slides: [],
    activeSlideIndex: -1,
    backgroundUrl: '',
    mediaUrl: '',
    mediaKind: '',
    audioUrl: '',
    mediaState: null,
    audioState: null,
    youtubeState: null,
    style: { ...DEFAULT_OUTPUT_STYLE, visible: false, backgroundVisible: false, mediaVisible: false }
  });
  const getOutputState = (outputId) => ({
    ...(outputStates.get(outputId) || {
      text: '',
      backgroundUrl: '',
      mediaUrl: '',
      mediaKind: '',
      audioUrl: '',
      mediaState: null,
      audioState: null,
      youtubeState: null,
      style: { ...DEFAULT_OUTPUT_STYLE, visible: false, backgroundVisible: false, mediaVisible: false }
    }),
    ...remoteSlideState
  });
  const broadcastControlAvailability = () => {
    const connected = [...webSocketServer.clients].some(client =>
      client.role === 'extension-control' && client.readyState === WebSocket.OPEN
    );
    const message = JSON.stringify({ type: 'control-availability', connected });
    webSocketServer.clients.forEach(client => {
      if (client.role === 'remote-control' && client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
  };

  app.use((req, res, next) => {
    const origin = req.get('Origin');
    const isExtensionOrigin = origin && EXTENSION_ORIGIN_PATTERN.test(origin);

    if (isExtensionOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.get('Access-Control-Request-Private-Network') === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
    }

    if (req.method === 'OPTIONS') {
      return res.sendStatus(isExtensionOrigin ? 204 : 403);
    }

    next();
  });

  app.use(express.json({ limit: '10mb' }));

  app.get('/ping', (req, res) => {
    const requestedVersion = typeof req.query.requiredVersion === 'string'
      ? req.query.requiredVersion
      : null;
    const versionComparison = compareVersions(requestedVersion, APP_VERSION);
    const requiredVersion = versionComparison === 1 ? requestedVersion : null;
    onUpdateRequirementChange(requiredVersion);
    res.json({
      status: 'ok',
      instanceId,
      version: APP_VERSION,
      requiredVersion,
      updateAvailable: requiredVersion !== null
    });
  });

  app.post('/configure', (req, res) => {
    const outputIds = req.body?.outputIds;
    if (!Array.isArray(outputIds) || outputIds.length > 5) {
      return res.status(400).json({ error: 'Provide an array of up to five output IDs.' });
    }

    const seenOutputIds = new Set();
    for (const outputId of outputIds) {
      if (!isValidOutputId(outputId) || seenOutputIds.has(outputId)) {
        return res.status(400).json({ error: 'Output IDs must be valid and unique.' });
      }
      seenOutputIds.add(outputId);
    }

    for (const key of assets.keys()) {
      const outputId = key.slice(0, key.indexOf('/'));
      if (!seenOutputIds.has(outputId)) assets.delete(key);
    }
    for (const outputId of configuredOutputIds) {
      if (seenOutputIds.has(outputId)) continue;
      const state = clearOutputState(outputId);
      outputStates.set(outputId, state);
      broadcastOutputState(outputId, state);
    }
    configuredOutputIds.clear();
    seenOutputIds.forEach(outputId => configuredOutputIds.add(outputId));
    onOutputAssignmentsChange(outputIds);
    res.json({ status: 'ok', outputIds });
  });

  app.get('/current', (req, res) => {
    const outputId = req.query.outputId || 'side-app-1';
    if (!isValidOutputId(outputId)) {
      return res.status(400).json({ error: 'Invalid outputId.' });
    }
    res.set('Cache-Control', 'no-store').json(getOutputState(outputId));
  });

  app.post(
    '/assets/:outputId/:layer',
    express.raw({ type: '*/*', limit: MAX_ASSET_BYTES }),
    (req, res) => {
      const { outputId, layer } = req.params;
      if (!isValidOutputId(outputId) || !['background', 'media', 'audio'].includes(layer)) {
        return res.status(400).json({ error: 'Invalid output or layer.' });
      }

      const contentType = (req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      if (!contentType.startsWith('image/') && !contentType.startsWith('video/') && !contentType.startsWith('audio/')) {
        return res.status(415).json({ error: 'Only image, video, and audio assets are supported.' });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'Provide a non-empty image, video, or audio asset.' });
      }

      const key = getAssetKey(outputId, layer);
      const previousSize = assets.get(key)?.data.length || 0;
      const totalSize = [...assets.values()].reduce((total, asset) => total + asset.data.length, 0);
      if (totalSize - previousSize + req.body.length > MAX_TOTAL_ASSET_BYTES) {
        return res.status(413).json({ error: 'The hub asset storage limit has been reached.' });
      }

      assets.set(key, { data: req.body, contentType });
      res.status(201).json({ url: `${getAssetPath(outputId, layer)}?v=${randomUUID()}` });
    }
  );

  app.get('/assets/:outputId/:layer', (req, res) => {
    const { outputId, layer } = req.params;
    if (!isValidOutputId(outputId) || !['background', 'media', 'audio'].includes(layer)) {
      return res.status(400).json({ error: 'Invalid output or layer.' });
    }

    const asset = assets.get(getAssetKey(outputId, layer));
    if (!asset) return res.sendStatus(404);

    res.set({
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Type': asset.contentType,
      'X-Content-Type-Options': 'nosniff'
    });
    const ranges = req.range(asset.data.length);
    if (ranges !== undefined) {
      if (!Array.isArray(ranges) || ranges.length !== 1) {
        return res.status(416).set('Content-Range', `bytes */${asset.data.length}`).end();
      }
      const { start, end } = ranges[0];
      return res.status(206)
        .set('Content-Range', `bytes ${start}-${end}/${asset.data.length}`)
        .set('Content-Length', end - start + 1)
        .end(asset.data.subarray(start, end + 1));
    }
    res.send(asset.data);
  });

  app.post('/update', (req, res) => {
    const updates = Array.isArray(req.body?.updates) ? req.body.updates : [req.body];
    if (updates.length === 0 || updates.length > 5) {
      return res.status(400).json({ error: 'Provide between one and five output updates.' });
    }

    const seenOutputIds = new Set();
    for (const update of updates) {
      const outputId = update?.outputId || 'side-app-1';
      if (!isValidOutputId(outputId) || typeof update?.text !== 'string') {
        return res.status(400).json({ error: 'Each output update requires a valid outputId and text string.' });
      }
      if (update.slides !== undefined && !isValidRemoteSlideList(update.slides)) {
        return res.status(400).json({ error: 'Slide lists must contain up to 1000 slides and fit within the size limit.' });
      }
      const slides = update.slides ?? remoteSlideState.slides;
      const activeSlideIndex = update.activeSlideIndex ??
        (update.slides !== undefined ? -1 : remoteSlideState.activeSlideIndex);
      if (!Number.isInteger(activeSlideIndex) ||
          activeSlideIndex < -1 ||
          (slides.length === 0 ? activeSlideIndex !== -1 : activeSlideIndex >= slides.length)) {
        return res.status(400).json({ error: 'Active slide index must refer to a slide in the provided list.' });
      }
      if (!isValidLayerUrl(update.backgroundUrl, outputId, 'background') ||
          !isValidLayerUrl(update.mediaUrl, outputId, 'media') ||
          !isValidLayerUrl(update.audioUrl, outputId, 'audio') ||
          (update.mediaKind !== undefined && !['', 'image', 'video', 'audio', 'youtube'].includes(update.mediaKind)) ||
          (update.youtubeState !== undefined && update.youtubeState !== null &&
           normalizeYoutubeState(update.youtubeState) === null)) {
        return res.status(400).json({ error: 'Output layer URLs and media kind must be valid.' });
      }
      if (seenOutputIds.has(outputId)) {
        return res.status(400).json({ error: 'Each outputId can appear only once per update.' });
      }
      seenOutputIds.add(outputId);
    }

    updates.forEach((update) => {
      const outputId = update.outputId || 'side-app-1';
      if (update.slides !== undefined) {
        remoteSlideState = {
          slides: update.slides,
          activeSlideIndex: update.activeSlideIndex ?? -1
        };
      } else if (update.activeSlideIndex !== undefined) {
        remoteSlideState = {
          ...remoteSlideState,
          activeSlideIndex: update.activeSlideIndex
        };
      }
      const backgroundUrl = update.backgroundUrl || '';
      const mediaUrl = update.mediaUrl || '';
      const audioUrl = update.audioUrl || '';
      const youtubeState = normalizeYoutubeState(update.youtubeState);
      const mediaState = normalizeMediaPlaybackState(update.mediaState, false);
      const audioState = normalizeMediaPlaybackState(update.audioState, true);
      const state = {
        text: update.text,
        ...remoteSlideState,
        backgroundUrl,
        mediaUrl,
        mediaKind: update.mediaKind === 'youtube' && youtubeState
          ? 'youtube'
          : mediaUrl
            ? (update.mediaKind === 'video' || update.mediaKind === 'audio'
              ? update.mediaKind
              : 'image')
            : '',
        audioUrl,
        mediaState,
        audioState,
        youtubeState,
        style: normalizeStyle(update.style)
      };
      if (!isAssetLayerUrl(backgroundUrl, outputId, 'background')) {
        assets.delete(getAssetKey(outputId, 'background'));
      }
      if (!isAssetLayerUrl(mediaUrl, outputId, 'media')) {
        assets.delete(getAssetKey(outputId, 'media'));
      }
      if (!isAssetLayerUrl(audioUrl, outputId, 'audio')) {
        assets.delete(getAssetKey(outputId, 'audio'));
      }
      outputStates.set(outputId, state);
      broadcastOutputState(outputId, state);
    });

    res.json({ status: 'ok' });
  });

  app.get('/overlay', (req, res) => {
    const outputId = req.query.outputId || 'side-app-1';
    if (!isValidOutputId(outputId)) {
      return res.status(400).send('Invalid outputId.');
    }
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate').type('html').send(OVERLAY_HTML);
  });

  app.get('/remote-control', (req, res) => {
    const outputId = req.query.outputId;
    if (outputId && !isValidOutputId(outputId)) {
      return res.status(400).send('Invalid outputId.');
    }
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate').type('html').send(REMOTE_CONTROL_HTML);
  });

  app.get('/remote-control.js', (req, res) => {
    const packagedScript = process.resourcesPath
      ? path.join(process.resourcesPath, 'remote_control', 'remote_control.js')
      : '';
    const sourceScript = path.resolve(__dirname, '../..', 'remote_control', 'remote_control.js');
    const scriptPath = [packagedScript, sourceScript].find(candidate => candidate && fs.existsSync(candidate));
    if (!scriptPath) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store').type('application/javascript').sendFile(scriptPath);
  });

  app.get('/remote-control.css', (req, res) => {
    const packagedStylesheet = process.resourcesPath
      ? path.join(process.resourcesPath, 'remote_control', 'slides_container.css')
      : '';
    const sourceStylesheet = path.resolve(__dirname, '../..', 'sidepanel', 'slides', 'slides_container.css');
    const stylesheetPath = [packagedStylesheet, sourceStylesheet]
      .find(candidate => candidate && fs.existsSync(candidate));
    if (!stylesheetPath) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store').type('text/css').sendFile(stylesheetPath);
  });

  app.get('/slide-text-search.js', (req, res) => {
    const packagedScript = process.resourcesPath
      ? path.join(process.resourcesPath, 'remote_control', 'slide_text_search.js')
      : '';
    const sourceScript = path.resolve(__dirname, '../..', 'sidepanel', 'slides', 'slide_text_search.js');
    const scriptPath = [packagedScript, sourceScript].find(candidate => candidate && fs.existsSync(candidate));
    if (!scriptPath) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store').type('application/javascript').sendFile(scriptPath);
  });

  webSocketServer.on('connection', (client, request) => {
    const requestUrl = new URL(request.url, 'http://localhost');
    if (requestUrl.pathname === '/control') {
      const role = requestUrl.searchParams.get('role');
      if (role === 'extension') {
        if (!EXTENSION_ORIGIN_PATTERN.test(request.headers.origin || '')) {
          client.close(1008, 'Extension origin required');
          return;
        }
        client.role = 'extension-control';
        client.on('close', broadcastControlAvailability);
        broadcastControlAvailability();
        return;
      }
      if (role !== 'remote') {
        client.close(1008, 'Invalid control role');
        return;
      }

      const requestedOutputId = requestUrl.searchParams.get('outputId');
      const outputId = requestedOutputId || configuredOutputIds.values().next().value;
      let originHost = '';
      try {
        originHost = new URL(request.headers.origin).host;
      } catch {
        client.close(1008, 'Same-origin remote page required');
        return;
      }
      if (!outputId ||
          !isValidOutputId(outputId) ||
          !configuredOutputIds.has(outputId) ||
          originHost !== request.headers.host) {
        client.close(1008, 'Invalid or unconfigured output');
        return;
      }

      client.role = 'remote-control';
      client.outputId = outputId;
      client.send(JSON.stringify(getOutputState(outputId)));
      const connected = [...webSocketServer.clients].some(other =>
        other.role === 'extension-control' && other.readyState === WebSocket.OPEN
      );
      client.send(JSON.stringify({ type: 'control-availability', connected }));
      client.on('message', rawMessage => {
        let message;
        try {
          message = JSON.parse(rawMessage.toString());
        } catch {
          client.send(JSON.stringify({ type: 'control-result', ok: false, error: 'Invalid command.' }));
          return;
        }

        if (message?.type !== 'select-slide' || !Number.isInteger(message.index)) {
          client.send(JSON.stringify({ type: 'control-result', ok: false, error: 'Unsupported command.' }));
          return;
        }

        const state = getOutputState(outputId);
        if (message.index < 0 || message.index >= state.slides.length) {
          client.send(JSON.stringify({
            type: 'control-result',
            ok: false,
            activeSlideIndex: state.activeSlideIndex,
            error: 'That slide is no longer available.'
          }));
          return;
        }

        const command = JSON.stringify({
          type: 'select-slide',
          index: message.index,
          outputId
        });
        const controllers = [...webSocketServer.clients].filter(other =>
          other.role === 'extension-control' && other.readyState === WebSocket.OPEN
        );
        if (controllers.length === 0) {
          client.send(JSON.stringify({
            type: 'control-result',
            ok: false,
            activeSlideIndex: state.activeSlideIndex,
            error: 'Open the Browser Presenter sidepanel to control slides.'
          }));
          return;
        }

        controllers.forEach(controller => controller.send(command));
        client.send(JSON.stringify({ type: 'control-result', ok: true, activeSlideIndex: message.index }));
      });
      return;
    }

    if (requestUrl.pathname !== '/') {
      client.close(1008, 'Unknown websocket path');
      return;
    }

    const outputId = requestUrl.searchParams.get('outputId') || 'side-app-1';
    if (!isValidOutputId(outputId)) {
      client.close(1008, 'Invalid outputId');
      return;
    }
    client.role = 'overlay';
    client.outputId = outputId;
    client.send(JSON.stringify(getOutputState(outputId)));
  });

  return { app, server, webSocketServer };
}

module.exports = { createHubServer };
