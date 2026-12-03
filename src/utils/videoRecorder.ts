import { lipSyncEngine } from './audioLipSync';

export interface RecorderState {
  isRecording: boolean;
  recordedSeconds: number;
  downloadUrl: string | null;
  mimeType: string;
}

export class VideoRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private intervalTimer: number | null = null;
  private seconds = 0;
  private lastDownloadUrl: string | null = null;
  private onStateChange?: (state: RecorderState) => void;

  private cleanupPreviousRecorder() {
    if (this.mediaRecorder) {
      this.mediaRecorder.ondataavailable = null;
      this.mediaRecorder.onstop = null;
      if (this.mediaRecorder.state !== 'inactive') {
        try {
          this.mediaRecorder.stop();
        } catch {
          // ignore
        }
      }
      this.mediaRecorder = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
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

      const videoStream = canvasElement.captureStream(30); // 30 FPS
      const audioStream = lipSyncEngine.getAudioStream();

      const combinedTracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
      if (audioStream) {
        const audioTracks = audioStream.getAudioTracks();
        for (const track of audioTracks) {
          track.enabled = true;
          combinedTracks.push(track);
        }
      }

      const combinedStream = new MediaStream(combinedTracks);

      const candidates = [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=h264,opus',
        'video/webm',
      ];
      const mimeType = candidates.find((c) => MediaRecorder.isTypeSupported(c)) || 'video/webm';

      const recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: 2500000,
        audioBitsPerSecond: 128000,
      });
      this.mediaRecorder = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      recorder.onstop = () => {
        if (this.mediaRecorder !== recorder) return;
        const blob = new Blob(this.recordedChunks, { type: mimeType });
        const url = URL.createObjectURL(blob);
        this.lastDownloadUrl = url;
        this.mediaRecorder = null;

        if (this.intervalTimer) {
          clearInterval(this.intervalTimer);
          this.intervalTimer = null;
        }
        if (this.onStateChange) {
          this.onStateChange({
            isRecording: false,
            recordedSeconds: this.seconds,
            downloadUrl: url,
            mimeType,
          });
        }
      };

      recorder.start(250);

      this.intervalTimer = window.setInterval(() => {
        this.seconds += 1;
        if (this.onStateChange) {
          this.onStateChange({
            isRecording: true,
            recordedSeconds: this.seconds,
            downloadUrl: null,
            mimeType,
          });
        }
      }, 1000);

      this.onStateChange({
        isRecording: true,
        recordedSeconds: 0,
        downloadUrl: null,
        mimeType,
      });

      return true;
    } catch (err) {
      console.error('Error starting video recording:', err);
      return false;
    }
  }

  public stopRecording() {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }
}

export const videoRecorder = new VideoRecorder();
