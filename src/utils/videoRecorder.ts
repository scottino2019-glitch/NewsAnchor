import { lipSyncEngine } from './audioLipSync';

export interface RecorderState {
  isRecording: boolean;
  recordedSeconds: number;
  downloadUrl: string | null;
  mimeType: string;
  errorMessage?: string | null;
}

export class VideoRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private intervalTimer: number | null = null;
  private stopFallbackTimer: number | null = null;
  private seconds = 0;
  private lastDownloadUrl: string | null = null;
  private activeVideoStream: MediaStream | null = null;
  private activeMimeType = 'video/webm';
  private onStateChange?: (state: RecorderState) => void;

  private clearTimers() {
    if (this.intervalTimer !== null) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    if (this.stopFallbackTimer !== null) {
      clearTimeout(this.stopFallbackTimer);
      this.stopFallbackTimer = null;
    }
  }

  private cleanupStreams() {
    if (this.activeVideoStream) {
      this.activeVideoStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      this.activeVideoStream = null;
    }
    lipSyncEngine.releaseRecordingAudioStream();
  }

  private cleanupPreviousRecorder() {
    this.clearTimers();
    if (this.mediaRecorder) {
      this.mediaRecorder.ondataavailable = null;
      this.mediaRecorder.onstop = null;
      this.mediaRecorder.onerror = null;
      if (this.mediaRecorder.state !== 'inactive') {
        try {
          this.mediaRecorder.stop();
        } catch {
          // ignore
        }
      }
      this.mediaRecorder = null;
    }
    this.cleanupStreams();
    this.recordedChunks = [];
  }

  private finalizeRecording(errorMessage: string | null = null) {
    this.clearTimers();
    const chunks = this.recordedChunks;
    this.recordedChunks = [];
    this.mediaRecorder = null;
    this.cleanupStreams();

    let url: string | null = null;
    if (chunks.length > 0) {
      try {
        const blob = new Blob(chunks, { type: this.activeMimeType });
        if (blob.size > 0) {
          url = URL.createObjectURL(blob);
          this.lastDownloadUrl = url;
        }
      } catch (err) {
        console.warn('Error finalizing recorded video blob:', err);
      }
    }

    if (this.onStateChange) {
      this.onStateChange({
        isRecording: false,
        recordedSeconds: this.seconds,
        downloadUrl: url,
        mimeType: this.activeMimeType,
        errorMessage,
      });
    }
  }

  private createMediaRecorder(stream: MediaStream, mimeType: string): MediaRecorder {
    const optionAttempts: MediaRecorderOptions[] = [
      { mimeType, videoBitsPerSecond: 2000000, audioBitsPerSecond: 128000 },
      { mimeType },
      {},
    ];
    for (const opts of optionAttempts) {
      try {
        return new MediaRecorder(stream, opts);
      } catch {
        // try next fallback options
      }
    }
    return new MediaRecorder(stream);
  }

  public async startRecording(
    canvasElement: HTMLCanvasElement,
    onStateChange: (state: RecorderState) => void
  ): Promise<boolean> {
    this.cleanupPreviousRecorder();
    if (this.lastDownloadUrl) {
      URL.revokeObjectURL(this.lastDownloadUrl);
      this.lastDownloadUrl = null;
    }

    this.onStateChange = onStateChange;
    this.recordedChunks = [];
    this.seconds = 0;

    try {
      const ctx = lipSyncEngine.initAudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const videoStream = canvasElement.captureStream(30);
      this.activeVideoStream = videoStream;
      const audioStream = lipSyncEngine.createRecordingAudioStream();

      const combinedStream = new MediaStream();
      videoStream.getVideoTracks().forEach((track) => {
        track.enabled = true;
        combinedStream.addTrack(track);
      });
      audioStream.getAudioTracks().forEach((track) => {
        track.enabled = true;
        combinedStream.addTrack(track);
      });

      const candidates = [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=h264,opus',
        'video/webm',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4',
      ];
      const mimeType =
        typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
          ? candidates.find((c) => MediaRecorder.isTypeSupported(c)) || 'video/webm'
          : 'video/webm';

      const recorder = this.createMediaRecorder(combinedStream, mimeType);
      const effectiveMimeType = recorder.mimeType || mimeType;
      this.activeMimeType = effectiveMimeType;
      this.mediaRecorder = recorder;

      recorder.ondataavailable = (event) => {
        if (this.mediaRecorder !== recorder) return;
        if (event.data && event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      recorder.onerror = (event: any) => {
        if (this.mediaRecorder !== recorder) return;
        console.error('MediaRecorder runtime error:', event?.error || event);
        this.finalizeRecording('Errore durante la codifica video. Registrazione salvata fino a questo punto.');
      };

      recorder.onstop = () => {
        if (this.mediaRecorder !== recorder) return;
        this.finalizeRecording(null);
      };

      recorder.start(1000);

      this.intervalTimer = window.setInterval(() => {
        this.seconds += 1;
        if (this.onStateChange) {
          this.onStateChange({
            isRecording: true,
            recordedSeconds: this.seconds,
            downloadUrl: null,
            mimeType: effectiveMimeType,
            errorMessage: null,
          });
        }
      }, 1000);

      this.onStateChange({
        isRecording: true,
        recordedSeconds: 0,
        downloadUrl: null,
        mimeType: effectiveMimeType,
        errorMessage: null,
      });

      return true;
    } catch (err) {
      console.error('Error starting video recording:', err);
      this.cleanupStreams();
      if (this.onStateChange) {
        this.onStateChange({
          isRecording: false,
          recordedSeconds: 0,
          downloadUrl: null,
          mimeType: this.activeMimeType,
          errorMessage: 'Impossibile avviare la registrazione video in questo browser.',
        });
      }
      return false;
    }
  }

  public stopRecording() {
    this.clearTimers();
    const recorder = this.mediaRecorder;
    if (!recorder || recorder.state === 'inactive') {
      if (recorder) {
        this.finalizeRecording(null);
      } else {
        this.cleanupStreams();
      }
      return;
    }

    try {
      recorder.stop();
    } catch (err) {
      console.warn('Error calling MediaRecorder.stop():', err);
      this.finalizeRecording(null);
      return;
    }

    // Safety fallback if Chrome ever stalls onstop on an ended capture stream
    this.stopFallbackTimer = window.setTimeout(() => {
      if (this.mediaRecorder === recorder) {
        this.finalizeRecording(null);
      }
    }, 2500);
  }
}

export const videoRecorder = new VideoRecorder();
