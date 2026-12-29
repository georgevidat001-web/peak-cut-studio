const form = document.querySelector("#url-form");
const input = document.querySelector("#video-url");
const error = document.querySelector("#form-error");
const loadButton = document.querySelector("#load-button");
const exportButton = document.querySelector("#export-button");
const overlay = document.querySelector("#loading-overlay");
const loadingTitle = document.querySelector("#loading-title");
const loadingMessage = document.querySelector("#loading-message");
const createScreen = document.querySelector("#create-screen");
const resultsScreen = document.querySelector("#results-screen");
const video = document.querySelector("#video-preview");
const sourceLabel = document.querySelector("#source-label");
const exportStatus = document.querySelector("#export-status");
const installButton = document.querySelector("#install-button");
const installStatus = document.querySelector("#install-status");

const MAX_VIDEO_SECONDS = 10 * 60;
const MAX_OUTPUT_DIMENSION = 1920;
const WATERMARK_TEXT = "PEAK CUT · FREE";

let pendingInstallPrompt;
let audioContext;
let mediaAudioSource;
let exportInProgress = false;
let onVideoEnded;
let onVideoPaused;

const isAppleMobile =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;

if (isStandalone) installButton.hidden = true;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  pendingInstallPrompt = event;
});

installButton.addEventListener("click", async () => {
  installStatus.hidden = false;

  if (pendingInstallPrompt) {
    const installPrompt = pendingInstallPrompt;
    pendingInstallPrompt = null;
    try {
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      installStatus.textContent =
        outcome === "accepted"
          ? "Peak Cut Studio was installed."
          : "Installation was canceled. You can install it later from your browser menu.";
    } catch (installError) {
      installStatus.textContent = `Installation failed: ${installError.message}`;
    }
    return;
  }

  installStatus.textContent = isAppleMobile
    ? "On iPhone or iPad, open this page in Safari, tap Share, then choose Add to Home Screen."
    : "In Chrome or Edge, open the browser menu and choose Install Peak Cut Studio. On Android, choose Install app or Add to Home screen.";
});

window.addEventListener("appinstalled", () => {
  installButton.hidden = true;
  installStatus.hidden = false;
  installStatus.textContent = "Peak Cut Studio is installed.";
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js").catch((registrationError) => {
      console.error("Peak Cut offline support could not be enabled.", registrationError);
    });
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  error.textContent = "";

  if (input.value.trim().length > 2048) {
    error.textContent = "Video links must be 2,048 characters or fewer.";
    input.focus();
    return;
  }

  let videoUrl;
  try {
    videoUrl = new URL(input.value.trim());
  } catch {
    error.textContent = "Enter a complete HTTPS link to a video file.";
    input.focus();
    return;
  }

  if (videoUrl.protocol !== "https:" || !videoUrl.hostname || videoUrl.username || videoUrl.password) {
    error.textContent = "Use an HTTPS video-file URL without embedded credentials.";
    input.focus();
    return;
  }

  loadButton.disabled = true;
  loadButton.querySelector("span").textContent = "Loading video...";
  overlay.hidden = false;
  loadingTitle.textContent = "Loading video";
  loadingMessage.textContent = "Connecting directly to the video host.";

  try {
    await loadDirectVideo(videoUrl);
    sourceLabel.textContent = `${videoUrl.hostname} · ${formatDuration(video.duration)}`;
    exportStatus.textContent = "";
    createScreen.hidden = true;
    resultsScreen.hidden = false;
    resultsScreen.querySelector("h1").focus({ preventScroll: true });
    window.requestAnimationFrame(() => window.scrollTo(0, 0));
  } catch (loadError) {
    error.textContent = loadError.message;
    video.pause();
    video.removeAttribute("src");
    video.load();
  } finally {
    loadButton.disabled = false;
    loadButton.querySelector("span").textContent = "Load video";
    overlay.hidden = true;
  }
});

