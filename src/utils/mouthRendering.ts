import { AvatarProfile } from '../data/stockAssets';
import { AvatarCharacter, CustomMouthCoords, LipSyncFrame } from '../types/news';

export interface MouthGeometry {
  opacity: number;
  isPressedM: boolean;
  mouthCenterX: number;
  mouthCenterY: number;
  mouthHalfW: number;
  mouthH: number;
  leftCornerX: number;
  rightCornerX: number;
  cornerY: number;
  upperLipPeakY: number;
  lowerLipBottomY: number;
  upperStrokeW: number;
  lowerStrokeW: number;
  showTeeth: boolean;
  teethW: number;
  teethTopY: number;
  teethBotY: number;
  teethOpacity: number;
}

export function resolveActiveMouthCoords(
  character: AvatarCharacter,
  profile: AvatarProfile,
  customMouthCoords?: CustomMouthCoords,
  mouthCoordsByCharacter?: Partial<Record<AvatarCharacter, CustomMouthCoords>>
): CustomMouthCoords {
  const perChar = mouthCoordsByCharacter?.[character];
  if (perChar) {
    return perChar;
  }
  if (character === 'custom' && customMouthCoords) {
    return customMouthCoords;
  }
  return {
    x: profile.mouthCoords.x,
    y: profile.mouthCoords.y,
    w: profile.mouthCoords.w,
  };
}

export function computeMouthGeometry(
  mc: CustomMouthCoords,
  viseme: LipSyncFrame & { teethVisible?: number },
  isPlaying: boolean,
  frameW = 896,
  frameH = 1200
): MouthGeometry {
  const isPressedM = viseme.viseme === 'pressed_m' && isPlaying;
  const opacity = isPressedM
    ? 0.72
    : Math.max(0, Math.min(0.96, (viseme.openness - 0.03) * 5.8));

  // Scale all proportions strictly from the calibrated mouth width
  const baseMouthHalfW = mc.w * frameW * 0.5;
  const jawDrop = (viseme.jawDrop || 0) * baseMouthHalfW * 0.22;

  const mouthCenterX = mc.x * frameW;
  const mouthCenterY = mc.y * frameH + jawDrop;

  // Keep corner-to-corner width aligned to natural lip corners (0.82x to 1.04x)
  const widthMultiplier = 0.82 + viseme.width * 0.22;
  const mouthHalfW = baseMouthHalfW * widthMultiplier;

  // Expressive speaking vertical aperture clearly visible at preview and 720p/1080p scale
  const maxMouthH = baseMouthHalfW * 1.38;
  const mouthH = isPressedM
    ? Math.max(1.5, baseMouthHalfW * 0.1)
    : Math.min(maxMouthH, viseme.openness * baseMouthHalfW * 1.18);

  const leftCornerX = mouthCenterX - mouthHalfW;
  const rightCornerX = mouthCenterX + mouthHalfW;
  const cornerY = mouthCenterY;
  const upperLipPeakY = mouthCenterY - mouthH * 0.28;
  const lowerLipBottomY = mouthCenterY + mouthH * 0.72;

  const upperStrokeW = Math.max(0.8, baseMouthHalfW * 0.09);
  const lowerStrokeW = Math.max(0.9, baseMouthHalfW * 0.105);

  const teethVisible = viseme.teethVisible ?? 0;
  const showTeeth = !isPressedM && teethVisible > 0.12 && mouthH > baseMouthHalfW * 0.14;
  const teethW = mouthHalfW * (0.68 + Math.min(0.2, teethVisible * 0.2));
  const teethTopY = upperLipPeakY + mouthH * 0.04;
  const teethBotY = upperLipPeakY + Math.min(mouthH * 0.56, baseMouthHalfW * 0.64);
  const teethOpacity = Math.min(0.96, teethVisible * 0.98);

  return {
    opacity,
    isPressedM,
    mouthCenterX,
    mouthCenterY,
    mouthHalfW,
    mouthH,
    leftCornerX,
    rightCornerX,
    cornerY,
    upperLipPeakY,
    lowerLipBottomY,
    upperStrokeW,
    lowerStrokeW,
    showTeeth,
    teethW,
    teethTopY,
    teethBotY,
    teethOpacity,
  };
}
