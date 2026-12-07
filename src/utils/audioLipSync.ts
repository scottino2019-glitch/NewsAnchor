import { VisemeShape } from '../types/news';

export interface DetailedViseme {
  viseme: VisemeShape;
  openness: number; // 0 to 1 (mouth vertical opening)
  width: number; // 0 to 1 (mouth horizontal stretch)
  roundness: number; // 0 to 1 (pucker/round)
  jawDrop: number; // 0 to 1 (lower jaw displacement)
  teethVisible: number; // 0 to 1 (how much upper/lower teeth peek through)
  tongueVisible: number; // 0 to 1
  eyebrowLift: number; // 0 to 1 (accented emphasis)
}

export const REST_VISEME: DetailedViseme = {
  viseme: 'rest',
  openness: 0.02,
  width: 0.5,
  roundness: 0.2,
  jawDrop: 0,
  teethVisible: 0,
  tongueVisible: 0,
  eyebrowLift: 0,
};

export class AudioLipSyncEngine {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private destinationNode: MediaStreamAudioDestinationNode | null = null;
  private recordingDestinationNode: MediaStreamAudioDestinationNode | null = null;
  private recordingKeepaliveSource: AudioBufferSourceNode | null = null;
  private dataArray: Uint8Array | null = null;
  private isPlaying = false;
  private playbackToken = 0;
  private lastUpdateAt = 0;
  private activePlaybackWatchdog: number | null = null;
  private smoothedViseme: DetailedViseme = { ...REST_VISEME };

  // For browser speechSynthesis procedural fallback
  private syntheticSpeaking = false;
  private synthStartTime = 0;
  private synthSyllables: Array<{ time: number; viseme: VisemeShape; duration: number }> = [];

  constructor() {
    // AudioContext will be initialized on user interaction
  }

