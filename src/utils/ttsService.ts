import { lipSyncEngine } from './audioLipSync';
import { ALL_GOOGLE_AND_ANDROID_VOICES, STUDIO_CLOUD_VOICES } from '../data/googleVoices';

export interface TTSResult {
  source: 'browser' | 'google_tts';
  audioBuffer?: ArrayBuffer;
  duration?: number;
  error?: string;
}

interface CachedTTSAudio {
  chunks?: string[];
  audioData?: string;
}

export class TTSService {
  private audioCache = new Map<string, CachedTTSAudio>();
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private activeFetchController: AbortController | null = null;
  private speechToken = 0;

  // Speak news text cleanly (uses Web Audio server TTS for Studio voices & during video recording)
  public async speakNews(
    text: string,
    voiceName: string = '',
    languageCode: string = 'it-IT',
    onEnd?: () => void,
    options?: { pitch?: number; rate?: number; forceWebAudio?: boolean }
  ): Promise<{ source: 'browser' | 'google_tts'; duration: number }> {
    const cleanText = text.replace(/[\n\r]+/g, ' ').trim();
    if (!cleanText) {
      if (onEnd) onEnd();
      return { source: 'browser', duration: 0 };
    }

    // Unlock Web Audio synchronously while still inside the user click gesture
    try {
      lipSyncEngine.initAudioContext();
    } catch {
      // ignore if AudioContext cannot be created in restricted contexts
    }

    const studioPreset = STUDIO_CLOUD_VOICES.find(
      (gv) =>
        gv.id.toLowerCase() === voiceName.toLowerCase() ||
        gv.name.toLowerCase() === voiceName.toLowerCase()
    );

    const targetPitch =
      typeof options?.pitch === 'number' && !isNaN(options.pitch) ? options.pitch : 1.0;

    const targetRate =
      typeof options?.rate === 'number' && !isNaN(options.rate)
        ? options.rate
        : studioPreset?.rateDefault ?? 1.0;

    // 1. Unless Web Audio is required (e.g. during video recording), check for matching installed browser voice
    if (!options?.forceWebAudio && !studioPreset && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const voices = window.speechSynthesis.getVoices();
      const vTarget = voiceName.trim().toLowerCase();

      const matchedBrowserVoice = voices.find(
        (v) =>
          v.name.toLowerCase() === vTarget ||
          (v.voiceURI && v.voiceURI.toLowerCase() === vTarget) ||
          v.name.toLowerCase().startsWith(vTarget)
      );

      if (matchedBrowserVoice) {
        return this.speakWithBrowserSynth(
          cleanText,
          matchedBrowserVoice,
          languageCode,
          targetPitch,
          targetRate,
          onEnd
        );
      }
    }

    // 2. Use Studio Google Neural TTS audio via server endpoint + Web Audio API (recordable + FFT lip-sync)
    return this.speakWithServerGoogleTTS(
      cleanText,
      voiceName,
      languageCode,
      onEnd,
      targetPitch,
      targetRate
    );
  }