function loadDirectVideo(videoUrl) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout = window.setTimeout(() => {
      finish(new Error("The video host did not respond. Check the URL and try again."));
    }, 20000);

    function finish(loadError) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.removeEventListener("loadedmetadata", onMetadata);
      video.removeEventListener("error", onError);
      if (loadError) reject(loadError);
      else resolve();
    }

    function onMetadata() {
      if (!Number.isFinite(video.duration) || video.duration <= 0) {
        finish(new Error("This link does not point to a playable video file."));
      } else if (video.duration > MAX_VIDEO_SECONDS) {
        finish(new Error("Videos must be 10 minutes or shorter to export in the browser."));
      } else if (!video.videoWidth || !video.videoHeight) {
        finish(new Error("The video has no usable image track."));
      } else {
        finish();
      }
    }

    function onError() {
      finish(new Error("Could not load this video. Use a direct MP4 or WebM link from an HTTPS host that allows CORS."));
    }

    video.addEventListener("loadedmetadata", onMetadata);
    video.addEventListener("error", onError);
    video.crossOrigin = "anonymous";
    video.src = videoUrl.href;
    video.load();
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) onMetadata();
  });
}

document.querySelector("#back-button").addEventListener("click", () => {
  video.pause();
  video.removeAttribute("src");
  video.load();
  resultsScreen.hidden = true;
  createScreen.hidden = false;
  createScreen.querySelector("h1").focus({ preventScroll: true });
  window.requestAnimationFrame(() => window.scrollTo(0, 0));
});

exportButton.addEventListener("click", () => {
  if (!exportInProgress) exportWatermarkedVideo();
});

async function exportWatermarkedVideo() {
  if (!video.currentSrc || video.readyState < HTMLMediaElement.HAVE_METADATA) {
    exportStatus.textContent = "Load a video before exporting.";
    return;
  }
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    exportStatus.textContent = "This browser does not support video export. Try a current version of Chrome, Edge, or Firefox.";
    return;
  }

  const mimeType = getRecorderMimeType();
  if (!mimeType) {
    exportStatus.textContent = "This browser cannot create a supported WebM export.";
    return;
  }

  exportInProgress = true;
  exportButton.disabled = true;
  exportStatus.textContent = "";
  overlay.hidden = false;
  loadingTitle.textContent = "Recording your export";
  loadingMessage.textContent = "Playing and watermarking the video in your browser.";

  let canvasStream;
  let audioDestination;
  let recorder;
  let frameRequest;
  let stopTimer;
  let recordingTimedOut = false;
  let recorderFailed = false;

  try {
    if (!video.paused) video.pause();
    await seekVideoToStart();

    const scale = Math.min(1, MAX_OUTPUT_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create an export canvas.");

    canvasStream = canvas.captureStream(30);
    audioDestination = createAudioDestination();
    audioDestination.stream.getAudioTracks().forEach((track) => canvasStream.addTrack(track));

    recorder = new MediaRecorder(canvasStream, {
      mimeType,
      videoBitsPerSecond: 5_000_000,
    });

    const recording = new Promise((resolve) => {
      const chunks = [];
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size) chunks.push(event.data);
      });
      recorder.addEventListener("error", () => {
        recorderFailed = true;
        if (recorder.state !== "inactive") recorder.stop();
      }, { once: true });
      recorder.addEventListener("stop", () => {
        resolve({ blob: new Blob(chunks, { type: recorder.mimeType || mimeType }) });
      }, { once: true });
    });

    function drawFrame() {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      drawWatermark(context, canvas.width, canvas.height);
      if (recorder.state === "recording" && !video.ended) {
        frameRequest = window.requestAnimationFrame(drawFrame);
      }
    }

    const stopRecording = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };
    let pausedBeforeEnd = false;
    onVideoEnded = stopRecording;
    onVideoPaused = () => {
      if (!video.ended) {
        pausedBeforeEnd = true;
        stopRecording();
      }
    };
    video.addEventListener("ended", onVideoEnded, { once: true });
    video.addEventListener("pause", onVideoPaused, { once: true });

    recorder.start();
    drawFrame();
    stopTimer = window.setTimeout(() => {
      recordingTimedOut = true;
      stopRecording();
    }, (video.duration + 5) * 1000);
    const playback = video.play();

    try {
      await audioContext.resume();
      await playback;
    } catch (playError) {
      stopRecording();
      throw new Error(`Could not play this video for export: ${playError.message}`);
    }

    const { blob } = await recording;
    if (pausedBeforeEnd) throw new Error("Playback was paused before the export finished. Start the export again.");
    if (recorderFailed || recordingTimedOut) throw new Error("The browser stopped recording before the export finished.");
    if (!blob.size) throw new Error("The browser produced an empty video file.");
    downloadBlob(blob, video.currentSrc);
    exportStatus.textContent = `Export ready (${formatBytes(blob.size)}). Peak Cut watermark included.`;
  } catch (exportError) {
    exportStatus.textContent = `Export failed: ${exportError.message}`;
  } finally {
    window.clearTimeout(stopTimer);
    window.cancelAnimationFrame(frameRequest);
    if (onVideoEnded) video.removeEventListener("ended", onVideoEnded);
    if (onVideoPaused) video.removeEventListener("pause", onVideoPaused);
    onVideoEnded = null;
    onVideoPaused = null;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    if (!video.paused) video.pause();
    if (canvasStream) canvasStream.getTracks().forEach((track) => track.stop());
    if (audioDestination) {
      if (mediaAudioSource) mediaAudioSource.disconnect(audioDestination);
      audioDestination.stream.getTracks().forEach((track) => track.stop());
    }
    overlay.hidden = true;
    exportButton.disabled = false;
    exportInProgress = false;
  }
}

