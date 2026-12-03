import React from 'react';
import { BackgroundTheme } from '../types/news';

interface StudioBackgroundProps {
  theme: BackgroundTheme;
  customImageUrl?: string;
  customBackgroundColor?: string;
  customGradientFrom?: string;
  customGradientTo?: string;
  className?: string;
}

export const StudioBackground: React.FC<StudioBackgroundProps> = ({
  theme = 'neutral_studio',
  customImageUrl,
  customBackgroundColor,
  customGradientFrom,
  customGradientTo,
  className = '',
}) => {
  // 1. CUSTOM IMAGE BACKGROUND (ONLY WHEN THEME IS 'custom')
  if (theme === 'custom') {
    return (
      <div className={`absolute inset-0 overflow-hidden ${className}`}>
        {customImageUrl ? (
          <img
            src={customImageUrl}
            alt="Studio Background"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-slate-900" />
        )}
        {/* Subtle cinematic studio vignette */}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/25 to-slate-950/50" />
      </div>
    );
  }

  return (
    <div className={`absolute inset-0 overflow-hidden select-none ${className}`}>
      {/* 2. NEUTRAL STUDIO (MODERNO & ARCHITETTONICO) */}
      {theme === 'neutral_studio' && (
        <div className="relative w-full h-full bg-gradient-to-b from-[#334155] via-[#1e293b] to-[#0f172a]">
          {/* Dual studio overhead key lights */}
          <div className="absolute -top-20 left-1/4 w-[460px] h-[380px] bg-sky-200/20 blur-[90px] rounded-full pointer-events-none" />
          <div className="absolute -top-16 right-1/4 w-[420px] h-[340px] bg-amber-100/15 blur-[95px] rounded-full pointer-events-none" />
          {/* Studio architectural wall ribs */}
          <div className="absolute inset-0 flex justify-between px-12 opacity-35">
            {Array.from({ length: 9 }).map((_, idx) => (
              <div
                key={idx}
                className="w-3 h-full bg-gradient-to-r from-slate-950/70 via-slate-400/20 to-slate-950/70 border-x border-white/10"
              />
            ))}
          </div>
          {/* Studio horizon glow strip */}
          <div className="absolute bottom-44 inset-x-0 h-1 bg-gradient-to-r from-transparent via-sky-300/45 to-transparent" />
          <div className="absolute bottom-0 inset-x-0 h-44 bg-gradient-to-t from-slate-950 via-slate-950/75 to-transparent" />
        </div>
      )}

      {/* 3. NEUTRAL GRADIENT (BICROMATICO PULITO) */}
      {theme === 'neutral_gradient' && (
        <div
          className="relative w-full h-full"
          style={{
            background: `linear-gradient(135deg, ${customGradientFrom || '#475569'} 0%, ${customGradientTo || '#0f172a'} 100%)`,
          }}
        >
          {/* Clean studio cyclorama sheen */}
          <div className="absolute inset-0 bg-gradient-to-tr from-black/40 via-white/10 to-transparent pointer-events-none" />
          <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[780px] h-[320px] bg-white/12 blur-[100px] rounded-full pointer-events-none" />
          <div className="absolute bottom-0 inset-x-0 h-36 bg-gradient-to-t from-black/70 to-transparent" />
        </div>
      )}

      {/* 4. NEUTRAL BOKEH (LUCI SFOCATE CALDE E FREDDE) */}
      {theme === 'neutral_bokeh' && (
        <div className="relative w-full h-full bg-gradient-to-b from-[#2e1065] via-[#18181b] to-[#09090b]">
          {/* Distinct warm & cool bokeh depth circles */}
          <div className="absolute top-12 left-16 w-48 h-48 bg-amber-400/30 rounded-full blur-xl pointer-events-none" />
          <div className="absolute top-36 left-52 w-32 h-32 bg-amber-300/25 rounded-full blur-lg border border-amber-200/30 pointer-events-none" />
          <div className="absolute top-16 left-1/3 w-64 h-64 bg-sky-400/20 rounded-full blur-2xl pointer-events-none" />
          <div className="absolute top-20 right-24 w-56 h-56 bg-rose-400/25 rounded-full blur-xl pointer-events-none" />
          <div className="absolute top-48 right-56 w-28 h-28 bg-white/20 rounded-full blur-md border border-white/25 pointer-events-none" />
          <div className="absolute bottom-44 left-1/4 w-44 h-44 bg-indigo-400/25 rounded-full blur-xl pointer-events-none" />
          <div className="absolute bottom-40 right-1/3 w-36 h-36 bg-amber-200/20 rounded-full blur-lg pointer-events-none" />
          <div className="absolute bottom-0 inset-x-0 h-40 bg-gradient-to-t from-black via-black/75 to-transparent" />
        </div>
      )}

      {/* 5. NEUTRAL SOLID (PIENO PULITO) */}
      {theme === 'neutral_solid' && (
        <div
          className="relative w-full h-full"
          style={{
            backgroundColor: customBackgroundColor || '#05070c',
          }}
        >
          {/* Minimal subtle studio floor edge */}
          <div className="absolute bottom-0 inset-x-0 h-28 bg-gradient-to-t from-black/60 to-transparent pointer-events-none" />
        </div>
      )}

      {/* 6. NEWSROOM CLASSIC (STUDIO TELEVISIVO BLU REALE & LED) */}
      {theme === 'newsroom_classic' && (
        <div className="relative w-full h-full bg-gradient-to-br from-[#0f172a] via-[#1d4ed8] to-[#0f172a]">
          {/* Sweeping studio light columns */}
          <div className="absolute top-0 left-16 w-40 h-full bg-sky-300/20 blur-2xl -skew-x-12 pointer-events-none" />
          <div className="absolute top-0 right-16 w-40 h-full bg-indigo-300/20 blur-2xl skew-x-12 pointer-events-none" />

          {/* Glowing horizontal newsroom LED strips & world dots */}
          <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1280 720" preserveAspectRatio="none">
            <defs>
              <pattern id="newsroomDots" width="36" height="36" patternUnits="userSpaceOnUse">
                <circle cx="4" cy="4" r="1.8" fill="#7dd3fc" opacity="0.32" />
              </pattern>
            </defs>
            <rect width="1280" height="720" fill="url(#newsroomDots)" />
            {/* Panoramic studio glass frames */}
            <rect x="70" y="95" width="340" height="360" rx="12" fill="rgba(15,23,42,0.45)" stroke="rgba(56,189,248,0.45)" strokeWidth="2" />
            <rect x="870" y="95" width="340" height="360" rx="12" fill="rgba(15,23,42,0.45)" stroke="rgba(56,189,248,0.45)" strokeWidth="2" />
            {/* Glowing LED horizon */}
            <line x1="0" y1="485" x2="1280" y2="485" stroke="#38bdf8" strokeWidth="3" opacity="0.7" />
            <line x1="0" y1="495" x2="1280" y2="495" stroke="#ffffff" strokeWidth="1" opacity="0.4" />
          </svg>
          <div className="absolute bottom-0 inset-x-0 h-44 bg-gradient-to-t from-slate-950 via-slate-950/80 to-transparent" />
        </div>
      )}

      {/* 7. BREAKING RED ALERT (EDIZIONE STRAORDINARIA ROSSO VIVO) */}
      {theme === 'breaking_red' && (
        <div className="relative w-full h-full bg-gradient-to-br from-[#991b1b] via-[#450a0a] to-[#170306]">
          <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[720px] h-[420px] bg-red-500/35 blur-[95px] rounded-full pointer-events-none animate-pulse" />
          <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1280 720" preserveAspectRatio="none">
            {/* Diagonal broadcast alert beams */}
            <polygon points="0,0 260,0 120,720 0,720" fill="rgba(239,68,68,0.16)" />
            <polygon points="1020,0 1280,0 1280,720 1140,720" fill="rgba(239,68,68,0.16)" />
            {/* Concentric radar alert rings */}
            <circle cx="640" cy="300" r="150" fill="none" stroke="#fca5a5" strokeWidth="2" strokeDasharray="10 6" opacity="0.5" />
            <circle cx="640" cy="300" r="260" fill="none" stroke="#ef4444" strokeWidth="2" opacity="0.55" />
            <circle cx="640" cy="300" r="360" fill="none" stroke="#dc2626" strokeWidth="1.5" strokeDasharray="16 10" opacity="0.4" />
            {/* Repeating alert strip */}
            <rect x="0" y="92" width="1280" height="28" fill="rgba(220,38,38,0.3)" />
            <text x="40" y="111" fill="rgba(255,255,255,0.28)" fontSize="14" fontWeight="900" fontFamily="monospace" letterSpacing="8">
              BREAKING NEWS • EDIZIONE STRAORDINARIA • LIVE ALERT • BREAKING NEWS
            </text>
          </svg>
          <div className="absolute bottom-0 inset-x-0 h-44 bg-gradient-to-t from-black via-black/80 to-transparent" />
        </div>
      )}

      {/* 8. CYBER GLOBE (TECNOLOGIA & MAPPAMONDO OLOGRAFICO CIANO) */}
      {theme === 'cyber_globe' && (
        <div className="relative w-full h-full bg-gradient-to-br from-[#083344] via-[#0e7490]/50 to-[#020617]">
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] h-[560px] bg-cyan-400/20 blur-[90px] rounded-full pointer-events-none" />
          <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1280 720" preserveAspectRatio="none">
            <defs>
              <pattern id="cyberGrid" width="48" height="48" patternUnits="userSpaceOnUse">
                <path d="M 48 0 L 0 0 0 48" fill="none" stroke="rgba(34,211,238,0.2)" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="1280" height="720" fill="url(#cyberGrid)" />
            {/* Holographic Wireframe Globe */}
            <circle cx="640" cy="310" r="210" fill="rgba(6,182,212,0.08)" stroke="#22d3ee" strokeWidth="2" opacity="0.65" />
            <ellipse cx="640" cy="310" rx="115" ry="210" fill="none" stroke="#22d3ee" strokeWidth="1.5" opacity="0.5" />
            <ellipse cx="640" cy="310" rx="45" ry="210" fill="none" stroke="#67e8f9" strokeWidth="1.2" opacity="0.4" />
            <ellipse cx="640" cy="310" rx="210" ry="65" fill="none" stroke="#22d3ee" strokeWidth="1.5" opacity="0.5" />
            <ellipse cx="640" cy="230" rx="185" ry="42" fill="none" stroke="#67e8f9" strokeWidth="1.2" opacity="0.4" />
            <ellipse cx="640" cy="390" rx="185" ry="42" fill="none" stroke="#67e8f9" strokeWidth="1.2" opacity="0.4" />
            {/* Data nodes */}
            <circle cx="510" cy="230" r="5" fill="#67e8f9" />
            <circle cx="760" cy="270" r="5" fill="#67e8f9" />
            <circle cx="690" cy="380" r="5" fill="#22d3ee" />
            <line x1="510" y1="230" x2="760" y2="270" stroke="#67e8f9" strokeWidth="1.5" strokeDasharray="5 5" opacity="0.7" />
          </svg>
          <div className="absolute bottom-0 inset-x-0 h-44 bg-gradient-to-t from-slate-950 via-slate-950/75 to-transparent" />
        </div>
      )}

      {/* 9. FINANCIAL BLUE (BORSA, GRAFICI & MERCATI) */}
      {theme === 'financial_blue' && (
        <div className="relative w-full h-full bg-gradient-to-br from-[#0c4a6e] via-[#1e3a8a] to-[#061024]">
          <div className="absolute top-12 left-24 w-96 h-96 bg-emerald-400/15 blur-[95px] rounded-full pointer-events-none" />
          <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1280 720" preserveAspectRatio="none">
            {/* Subtle trading chart grid */}
            <line x1="0" y1="180" x2="1280" y2="180" stroke="rgba(148,163,184,0.18)" strokeWidth="1" />
            <line x1="0" y1="280" x2="1280" y2="280" stroke="rgba(148,163,184,0.18)" strokeWidth="1" />
            <line x1="0" y1="380" x2="1280" y2="380" stroke="rgba(148,163,184,0.18)" strokeWidth="1" />
            <line x1="0" y1="480" x2="1280" y2="480" stroke="rgba(148,163,184,0.18)" strokeWidth="1" />
            {/* Stock bars on left and right */}
            {[80, 140, 200, 260, 320, 920, 980, 1040, 1100, 1160].map((x, idx) => {
              const barH = [120, 165, 140, 210, 255, 190, 235, 175, 260, 305][idx];
              const isGreen = idx % 3 !== 1;
              return (
                <rect
                  key={x}
                  x={x}
                  y={500 - barH}
                  width="32"
                  height={barH}
                  rx="4"
                  fill={isGreen ? 'rgba(16,185,129,0.28)' : 'rgba(56,189,248,0.28)'}
                  stroke={isGreen ? 'rgba(52,211,153,0.45)' : 'rgba(125,211,252,0.45)'}
                  strokeWidth="1.5"
                />
              );
            })}
            {/* Rising market trend line */}
            <polyline
              points="40,460 180,410 310,435 460,330 620,350 790,260 940,285 1100,190 1240,140"
              fill="none"
              stroke="#34d399"
              strokeWidth="4"
              opacity="0.7"
            />
          </svg>
          <div className="absolute bottom-0 inset-x-0 h-44 bg-gradient-to-t from-slate-950 via-slate-950/75 to-transparent" />
        </div>
      )}
    </div>
  );
};
