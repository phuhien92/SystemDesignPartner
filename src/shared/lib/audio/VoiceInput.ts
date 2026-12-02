import { AudioRecorder } from "../../../shared/lib/audio/AudioRecorder";
import { transcribeAudio } from "../../../shared/lib/gemini";
import { GeminiLiveClient } from "../../../shared/lib/ai/GeminiLiveClient";
import { PcmCapture } from "../../../shared/lib/audio/pcmCapture";

export class VoiceInput {
  private audioRecorder: AudioRecorder;
  private apiKey: string;
  private model: string;
  private apiMode: "rest" | "live";
  private liveClient: GeminiLiveClient | null = null;
  private pcmCapture: PcmCapture | null = null;
  private liveTranscript = "";
  private onPartialTranscript: ((text: string) => void) | null = null;
  private finishLive: (() => void) | null = null;
  private liveDebounce: ReturnType<typeof setTimeout> | null = null;
  private activeMode: "rest" | "live" = "rest";
  private audioBuffer: string[] = [];
  private static readonly START_DEADLINE_MS = 8000;
  private static readonly MAX_BUFFER_CHUNKS = 160; // ~5 seconds at 16kHz mono

  constructor(apiKey: string, audioModel: string) {
    this.audioRecorder = new AudioRecorder();
    this.apiKey = apiKey;
    this.model = audioModel;
    this.apiMode = "live";
  }

  setOnPartialTranscript(callback: (text: string) => void): void {
    this.onPartialTranscript = callback;
  }

  updateModel(audioModel: string): void {
    this.model = audioModel;
    this.apiMode = "live";
  }

  private starting: Promise<void> | null = null;

  startListening(): Promise<void> {
    this.starting = this.begin();
    return this.starting;
  }

  private async begin(): Promise<void> {
    if (this.apiMode === "live") {
      try {
        await this.startLive();
        this.activeMode = "live";
        return;
      } catch {
        this.apiMode = "rest";
      }
    }
    this.activeMode = "rest";
    return this.audioRecorder.start();
  }

  async stopAndTranscribe(): Promise<string> {
    // Stopping while a start is still connecting would pick the wrong capture mode and leave the other one running.
    await this.starting?.catch(() => undefined);
    if (this.activeMode === "live") {
      return this.stopLive();
    }
    const { blob } = await this.audioRecorder.stop();
    if (blob.size === 0) {
      return "";
    }
    const segments = await transcribeAudio(this.apiKey, this.model, blob);
    return segments.map((s) => s.text).join(" ");
  }

  private startLive(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.liveTranscript = "";
      this.audioBuffer = [];
      let settled = false;
      let abandoned = false;
      const capture = new PcmCapture();
      // A start that never finishes (socket closed or stalled before setup) must not hold End or leave the microphone open.
      const abandon = (error: Error) => {
        if (settled) return;
        settled = true;
        abandoned = true;
        clearTimeout(deadline);
        capture.stop();
        this.pcmCapture = null;
        this.liveClient?.disconnect();
        this.liveClient = null;
        reject(error);
      };
      const deadline = setTimeout(() => abandon(new Error("Live dictation did not start in time.")), VoiceInput.START_DEADLINE_MS);

      // Start capturing audio immediately — buffer chunks until WebSocket is ready
      this.pcmCapture = capture;
      this.pcmCapture.start((base64) => {
        if (this.liveClient) {
          this.liveClient.sendAudio(base64);
        } else {
          if (this.audioBuffer.length < VoiceInput.MAX_BUFFER_CHUNKS) {
            this.audioBuffer.push(base64);
          }
        }
      }).then(
        () => {
          // The microphone opened after the start was given up on: release it.
          if (abandoned) capture.stop();
        },
        (err) => abandon(err instanceof Error ? err : new Error(String(err))),
      );

      const isTranscribe = this.model.includes("transcribe");
      this.liveClient = new GeminiLiveClient(
        this.apiKey,
        this.model,
        {
          onSetupComplete: () => {
            if (settled) return;
            // Flush buffered audio chunks
            for (const chunk of this.audioBuffer) {
              this.liveClient?.sendAudio(chunk);
            }
            this.audioBuffer = [];
            settled = true;
            clearTimeout(deadline);
            resolve();
          },
          onInputTranscript: (text) => {
            this.liveTranscript += text;
            if (this.liveDebounce) {
              clearTimeout(this.liveDebounce);
              this.liveDebounce = setTimeout(() => this.finishLive?.(), 1500);
            }
            this.onPartialTranscript?.(this.liveTranscript);
          },
          onTurnComplete: () => {
            if (!this.liveDebounce) {
              this.liveDebounce = setTimeout(() => this.finishLive?.(), 1500);
            }
          },
          onError: (error) => {
            abandon(new Error(error));
          },
          onClose: () => {
            this.liveClient = null;
            abandon(new Error("The live dictation connection closed before it was ready."));
          },
        },
        isTranscribe ? { responseModalities: ["TEXT"] } : undefined,
      );

      this.liveClient.connect();
    });
  }

  private stopLive(): Promise<string> {
    return new Promise((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        const transcript = this.liveTranscript.trim();
        this.finishLive = null;
        if (this.liveDebounce) {
          clearTimeout(this.liveDebounce);
          this.liveDebounce = null;
        }
        this.pcmCapture?.stop();
        this.pcmCapture = null;
        setTimeout(() => {
          this.liveClient?.disconnect();
          this.liveClient = null;
        }, 500);
        resolve(transcript);
      };

      this.finishLive = finish;
      const isTranscribe = this.model.includes("transcribe");
      if (isTranscribe) {
        this.liveClient?.sendAudioStreamEnd();
      }
      this.liveClient?.sendTurnComplete();

      setTimeout(finish, 5000);
    });
  }
}
