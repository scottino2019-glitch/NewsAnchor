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
  private activeVideoStream: MediaStream | null = null;
  private onStateChange?: (state: RecorderState) => void;

  private cleanupStreams() {
    if (this.activeVideoStream) {
      this.activeVideoStream.getTracks().forEach((t) => t.stop());
      this.activeVideoStream = null;
    }
    lipSyncEngine.releaseRecordingAudioStream();
  }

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
    this.cleanupStreams();
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  private createMediaRecorder(stream: MediaStream, mimeType: string): MediaRecorder {
    const optionAttempts: MediaRecorderOptions[] = [
      { mimeType, videoBitsPerSecond: 2500000, audioBitsPerSecond: 128000 },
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
      const mimeType = candidates.find((c) => MediaRecorder.isTypeSupported(c)) || 'video/webm';

      const recorder = this.createMediaRecorder(combinedStream, mimeType);
      const effectiveMimeType = recorder.mimeType || mimeType;
      this.mediaRecorder = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      recorder.onstop = () => {
        if (this.mediaRecorder !== recorder) return;
        const blob = new Blob(this.recordedChunks, { type: effectiveMimeType });
        const url = URL.createObjectURL(blob);
        this.lastDownloadUrl = url;
        this.mediaRecorder = null;
        this.cleanupStreams();

        if (this.intervalTimer) {
          clearInterval(this.intervalTimer);
          this.intervalTimer = null;
        }
        if (this.onStateChange) {
          this.onStateChange({
            isRecording: false,
            recordedSeconds: this.seconds,
            downloadUrl: url,
            mimeType: effectiveMimeType,
          });
        }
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
          });
        }
      }, 1000);

      this.onStateChange({
        isRecording: true,
        recordedSeconds: 0,
        downloadUrl: null,
        mimeType: effectiveMimeType,
      });

      return true;
    } catch (err) {
      console.error('Error starting video recording:', err);
      this.cleanupStreams();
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
