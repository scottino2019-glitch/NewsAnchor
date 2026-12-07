import React, { useEffect, useId, useRef, useState } from 'react';
import { AvatarSettings, AvatarPosition, CustomMouthCoords, VisemeShape } from '../types/news';
import { AVATAR_PROFILES } from '../data/stockAssets';
import {
  UserCheck,
  Upload,
  Smile,
  Camera,
  Crosshair,
  RotateCcw,
  Play,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  SlidersHorizontal,
  Minus,
  Plus,
} from 'lucide-react';
import { lipSyncEngine } from '../utils/audioLipSync';
import { computeMouthGeometry, resolveActiveMouthCoords } from '../utils/mouthRendering';
import { optimizeUploadedImage } from '../utils/imageOptimizer';

interface AvatarSettingsPanelProps {
  settings: AvatarSettings;
  onChange: (updated: Partial<AvatarSettings>) => void;
}

const DEFAULT_CUSTOM_MOUTH: CustomMouthCoords = { x: 0.5, y: 0.4, w: 0.055 };

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

async function detectCustomMouthCoords(
  dataUrl: string
): Promise<{ coords: CustomMouthCoords; autoDetected: boolean }> {
  if (typeof window === 'undefined' || !('FaceDetector' in window)) {
    return { coords: DEFAULT_CUSTOM_MOUTH, autoDetected: false };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    });

    const Detector = (
      window as unknown as {
        FaceDetector: new (opts?: Record<string, unknown>) => {
          detect: (img: HTMLImageElement) => Promise<
            Array<{
              boundingBox?: DOMRectReadOnly;
              landmarks?: Array<{ type: string; locations: Array<{ x: number; y: number }> }>;
            }>
          >;
        };
      }
    ).FaceDetector;
    const detector = new Detector({ fastMode: false, maxDetectedFaces: 1 });
    const faces = await detector.detect(img);
    if (!faces || faces.length === 0) {
      return { coords: DEFAULT_CUSTOM_MOUTH, autoDetected: false };
    }

    const face = faces[0];
    const boxAspect = 896 / 1200;
    const imgW = img.naturalWidth;
    const imgH = img.naturalHeight;
    const imgAspect = imgW / imgH;

    let cropX = 0;
    let cropY = 0;
    let cropW = imgW;
    let cropH = imgH;

    if (imgAspect > boxAspect) {
      cropW = imgH * boxAspect;
      cropX = (imgW - cropW) / 2;
    } else {
      cropH = imgW / boxAspect;
      cropY = (imgH - cropH) / 2;
    }

    const mouthLandmark = face.landmarks?.find((l) => l.type === 'mouth');
    if (mouthLandmark && mouthLandmark.locations.length > 0) {
      const xs = mouthLandmark.locations.map((p) => p.x);
      const ys = mouthLandmark.locations.map((p) => p.y);
      const avgX = xs.reduce((acc, v) => acc + v, 0) / xs.length;
      const avgY = ys.reduce((acc, v) => acc + v, 0) / ys.length;
      const landmarkSpan = xs.length >= 2 ? (Math.max(...xs) - Math.min(...xs)) / cropW : 0;
      const estW =
        landmarkSpan >= 0.022
          ? landmarkSpan
          : face.boundingBox
          ? (face.boundingBox.width * 0.30) / cropW
          : 0.055;

      return {
        coords: {
          x: Number(clamp((avgX - cropX) / cropW, 0.1, 0.9).toFixed(3)),
          y: Number(clamp((avgY - cropY) / cropH, 0.1, 0.9).toFixed(3)),
          w: Number(clamp(estW, 0.025, 0.3).toFixed(3)),
        },
        autoDetected: true,
      };
    }

    if (face.boundingBox) {
      const bb = face.boundingBox;
      const mouthX = bb.x + bb.width * 0.5;
      const mouthY = bb.y + bb.height * 0.78;
      const estW = (bb.width * 0.30) / cropW;

      return {
        coords: {
          x: Number(clamp((mouthX - cropX) / cropW, 0.1, 0.9).toFixed(3)),
          y: Number(clamp((mouthY - cropY) / cropH, 0.1, 0.9).toFixed(3)),
          w: Number(clamp(estW, 0.025, 0.3).toFixed(3)),
        },
        autoDetected: true,
      };
    }
  } catch {
    // Fallback cleanly to manual calibration
  }

  return { coords: DEFAULT_CUSTOM_MOUTH, autoDetected: false };
}

