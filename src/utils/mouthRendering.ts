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
    ? 0.62
    : Math.max(0, Math.min(0.88, (viseme.openness - 0.04) * 4.8));

  // Scale all proportions strictly from the calibrated mouth width (no artificial minimum floor)
  const baseMouthHalfW = mc.w * frameW * 0.5;
  const jawDrop = (viseme.jawDrop || 0) * baseMouthHalfW * 0.11;

  const mouthCenterX = mc.x * frameW;
  const mouthCenterY = mc.y * frameH + jawDrop;

  // Keep corner-to-corner width tightly aligned to natural lip corners (0.82x to 1.02x)
  const widthMultiplier = 0.82 + viseme.width * 0.2;
  const mouthHalfW = baseMouthHalfW * widthMultiplier;

  // Anatomical speaking vertical aperture proportional to mouth width
  const maxMouthH = baseMouthHalfW * 1.15;
  const mouthH = isPressedM
    ? Math.max(1.2, baseMouthHalfW * 0.08)
    : Math.min(maxMouthH, viseme.openness * baseMouthHalfW * 0.85);

  const leftCornerX = mouthCenterX - mouthHalfW;
  const rightCornerX = mouthCenterX + mouthHalfW;
  const cornerY = mouthCenterY;
  const upperLipPeakY = mouthCenterY - mouthH * 0.28;
  const lowerLipBottomY = mouthCenterY + mouthH * 0.72;

  const upperStrokeW = Math.max(0.7, baseMouthHalfW * 0.075);
  const lowerStrokeW = Math.max(0.8, baseMouthHalfW * 0.088);

  const teethVisible = viseme.teethVisible ?? 0;
  const showTeeth = !isPressedM && teethVisible > 0.16 && mouthH > baseMouthHalfW * 0.16;
  const teethW = mouthHalfW * (0.64 + Math.min(0.22, teethVisible * 0.22));
  const teethTopY = upperLipPeakY + mouthH * 0.05;
  const teethBotY = upperLipPeakY + Math.min(mouthH * 0.54, baseMouthHalfW * 0.58);
  const teethOpacity = Math.min(0.95, teethVisible * 0.98);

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
