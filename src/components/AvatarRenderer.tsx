import React, { useEffect, useId, useRef } from 'react';
import { AvatarCharacter, AvatarPosition, CustomMouthCoords } from '../types/news';
import { AVATAR_PROFILES } from '../data/stockAssets';
import { lipSyncEngine } from '../utils/audioLipSync';
import { computeMouthGeometry, resolveActiveMouthCoords } from '../utils/mouthRendering';

interface AvatarRendererProps {
  character: AvatarCharacter;
  customAvatarUrl?: string;
  customMouthCoords?: CustomMouthCoords;
  mouthCoordsByCharacter?: Partial<Record<AvatarCharacter, CustomMouthCoords>>;
  position: AvatarPosition;
  scale?: number;
  sensitivity?: number;
  mouthRange?: number;
  isPlaying?: boolean;
  className?: string;
  showDesk?: boolean;
  pauseDomAnimation?: boolean;
}

export const AvatarRenderer: React.FC<AvatarRendererProps> = ({
  character = 'elena',
  customAvatarUrl,
  customMouthCoords,
  mouthCoordsByCharacter,
  position = 'desk_center',
  scale = 1.0,
  sensitivity = 1.0,
  mouthRange = 1.0,
  className = '',
  showDesk = true,
  pauseDomAnimation = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const mouthGroupRef = useRef<SVGGElement>(null);
  const mouthClipPathRef = useRef<SVGPathElement>(null);
  const mouthCavityRef = useRef<SVGPathElement>(null);
  const teethRef = useRef<SVGPathElement>(null);
  const upperLipRef = useRef<SVGPathElement>(null);
  const lowerLipRef = useRef<SVGPathElement>(null);
  const animationFrameRef = useRef<number | null>(null);

  const profile = AVATAR_PROFILES.find((p) => p.id === character) || AVATAR_PROFILES[0];
  const activePhoto =
    character === 'custom' && customAvatarUrl ? customAvatarUrl : profile.photoUrl;
  const activeMouthCoords = resolveActiveMouthCoords(
    character,
    profile,
    customMouthCoords,
    mouthCoordsByCharacter
  );

  const activeMouthCoordsRef = useRef(activeMouthCoords);
  activeMouthCoordsRef.current = activeMouthCoords;
  const sensitivityRef = useRef(sensitivity);
  sensitivityRef.current = sensitivity;
  const mouthRangeRef = useRef(mouthRange);
  mouthRangeRef.current = mouthRange;

  useEffect(() => {
    if (pauseDomAnimation) {
      return;
    }

    const loop = () => {
      const mc = activeMouthCoordsRef.current;
      // 1. Update lip sync from audio engine
      const viseme = lipSyncEngine.update(sensitivityRef.current, mouthRangeRef.current);

      // 2. Synchronized anatomical mouth geometry in 896x1200 SVG coordinate space
      const geom = computeMouthGeometry(mc, viseme, lipSyncEngine.getIsPlaying(), 896, 1200);

      if (mouthGroupRef.current) {
        if (geom.opacity <= 0.04) {
          mouthGroupRef.current.style.opacity = '0';
        } else {
          mouthGroupRef.current.style.opacity = String(geom.opacity);

          const mouthCavityPath = `M ${geom.leftCornerX} ${geom.cornerY} Q ${geom.mouthCenterX} ${geom.upperLipPeakY} ${geom.rightCornerX} ${geom.cornerY} Q ${geom.mouthCenterX} ${geom.lowerLipBottomY} ${geom.leftCornerX} ${geom.cornerY} Z`;

          if (mouthClipPathRef.current) {
            mouthClipPathRef.current.setAttribute('d', mouthCavityPath);
          }
          if (mouthCavityRef.current) {
            mouthCavityRef.current.setAttribute('d', mouthCavityPath);
          }

          if (teethRef.current) {
            if (geom.showTeeth) {
              const teethPath = `M ${geom.mouthCenterX - geom.teethW} ${geom.teethTopY} Q ${geom.mouthCenterX} ${geom.teethTopY - 1.0} ${geom.mouthCenterX + geom.teethW} ${geom.teethTopY} L ${geom.mouthCenterX + geom.teethW * 0.88} ${geom.teethBotY} Q ${geom.mouthCenterX} ${geom.teethBotY + 1.0} ${geom.mouthCenterX - geom.teethW * 0.88} ${geom.teethBotY} Z`;
              teethRef.current.setAttribute('d', teethPath);
              teethRef.current.style.opacity = String(geom.teethOpacity);
            } else {
              teethRef.current.style.opacity = '0';
            }
          }

          if (upperLipRef.current) {
            upperLipRef.current.setAttribute(
              'd',
              `M ${geom.leftCornerX} ${geom.cornerY} Q ${geom.mouthCenterX} ${geom.upperLipPeakY - geom.upperStrokeW * 0.35} ${geom.rightCornerX} ${geom.cornerY}`
            );
            upperLipRef.current.setAttribute('stroke-width', String(geom.upperStrokeW));
          }

          if (lowerLipRef.current) {
            lowerLipRef.current.setAttribute(
              'd',
              `M ${geom.leftCornerX} ${geom.cornerY} Q ${geom.mouthCenterX} ${geom.lowerLipBottomY + geom.lowerStrokeW * 0.45} ${geom.rightCornerX} ${geom.cornerY}`
            );
            lowerLipRef.current.setAttribute('stroke-width', String(geom.lowerStrokeW));
          }
        }
      }

      animationFrameRef.current = requestAnimationFrame(loop);
    };

    animationFrameRef.current = requestAnimationFrame(loop);

    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [pauseDomAnimation]);

  // Horizontal position alignment
  let posClass = 'justify-center items-end';
  if (position === 'desk_left') {
    posClass = 'justify-start pl-16 items-end';
  } else if (position === 'desk_right') {
    posClass = 'justify-end pr-16 items-end';
  }

  const gradInteriorId = `mouthInterior-${uid}`;
  const gradTeethId = `mouthTeeth-${uid}`;
  const clipMouthId = `mouthClip-${uid}`;
  const blurCavityId = `mouthSoftBlur-${uid}`;
  const blurLipId = `mouthLipFeather-${uid}`;

  return (
    <div className={`absolute inset-0 z-10 flex w-full h-full pointer-events-none select-none ${posClass} ${className}`}>
      <div
        className="relative origin-bottom flex flex-col items-center justify-end"
        style={{
          transform: `scale(${scale})`,
          height: '100%',
        }}
      >
        {/* Photorealistic Television Anchor Container */}
        <div className="relative h-[86%] aspect-[896/1200] max-h-full rounded-2xl overflow-hidden shadow-2xl border-2 border-slate-700/60 bg-slate-950">
          <img
            src={activePhoto}
            alt={profile.name}
            className="w-full h-full object-cover select-none pointer-events-none"
          />

          {/* Dynamic Synchronized Broadcast Viseme Overlay */}
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 896 1200"
          >
            <defs>
              <radialGradient id={gradInteriorId} cx="50%" cy="35%" r="65%">
                <stop offset="0%" stopColor="#3a0810" />
                <stop offset="65%" stopColor="#1c0307" />
                <stop offset="100%" stopColor="#0a0103" />
              </radialGradient>
              <linearGradient id={gradTeethId} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#bdb6b2" />
                <stop offset="35%" stopColor="#f5f3ef" />
                <stop offset="100%" stopColor="#e2ded9" />
              </linearGradient>
              <clipPath id={clipMouthId}>
                <path ref={mouthClipPathRef} />
              </clipPath>
              <filter id={blurCavityId} x="-25%" y="-25%" width="150%" height="150%">
                <feGaussianBlur stdDeviation="0.45" />
              </filter>
              <filter id={blurLipId} x="-25%" y="-25%" width="150%" height="150%">
                <feGaussianBlur stdDeviation="0.35" />
              </filter>
            </defs>

            {/* Speaking Dynamic Mouth */}
            <g ref={mouthGroupRef} style={{ opacity: 0 }}>
              {/* 1. Feathered Mouth Interior Shadow */}
              <path
                ref={mouthCavityRef}
                fill={`url(#${gradInteriorId})`}
                filter={`url(#${blurCavityId})`}
                opacity="0.96"
              />

              {/* 2. Natural Upper Teeth clipped strictly inside mouth cavity */}
              <g clipPath={`url(#${clipMouthId})`}>
                <path
                  ref={teethRef}
                  fill={`url(#${gradTeethId})`}
                  style={{ opacity: 0 }}
                />
              </g>

              {/* 3. Subtle Soft Lip Shadow Contours blending into real lips */}
              <path
                ref={upperLipRef}
                stroke="rgba(110, 34, 44, 0.68)"
                strokeWidth="2.0"
                strokeLinecap="round"
                fill="none"
                filter={`url(#${blurLipId})`}
              />
              <path
                ref={lowerLipRef}
                stroke="rgba(138, 52, 64, 0.62)"
                strokeWidth="2.3"
                strokeLinecap="round"
                fill="none"
                filter={`url(#${blurLipId})`}
              />
            </g>
          </svg>

          {/* Television Studio Desk Countertop Overlay at bottom */}
          {showDesk && (
            <div className="absolute bottom-0 inset-x-0 h-16 bg-gradient-to-t from-slate-950 via-slate-900/90 to-transparent border-t border-sky-400/40 shadow-xl flex items-center justify-center">
              <div className="w-3/4 h-1 bg-gradient-to-r from-transparent via-sky-400 to-transparent opacity-80" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