export const AvatarSettingsPanel: React.FC<AvatarSettingsPanelProps> = ({
  settings,
  onChange,
}) => {
  const uid = useId().replace(/:/g, '');
  const avatarFileInputRef = useRef<HTMLInputElement>(null);
  const calibrationBoxRef = useRef<HTMLDivElement>(null);
  const visemeTestTimerRef = useRef<number | null>(null);
  const calMouthGroupRef = useRef<SVGGElement>(null);
  const calMouthClipPathRef = useRef<SVGPathElement>(null);
  const calMouthCavityRef = useRef<SVGPathElement>(null);
  const calTeethRef = useRef<SVGPathElement>(null);
  const calUpperLipRef = useRef<SVGPathElement>(null);
  const calLowerLipRef = useRef<SVGPathElement>(null);

  const [isDraggingMouth, setIsDraggingMouth] = useState(false);
  const [calibrationHint, setCalibrationHint] = useState<'none' | 'auto' | 'manual'>('none');
  const [activeTestViseme, setActiveTestViseme] = useState<Exclude<VisemeShape, 'rest'> | null>(null);
  const [showDefaultCalibration, setShowDefaultCalibration] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number>(2.5);

  const activeProfile =
    AVATAR_PROFILES.find((p) => p.id === settings.character) || AVATAR_PROFILES[0];
  const activePhoto =
    settings.character === 'custom' && settings.customAvatarUrl
      ? settings.customAvatarUrl
      : activeProfile.photoUrl;
  const currentMouth = resolveActiveMouthCoords(
    settings.character,
    activeProfile,
    settings.customMouthCoords,
    settings.mouthCoordsByCharacter
  );

  const currentMouthRef = useRef(currentMouth);
  currentMouthRef.current = currentMouth;

  const [zoomAnchor, setZoomAnchor] = useState<{ x: number; y: number }>({
    x: currentMouth.x,
    y: currentMouth.y,
  });

  // Re-center zoom when switching avatar character or uploading a new custom photo
  useEffect(() => {
    setZoomAnchor({ x: currentMouth.x, y: currentMouth.y });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.character, settings.customAvatarUrl]);

  useEffect(() => {
    return () => {
      if (visemeTestTimerRef.current !== null) {
        window.clearTimeout(visemeTestTimerRef.current);
      }
    };
  }, []);

  const showCalibrationPanel =
    (settings.character === 'custom' && Boolean(settings.customAvatarUrl)) ||
    showDefaultCalibration;

  // Live mouth + teeth preview inside the Calibration Box synchronized with AudioLipSyncEngine
  useEffect(() => {
    if (!showCalibrationPanel) return;
    let frameId = 0;

    const renderCalMouth = () => {
      const viseme = lipSyncEngine.getSmoothedViseme();
      const geom = computeMouthGeometry(
        currentMouthRef.current,
        viseme,
        lipSyncEngine.getIsPlaying(),
        896,
        1200
      );

      if (calMouthGroupRef.current) {
        if (geom.opacity <= 0.04) {
          calMouthGroupRef.current.style.opacity = '0';
        } else {
          calMouthGroupRef.current.style.opacity = String(geom.opacity);
          const mouthCavityPath = `M ${geom.leftCornerX} ${geom.cornerY} Q ${geom.mouthCenterX} ${geom.upperLipPeakY} ${geom.rightCornerX} ${geom.cornerY} Q ${geom.mouthCenterX} ${geom.lowerLipBottomY} ${geom.leftCornerX} ${geom.cornerY} Z`;

          if (calMouthClipPathRef.current) {
            calMouthClipPathRef.current.setAttribute('d', mouthCavityPath);
          }
          if (calMouthCavityRef.current) {
            calMouthCavityRef.current.setAttribute('d', mouthCavityPath);
          }

          if (calTeethRef.current) {
            if (geom.showTeeth) {
              const teethPath = `M ${geom.mouthCenterX - geom.teethW} ${geom.teethTopY} Q ${geom.mouthCenterX} ${geom.teethTopY - 1.0} ${geom.mouthCenterX + geom.teethW} ${geom.teethTopY} L ${geom.mouthCenterX + geom.teethW * 0.88} ${geom.teethBotY} Q ${geom.mouthCenterX} ${geom.teethBotY + 1.0} ${geom.mouthCenterX - geom.teethW * 0.88} ${geom.teethBotY} Z`;
              calTeethRef.current.setAttribute('d', teethPath);
              calTeethRef.current.style.opacity = String(geom.teethOpacity);
            } else {
              calTeethRef.current.style.opacity = '0';
            }
          }

          if (calUpperLipRef.current) {
            calUpperLipRef.current.setAttribute(
              'd',
              `M ${geom.leftCornerX} ${geom.cornerY} Q ${geom.mouthCenterX} ${geom.upperLipPeakY - geom.upperStrokeW * 0.35} ${geom.rightCornerX} ${geom.cornerY}`
            );
            calUpperLipRef.current.setAttribute('stroke-width', String(geom.upperStrokeW));
          }

          if (calLowerLipRef.current) {
            calLowerLipRef.current.setAttribute(
              'd',
              `M ${geom.leftCornerX} ${geom.cornerY} Q ${geom.mouthCenterX} ${geom.lowerLipBottomY + geom.lowerStrokeW * 0.45} ${geom.rightCornerX} ${geom.cornerY}`
            );
            calLowerLipRef.current.setAttribute('stroke-width', String(geom.lowerStrokeW));
          }
        }
      }

      frameId = requestAnimationFrame(renderCalMouth);
    };

    frameId = requestAnimationFrame(renderCalMouth);
    return () => cancelAnimationFrame(frameId);
  }, [showCalibrationPanel]);

  const zoom = clamp(zoomLevel, 1, 5);
  const viewW = 1 / zoom;
  const viewH = 1 / zoom;
  const viewLeft = clamp(zoomAnchor.x - viewW / 2, 0, 1 - viewW);
  const viewTop = clamp(zoomAnchor.y - viewH / 2, 0, 1 - viewH);

  const applyZoom = (nextZoom: number) => {
    const clamped = Number(clamp(nextZoom, 1, 5).toFixed(2));
    if (clamped > 1 && zoom <= 1) {
      setZoomAnchor({ x: currentMouth.x, y: currentMouth.y });
    }
    setZoomLevel(clamped);
  };

  const updateActiveMouthCoords = (next: CustomMouthCoords, syncZoomAnchor = false) => {
    const rounded: CustomMouthCoords = {
      x: Number(clamp(next.x, 0.1, 0.9).toFixed(3)),
      y: Number(clamp(next.y, 0.1, 0.9).toFixed(3)),
      w: Number(clamp(next.w, 0.02, 0.3).toFixed(3)),
    };
    if (syncZoomAnchor && zoom > 1) {
      setZoomAnchor({ x: rounded.x, y: rounded.y });
    }
    onChange({
      ...(settings.character === 'custom' ? { customMouthCoords: rounded } : {}),
      mouthCoordsByCharacter: {
        ...(settings.mouthCoordsByCharacter || {}),
        [settings.character]: rounded,
      },
    });
  };

  const resetActiveMouthCoords = () => {
    const nextByChar = { ...(settings.mouthCoordsByCharacter || {}) };
    delete nextByChar[settings.character];

    if (settings.character === 'custom') {
      onChange({
        customMouthCoords: DEFAULT_CUSTOM_MOUTH,
        mouthCoordsByCharacter: nextByChar,
      });
      setZoomAnchor({ x: DEFAULT_CUSTOM_MOUTH.x, y: DEFAULT_CUSTOM_MOUTH.y });
    } else {
      onChange({ mouthCoordsByCharacter: nextByChar });
      setZoomAnchor({ x: activeProfile.mouthCoords.x, y: activeProfile.mouthCoords.y });
    }
  };

  const nudgeMouth = (dx: number, dy: number, dw = 0) => {
    updateActiveMouthCoords(
      {
        x: currentMouth.x + dx,
        y: currentMouth.y + dy,
        w: currentMouth.w + dw,
      },
      dx !== 0 || dy !== 0
    );
  };

  const handleAvatarFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await optimizeUploadedImage(file, 896, 1200, 0.9);
      if (!dataUrl) return;
      const { coords, autoDetected } = await detectCustomMouthCoords(dataUrl);
      setCalibrationHint(autoDetected ? 'auto' : 'manual');
      setZoomAnchor({ x: coords.x, y: coords.y });
      setZoomLevel(2.5);
      onChange({
        character: 'custom',
        customAvatarUrl: dataUrl,
        customMouthCoords: coords,
        mouthCoordsByCharacter: {
          ...(settings.mouthCoordsByCharacter || {}),
          custom: coords,
        },
      });
    } catch (err) {
      console.warn('Avatar upload error:', err);
    }
  };

  const updateMouthFromPointer = (clientX: number, clientY: number) => {
    const el = calibrationBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const relX = clamp((clientX - rect.left) / rect.width, 0, 1);
    const relY = clamp((clientY - rect.top) / rect.height, 0, 1);
    const normX = clamp(viewLeft + relX * viewW, 0.1, 0.9);
    const normY = clamp(viewTop + relY * viewH, 0.1, 0.9);

    updateActiveMouthCoords({
      ...currentMouth,
      x: normX,
      y: normY,
    });
  };

  const triggerVisemeTest = (
    v: Exclude<VisemeShape, 'rest'>,
    durationMs = 2000
  ) => {
    if (visemeTestTimerRef.current !== null) {
      window.clearTimeout(visemeTestTimerRef.current);
      visemeTestTimerRef.current = null;
    }
    setActiveTestViseme(v);
    const sample =
      v === 'open_a'
        ? 'aaaa'
        : v === 'round_o'
        ? 'oooo'
        : v === 'wide_e'
        ? 'eeee'
        : v === 'pressed_m'
        ? 'mmmm'
        : v === 'teeth_f'
        ? 'ffff'
        : 'llll';
    lipSyncEngine.startSyntheticSpeaking(sample, durationMs / 1000, v);
    visemeTestTimerRef.current = window.setTimeout(() => {
      lipSyncEngine.stopSyntheticSpeaking();
      setActiveTestViseme(null);
      visemeTestTimerRef.current = null;
    }, durationMs);
  };

  const guideStroke = clamp(3.2 / Math.sqrt(zoom), 1.1, 3.2);
  const centerDotR = clamp(3.2 / Math.sqrt(zoom), 1.2, 3.2);
  const rx = currentMouth.w * 896 * 0.5;
  const ry = Math.max(4, currentMouth.w * 896 * 0.16);
  const cx = currentMouth.x * 896;
  const cy = currentMouth.y * 1200;
  const calGradInteriorId = `calMouthInterior-${uid}`;
  const calGradTeethId = `calMouthTeeth-${uid}`;
  const calClipMouthId = `calMouthClip-${uid}`;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-6">
      <div className="flex items-center justify-between pb-3 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-red-500" />
          <h3 className="font-bold text-white text-sm tracking-wide">
            PERSONALIZZAZIONE AVATAR & SINCRONIZZAZIONE LABIALE
          </h3>
        </div>
        <span className="font-mono text-xs text-slate-400">
          Audio-Viseme Neural Engine
        </span>
      </div>

      {/* 1. CHARACTER SELECTOR */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider font-mono">
            Seleziona Giornalista / Conduttore TG
          </label>
          <span className="text-[11px] text-slate-500">
            5 Anchor Televisivi HD + Opzione Foto dal PC
          </span>
        </div>

        <input
          type="file"
          ref={avatarFileInputRef}
          accept="image/*"
          onChange={handleAvatarFileUpload}
          className="hidden"
        />

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {AVATAR_PROFILES.map((profile) => {
            const isSelected = settings.character === profile.id;
            return (
              <button
                key={profile.id}
                onClick={() => {
                  if (profile.id === 'custom' && !settings.customAvatarUrl) {
                    avatarFileInputRef.current?.click();
                  } else {
                    onChange({ character: profile.id });
                  }
                }}
                className={`flex flex-col items-center text-center p-3 rounded-xl border transition-all ${
                  isSelected
                    ? 'border-red-500 bg-slate-800/90 ring-2 ring-red-500/30 shadow-lg'
                    : 'border-slate-800 bg-slate-950 hover:border-slate-700 hover:bg-slate-900/60'
                }`}
              >
                {/* Visual Avatar Mini Icon / Photo */}
                <div
                  className="w-13 h-13 rounded-full border-2 border-white/20 mb-2 flex items-center justify-center font-black text-sm text-white shadow-inner overflow-hidden relative"
                  style={{ backgroundColor: profile.suitColor }}
                >
                  {profile.id === 'custom' && settings.customAvatarUrl ? (
                    <img src={settings.customAvatarUrl} alt="Custom" className="w-full h-full object-cover" />
                  ) : profile.id === 'custom' ? (
                    <Camera className="w-5 h-5 text-amber-400" />
                  ) : (
                    <img src={profile.photoUrl} alt={profile.name} className="w-full h-full object-cover" />
                  )}
                </div>
                <div className="font-bold text-white text-xs leading-tight line-clamp-1">
                  {profile.name}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 line-clamp-1 font-mono">
                  {profile.role}
                </div>
              </button>
            );
          })}
        </div>

        {/* Custom Avatar Upload Banner */}
        <div className="mt-3 p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-bold text-white">
                Vuoi usare la tua foto come Giornalista / Anchor?
              </div>
              <div className="text-[11px] text-slate-400">
                Carica un ritratto dal PC e centra con precisione la bocca usando lo zoom viso.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => avatarFileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-all shadow-md"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Carica Foto dal Tuo Computer</span>
            </button>
            {settings.customAvatarUrl && (
              <button
                type="button"
                onClick={() => onChange({ character: 'elena', customAvatarUrl: undefined })}
                className="text-xs text-red-400 hover:underline px-2 py-1"
              >
                Rimuovi
              </button>
            )}
          </div>
        </div>

        {/* Toggle Calibration for Default Avatars */}
        {!(settings.character === 'custom' && settings.customAvatarUrl) && (
          <div className="mt-3 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setShowDefaultCalibration((prev) => !prev)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
              <span>
                {showDefaultCalibration
                  ? `Nascondi Calibrazione Bocca (${activeProfile.name})`
                  : `Regola Posizione e Dimensione Bocca (${activeProfile.name})`}
              </span>
            </button>
            {settings.mouthCoordsByCharacter?.[settings.character] && (
              <button
                type="button"
                onClick={resetActiveMouthCoords}
                className="text-[11px] text-amber-400 hover:underline cursor-pointer"
              >
                Ripristina calibrazione predefinita
              </button>
            )}
          </div>
        )}

        {/* Interactive Mouth Calibration (Custom or Selected Default Avatar) */}
        {showCalibrationPanel && (
          <div className="mt-3 p-4 rounded-xl bg-slate-950 border border-amber-500/40 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Crosshair className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-white uppercase tracking-wide">
                  Calibrazione Bocca — {activeProfile.name}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {settings.character === 'custom' && calibrationHint === 'auto' && (
                  <span className="text-[11px] font-mono text-amber-300 mr-1">
                    Rilevamento auto
                  </span>
                )}
                <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => applyZoom(zoom - 0.5)}
                    disabled={zoom <= 1}
                    className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-amber-300 cursor-pointer"
                    title="Riduci zoom"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1.5 text-[11px] font-mono font-bold text-amber-300 min-w-[3rem] text-center">
                    {zoom.toFixed(1)}x
                  </span>
                  <button
                    type="button"
                    onClick={() => applyZoom(zoom + 0.5)}
                    disabled={zoom >= 5}
                    className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-amber-300 cursor-pointer"
                    title="Aumenta ingrandimento"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
                {[1, 2.5, 4].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyZoom(preset)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                      Math.abs(zoom - preset) < 0.05
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                    }`}
                  >
                    {preset === 1 ? '1x' : `${preset}x`}
                  </button>
                ))}
                {zoom > 1 && (
                  <button
                    type="button"
                    onClick={() => setZoomAnchor({ x: currentMouth.x, y: currentMouth.y })}
                    className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 cursor-pointer"
                    title="Ricentra lo zoom sulla bocca"
                  >
                    Centra
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[auto_1fr] gap-5 items-start">
              {/* Interactive Zoomable 896:1200 Portrait Target Box */}
              <div className="flex flex-col items-center gap-2">
                <div
                  ref={calibrationBoxRef}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setIsDraggingMouth(true);
                    updateMouthFromPointer(e.clientX, e.clientY);
                  }}
                  onPointerMove={(e) => {
                    if (isDraggingMouth) {
                      updateMouthFromPointer(e.clientX, e.clientY);
                    }
                  }}
                  onPointerUp={() => setIsDraggingMouth(false)}
                  onPointerCancel={() => setIsDraggingMouth(false)}
                  className="relative w-60 aspect-[896/1200] rounded-xl overflow-hidden border-2 border-amber-500/70 bg-slate-900 cursor-crosshair select-none touch-none shadow-lg"
                  title="Clicca o trascina esattamente al centro delle labbra"
                >
                  <div
                    className="absolute"
                    style={{
                      width: `${zoom * 100}%`,
                      height: `${zoom * 100}%`,
                      left: `${-viewLeft * zoom * 100}%`,
                      top: `${-viewTop * zoom * 100}%`,
                    }}
                  >
                    <img
                      src={activePhoto}
                      alt="Calibrazione avatar"
                      className="w-full h-full object-cover pointer-events-none select-none"
                      draggable={false}
                    />
                    <svg
                      className="absolute inset-0 w-full h-full pointer-events-none"
                      viewBox="0 0 896 1200"
                    >
                      <defs>
                        <radialGradient id={calGradInteriorId} cx="50%" cy="35%" r="65%">
                          <stop offset="0%" stopColor="#320b12" />
                          <stop offset="65%" stopColor="#1b0408" />
                          <stop offset="100%" stopColor="#0e0204" />
                        </radialGradient>
                        <linearGradient id={calGradTeethId} x1="0%" y1="0%" x2="0%" y2="100%">
                          <stop offset="0%" stopColor="#a69d99" />
                          <stop offset="40%" stopColor="#eae7e2" />
                          <stop offset="100%" stopColor="#d6d1cc" />
                        </linearGradient>
                        <clipPath id={calClipMouthId}>
                          <path ref={calMouthClipPathRef} />
                        </clipPath>
                      </defs>

                      {/* Live Mouth Cavity & Teeth Preview inside Calibration Box */}
                      <g ref={calMouthGroupRef} style={{ opacity: 0 }}>
                        <path
                          ref={calMouthCavityRef}
                          fill={`url(#${calGradInteriorId})`}
                          opacity="0.90"
                        />
                        <g clipPath={`url(#${calClipMouthId})`}>
                          <path
                            ref={calTeethRef}
                            fill={`url(#${calGradTeethId})`}
                            style={{ opacity: 0 }}
                          />
                        </g>
                        <path
                          ref={calUpperLipRef}
                          stroke="rgba(102, 39, 48, 0.54)"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          fill="none"
                        />
                        <path
                          ref={calLowerLipRef}
                          stroke="rgba(128, 56, 65, 0.48)"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          fill="none"
                        />
                      </g>

                      {/* Thin non-obstructing crosshair guidelines */}
                      <line
                        x1={cx}
                        y1={0}
                        x2={cx}
                        y2={1200}
                        stroke="rgba(251, 191, 36, 0.45)"
                        strokeWidth={guideStroke * 0.7}
                        strokeDasharray="8 8"
                      />
                      <line
                        x1={0}
                        y1={cy}
                        x2={896}
                        y2={cy}
                        stroke="rgba(251, 191, 36, 0.45)"
                        strokeWidth={guideStroke * 0.7}
                        strokeDasharray="8 8"
                      />
                      {/* Transparent hollow lip guide so actual lips remain clearly visible */}
                      <ellipse
                        cx={cx}
                        cy={cy}
                        rx={rx}
                        ry={ry}
                        fill="transparent"
                        stroke="#fbbf24"
                        strokeWidth={guideStroke}
                      />
                      {/* Lip corner ticks */}
                      <line
                        x1={cx - rx}
                        y1={cy - ry * 0.8}
                        x2={cx - rx}
                        y2={cy + ry * 0.8}
                        stroke="#38bdf8"
                        strokeWidth={guideStroke}
                      />
                      <line
                        x1={cx + rx}
                        y1={cy - ry * 0.8}
                        x2={cx + rx}
                        y2={cy + ry * 0.8}
                        stroke="#38bdf8"
                        strokeWidth={guideStroke}
                      />
                      <circle cx={cx} cy={cy} r={centerDotR} fill="#fbbf24" />
                    </svg>
                  </div>
                </div>
                <div className="w-60 space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                    <span>INGRANDIMENTO ZOOM</span>
                    <span className="text-amber-300 font-bold">{zoom.toFixed(1)}x</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Ingrandimento zoom calibrazione"
                    min="1.0"
                    max="5.0"
                    step="0.25"
                    value={zoom}
                    onChange={(e) => applyZoom(parseFloat(e.target.value))}
                    className="w-full accent-amber-500 bg-slate-900 rounded-lg cursor-pointer h-1.5"
                  />
                </div>
                <span className="text-[10px] font-mono text-slate-400">
                  X: {(currentMouth.x * 100).toFixed(1)}% • Y: {(currentMouth.y * 100).toFixed(1)}% • L: {(currentMouth.w * 100).toFixed(1)}%
                </span>
              </div>

              {/* Fine-tuning sliders, nudge pad & actions */}
              <div className="space-y-3.5">
                <p className="text-xs text-slate-300 leading-relaxed">
                  Clicca o trascina al centro delle labbra nell'immagine a sinistra. I due trattini azzurri segnano gli angoli esterni della bocca; usa il pad o i cursori per rifinire al millimetro.
                </p>

                {/* Quick Micro-Nudge Controls */}
                <div className="flex flex-wrap items-center gap-3 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800">
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] font-mono text-slate-400 uppercase mr-1">Sposta:</span>
                    <button
                      type="button"
                      onClick={() => nudgeMouth(-0.002, 0)}
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      title="Sposta a sinistra"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudgeMouth(0, -0.002)}
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      title="Sposta in alto"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudgeMouth(0, 0.002)}
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      title="Sposta in basso"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudgeMouth(0.002, 0)}
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      title="Sposta a destra"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <span className="text-[10px] font-mono text-slate-400 uppercase mr-1">Larghezza:</span>
                    <button
                      type="button"
                      onClick={() => nudgeMouth(0, 0, -0.002)}
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      title="Riduci larghezza bocca"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudgeMouth(0, 0, 0.002)}
                      className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      title="Aumenta larghezza bocca"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-mono text-slate-400 uppercase">
                      Posizione Orizzontale (X)
                    </label>
                    <span className="font-mono text-xs text-amber-300 font-bold">
                      {(currentMouth.x * 100).toFixed(1)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.10"
                    max="0.90"
                    step="0.002"
                    value={currentMouth.x}
                    onChange={(e) =>
                      updateActiveMouthCoords(
                        {
                          ...currentMouth,
                          x: parseFloat(e.target.value),
                        },
                        true
                      )
                    }
                    className="w-full accent-amber-500 bg-slate-900 rounded-lg cursor-pointer h-2"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-mono text-slate-400 uppercase">
                      Posizione Verticale (Y)
                    </label>
                    <span className="font-mono text-xs text-amber-300 font-bold">
                      {(currentMouth.y * 100).toFixed(1)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.10"
                    max="0.90"
                    step="0.002"
                    value={currentMouth.y}
                    onChange={(e) =>
                      updateActiveMouthCoords(
                        {
                          ...currentMouth,
                          y: parseFloat(e.target.value),
                        },
                        true
                      )
                    }
                    className="w-full accent-amber-500 bg-slate-900 rounded-lg cursor-pointer h-2"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-mono text-slate-400 uppercase">
                      Larghezza Bocca (Scala Viso)
                    </label>
                    <span className="font-mono text-xs text-amber-300 font-bold">
                      {(currentMouth.w * 100).toFixed(1)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.02"
                    max="0.30"
                    step="0.002"
                    value={currentMouth.w}
                    onChange={(e) =>
                      updateActiveMouthCoords({
                        ...currentMouth,
                        w: parseFloat(e.target.value),
                      })
                    }
                    className="w-full accent-amber-500 bg-slate-900 rounded-lg cursor-pointer h-2"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => triggerVisemeTest('open_a')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Testa Labiale in Studio</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetActiveMouthCoords}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Ripristina Predefinito</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 2. POSITIONING & SCALE */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1.5 font-mono">
            Inquadratura & Posizione in Studio
          </label>
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: 'desk_center', label: 'Al Centro' },
              { id: 'desk_right', label: 'A Destra' },
              { id: 'desk_left', label: 'A Sinistra' },
            ].map((pos) => (
              <button
                key={pos.id}
                onClick={() => onChange({ position: pos.id as AvatarPosition })}
                className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all ${
                  settings.position === pos.id
                    ? 'border-red-500 bg-slate-800 text-white shadow-xs'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                }`}
              >
                {pos.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider font-mono">
              Dimensione Inquadratura Avatar
            </label>
            <span className="font-mono text-xs text-slate-400 font-bold">
              {Math.round(settings.scale * 100)}%
            </span>
          </div>
          <input
            type="range"
            min="0.7"
            max="2.0"
            step="0.05"
            value={settings.scale}
            onChange={(e) => onChange({ scale: parseFloat(e.target.value) })}
            className="w-full accent-red-500 bg-slate-950 rounded-lg cursor-pointer h-2"
          />
        </div>
      </div>

      {/* 3. LIP-SYNC DYNAMIC SENSITIVITY & MOUTH RANGE */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-800">
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider font-mono">
              Sensibilità Frequenze Audio (FFT)
            </label>
            <span className="font-mono text-xs text-slate-400 font-bold">
              {settings.lipSyncSensitivity.toFixed(1)}x
            </span>
          </div>
          <input
            type="range"
            min="0.5"
            max="2.0"
            step="0.1"
            value={settings.lipSyncSensitivity}
            onChange={(e) =>
              onChange({ lipSyncSensitivity: parseFloat(e.target.value) })
            }
            className="w-full accent-red-500 bg-slate-950 rounded-lg cursor-pointer h-2"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Determina la reattività del movimento labiale rispetto all'ampiezza dell'audio.
          </p>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider font-mono">
              Ampiezza Apertura Bocca & Denti
            </label>
            <span className="font-mono text-xs text-slate-400 font-bold">
              {settings.mouthMovementRange.toFixed(2)}x
            </span>
          </div>
          <input
            type="range"
            min="0.3"
            max="2.0"
            step="0.05"
            value={settings.mouthMovementRange}
            onChange={(e) => {
              onChange({ mouthMovementRange: parseFloat(e.target.value) });
              if (visemeTestTimerRef.current !== null || !lipSyncEngine.getIsPlaying()) {
                const previewViseme =
                  activeTestViseme && activeTestViseme !== 'pressed_m'
                    ? activeTestViseme
                    : 'open_a';
                triggerVisemeTest(previewViseme, 2400);
              }
            }}
            className="w-full accent-red-500 bg-slate-950 rounded-lg cursor-pointer h-2"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Controlla l'escursione massima dei visemi (apertura mascella, denti e arrotondamento labbra).
          </p>
        </div>
      </div>

      {/* 4. INTERACTIVE VISEME PHONEME TEST BUTTONS */}
      <div className="pt-3 border-t border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider font-mono flex items-center gap-1.5">
            <Smile className="w-3.5 h-3.5 text-sky-400" />
            <span>Test Forme Visemi Labiali (Phoneme Shape Preview)</span>
          </label>
          <span className="text-[10px] text-slate-500 font-mono">
            Clicca per vedere la bocca muoversi nell'anteprima
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {[
            { id: 'open_a' as const, label: 'Vocale /A/ (Aperta)' },
            { id: 'round_o' as const, label: 'Vocale /O/ (Tonda)' },
            { id: 'wide_e' as const, label: 'Vocale /E/ (Tesa)' },
            { id: 'pressed_m' as const, label: 'Bilabiale /M/ /P/' },
            { id: 'tongue_l' as const, label: 'Dentale /L/ /T/' },
          ].map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => triggerVisemeTest(btn.id)}
              className={`px-3 py-2 rounded-xl border text-xs font-mono font-bold transition-all cursor-pointer ${
                activeTestViseme === btn.id
                  ? 'bg-red-600 text-white border-red-400 ring-2 ring-red-400/40'
                  : 'bg-slate-950 hover:bg-slate-800 border-slate-800 text-sky-300'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
