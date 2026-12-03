import React, { useRef, useState } from 'react';
import { AvatarSettings, AvatarPosition, CustomMouthCoords } from '../types/news';
import { AVATAR_PROFILES } from '../data/stockAssets';
import { UserCheck, Upload, Smile, Camera, Crosshair, RotateCcw, Play } from 'lucide-react';
import { lipSyncEngine } from '../utils/audioLipSync';

interface AvatarSettingsPanelProps {
  settings: AvatarSettings;
  onChange: (updated: Partial<AvatarSettings>) => void;
}

const DEFAULT_CUSTOM_MOUTH: CustomMouthCoords = { x: 0.5, y: 0.44, w: 0.09 };

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

async function detectCustomMouthCoords(dataUrl: string): Promise<{ coords: CustomMouthCoords; autoDetected: boolean }> {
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

    const Detector = (window as unknown as { FaceDetector: new (opts?: Record<string, unknown>) => { detect: (img: HTMLImageElement) => Promise<Array<{ boundingBox?: DOMRectReadOnly; landmarks?: Array<{ type: string; locations: Array<{ x: number; y: number }> }> }>> } }).FaceDetector;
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
      const avgX =
        mouthLandmark.locations.reduce((acc, p) => acc + p.x, 0) /
        mouthLandmark.locations.length;
      const avgY =
        mouthLandmark.locations.reduce((acc, p) => acc + p.y, 0) /
        mouthLandmark.locations.length;
      const estW = face.boundingBox ? (face.boundingBox.width * 0.36) / cropW : 0.09;

      return {
        coords: {
          x: clamp((avgX - cropX) / cropW, 0.15, 0.85),
          y: clamp((avgY - cropY) / cropH, 0.15, 0.85),
          w: clamp(estW, 0.04, 0.24),
        },
        autoDetected: true,
      };
    }

    if (face.boundingBox) {
      const bb = face.boundingBox;
      const mouthX = bb.x + bb.width * 0.5;
      const mouthY = bb.y + bb.height * 0.78;
      const estW = (bb.width * 0.36) / cropW;

      return {
        coords: {
          x: clamp((mouthX - cropX) / cropW, 0.15, 0.85),
          y: clamp((mouthY - cropY) / cropH, 0.15, 0.85),
          w: clamp(estW, 0.04, 0.24),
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
  const avatarFileInputRef = useRef<HTMLInputElement>(null);
  const calibrationBoxRef = useRef<HTMLDivElement>(null);
  const visemeTestTimerRef = useRef<number | null>(null);
  const [isDraggingMouth, setIsDraggingMouth] = useState(false);
  const [calibrationHint, setCalibrationHint] = useState<'none' | 'auto' | 'manual'>('none');
  const [activeTestViseme, setActiveTestViseme] = useState<string | null>(null);

  const currentMouth = settings.customMouthCoords || DEFAULT_CUSTOM_MOUTH;

  const handleAvatarFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = async (event) => {
        const dataUrl = event.target?.result as string;
        const { coords, autoDetected } = await detectCustomMouthCoords(dataUrl);
        setCalibrationHint(autoDetected ? 'auto' : 'manual');
        onChange({
          character: 'custom',
          customAvatarUrl: dataUrl,
          customMouthCoords: coords,
        });
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const updateMouthFromPointer = (clientX: number, clientY: number) => {
    const el = calibrationBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const normX = clamp((clientX - rect.left) / rect.width, 0.15, 0.85);
    const normY = clamp((clientY - rect.top) / rect.height, 0.15, 0.85);
    onChange({
      customMouthCoords: {
        ...currentMouth,
        x: Number(normX.toFixed(3)),
        y: Number(normY.toFixed(3)),
      },
    });
  };

  const triggerVisemeTest = (
    v: 'open_a' | 'round_o' | 'wide_e' | 'pressed_m' | 'tongue_l',
    durationMs = 1500
  ) => {
    if (visemeTestTimerRef.current !== null) {
      window.clearTimeout(visemeTestTimerRef.current);
      visemeTestTimerRef.current = null;
    }
    setActiveTestViseme(v);
    const sample =
      v === 'open_a'
        ? 'aaaa aaaa'
        : v === 'round_o'
        ? 'oooo oooo'
        : v === 'wide_e'
        ? 'eeee eeee'
        : v === 'pressed_m'
        ? 'mmmm mmmm'
        : 'llll llll';
    lipSyncEngine.startSyntheticSpeaking(sample, durationMs / 1000);
    visemeTestTimerRef.current = window.setTimeout(() => {
      lipSyncEngine.stopSyntheticSpeaking();
      setActiveTestViseme(null);
      visemeTestTimerRef.current = null;
    }, durationMs);
  };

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
                Carica un ritratto in primo piano dal PC e clicca sulla bocca per calibrare il labiale.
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

        {/* Custom Avatar Interactive Mouth Calibration */}
        {settings.character === 'custom' && settings.customAvatarUrl && (
          <div className="mt-3 p-4 rounded-xl bg-slate-950 border border-amber-500/40 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Crosshair className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-white uppercase tracking-wide">
                  Calibrazione Posizione Bocca (Avatar Personale)
                </span>
              </div>
              <span className="text-[11px] font-mono text-amber-300">
                {calibrationHint === 'auto'
                  ? 'Rilevamento automatico applicato — verifica o rifinisci cliccando sulla bocca'
                  : 'Clicca o trascina esattamente al centro della bocca'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[auto_1fr] gap-5 items-start">
              {/* Interactive 896:1200 Portrait Target Box */}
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
                  className="relative w-44 aspect-[896/1200] rounded-xl overflow-hidden border-2 border-amber-500/70 bg-slate-900 cursor-crosshair select-none touch-none shadow-lg"
                  title="Clicca o trascina al centro della bocca"
                >
                  <img
                    src={settings.customAvatarUrl}
                    alt="Calibrazione avatar"
                    className="w-full h-full object-cover pointer-events-none select-none"
                    draggable={false}
                  />
                  <svg
                    className="absolute inset-0 w-full h-full pointer-events-none"
                    viewBox="0 0 896 1200"
                  >
                    {/* Crosshair guidelines */}
                    <line
                      x1={currentMouth.x * 896}
                      y1={0}
                      x2={currentMouth.x * 896}
                      y2={1200}
                      stroke="rgba(251, 191, 36, 0.35)"
                      strokeWidth="3"
                      strokeDasharray="12 10"
                    />
                    <line
                      x1={0}
                      y1={currentMouth.y * 1200}
                      x2={896}
                      y2={currentMouth.y * 1200}
                      stroke="rgba(251, 191, 36, 0.35)"
                      strokeWidth="3"
                      strokeDasharray="12 10"
                    />
                    {/* Mouth ellipse guide matching active width */}
                    <ellipse
                      cx={currentMouth.x * 896}
                      cy={currentMouth.y * 1200}
                      rx={currentMouth.w * 896 * 0.5}
                      ry={Math.max(12, currentMouth.w * 896 * 0.16)}
                      fill="rgba(239, 68, 68, 0.28)"
                      stroke="#fbbf24"
                      strokeWidth="4"
                    />
                    <circle
                      cx={currentMouth.x * 896}
                      cy={currentMouth.y * 1200}
                      r="5"
                      fill="#ffffff"
                    />
                  </svg>
                </div>
                <span className="text-[10px] font-mono text-slate-400">
                  X: {Math.round(currentMouth.x * 100)}% • Y: {Math.round(currentMouth.y * 100)}%
                </span>
              </div>

              {/* Fine-tuning sliders & actions */}
              <div className="space-y-3.5">
                <p className="text-xs text-slate-300 leading-relaxed">
                  Ogni foto ha inquadratura diversa: clicca direttamente sulle labbra nella miniatura a sinistra oppure usa i cursori qui sotto finché il mirino giallo coincide con la bocca.
                </p>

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
                    min="0.15"
                    max="0.85"
                    step="0.005"
                    value={currentMouth.x}
                    onChange={(e) =>
                      onChange({
                        customMouthCoords: {
                          ...currentMouth,
                          x: parseFloat(e.target.value),
                        },
                      })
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
                    min="0.15"
                    max="0.85"
                    step="0.005"
                    value={currentMouth.y}
                    onChange={(e) =>
                      onChange({
                        customMouthCoords: {
                          ...currentMouth,
                          y: parseFloat(e.target.value),
                        },
                      })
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
                    min="0.04"
                    max="0.24"
                    step="0.005"
                    value={currentMouth.w}
                    onChange={(e) =>
                      onChange({
                        customMouthCoords: {
                          ...currentMouth,
                          w: parseFloat(e.target.value),
                        },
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
                    onClick={() =>
                      onChange({ customMouthCoords: DEFAULT_CUSTOM_MOUTH })
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Ripristina Centro</span>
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
            max="1.4"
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
            max="1.5"
            step="0.05"
            value={settings.mouthMovementRange}
            onChange={(e) => {
              onChange({ mouthMovementRange: parseFloat(e.target.value) });
              if (visemeTestTimerRef.current !== null || !lipSyncEngine.getIsPlaying()) {
                triggerVisemeTest('open_a', 900);
              }
            }}
            className="w-full accent-red-500 bg-slate-950 rounded-lg cursor-pointer h-2"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Controlla l'escursione massima dei visemi (apertura mascella e arrotondamento labbra).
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