  private splitSpeechChunks(text: string, maxLen: number = 160): string[] {
    const rawSentences = text.match(/[^.!?]+(?:[.!?]+|$)/g) || [text];
    const chunks: string[] = [];

    for (const s of rawSentences) {
      const trimmed = s.trim();
      if (!trimmed || /^[\s.,!?;:…"'()«»\-–—]+$/.test(trimmed)) continue;
      if (trimmed.length <= maxLen) {
        chunks.push(trimmed);
      } else {
        const words = trimmed.split(/\s+/);
        let current = '';
        for (const w of words) {
          if ((current ? `${current} ${w}` : w).length <= maxLen) {
            current = current ? `${current} ${w}` : w;
          } else {
            if (current) chunks.push(current);
            current = w;
          }
        }
        if (current) chunks.push(current);
      }
    }

    return chunks.length > 0 ? chunks : [text];
  }

  // Implementation of natural browser / Android speech synthesis with chunking & watchdog timer
  private speakWithBrowserSynth(
    text: string,
    matchedVoice: SpeechSynthesisVoice | null,
    languageCode: string,
    pitch: number,
    rate: number,
    onEnd?: () => void
  ): Promise<{ source: 'browser'; duration: number }> {
    return new Promise((resolve) => {
      const wasActive =
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        (window.speechSynthesis.speaking || window.speechSynthesis.pending);

      this.stopSpeaking();
      const myToken = ++this.speechToken;

      const safePitch = Math.min(2.0, Math.max(0.5, pitch));
      const safeRate = Math.min(2.0, Math.max(0.5, rate));
      // Keep browser utterances <= 95 chars so Chrome remote TTS voices never hit the 15s cutoff
      const chunks = this.splitSpeechChunks(text, 95);

      const words = text.split(/\s+/).filter(Boolean).length;
      const estimatedDuration = Math.max(2.5, (words / (120 * safeRate)) * 60);

      let finished = false;
      let watchdogTimer: number | null = null;
      let keepaliveTimer: number | null = null;

      const clearTimers = () => {
        if (watchdogTimer !== null) {
          window.clearTimeout(watchdogTimer);
          watchdogTimer = null;
        }
        if (keepaliveTimer !== null) {
          window.clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
      };

      const finishSpeaking = (shouldNotify: boolean = true) => {
        if (finished) return;
        finished = true;
        clearTimers();
        this.activeUtterance = null;
        lipSyncEngine.stopSyntheticSpeaking();
        if (shouldNotify && myToken === this.speechToken && onEnd) {
          onEnd();
        }
      };

      const speakChunk = (chunkIdx: number) => {
        if (finished || myToken !== this.speechToken) {
          finishSpeaking(false);
          return;
        }

        if (chunkIdx >= chunks.length) {
          finishSpeaking(true);
          return;
        }

        const chunkText = chunks[chunkIdx];
        const utterance = new SpeechSynthesisUtterance(chunkText);
        if (matchedVoice) {
          utterance.voice = matchedVoice;
          utterance.lang = matchedVoice.lang || languageCode;
        } else {
          utterance.lang = languageCode;
        }
        utterance.pitch = safePitch;
        utterance.rate = safeRate;

        this.activeUtterance = utterance;

        const chunkWords = chunkText.split(/\s+/).filter(Boolean).length;
        const chunkEstimatedSec = Math.max(2.5, (chunkWords / (115 * safeRate)) * 60);
        const chunkStartedAt = performance.now();
        const maxChunkWaitMs = Math.max(22000, chunkEstimatedSec * 4.5 * 1000);

        const scheduleChunkWatchdog = (delayMs: number) => {
          if (watchdogTimer !== null) {
            window.clearTimeout(watchdogTimer);
          }
          watchdogTimer = window.setTimeout(() => {
            if (finished || myToken !== this.speechToken || this.activeUtterance !== utterance) {
              return;
            }
            const elapsed = performance.now() - chunkStartedAt;
            const stillBusy =
              typeof window !== 'undefined' &&
              'speechSynthesis' in window &&
              (window.speechSynthesis.speaking || window.speechSynthesis.pending);

            if (stillBusy && elapsed < maxChunkWaitMs) {
              scheduleChunkWatchdog(1000);
              return;
            }
            speakChunk(chunkIdx + 1);
          }, delayMs);
        };

        utterance.onend = () => {
          if (watchdogTimer !== null) {
            window.clearTimeout(watchdogTimer);
            watchdogTimer = null;
          }
          if (myToken !== this.speechToken) {
            finishSpeaking(false);
            return;
          }
          window.setTimeout(() => speakChunk(chunkIdx + 1), 35);
        };

        utterance.onerror = (event) => {
          if (watchdogTimer !== null) {
            window.clearTimeout(watchdogTimer);
            watchdogTimer = null;
          }
          if (myToken !== this.speechToken) {
            finishSpeaking(false);
            return;
          }
          const errType = (event as SpeechSynthesisErrorEvent)?.error;
          if (errType === 'canceled' || errType === 'interrupted') {
            finishSpeaking(false);
            return;
          }
          window.setTimeout(() => speakChunk(chunkIdx + 1), 35);
        };

        scheduleChunkWatchdog(Math.max(10000, (chunkEstimatedSec * 2.2 + 5) * 1000));
        window.speechSynthesis.speak(utterance);
      };

      const startSpeaking = () => {
        if (finished || myToken !== this.speechToken) {
          finishSpeaking(false);
          return;
        }
        // Keep synthetic lip-sync running slightly beyond estimated duration until finishSpeaking() stops it
        lipSyncEngine.startSyntheticSpeaking(text, estimatedDuration * 1.45);
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.resume();
          keepaliveTimer = window.setInterval(() => {
            if (finished || myToken !== this.speechToken) return;
            if (window.speechSynthesis.paused) {
              window.speechSynthesis.resume();
            } else if (window.speechSynthesis.speaking) {
              window.speechSynthesis.pause();
              window.speechSynthesis.resume();
            }
          }, 9000);
        }
        speakChunk(0);
      };

      // Give Chromium a brief tick after cancel() so it does not cancel the newly queued utterance
      if (wasActive) {
        window.setTimeout(startSpeaking, 80);
      } else {
        startSpeaking();
      }

      resolve({ source: 'browser', duration: estimatedDuration });
    });
  }

  // Google Cloud / Neural TTS server audio engine routed through Web Audio
  private async speakWithServerGoogleTTS(
    text: string,
    voiceName: string,
    languageCode: string,
    onEnd?: () => void,
    _pitch: number = 1.0,
    rate: number = 1.0
  ): Promise<{ source: 'google_tts' | 'browser'; duration: number }> {
    this.stopSpeaking();
    const myToken = ++this.speechToken;

    const controller = new AbortController();
    this.activeFetchController = controller;

    // Keep playbackRate clean: default 1.0 for distortion-free broadcast clarity, apply user speed if changed
    const effectiveRate =
      typeof rate === 'number' && !isNaN(rate) ? Math.min(1.25, Math.max(0.8, rate)) : 1.0;

    try {
      const langNorm = languageCode.toLowerCase();
      const cacheKey = `${langNorm}_${text}`;
      let cached = this.audioCache.get(cacheKey);
      let chunksData: string[] | undefined = cached?.chunks;
      let audioBase64: string | undefined = cached?.audioData;

      if (!cached) {
        const timeoutId = window.setTimeout(() => controller.abort(), 15000);
        try {
          const response = await fetch('/api/tts/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text,
              language: languageCode,
              voice: voiceName,
            }),
            signal: controller.signal,
          });

          if (myToken !== this.speechToken) {
            return { source: 'google_tts', duration: 0 };
          }

          if (response.ok) {
            const data = await response.json();
            if (data.chunks && Array.isArray(data.chunks) && data.chunks.length > 0) {
              chunksData = data.chunks;
            }
            if (data.audioData) {
              audioBase64 = data.audioData;
            }
            if (chunksData || audioBase64) {
              if (this.audioCache.size >= 30) {
                const oldestKey = this.audioCache.keys().next().value;
                if (oldestKey !== undefined) {
                  this.audioCache.delete(oldestKey);
                }
              }
              this.audioCache.set(cacheKey, {
                chunks: chunksData,
                audioData: audioBase64,
              });
            }
          }
        } finally {
          window.clearTimeout(timeoutId);
        }
      }

      if (myToken !== this.speechToken) {
        return { source: 'google_tts', duration: 0 };
      }

      // Decode each MP3 chunk individually for pure, glitch-free PCM concatenation
      if (chunksData && chunksData.length > 0) {
        const chunkArrayBuffers: ArrayBuffer[] = chunksData.map((b64: string) => {
          const binary = window.atob(b64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }
          return bytes.buffer;
        });

        const duration = await lipSyncEngine.playAudioChunks(chunkArrayBuffers, onEnd, effectiveRate);
        if (duration > 0 || myToken !== this.speechToken) {
          return { source: 'google_tts', duration };
        }
      }

      // Fallback to single buffer if chunks not present
      if (audioBase64) {
        const binaryString = window.atob(audioBase64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }

        const duration = await lipSyncEngine.playAudioBuffer(bytes.buffer, onEnd, effectiveRate);
        if (duration > 0 || myToken !== this.speechToken) {
          return { source: 'google_tts', duration };
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || myToken !== this.speechToken) {
        return { source: 'google_tts', duration: 0 };
      }
      console.warn('Server Google TTS fallback error, trying browser fallback:', err);
    } finally {
      if (this.activeFetchController === controller) {
        this.activeFetchController = null;
      }
    }

    if (myToken !== this.speechToken) {
      return { source: 'google_tts', duration: 0 };
    }

    // Final fallback to browser speech synthesis (works even if getVoices() hasn't populated yet)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const voices = window.speechSynthesis.getVoices();
      const prefix = languageCode.slice(0, 2).toLowerCase();
      const fallbackVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) || voices[0] || null;
      return this.speakWithBrowserSynth(text, fallbackVoice, languageCode, 1.0, effectiveRate, onEnd);
    }

    if (onEnd) onEnd();
    return { source: 'google_tts', duration: 2.5 };
  }

  // Quick audio test for selected voice
  public async previewVoice(
    voiceName: string,
    languageCode: string = 'it-IT',
    sampleText?: string,
    options?: { pitch?: number; rate?: number; onEnd?: () => void }
  ) {
    this.stopSpeaking();
    try {
      lipSyncEngine.initAudioContext();
    } catch {
      // ignore
    }

    const studioPreset = STUDIO_CLOUD_VOICES.find(
      (sv) =>
        sv.id.toLowerCase() === voiceName.toLowerCase() ||
        sv.name.toLowerCase() === voiceName.toLowerCase()
    );

    const isMale =
      studioPreset?.gender === 'Maschile' ||
      ['marco', 'kenji', 'maschile', 'male', 'uomo', 'cosimo', 'luca', 'david', 'mark', 'daniel', 'stefan', 'oliver', 'thomas'].some(
        (m) => voiceName.toLowerCase().includes(m)
      );

    const defaultText =
      sampleText ||
      (languageCode.startsWith('it')
        ? (isMale
            ? 'Buonasera dal telegiornale. Sono la voce maschile per questa edizione informativa.'
            : 'Buonasera dal telegiornale. Sono la voce femminile per questa edizione informativa.')
        : (isMale
            ? 'Good evening from the news desk. This is the male anchor voice for tonight broadcast.'
            : 'Good evening from the news desk. This is the female anchor voice for tonight broadcast.'));

    const effectivePitch = options?.pitch ?? 1.0;
    const effectiveRate = options?.rate ?? studioPreset?.rateDefault ?? 1.0;

    await this.speakNews(defaultText, voiceName, languageCode, options?.onEnd, {
      pitch: effectivePitch,
      rate: effectiveRate,
    });
  }

  public stopSpeaking() {
    this.speechToken++;
    if (this.activeFetchController) {
      this.activeFetchController.abort();
      this.activeFetchController = null;
    }
    lipSyncEngine.stop();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.activeUtterance = null;
  }
}

export const ttsService = new TTSService();
