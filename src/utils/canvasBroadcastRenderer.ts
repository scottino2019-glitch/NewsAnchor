import { NewsSlide, AvatarSettings, BroadcastSettings, CreditsSettings } from '../types/news';
import { lipSyncEngine } from './audioLipSync';
import { AVATAR_PROFILES } from '../data/stockAssets';
import { computeMouthGeometry, resolveActiveMouthCoords } from './mouthRendering';

interface CachedCanvasImage {
  status: 'loading' | 'ready' | 'error';
  canvas?: HTMLCanvasElement;
  width: number;
  height: number;
}

const MAX_IMAGE_CACHE_ENTRIES = 24;

export class CanvasBroadcastRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private isRunning = false;
  private animId: number | null = null;
  private heartbeatId: number | null = null;
  private startTime = 0;
  private lastRenderTime = 0;

  // Bounded pre-rasterized image cache (eliminates multi-megapixel re-sampling & CORS taint crashes)
  private imageCache = new Map<string, CachedCanvasImage>();

  // Cached static 1280x720 background layer
  private bgCacheCanvas: HTMLCanvasElement;
  private bgCacheCtx: CanvasRenderingContext2D;
  private bgCacheKey = '';

  // Cached ticker & clock metrics to minimize per-frame GC pressure
  private cachedTickerText = '';
  private cachedTickerWidth = 0;
  private lastClockSec = -1;
  private cachedClockStr = '';

  private creditsStartTime: number | null = null;
  private lastShowCredits = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1280;
    this.canvas.height = 720;
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;

    this.bgCacheCanvas = document.createElement('canvas');
    this.bgCacheCanvas.width = 1280;
    this.bgCacheCanvas.height = 720;
    this.bgCacheCtx = this.bgCacheCanvas.getContext('2d', { alpha: false })!;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  private setCacheEntry(url: string, entry: CachedCanvasImage) {
    if (this.imageCache.size >= MAX_IMAGE_CACHE_ENTRIES && !this.imageCache.has(url)) {
      const oldestKey = this.imageCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.imageCache.delete(oldestKey);
      }
    }
    this.imageCache.set(url, entry);
  }

  private rasterizeImageToCache(url: string, img: HTMLImageElement): boolean {
    try {
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      if (!srcW || !srcH) return false;

      const maxDim = 1280;
      const scale = Math.min(1, maxDim / srcW, maxDim / srcH);
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));

      const off = document.createElement('canvas');
      off.width = dstW;
      off.height = dstH;
      const offCtx = off.getContext('2d');
      if (!offCtx) return false;

      offCtx.imageSmoothingEnabled = true;
      offCtx.imageSmoothingQuality = 'high';
      offCtx.drawImage(img, 0, 0, dstW, dstH);

      // Verify the offscreen canvas was not tainted by non-CORS image data
      if (url.startsWith('http://') || url.startsWith('https://')) {
        try {
          offCtx.getImageData(0, 0, 1, 1);
        } catch {
          this.setCacheEntry(url, { status: 'error', width: 0, height: 0 });
          return false;
        }
      }

      this.setCacheEntry(url, {
        status: 'ready',
        canvas: off,
        width: dstW,
        height: dstH,
      });
      return true;
    } catch {
      this.setCacheEntry(url, { status: 'error', width: 0, height: 0 });
      return false;
    }
  }

  private async fetchCorsFallbackImage(url: string) {
    try {
      const res = await fetch(url, {
        mode: 'cors',
        cache: 'reload',
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Blob image decode error'));
          el.src = objUrl;
        });
        this.rasterizeImageToCache(url, img);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch {
      this.setCacheEntry(url, { status: 'error', width: 0, height: 0 });
    }
  }

  private getImage(url?: string): { canvas: HTMLCanvasElement; width: number; height: number } | null {
    if (!url) return null;
    const cached = this.imageCache.get(url);
    if (cached) {
      if (cached.status === 'ready' && cached.canvas) {
        return { canvas: cached.canvas, width: cached.width, height: cached.height };
      }
      return null;
    }

    this.setCacheEntry(url, { status: 'loading', width: 0, height: 0 });

    const img = new Image();
    const isRemote = url.startsWith('http://') || url.startsWith('https://');
    if (isRemote) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (!this.rasterizeImageToCache(url, img) && isRemote) {
        this.fetchCorsFallbackImage(url);
      }
    };
    img.onerror = () => {
      if (isRemote) {
        this.fetchCorsFallbackImage(url);
      } else {
        this.setCacheEntry(url, { status: 'error', width: 0, height: 0 });
      }
    };
    img.src = url;
    return null;
  }

  public start(
    getCurrentSlide: () => NewsSlide,
    getAvatarSettings: () => AvatarSettings,
    getBroadcastSettings: () => BroadcastSettings,
    getCreditsSettings: () => CreditsSettings,
    getShowCredits: () => boolean
  ) {
    // Always terminate any prior loop before starting a fresh recording session
    this.stop();

    this.isRunning = true;
    this.startTime = performance.now();
    this.lastRenderTime = 0;
    this.creditsStartTime = null;
    this.lastShowCredits = false;
    this.bgCacheKey = '';

    const targetFps = 30;
    const interval = 1000 / targetFps;

    const paintNow = (time: number) => {
      this.lastRenderTime = time;
      this.renderFrameSafe(
        time,
        getCurrentSlide(),
        getAvatarSettings(),
        getBroadcastSettings(),
        getCreditsSettings(),
        getShowCredits()
      );
    };

    // Paint initial frame synchronously so captureStream(30) immediately has a valid video frame
    paintNow(this.startTime);

    const loop = (time: number) => {
      if (!this.isRunning) return;

      const elapsed = time - this.lastRenderTime;
      if (elapsed >= interval) {
        this.lastRenderTime = time - (elapsed % interval);
        this.renderFrameSafe(
          time,
          getCurrentSlide(),
          getAvatarSettings(),
          getBroadcastSettings(),
          getCreditsSettings(),
          getShowCredits()
        );
      }

      this.animId = requestAnimationFrame(loop);
    };

    this.animId = requestAnimationFrame(loop);

    // Fallback heartbeat keeps frames feeding MediaRecorder even if backgrounded/throttled
    this.heartbeatId = window.setInterval(() => {
      if (!this.isRunning) return;
      const now = performance.now();
      if (now - this.lastRenderTime >= 90) {
        paintNow(now);
      }
    }, 100);
  }

  public stop() {
    this.isRunning = false;
    this.creditsStartTime = null;
    this.lastShowCredits = false;
    if (this.animId !== null) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
    if (this.heartbeatId !== null) {
      clearInterval(this.heartbeatId);
      this.heartbeatId = null;
    }
  }

  public restartCredits() {
    if (this.lastShowCredits) {
      this.creditsStartTime = performance.now();
    }
  }

  private renderFrameSafe(
    time: number,
    slide: NewsSlide,
    avatar: AvatarSettings,
    broadcast: BroadcastSettings,
    credits: CreditsSettings,
    showCredits: boolean
  ) {
    try {
      this.renderFrame(time, slide, avatar, broadcast, credits, showCredits);
    } catch (err) {
      console.warn('Broadcast canvas render error recovered:', err);
    }
  }

  private ensureBackgroundCached(slide: NewsSlide, w: number, h: number) {
    let customImgReady = false;
    let customImg: { canvas: HTMLCanvasElement; width: number; height: number } | null = null;
    if (slide.backgroundTheme === 'custom' && slide.customBackgroundUrl) {
      customImg = this.getImage(slide.customBackgroundUrl);
      customImgReady = Boolean(customImg);
    }

    const key = [
      slide.backgroundTheme,
      slide.customBackgroundUrl || '',
      customImgReady ? '1' : '0',
      slide.customBackgroundColor || '',
      slide.customGradientFrom || '',
      slide.customGradientTo || '',
    ].join('|');

    if (this.bgCacheKey === key) return;
    this.bgCacheKey = key;

    const ctx = this.bgCacheCtx;

    if (slide.backgroundTheme === 'custom' && slide.customBackgroundUrl) {
      if (customImg) {
        ctx.drawImage(customImg.canvas, 0, 0, w, h);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.fillRect(0, 0, w, h);
      } else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, w, h);
      }
    } else if (slide.backgroundTheme === 'neutral_solid') {
      ctx.fillStyle = slide.customBackgroundColor || '#05070c';
      ctx.fillRect(0, 0, w, h);
    } else if (slide.backgroundTheme === 'neutral_gradient') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, slide.customGradientFrom || '#475569');
      grad.addColorStop(1, slide.customGradientTo || '#0f172a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    } else if (slide.backgroundTheme === 'neutral_bokeh') {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#2e1065');
      grad.addColorStop(0.5, '#18181b');
      grad.addColorStop(1, '#09090b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      const orbs = [
        { x: 160, y: 150, r: 95, c: 'rgba(251, 191, 36, 0.28)' },
        { x: 300, y: 240, r: 65, c: 'rgba(252, 211, 77, 0.22)' },
        { x: 540, y: 180, r: 125, c: 'rgba(56, 189, 248, 0.18)' },
        { x: 1060, y: 170, r: 110, c: 'rgba(251, 113, 133, 0.24)' },
        { x: 930, y: 270, r: 58, c: 'rgba(255, 255, 255, 0.18)' },
        { x: 400, y: 420, r: 88, c: 'rgba(129, 140, 248, 0.22)' },
      ];
      for (const orb of orbs) {
        const g = ctx.createRadialGradient(orb.x, orb.y, 10, orb.x, orb.y, orb.r);
        g.addColorStop(0, orb.c);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, orb.r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (slide.backgroundTheme === 'newsroom_classic') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(0.5, '#1d4ed8');
      grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(70, 95, 340, 360);
      ctx.fillRect(70, 95, 340, 360);
      ctx.strokeRect(870, 95, 340, 360);
      ctx.fillRect(870, 95, 340, 360);

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 485);
      ctx.lineTo(w, 485);
      ctx.stroke();
    } else if (slide.backgroundTheme === 'breaking_red') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#991b1b');
      grad.addColorStop(0.5, '#450a0a');
      grad.addColorStop(1, '#170306');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
      ctx.lineWidth = 2;
      for (const r of [150, 260, 360]) {
        ctx.beginPath();
        ctx.arc(w / 2, 300, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(220, 38, 38, 0.3)';
      ctx.fillRect(0, 92, w, 28);
    } else if (slide.backgroundTheme === 'cyber_globe') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#083344');
      grad.addColorStop(0.5, '#0b4f6c');
      grad.addColorStop(1, '#020617');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.16)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 48) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      for (let gy = 0; gy < h; gy += 48) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(640, 310, 210, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(640, 310, 115, 210, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(640, 310, 210, 65, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (slide.backgroundTheme === 'financial_blue') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#0c4a6e');
      grad.addColorStop(0.5, '#1e3a8a');
      grad.addColorStop(1, '#061024');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      const bars = [80, 140, 200, 260, 320, 920, 980, 1040, 1100, 1160];
      const heights = [120, 165, 140, 210, 255, 190, 235, 175, 260, 305];
      bars.forEach((x, idx) => {
        const barH = heights[idx];
        const isGreen = idx % 3 !== 1;
        ctx.fillStyle = isGreen ? 'rgba(16, 185, 129, 0.28)' : 'rgba(56, 189, 248, 0.28)';
        ctx.fillRect(x, 500 - barH, 32, barH);
      });

      ctx.strokeStyle = 'rgba(52, 211, 153, 0.7)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      const pts: Array<[number, number]> = [
        [40, 460], [180, 410], [310, 435], [460, 330], [620, 350], [790, 260], [940, 285], [1100, 190], [1240, 140],
      ];
      pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.stroke();
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#334155');
      grad.addColorStop(0.6, '#1e293b');
      grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 9; i++) {
        const rx = 50 + i * 145;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
        ctx.fillRect(rx, 0, 12, h);
      }
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, h - 175);
      ctx.lineTo(w, h - 175);
      ctx.stroke();
    }
  }

  private renderFrame(
    time: number,
    slide: NewsSlide,
    avatar: AvatarSettings,
    broadcast: BroadcastSettings,
    credits: CreditsSettings,
    showCredits: boolean
  ) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const elapsedSec = (time - this.startTime) / 1000;

    // 1. FAST CACHED STUDIO BACKGROUND BLIT
    if (!showCredits) {
      this.ensureBackgroundCached(slide, w, h);
      ctx.drawImage(this.bgCacheCanvas, 0, 0);
    }

    // 2. CLOSING CREDITS FULL SCREEN OVERLAY
    if (showCredits) {
      if (!this.lastShowCredits || this.creditsStartTime === null) {
        this.creditsStartTime = time;
      }
      this.lastShowCredits = true;
      const creditsElapsedSec = (time - this.creditsStartTime) / 1000;
      this.renderCredits(ctx, w, h, credits, broadcast, creditsElapsedSec);
      return;
    } else {
      this.creditsStartTime = null;
      this.lastShowCredits = false;
    }

    // 3. ANCHOR AVATAR
    const viseme = lipSyncEngine.update(avatar.lipSyncSensitivity, avatar.mouthMovementRange);
    this.renderAvatar(ctx, w, h, avatar, viseme, elapsedSec);

    // 4. PICTURE-IN-PICTURE (OVER-THE-SHOULDER GRAPHIC)
    if (slide.showPip) {
      this.renderPip(ctx, w, h, slide);
    }

    // 5. LOWER THIRD & TICKER
    this.renderLowerThird(ctx, w, h, slide, broadcast);
    this.renderTicker(ctx, w, h, broadcast, elapsedSec);

    // 6. TOP WATERMARK & LIVE BUG
    this.renderTopBug(ctx, w, h, broadcast, time);
  }

  private renderPip(
    ctx: CanvasRenderingContext2D,
    w: number,
    _h: number,
    slide: NewsSlide
  ) {
    const position = slide.pipPosition || 'top_right';

    let pipW = 340;
    let pipH = 220;
    let pipX = w - pipW - 24;
    const pipY = 74;
    let titleFontSize = 13;
    let subtitleFontSize = 11;
    let captionH = 48;

    if (position === 'top_left') {
      pipX = 24;
    } else if (position === 'corner_large') {
      pipW = 410;
      pipH = 265;
      pipX = w - pipW - 24;
      captionH = 54;
      titleFontSize = 15;
      subtitleFontSize = 12;
    } else if (position === 'split_screen') {
      pipW = 510;
      pipH = 380;
      pipX = w - pipW - 24;
      captionH = 62;
      titleFontSize = 16;
      subtitleFontSize = 13;
    }

    const imageH = pipH - captionH;
    const radius = 12;

    // Fast layered drop shadow (replaces slow per-frame shadowBlur Gaussian pass)
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.beginPath();
    ctx.roundRect(pipX - 3, pipY + 6, pipW + 6, pipH + 6, radius + 2);
    ctx.fill();

    // Card background
    ctx.beginPath();
    ctx.roundRect(pipX, pipY, pipW, pipH, radius);
    ctx.fillStyle = '#090d16';
    ctx.fill();

    const borderGrad = ctx.createLinearGradient(pipX, pipY, pipX + pipW, pipY + pipH);
    borderGrad.addColorStop(0, '#dc2626');
    borderGrad.addColorStop(0.5, '#0ea5e9');
    borderGrad.addColorStop(1, '#6366f1');
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();

    // Image Area with object-cover clipping
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(pipX, pipY, pipW, imageH, [radius, radius, 0, 0]);
    ctx.clip();

    if (slide.pipImageUrl) {
      const img = this.getImage(slide.pipImageUrl);
      if (img) {
        const imgAspect = img.width / img.height;
        const boxAspect = pipW / imageH;
        let sx = 0, sy = 0, sw = img.width, sh = img.height;
        if (imgAspect > boxAspect) {
          sw = img.height * boxAspect;
          sx = (img.width - sw) / 2;
        } else {
          sh = img.width / boxAspect;
          sy = (img.height - sh) / 2;
        }
        ctx.drawImage(img.canvas, sx, sy, sw, sh, pipX, pipY, pipW, imageH);
      } else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(pipX, pipY, pipW, imageH);
      }
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(pipX, pipY, pipW, imageH);
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NESSUNA IMMAGINE PIP', pipX + pipW / 2, pipY + imageH / 2);
      ctx.textAlign = 'left';
    }

    const bottomGrad = ctx.createLinearGradient(pipX, pipY + imageH - 45, pipX, pipY + imageH);
    bottomGrad.addColorStop(0, 'rgba(2, 6, 23, 0)');
    bottomGrad.addColorStop(1, 'rgba(2, 6, 23, 0.9)');
    ctx.fillStyle = bottomGrad;
    ctx.fillRect(pipX, pipY + imageH - 45, pipW, 45);
    ctx.restore();

    // Live / Topic Badge on top-left of PiP
    if (slide.pipTag) {
      ctx.save();
      const tagText = slide.pipTag.toUpperCase();
      ctx.font = 'bold 10px monospace';
      const textMetrics = ctx.measureText(tagText);
      const tagW = Math.max(65, textMetrics.width + 24);
      const tagH = 20;
      const tagX = pipX + 10;
      const tagY = pipY + 10;

      ctx.fillStyle = 'rgba(220, 38, 38, 0.95)';
      ctx.beginPath();
      ctx.roundRect(tagX, tagY, tagW, tagH, 4);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(tagX + 8, tagY + tagH / 2, 2.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(tagText, tagX + 16, tagY + 14);
      ctx.restore();
    }

    // Lower Caption Bar
    ctx.save();
    ctx.fillStyle = '#020617';
    ctx.beginPath();
    ctx.roundRect(pipX, pipY + imageH, pipW, captionH, [0, 0, radius, radius]);
    ctx.fill();

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pipX, pipY + imageH);
    ctx.lineTo(pipX + pipW, pipY + imageH);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${titleFontSize}px sans-serif`;
    const titleText = (slide.pipTitle || 'NOTIZIA').toUpperCase();
    const titleY = slide.pipSubtitle
      ? pipY + imageH + captionH * 0.44
      : pipY + imageH + captionH * 0.58;
    ctx.fillText(titleText, pipX + 14, titleY, pipW - 28);

    if (slide.pipSubtitle) {
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `${subtitleFontSize}px sans-serif`;
      ctx.fillText(slide.pipSubtitle, pipX + 14, pipY + imageH + captionH * 0.82, pipW - 28);
    }

    ctx.restore();
  }

  private renderAvatar(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    avatar: AvatarSettings,
    viseme: any,
    _elapsedSec: number
  ) {
    ctx.save();
    let anchorX = w / 2;
    if (avatar.position === 'desk_right') anchorX = w * 0.65;
    if (avatar.position === 'desk_left') anchorX = w * 0.35;

    const profile = AVATAR_PROFILES.find((p) => p.id === avatar.character) || AVATAR_PROFILES[0];
    const activePhoto =
      avatar.character === 'custom' && avatar.customAvatarUrl
        ? avatar.customAvatarUrl
        : profile.photoUrl;

    const scale = avatar.scale || 1.0;
    const targetH = h * 0.86 * scale;
    const targetW = targetH * (896 / 1200);
    const targetY = h - targetH;
    const targetX = anchorX - targetW / 2;

    const anchorImg = this.getImage(activePhoto);
    if (anchorImg) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(targetX, targetY, targetW, targetH, 18);
      ctx.clip();
      const imgAspect = anchorImg.width / anchorImg.height;
      const boxAspect = targetW / targetH;
      let sx = 0, sy = 0, sw = anchorImg.width, sh = anchorImg.height;
      if (imgAspect > boxAspect) {
        sw = anchorImg.height * boxAspect;
        sx = (anchorImg.width - sw) / 2;
      } else {
        sh = anchorImg.width / boxAspect;
        sy = (anchorImg.height - sh) / 2;
      }
      ctx.drawImage(anchorImg.canvas, sx, sy, sw, sh, targetX, targetY, targetW, targetH);
      ctx.restore();

      ctx.strokeStyle = 'rgba(71, 85, 105, 0.6)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(targetX, targetY, targetW, targetH, 18);
      ctx.stroke();

      const mc = resolveActiveMouthCoords(
        avatar.character,
        profile,
        avatar.customMouthCoords,
        avatar.mouthCoordsByCharacter
      );
      const geom = computeMouthGeometry(mc, viseme, lipSyncEngine.getIsPlaying(), targetW, targetH);

      if (geom.opacity > 0.04) {
        ctx.save();
        ctx.translate(targetX, targetY);
        ctx.globalAlpha = geom.opacity;

        const buildMouthPath = () => {
          ctx.beginPath();
          ctx.moveTo(geom.leftCornerX, geom.cornerY);
          ctx.quadraticCurveTo(geom.mouthCenterX, geom.upperLipPeakY, geom.rightCornerX, geom.cornerY);
          ctx.quadraticCurveTo(geom.mouthCenterX, geom.lowerLipBottomY, geom.leftCornerX, geom.cornerY);
          ctx.closePath();
        };

        const cavityGrad = ctx.createRadialGradient(
          geom.mouthCenterX,
          geom.mouthCenterY - geom.mouthH * 0.1,
          Math.max(1, geom.mouthHalfW * 0.12),
          geom.mouthCenterX,
          geom.mouthCenterY + geom.mouthH * 0.15,
          Math.max(2, geom.mouthHalfW)
        );
        cavityGrad.addColorStop(0, 'rgba(58, 8, 16, 0.96)');
        cavityGrad.addColorStop(0.65, 'rgba(28, 3, 7, 0.96)');
        cavityGrad.addColorStop(1, 'rgba(10, 1, 3, 0.94)');
        ctx.fillStyle = cavityGrad;
        buildMouthPath();
        ctx.fill();

        if (geom.showTeeth) {
          ctx.save();
          buildMouthPath();
          ctx.clip();
          ctx.globalAlpha = geom.opacity * geom.teethOpacity;
          const teethGrad = ctx.createLinearGradient(0, geom.teethTopY, 0, geom.teethBotY);
          teethGrad.addColorStop(0, '#bdb6b2');
          teethGrad.addColorStop(0.35, '#f5f3ef');
          teethGrad.addColorStop(1, '#e2ded9');
          ctx.fillStyle = teethGrad;
          const toothBend = (targetH / 1200) * 1.0;
          ctx.beginPath();
          ctx.moveTo(geom.mouthCenterX - geom.teethW, geom.teethTopY);
          ctx.quadraticCurveTo(geom.mouthCenterX, geom.teethTopY - toothBend, geom.mouthCenterX + geom.teethW, geom.teethTopY);
          ctx.lineTo(geom.mouthCenterX + geom.teethW * 0.88, geom.teethBotY);
          ctx.quadraticCurveTo(geom.mouthCenterX, geom.teethBotY + toothBend, geom.mouthCenterX - geom.teethW * 0.88, geom.teethBotY);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(110, 34, 44, 0.68)';
        ctx.lineWidth = geom.upperStrokeW;
        ctx.beginPath();
        ctx.moveTo(geom.leftCornerX, geom.cornerY);
        ctx.quadraticCurveTo(geom.mouthCenterX, geom.upperLipPeakY - geom.upperStrokeW * 0.35, geom.rightCornerX, geom.cornerY);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(138, 52, 64, 0.62)';
        ctx.lineWidth = geom.lowerStrokeW;
        ctx.beginPath();
        ctx.moveTo(geom.leftCornerX, geom.cornerY);
        ctx.quadraticCurveTo(geom.mouthCenterX, geom.lowerLipBottomY + geom.lowerStrokeW * 0.45, geom.rightCornerX, geom.cornerY);
        ctx.stroke();

        ctx.restore();
      }

      const deskY = h - 55;
      const deskH = 55;
      const deskGrad = ctx.createLinearGradient(0, deskY, 0, h);
      deskGrad.addColorStop(0, 'rgba(15, 23, 42, 0.95)');
      deskGrad.addColorStop(1, '#020617');
      ctx.fillStyle = deskGrad;
      ctx.fillRect(targetX, deskY, targetW, deskH);

      const edgeGrad = ctx.createLinearGradient(targetX, 0, targetX + targetW, 0);
      edgeGrad.addColorStop(0, 'rgba(56, 189, 248, 0.1)');
      edgeGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.9)');
      edgeGrad.addColorStop(1, 'rgba(56, 189, 248, 0.1)');
      ctx.strokeStyle = edgeGrad;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(targetX, deskY);
      ctx.lineTo(targetX + targetW, deskY);
      ctx.stroke();
    }

    ctx.restore();
  }

  private renderLowerThird(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    slide: NewsSlide,
    broadcast: BroadcastSettings
  ) {
    const barX = 40;
    const barY = h - 195;
    const barW = w - 80;
    const barH = 120;

    ctx.save();
    ctx.fillStyle = 'rgba(2, 6, 23, 0.95)';
    ctx.strokeStyle = broadcast.primaryColor || '#e11d48';
    ctx.lineWidth = 3.5;

    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = broadcast.primaryColor || '#e11d48';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 5, [14, 14, 0, 0]);
    ctx.fill();

    ctx.fillStyle = broadcast.primaryColor || '#e11d48';
    ctx.beginPath();
    ctx.roundRect(barX + 20, barY + 14, 160, 26, 6);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(slide.category || 'NOTIZIA', barX + 30, barY + 32);

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 13px monospace';
    ctx.fillText('• EDIZIONE SPECIALE', barX + 195, barY + 32);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 34px sans-serif';
    ctx.fillText(slide.headline || '', barX + 20, barY + 74, barW - 40);

    if (slide.subHeadline) {
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(slide.subHeadline, barX + 20, barY + 106, barW - 40);
    }

    ctx.restore();
  }

  private renderTicker(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    broadcast: BroadcastSettings,
    elapsedSec: number
  ) {
    if (!broadcast.showTicker) return;

    const tickerY = h - 68;
    const tickerH = 58;

    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.98)';
    ctx.fillRect(0, tickerY, w, tickerH);

    ctx.fillStyle = broadcast.primaryColor || '#e11d48';
    ctx.fillRect(0, tickerY, 170, tickerH);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 18px monospace';
    ctx.fillText('FLASH NEWS', 22, tickerY + 36);

    const fullText = (broadcast.tickerItems || []).join('    •    ');
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px monospace';

    if (fullText !== this.cachedTickerText || this.cachedTickerWidth <= 0) {
      this.cachedTickerText = fullText;
      this.cachedTickerWidth = Math.max(100, ctx.measureText(fullText).width);
    }
    const textWidth = this.cachedTickerWidth;
    const speed = 80;
    const offsetX = (elapsedSec * speed) % (textWidth + 350);

    ctx.save();
    ctx.beginPath();
    ctx.rect(180, tickerY, w - 180, tickerH);
    ctx.clip();

    ctx.fillText(fullText, 180 - offsetX, tickerY + 36);
    ctx.fillText(fullText, 180 - offsetX + textWidth + 150, tickerY + 36);
    ctx.restore();

    ctx.restore();
  }

  private renderTopBug(
    ctx: CanvasRenderingContext2D,
    w: number,
    _h: number,
    broadcast: BroadcastSettings,
    timeMs: number
  ) {
    ctx.save();
    ctx.fillStyle = broadcast.primaryColor || '#e11d48';
    ctx.beginPath();
    ctx.roundRect(40, 26, 115, 34, 8);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(broadcast.channelLogoText || 'TG24', 52, 49);

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(138, 43, 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.beginPath();
    ctx.roundRect(165, 26, 175, 34, 8);
    ctx.fill();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(broadcast.channelName || 'TG NOTIZIE', 178, 48);

    const sec = Math.floor(timeMs / 1000);
    if (sec !== this.lastClockSec) {
      this.lastClockSec = sec;
      this.cachedClockStr = new Date().toLocaleTimeString('it-IT');
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.beginPath();
    ctx.roundRect(w - 150, 26, 110, 34, 8);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(this.cachedClockStr, w - 138, 49);

    ctx.restore();
  }

  private renderCredits(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    credits: CreditsSettings,
    broadcast: BroadcastSettings,
    creditsElapsedSec: number
  ) {
    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    const bgGrad = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, 520);
    bgGrad.addColorStop(0, 'rgba(30, 41, 59, 0.45)');
    bgGrad.addColorStop(1, 'rgba(0, 0, 0, 0.98)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    const isExtraLarge = credits.fontSize === 'extra_large';
    const isNormal = credits.fontSize === 'normal';

    const titleSize = isExtraLarge ? 64 : isNormal ? 46 : 56;
    const headerSize = isExtraLarge ? 28 : isNormal ? 20 : 24;
    const roleSize = isExtraLarge ? 24 : isNormal ? 18 : 20;
    const nameSize = isExtraLarge ? 48 : isNormal ? 34 : 40;
    const itemGap = isExtraLarge ? 120 : isNormal ? 85 : 100;

    const items = credits.items || [];
    const totalContentHeight = 280 + items.length * itemGap + 220;
    const totalTravelDistance = h + totalContentHeight + 80;
    const scrollDuration = Math.max(10, credits.scrollDuration || 25);
    const crawlSpeed = totalTravelDistance / scrollDuration;
    const clampedElapsed = Math.min(creditsElapsedSec, scrollDuration + 2);

    const startY = h + 30 - clampedElapsed * crawlSpeed;

    ctx.textAlign = 'center';

    ctx.fillStyle = 'rgba(0, 0, 0, 0.88)';
    ctx.fillRect(0, 0, w, 44);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 44);
    ctx.lineTo(w, 44);
    ctx.stroke();

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(42, 22, 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('TITOLI DI CODA • REGIA FINALE', 54, 26);
    ctx.textAlign = 'center';

    ctx.fillStyle = broadcast.primaryColor || '#e11d48';
    ctx.beginPath();
    ctx.roundRect(w / 2 - 60, startY - titleSize - 20, 120, 5, 3);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${titleSize}px monospace`;
    ctx.fillText(broadcast.channelName || 'STUDIO TG 24', w / 2, startY);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = `bold ${headerSize}px sans-serif`;
    ctx.fillText(credits.header || 'PRODUZIONE TELEVISIVA & REGIA', w / 2, startY + headerSize + 18);

    if (credits.subHeader) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '16px sans-serif';
      ctx.fillText(credits.subHeader, w / 2, startY + headerSize + 46);
    }

    let currY = startY + titleSize + headerSize + 90;
    for (const item of items) {
      ctx.fillStyle = broadcast.primaryColor || '#fb7185';
      ctx.font = `bold ${roleSize}px monospace`;
      ctx.fillText(item.role.toUpperCase(), w / 2, currY);

      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${nameSize}px sans-serif`;
      ctx.fillText(item.name, w / 2, currY + nameSize + 4);

      currY += itemGap;
    }

    currY += 40;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 180, currY);
    ctx.lineTo(w / 2 + 180, currY);
    ctx.stroke();

    currY += 36;
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 14px monospace';
    ctx.fillText('SISTEMI DI TRASMISSIONE & VISUAL FX', w / 2, currY);

    currY += 28;
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '16px sans-serif';
    ctx.fillText('Google Cloud & Neural Audio Text-to-Speech Engine', w / 2, currY);

    currY += 32;
    ctx.fillStyle = '#64748b';
    ctx.font = '12px monospace';
    const year = new Date().getFullYear();
    ctx.fillText(
      `© ${year} ${broadcast.channelName || 'StudioTG'}. Edizione Digitale Autonoma 4K.`,
      w / 2,
      currY
    );

    ctx.restore();
  }
}

export const canvasBroadcastRenderer = new CanvasBroadcastRenderer();
