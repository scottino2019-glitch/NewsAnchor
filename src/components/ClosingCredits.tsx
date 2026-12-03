import React, { useEffect, useRef, useState } from 'react';
import { CreditsSettings, CreditsFontSize } from '../types/news';
import { X, RotateCcw, ZoomIn, ZoomOut, Type } from 'lucide-react';

interface ClosingCreditsProps {
  settings: CreditsSettings;
  channelName: string;
  onClose: () => void;
  onUpdateSettings?: (updated: Partial<CreditsSettings>) => void;
  onRestartScroll?: () => void;
  restartSignal?: number;
  className?: string;
}

export const ClosingCredits: React.FC<ClosingCreditsProps> = ({
  settings,
  channelName,
  onClose,
  onUpdateSettings,
  onRestartScroll,
  restartSignal = 0,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [fontSize, setFontSize] = useState<CreditsFontSize>(settings.fontSize || 'large');
  const [scrollRunId, setScrollRunId] = useState<number>(0);

  useEffect(() => {
    if (settings.fontSize) {
      setFontSize(settings.fontSize);
    }
  }, [settings.fontSize]);

  useEffect(() => {
    if (restartSignal > 0) {
      setScrollRunId((prev) => prev + 1);
    }
  }, [restartSignal]);

  // Font size scale mappings calibrated for 1280x720 broadcast canvas
  const sizeStyles = {
    normal: {
      channelTitle: 'text-5xl font-black',
      header: 'text-xl font-bold',
      subHeader: 'text-base font-medium',
      role: 'text-lg font-mono font-bold text-rose-400',
      name: 'text-3xl font-black',
      spacing: 'space-y-10',
      itemSpacing: 'space-y-8',
    },
    large: {
      channelTitle: 'text-6xl font-black',
      header: 'text-2xl font-bold',
      subHeader: 'text-lg font-medium',
      role: 'text-xl font-mono font-extrabold text-rose-400 tracking-wider',
      name: 'text-4xl font-black',
      spacing: 'space-y-14',
      itemSpacing: 'space-y-10',
    },
    extra_large: {
      channelTitle: 'text-7xl font-black',
      header: 'text-3xl font-black tracking-widest',
      subHeader: 'text-xl font-semibold',
      role: 'text-2xl font-mono font-black text-rose-400 tracking-widest',
      name: 'text-5xl font-black text-white',
      spacing: 'space-y-16',
      itemSpacing: 'space-y-12',
    },
  }[fontSize];

  const handleSizeChange = (newSize: CreditsFontSize) => {
    setFontSize(newSize);
    if (onUpdateSettings) {
      onUpdateSettings({ fontSize: newSize });
    }
  };

  const restartScroll = () => {
    setScrollRunId((prev) => prev + 1);
    if (onRestartScroll) {
      onRestartScroll();
    }
  };

  return (
    <div className={`absolute inset-0 z-40 bg-black/95 backdrop-blur-md flex flex-col items-center justify-between overflow-hidden select-none ${className}`}>
      {/* Top Header & Font Size Toolbar */}
      <div className="w-full flex items-center justify-between p-4 z-50 bg-gradient-to-b from-black/90 to-transparent">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
          <span className="font-mono text-sm text-slate-200 font-bold uppercase tracking-wider">
            TITOLI DI CODA • REGIA FINALE
          </span>
        </div>

        {/* Font Size Quick Selector */}
        <div className="flex items-center gap-2 pointer-events-auto">
          <span className="text-[11px] font-mono text-slate-400 mr-1">
            DIMENSIONE TESTO:
          </span>
          <button
            type="button"
            onClick={() => handleSizeChange('normal')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              fontSize === 'normal'
                ? 'bg-red-600 text-white shadow-md ring-2 ring-red-400/40'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            Normale
          </button>
          <button
            type="button"
            onClick={() => handleSizeChange('large')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              fontSize === 'large'
                ? 'bg-red-600 text-white shadow-md ring-2 ring-red-400/40'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            Grande (Consigliato)
          </button>
          <button
            type="button"
            onClick={() => handleSizeChange('extra_large')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              fontSize === 'extra_large'
                ? 'bg-red-600 text-white shadow-md ring-2 ring-red-400/40'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            Extra Grande
          </button>

          <button
            type="button"
            onClick={onClose}
            className="ml-2 flex items-center gap-1 px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
            <span>Chiudi</span>
          </button>
        </div>
      </div>

      {/* Crawling Credits Stage */}
      <div
        ref={containerRef}
        className="relative flex-1 w-full max-w-4xl flex flex-col items-center justify-start overflow-hidden px-8"
      >
        <div
          key={scrollRunId}
          className={`w-full text-center ${sizeStyles.spacing} animate-credits`}
          style={{
            animationDuration: `${settings.scrollDuration || 25}s`,
          }}
        >
          {/* Header Block */}
          <div className="space-y-3 pt-16 pb-4">
            <div className="w-32 h-1.5 bg-red-600 mx-auto rounded-full shadow-lg" />
            <h2 className={`${sizeStyles.channelTitle} font-black text-white tracking-widest font-mono uppercase drop-shadow-2xl`}>
              {channelName || 'STUDIO TG 24'}
            </h2>
            <p className={`${sizeStyles.header} font-bold tracking-widest text-slate-200 uppercase drop-shadow-lg`}>
              {settings.header || 'PRODUZIONE TELEVISIVA & REGIA'}
            </p>
            <p className={`${sizeStyles.subHeader} text-slate-400 font-medium`}>
              {settings.subHeader || 'Edizione Digitale Autonoma • All Rights Reserved'}
            </p>
          </div>

          {/* Credits List */}
          <div className={`${sizeStyles.itemSpacing} py-4`}>
            {settings.items.map((item) => (
              <div key={item.id} className="space-y-2 group">
                {/* Production Role */}
                <div className={`${sizeStyles.role} uppercase tracking-widest text-rose-400 font-extrabold drop-shadow-md`}>
                  {item.role}
                </div>
                {/* Person Name */}
                <div className={`${sizeStyles.name} text-white tracking-wide drop-shadow-xl text-balance`}>
                  {item.name}
                </div>
              </div>
            ))}
          </div>

          {/* Technology & Platform mention */}
          <div className="pt-12 pb-24 space-y-4 border-t border-slate-800/80">
            <div className="font-mono text-base text-slate-300 font-bold uppercase tracking-wider">
              SISTEMI DI TRASMISSIONE & VISUAL FX
            </div>
            <div className="text-lg text-slate-200 font-semibold">
              Google Cloud & Neural Audio Text-to-Speech Engine
            </div>
            <div className="text-sm text-slate-400 pt-4 font-mono">
              © {new Date().getFullYear()} {channelName || 'StudioTG'}. Trasmesso in alta definizione digitale 4K.
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Control Bar */}
      <div className="w-full p-4 flex items-center justify-center gap-3 bg-gradient-to-t from-black via-black/90 to-transparent z-50">
        <button
          type="button"
          onClick={restartScroll}
          className="flex items-center gap-2 px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-white text-sm font-bold transition-all shadow-lg pointer-events-auto border border-slate-700 cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Riavvia Scorrimento</span>
        </button>
      </div>
    </div>
  );
};