  public initAudioContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      this.audioCtx = new AudioCtxClass();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.55;
      this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);

      this.gainNode = this.audioCtx.createGain();
      this.gainNode.gain.value = 0.85;
      this.gainNode.channelCount = 2;
      this.gainNode.channelCountMode = 'explicit';
      this.gainNode.channelInterpretation = 'speakers';

      // Gentle broadcast limiter for speakers & FFT analyser
      this.compressorNode = this.audioCtx.createDynamicsCompressor();
      this.compressorNode.threshold.value = -6;
      this.compressorNode.knee.value = 6;
      this.compressorNode.ratio.value = 4;
      this.compressorNode.attack.value = 0.003;
      this.compressorNode.release.value = 0.15;

      this.destinationNode = this.audioCtx.createMediaStreamDestination();
      this.destinationNode.channelCount = 2;
      this.destinationNode.channelCountMode = 'explicit';

      this.gainNode.connect(this.compressorNode);
      this.compressorNode.connect(this.audioCtx.destination);
      this.compressorNode.connect(this.analyser);
      this.gainNode.connect(this.destinationNode);
    }

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    return this.audioCtx;
  }

  // Create a fresh stereo MediaStreamAudioDestinationNode with a continuous PCM pump for MediaRecorder
  public createRecordingAudioStream(): MediaStream {
    const ctx = this.initAudioContext();
    this.releaseRecordingAudioStream();

    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 2;
    dest.channelCountMode = 'explicit';
    dest.channelInterpretation = 'speakers';

    // Connect main TTS gainNode directly to recording destination (0.85 headroom avoids clipping)
    if (this.gainNode) {
      this.gainNode.connect(dest);
    }

    // Continuous 2-channel stereo silent PCM loop keeps MediaRecorder's Opus track pumping frames at 48kHz from t=0
    const silentBuffer = ctx.createBuffer(2, ctx.sampleRate, ctx.sampleRate);
    const keepalive = ctx.createBufferSource();
    keepalive.buffer = silentBuffer;
    keepalive.loop = true;
    keepalive.connect(dest);
    keepalive.start();

    this.recordingDestinationNode = dest;
    this.recordingKeepaliveSource = keepalive;
    return dest.stream;
  }

  public releaseRecordingAudioStream() {
    if (this.recordingKeepaliveSource) {
      try {
        this.recordingKeepaliveSource.stop();
        this.recordingKeepaliveSource.disconnect();
      } catch {
        // ignore
      }
      this.recordingKeepaliveSource = null;
    }
    if (this.recordingDestinationNode) {
      if (this.gainNode) {
        try {
          this.gainNode.disconnect(this.recordingDestinationNode);
        } catch {
          // ignore
        }
      }
      this.recordingDestinationNode = null;
    }
  }

  public getAudioStream(): MediaStream | null {
    return this.recordingDestinationNode
      ? this.recordingDestinationNode.stream
      : this.destinationNode
      ? this.destinationNode.stream
      : null;
  }

  // Ensure any decoded AudioBuffer (including mono MP3s) is converted to explicit 2-channel stereo
  private ensureStereoBuffer(buffer: AudioBuffer): AudioBuffer {
    if (buffer.numberOfChannels >= 2) return buffer;
    const ctx = this.initAudioContext();
    const stereo = ctx.createBuffer(2, buffer.length, buffer.sampleRate);
    const monoData = buffer.getChannelData(0);
    stereo.getChannelData(0).set(monoData);
    stereo.getChannelData(1).set(monoData);
    return stereo;
  }

  // Concatenate multiple decoded AudioBuffers into one seamless 2-channel stereo PCM AudioBuffer
  public concatenateAudioBuffers(buffers: AudioBuffer[]): AudioBuffer | null {
    if (buffers.length === 0) return null;
    if (buffers.length === 1) return this.ensureStereoBuffer(buffers[0]);

    const ctx = this.initAudioContext();
    const sampleRate = buffers[0].sampleRate;
    const numberOfChannels = 2; // Always stereo for consistent MediaRecorder/WebAudio routing
    const pauseSamples = Math.floor(sampleRate * 0.12); // 120ms natural sentence pause
    const fadeSamples = Math.floor(sampleRate * 0.006); // 6ms anti-click fade

    const totalLength =
      buffers.reduce((acc, b) => acc + b.length, 0) +
      Math.max(0, buffers.length - 1) * pauseSamples;

    const merged = ctx.createBuffer(numberOfChannels, totalLength, sampleRate);

    for (let channel = 0; channel < numberOfChannels; channel++) {
      const channelData = merged.getChannelData(channel);
      let offset = 0;
      for (let bIdx = 0; bIdx < buffers.length; bIdx++) {
        const b = buffers[bIdx];
        const src = channel < b.numberOfChannels ? b.getChannelData(channel) : b.getChannelData(0);
        channelData.set(src, offset);

        // Apply tiny linear fade-in/out at chunk edges to eliminate pops/clicks
        const fadeLen = Math.min(fadeSamples, Math.floor(b.length / 4));
        for (let i = 0; i < fadeLen; i++) {
          const factor = i / fadeLen;
          channelData[offset + i] *= factor;
          channelData[offset + b.length - 1 - i] *= factor;
        }

        offset += b.length;
        if (bIdx < buffers.length - 1) {
          offset += pauseSamples; // Silence already zero-initialized
        }
      }
    }
    return merged;
  }

  // Play audio chunks (each chunk is a standalone valid MP3 buffer, decoded cleanly)
  public async playAudioChunks(
    chunkBuffers: ArrayBuffer[],
    onEnded?: () => void,
    playbackRate: number = 1.0
  ): Promise<number> {
    const ctx = this.initAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.stop();
    const myToken = ++this.playbackToken;

    const decodedBuffers: AudioBuffer[] = [];
    for (const chunk of chunkBuffers) {
      if (myToken !== this.playbackToken) return 0;
      try {
        const decoded = await ctx.decodeAudioData(chunk.slice(0));
        if (myToken !== this.playbackToken) return 0;
        decodedBuffers.push(decoded);
      } catch (e) {
        console.warn('Error decoding individual audio chunk:', e);
      }
    }

    if (myToken !== this.playbackToken) return 0;

    if (decodedBuffers.length !== chunkBuffers.length || decodedBuffers.length === 0) {
      return 0;
    }

    const mergedBuffer = this.concatenateAudioBuffers(decodedBuffers);
    if (!mergedBuffer) {
      return 0;
    }

    return this.playDecodedAudioBuffer(mergedBuffer, onEnded, playbackRate, myToken);
  }

  // Play a single array buffer
  public async playAudioBuffer(
    arrayBuffer: ArrayBuffer,
    onEnded?: () => void,
    playbackRate: number = 1.0
  ): Promise<number> {
    const ctx = this.initAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.stop();
    const myToken = ++this.playbackToken;

    try {
      const decodedBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
      if (myToken !== this.playbackToken) return 0;
      return this.playDecodedAudioBuffer(
        this.ensureStereoBuffer(decodedBuffer),
        onEnded,
        playbackRate,
        myToken
      );
    } catch (e) {
      console.warn('Error decoding audio buffer:', e);
      return 0;
    }
  }

  private clearPlaybackWatchdog() {
    if (this.activePlaybackWatchdog !== null) {
      window.clearTimeout(this.activePlaybackWatchdog);
      this.activePlaybackWatchdog = null;
    }
  }

  private stopActiveSource() {
    this.clearPlaybackWatchdog();
    if (this.currentSource) {
      try {
        this.currentSource.onended = null;
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch {
        // ignore already stopped
      }
      this.currentSource = null;
    }
    this.isPlaying = false;
  }

  // Common playback logic for a decoded AudioBuffer
  private playDecodedAudioBuffer(
    decodedBuffer: AudioBuffer,
    onEnded?: () => void,
    playbackRate: number = 1.0,
    expectedToken?: number
  ): number {
    if (expectedToken !== undefined && expectedToken !== this.playbackToken) {
      return 0;
    }

    const ctx = this.initAudioContext();
    this.stopActiveSource();

    const source = ctx.createBufferSource();
    source.buffer = this.ensureStereoBuffer(decodedBuffer);

    const safeRate =
      typeof playbackRate === 'number' && !isNaN(playbackRate)
        ? Math.min(1.25, Math.max(0.8, playbackRate))
        : 1.0;
    source.playbackRate.value = safeRate;

    if (this.gainNode) {
      source.connect(this.gainNode);
    }

    this.currentSource = source;
    this.isPlaying = true;
    const activeToken = expectedToken ?? this.playbackToken;
    const durationSec = decodedBuffer.duration / safeRate;
    let settled = false;

    const finalizePlayback = () => {
      if (settled) return;
      settled = true;
      this.clearPlaybackWatchdog();
      if (this.currentSource === source) {
        this.isPlaying = false;
        this.currentSource = null;
      }
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      if (activeToken === this.playbackToken && onEnded) {
        onEnded();
      }
    };

    source.onended = finalizePlayback;
    this.activePlaybackWatchdog = window.setTimeout(
      finalizePlayback,
      Math.max(1500, Math.ceil((durationSec + 2.5) * 1000))
    );

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    source.start(0);
    return durationSec;
  }

  // Procedural speaking for Web Speech API and interactive phoneme tests
  public startSyntheticSpeaking(text: string, durationSeconds = 5, steadyViseme?: VisemeShape) {
    this.syntheticSpeaking = true;
    this.synthStartTime = performance.now();

    if (steadyViseme) {
      this.synthSyllables = [{ time: 0, viseme: steadyViseme, duration: Math.max(0.5, durationSeconds) }];
      return;
    }

    const words = text.trim().split(/\s+/).filter(Boolean);
    const timeline: Array<{ time: number; viseme: VisemeShape; duration: number }> = [];
    let curTime = 0;
    const totalWordPauses = Math.max(0, words.length - 1) * 0.06;
    const speakBudget = Math.max(0.4, durationSeconds - totalWordPauses);
    const avgWordDuration = speakBudget / Math.max(words.length, 1);

    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      const letters = words[wIdx].toLowerCase().split('');
      const step = avgWordDuration / Math.max(letters.length, 1);

      for (const char of letters) {
        let v: VisemeShape = 'rest';
        if (['a', 'á', 'à', 'ä', 'я'].includes(char)) v = 'open_a';
        else if (['o', 'ó', 'ò', 'ö', 'u', 'ú', 'ù', 'ю'].includes(char)) v = 'round_o';
        else if (['e', 'é', 'è', 'i', 'í', 'ì', 'ы', 'и'].includes(char)) v = 'wide_e';
        else if (['m', 'b', 'p', 'м', 'б', 'п'].includes(char)) v = 'pressed_m';
        else if (['f', 'v', 'ф', 'в'].includes(char)) v = 'teeth_f';
        else if (['l', 'r', 't', 'd', 's', 'z', 'n', 'л', 'р', 'т', 'д', 'с', 'з', 'н'].includes(char)) v = 'tongue_l';
        else v = 'open_a';

        timeline.push({ time: curTime, viseme: v, duration: step });
        curTime += step;
      }
      if (wIdx < words.length - 1) {
        curTime += 0.06;
      }
    }

    this.synthSyllables = timeline;
  }

  public stopSyntheticSpeaking() {
    this.syntheticSpeaking = false;
    this.synthSyllables = [];
  }

  public stop() {
    this.playbackToken++;
    this.stopActiveSource();
    this.stopSyntheticSpeaking();
  }

  public getIsPlaying(): boolean {
    return this.isPlaying || this.syntheticSpeaking;
  }

  public getSmoothedViseme(): DetailedViseme {
    return this.smoothedViseme;
  }

  // Call on every animation frame to get the instantaneous lip-sync targets
  public update(sensitivity = 1.0, range = 1.0): DetailedViseme {
    const now = performance.now();
    if (now - this.lastUpdateAt < 10) {
      return this.smoothedViseme;
    }
    this.lastUpdateAt = now;

    let target: DetailedViseme = { ...REST_VISEME };

    if (this.isPlaying && this.analyser && this.dataArray) {
      this.analyser.getByteFrequencyData(this.dataArray as any);

      const totalBins = this.dataArray.length;
      const speechBinEnd = Math.min(30, totalBins);
      const highBinEnd = Math.min(68, totalBins);

      let lowSum = 0;
      let midSum = 0;
      let highSum = 0;
      let speechSum = 0;

      for (let i = 1; i < 7 && i < totalBins; i++) lowSum += this.dataArray[i];
      for (let i = 7; i < 22 && i < totalBins; i++) midSum += this.dataArray[i];
      for (let i = 22; i < highBinEnd; i++) highSum += this.dataArray[i];
      for (let i = 1; i < speechBinEnd; i++) speechSum += this.dataArray[i];

      const avgLow = (lowSum / 6) / 255;
      const avgMid = (midSum / 15) / 255;
      const avgHigh = (highSum / Math.max(1, highBinEnd - 22)) / 255;
      const speechRms = (speechSum / Math.max(1, speechBinEnd - 1)) / 255;

      const sensLow = Math.min(1.0, avgLow * sensitivity * 1.95);
      const sensMid = Math.min(1.0, avgMid * sensitivity * 2.1);
      const sensHigh = Math.min(1.0, avgHigh * sensitivity * 2.4);
      const sensEnergy = Math.min(1.0, speechRms * sensitivity * 2.6);

      const threshold = 0.04;

      if (sensEnergy > threshold) {
        const teethBoost = Math.min(1.4, 0.55 + 0.45 * range);
        if (sensLow >= sensMid * 1.1 && sensLow >= sensHigh) {
          if (sensLow > 0.35 && sensHigh < 0.25) {
            target = {
              viseme: 'round_o',
              openness: Math.min(1.0, Math.max(0.36, sensLow * 0.92) * range),
              width: 0.22,
              roundness: 0.85,
              jawDrop: Math.min(1.0, sensLow * 0.72 * range),
              teethVisible: Math.min(1.0, 0.24 * teethBoost),
              tongueVisible: 0.1,
              eyebrowLift: sensLow > 0.55 ? 0.25 : 0.08,
            };
          } else {
            target = {
              viseme: 'open_a',
              openness: Math.min(1.0, Math.max(0.4, sensLow * 0.98) * range),
              width: Math.min(1.0, 0.58 * (0.85 + 0.15 * range)),
              roundness: 0.2,
              jawDrop: Math.min(1.0, sensLow * 0.82 * range),
              teethVisible: Math.min(1.0, 0.62 * teethBoost),
              tongueVisible: 0.15,
              eyebrowLift: sensLow > 0.5 ? 0.25 : 0.08,
            };
          }
        } else if (sensMid >= sensLow && sensMid >= sensHigh) {
          target = {
            viseme: 'wide_e',
            openness: Math.min(1.0, Math.max(0.34, sensMid * 0.86) * range),
            width: Math.min(1.0, (0.68 + sensMid * 0.28) * (0.85 + 0.15 * range)),
            roundness: 0.08,
            jawDrop: Math.min(1.0, sensMid * 0.62 * range),
            teethVisible: Math.min(1.0, 0.74 * teethBoost),
            tongueVisible: 0.1,
            eyebrowLift: sensMid > 0.5 ? 0.2 : 0.05,
          };
        } else if (sensHigh > 0.15) {
          target = {
            viseme: 'teeth_f',
            openness: Math.min(0.9, Math.max(0.24, sensHigh * 0.62) * range),
            width: 0.66,
            roundness: 0.1,
            jawDrop: Math.min(0.85, sensHigh * 0.38 * range),
            teethVisible: Math.min(1.0, 0.82 * teethBoost),
            tongueVisible: 0.05,
            eyebrowLift: 0.1,
          };
        } else {
          target = {
            viseme: 'open_a',
            openness: Math.min(1.0, Math.max(0.36, sensEnergy * 0.92) * range),
            width: Math.min(1.0, 0.58 * (0.85 + 0.15 * range)),
            roundness: 0.2,
            jawDrop: Math.min(1.0, sensEnergy * 0.72 * range),
            teethVisible: Math.min(1.0, 0.54 * teethBoost),
            tongueVisible: 0.1,
            eyebrowLift: sensEnergy * 0.12,
          };
        }
      } else {
        target = { ...REST_VISEME };
      }
    } else if (this.syntheticSpeaking) {
      const elapsed = (performance.now() - this.synthStartTime) / 1000;
      const current = this.synthSyllables.find(
        (s) => elapsed >= s.time && elapsed <= s.time + s.duration
      );

      if (current && current.viseme !== 'rest') {
        const v = current.viseme;
        const teethBoost = Math.min(1.4, 0.55 + 0.45 * range);
        if (v === 'open_a') {
          target = {
            viseme: 'open_a',
            openness: Math.min(1.0, 0.66 * range),
            width: Math.min(1.0, 0.58 * (0.85 + 0.15 * range)),
            roundness: 0.18,
            jawDrop: Math.min(1.0, 0.56 * range),
            teethVisible: Math.min(1.0, 0.62 * teethBoost),
            tongueVisible: 0.15,
            eyebrowLift: 0.15,
          };
        } else if (v === 'round_o') {
          target = {
            viseme: 'round_o',
            openness: Math.min(1.0, 0.54 * range),
            width: 0.2,
            roundness: 0.85,
            jawDrop: Math.min(1.0, 0.44 * range),
            teethVisible: Math.min(1.0, 0.24 * teethBoost),
            tongueVisible: 0.05,
            eyebrowLift: 0.1,
          };
        } else if (v === 'wide_e') {
          target = {
            viseme: 'wide_e',
            openness: Math.min(1.0, 0.46 * range),
            width: Math.min(1.0, 0.92 * (0.85 + 0.15 * range)),
            roundness: 0.05,
            jawDrop: Math.min(1.0, 0.34 * range),
            teethVisible: Math.min(1.0, 0.74 * teethBoost),
            tongueVisible: 0.1,
            eyebrowLift: 0.08,
          };
        } else if (v === 'teeth_f') {
          target = {
            viseme: 'teeth_f',
            openness: Math.min(0.9, 0.3 * range),
            width: 0.66,
            roundness: 0.1,
            jawDrop: Math.min(0.8, 0.2 * range),
            teethVisible: Math.min(1.0, 0.82 * teethBoost),
            tongueVisible: 0.05,
            eyebrowLift: 0.05,
          };
        } else if (v === 'pressed_m') {
          target = {
            viseme: 'pressed_m',
            openness: 0.04,
            width: 0.52,
            roundness: 0.15,
            jawDrop: 0.02,
            teethVisible: 0,
            tongueVisible: 0,
            eyebrowLift: 0.05,
          };
        } else {
          target = {
            viseme: 'tongue_l',
            openness: Math.min(1.0, 0.44 * range),
            width: 0.56,
            roundness: 0.1,
            jawDrop: Math.min(1.0, 0.36 * range),
            teethVisible: Math.min(1.0, 0.64 * teethBoost),
            tongueVisible: 0.25,
            eyebrowLift: 0.05,
          };
        }
      } else {
        target = { ...REST_VISEME };
      }
    }

    // Responsive linear interpolation for natural broadcast lip-sync motion
    const lerpFactor = 0.38;
    this.smoothedViseme = {
      viseme: target.viseme,
      openness: this.lerp(this.smoothedViseme.openness, target.openness, lerpFactor),
      width: this.lerp(this.smoothedViseme.width, target.width, lerpFactor),
      roundness: this.lerp(this.smoothedViseme.roundness, target.roundness, lerpFactor),
      jawDrop: this.lerp(this.smoothedViseme.jawDrop, target.jawDrop, lerpFactor),
      teethVisible: this.lerp(this.smoothedViseme.teethVisible, target.teethVisible, lerpFactor),
      tongueVisible: this.lerp(this.smoothedViseme.tongueVisible, target.tongueVisible, lerpFactor),
      eyebrowLift: this.lerp(this.smoothedViseme.eyebrowLift, target.eyebrowLift, lerpFactor),
    };

    return this.smoothedViseme;
  }

  private lerp(start: number, end: number, amt: number): number {
    return (1 - amt) * start + amt * end;
  }
}

export const lipSyncEngine = new AudioLipSyncEngine();
