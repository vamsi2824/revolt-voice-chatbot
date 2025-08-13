// app.js — Restored to original version for full voice functionality.
// (Code from Attachment 1)

// Get DOM elements
const themeToggle = document.getElementById("theme-toggle");
const sessionToggleButton = document.getElementById("sessionToggleButton");
const body = document.body;

// Session state variables
let isSessionActive = false;
let isLoadingSession = false;
let audioStreamEnded = false;
let pendingPlaybackTimeout = null;

// Audio context and WebSocket variables
let audioContext; // For microphone input processing AND playback
let mediaStreamSource;
let inputNode; // For AudioWorkletNode
let localStream;
let webSocket;

const TARGET_SAMPLE_RATE = 16000; // Still used by input-processor.js
const PLAYBACK_SAMPLE_RATE = 24000; // Live API audio output is 24kHz

// Audio scheduling variables
let nextStartTime = 0;
let activeSources = new Set();

// --- Theme Toggle Functionality ---
function applyTheme(theme) {
  if (theme === "dark") {
    body.classList.add("dark-mode");
    themeToggle.checked = true;
  } else {
    body.classList.remove("dark-mode");
    themeToggle.checked = false;
  }
}
const savedTheme =
  localStorage.getItem("theme") ||
  (window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light");
applyTheme(savedTheme);
themeToggle.addEventListener("change", function () {
  const newTheme = this.checked ? "dark" : "light";
  applyTheme(newTheme);
  localStorage.setItem("theme", newTheme);
});
window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", (e) => {
    const newColorScheme = e.matches ? "dark" : "light";
    applyTheme(newColorScheme);
    localStorage.setItem("theme", newColorScheme);
  });

// --- Session Toggle Button Functionality ---
sessionToggleButton.addEventListener("click", function () {
  if (isLoadingSession) return;
  if (isSessionActive) {
    endSession();
  } else {
    startSession();
  }
});

async function startSession() {
  isLoadingSession = true;
  sessionToggleButton.disabled = true;
  sessionToggleButton.classList.add("loading-state");
  sessionToggleButton.innerHTML = "";
  sessionToggleButton.setAttribute("aria-label", "Loading session...");

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioContext = new (window.AudioContext || window.webkitAudioContext)();

    // --- AudioWorklet Input setup ---
    await audioContext.audioWorklet.addModule("input-processor.js");
    mediaStreamSource = audioContext.createMediaStreamSource(localStream);
    inputNode = new AudioWorkletNode(audioContext, "input-processor", {
      processorOptions: {
        inputSampleRate: audioContext.sampleRate,
        targetSampleRate: TARGET_SAMPLE_RATE,
      },
    });

    inputNode.port.onmessage = (event) => {
      if (event.data && webSocket && webSocket.readyState === WebSocket.OPEN) {
        webSocket.send(event.data);
      }
    };
    mediaStreamSource.connect(inputNode);
    inputNode.connect(audioContext.destination).disconnect(); // Connect and disconnect to keep process running without feedback

    // --- WebSocket setup ---
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    webSocket = new WebSocket(`${protocol}//${window.location.host}`);
    webSocket.binaryType = "arraybuffer";

    webSocket.onopen = () => console.log("WebSocket connection established.");

    webSocket.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        const view = new DataView(event.data);
        const messageType = view.getUint8(0);
        if (messageType === 0x01) {
          // Audio data
          const audioData = event.data.slice(1);
          queueAudio(audioData);
        } else if (messageType === 0x02) {
          // Turn complete
          console.log("AI turn complete.");
          audioStreamEnded = true;
        }
      } else {
        const message = JSON.parse(event.data);
        if (
          message.type === "status" &&
          message.message === "AI session opened."
        ) {
          playSound("sounds/stream-start.ogg");
          isSessionActive = true;
          isLoadingSession = false;
          sessionToggleButton.disabled = false;
          sessionToggleButton.classList.remove("loading-state");
          sessionToggleButton.classList.add("active-session");
          sessionToggleButton.setAttribute("aria-label", "End session");
          console.log("Session started successfully");
        } else if (message.type === "error") {
          console.error("Error from server:", message.message);
          endSession();
        }
      }
    };

    webSocket.onerror = (error) => {
      console.error("WebSocket error:", error);
      endSessionCleanup();
    };
    webSocket.onclose = () => {
      console.log("WebSocket connection closed.");
      endSessionCleanup();
    };
  } catch (err) {
    console.error("Error in startSession:", err);
    endSessionCleanup();
  }
}

function endSession() {
  if (webSocket && webSocket.readyState === WebSocket.OPEN) {
    webSocket.close(1000, "User ended session");
  } else {
    endSessionCleanup();
  }
}

function endSessionCleanup() {
  if (isSessionActive || isLoadingSession) playSound("sounds/stream-end.ogg");
  console.log("Running cleanup...");

  if (localStream) localStream.getTracks().forEach((track) => track.stop());
  if (inputNode) inputNode.disconnect();
  if (mediaStreamSource) mediaStreamSource.disconnect();
  if (audioContext) audioContext.close();

  activeSources.forEach((source) => source.stop());
  activeSources.clear();

  localStream = mediaStreamSource = inputNode = audioContext = webSocket = null;
  nextStartTime = 0;
  isSessionActive = false;
  isLoadingSession = false;

  sessionToggleButton.disabled = false;
  sessionToggleButton.classList.remove("loading-state", "active-session");
  sessionToggleButton.setAttribute("aria-label", "Start session");
  console.log("Session ended and cleaned up.");
}

async function queueAudio(arrayBuffer) {
  if (!audioContext) return;
  if (audioContext.state === "suspended") await audioContext.resume();

  console.log("queueAudio called, bytes:", arrayBuffer.byteLength);

  // The server sends 16-bit PCM, 24kHz, mono. Convert to Float32.
  const int16Array = new Int16Array(arrayBuffer);
  const float32Array = new Float32Array(int16Array.length);
  for (let i = 0; i < int16Array.length; i++) {
    float32Array[i] = int16Array[i] / 32768.0;
  }

  const audioBuffer = audioContext.createBuffer(
    1,
    float32Array.length,
    PLAYBACK_SAMPLE_RATE
  );
  audioBuffer.copyToChannel(float32Array, 0);

  const source = audioContext.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(audioContext.destination);
  source.onended = () => activeSources.delete(source);

  const currentTime = audioContext.currentTime;
  const startTime = Math.max(currentTime, nextStartTime);
  source.start(startTime);
  nextStartTime = startTime + audioBuffer.duration;
  activeSources.add(source);
}

function playSound(soundFile) {
  try {
    const audio = new Audio(soundFile);
    audio.play();
  } catch (e) {
    console.error("Error playing sound:", soundFile, e);
  }
}