function seekVideoToStart() {
  if (video.currentTime === 0 && !video.seeking) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      finish(new Error("The video could not seek to the beginning. Try loading it again."));
    }, 10000);

    function finish(seekError) {
      window.clearTimeout(timeout);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      if (seekError) reject(seekError);
      else resolve();
    }

    function onSeeked() {
      finish();
    }

    function onError() {
      finish(new Error("The video could not seek to the beginning. Try loading it again."));
    }

    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    try {
      video.currentTime = 0;
      if (video.currentTime === 0 && !video.seeking) finish();
    } catch (seekError) {
      finish(new Error(`The video could not seek to the beginning: ${seekError.message}`));
    }
  });
}

function createAudioDestination() {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) throw new Error("This browser cannot capture the video audio track.");
  if (!audioContext) {
    audioContext = new AudioContextConstructor();
    mediaAudioSource = audioContext.createMediaElementSource(video);
    mediaAudioSource.connect(audioContext.destination);
  }
  const destination = audioContext.createMediaStreamDestination();
  mediaAudioSource.connect(destination);
  return destination;
}

function getRecorderMimeType() {
  if (typeof MediaRecorder.isTypeSupported !== "function") return "";
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) || "";
}

function drawWatermark(context, width, height) {
  const fontSize = Math.max(12, Math.round(Math.min(width, height) * 0.035));
  const padding = Math.round(fontSize * 0.65);
  context.save();
  context.font = `700 ${fontSize}px system-ui, sans-serif`;
  const textWidth = context.measureText(WATERMARK_TEXT).width;
  const boxWidth = textWidth + padding * 2;
  const boxHeight = fontSize + padding * 1.5;
  const x = Math.max(4, width - boxWidth - padding);
  const y = Math.max(4, height - boxHeight - padding);
  context.fillStyle = "rgba(20, 18, 27, 0.76)";
  context.beginPath();
  if (typeof context.roundRect === "function") {
    context.roundRect(x, y, boxWidth, boxHeight, Math.max(4, fontSize * 0.35));
  } else {
    context.rect(x, y, boxWidth, boxHeight);
  }
  context.fill();
  context.fillStyle = "#fff";
  context.textBaseline = "middle";
  context.fillText(WATERMARK_TEXT, x + padding, y + boxHeight / 2);
  context.restore();
}

function downloadBlob(blob, source) {
  const hostname = new URL(source).hostname.replace(/[^a-z0-9.-]/gi, "-");
  const date = new Date().toISOString().slice(0, 10);
  const extension = blob.type.includes("mp4") ? "mp4" : "webm";
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = `${hostname}-peak-cut-free-${date}.${extension}`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
}

function formatBytes(bytes) {
  return bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
