import React, { useId } from "react";

/**
 * Geometric AVEN "A" monogram reproducing the metallic logo emblem
 * in neutral platinum monochrome. Zero external assets required.
 */
export function AvenMonogram({
  className = "w-7 h-7",
  metallic = true,
}: {
  className?: string;
  metallic?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const gradId = `avenA_${uid}`;
  const edgeId = `avenAEdge_${uid}`;

  return (
    <svg
      viewBox="0 0 100 92"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={gradId} x1="15%" y1="5%" x2="88%" y2="95%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="35%" stopColor="#E5E5E5" />
          <stop offset="72%" stopColor="#A8A8A8" />
          <stop offset="100%" stopColor="#D4D4D4" />
        </linearGradient>
        <linearGradient id={edgeId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#737373" stopOpacity="0.6" />
        </linearGradient>
      </defs>
      {/* Left main slanted pillar */}
      <path
        d="M46 6 L57 6 L33 84 L12 84 Z"
        fill={metallic ? `url(#${gradId})` : "currentColor"}
      />
      {/* Right main slanted pillar */}
      <path
        d="M52 6 L66 6 L88 84 L69 84 L57 38 L46 6 Z"
        fill={metallic ? `url(#${gradId})` : "currentColor"}
        opacity={metallic ? 0.94 : 1}
      />
      {/* Precision curved ribbon crossbar */}
      <path
        d="M20 71 C36 53 60 47 83 56 L77 69 C57 62 39 66 24 81 Z"
        fill={metallic ? `url(#${gradId})` : "currentColor"}
        stroke={metallic ? `url(#${edgeId})` : "none"}
        strokeWidth="0.8"
      />
    </svg>
  );
}

/**
 * Flowing subtle platinum silk wave backdrop isolated strictly to the Login screen.
 * Pure monochrome grayscale gradients on Obsidian #050505 canvas.
 */
export function PlatinumWavesBackdrop() {
  const uid = useId().replace(/:/g, "");
  return (
    <svg
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 w-full h-full opacity-95"
    >
      <defs>
        <radialGradient id={`canvasGlow_${uid}`} cx="32%" cy="62%" r="55%">
          <stop offset="0%" stopColor="#242424" stopOpacity="0.58" />
          <stop offset="48%" stopColor="#141414" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#050505" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`cardRimGlow_${uid}`} cx="72%" cy="42%" r="42%">
          <stop offset="0%" stopColor="#242424" stopOpacity="0.38" />
          <stop offset="65%" stopColor="#141414" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#050505" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`waveSilkA_${uid}`} x1="0%" y1="30%" x2="100%" y2="75%">
          <stop offset="0%" stopColor="#A8A8A8" stopOpacity="0.04" />
          <stop offset="28%" stopColor="#E5E5E5" stopOpacity="0.32" />
          <stop offset="52%" stopColor="#FFFFFF" stopOpacity="0.62" />
          <stop offset="76%" stopColor="#A8A8A8" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#242424" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`waveSilkB_${uid}`} x1="5%" y1="80%" x2="95%" y2="20%">
          <stop offset="0%" stopColor="#141414" stopOpacity="0" />
          <stop offset="32%" stopColor="#A8A8A8" stopOpacity="0.22" />
          <stop offset="58%" stopColor="#FFFFFF" stopOpacity="0.45" />
          <stop offset="85%" stopColor="#E5E5E5" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#080808" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`waveFilament_${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="35%" stopColor="#E5E5E5" stopOpacity="0.42" />
          <stop offset="62%" stopColor="#FFFFFF" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#A8A8A8" stopOpacity="0" />
        </linearGradient>
        <filter id={`waveBlur_${uid}`} x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation="8" />
        </filter>
      </defs>

      <rect width="1440" height="900" fill="url(#canvasGlow_${uid})" />
      <rect width="1440" height="900" fill={`url(#cardRimGlow_${uid})`} />

      {/* Left-to-center sweeping obsidian/silver silk ribbon */}
      <path
        d="M -60 470 C 180 410, 310 610, 560 560 C 810 510, 1020 350, 1490 420 L 1490 520 C 1070 435, 840 605, 565 655 C 300 702, 165 515, -60 565 Z"
        fill={`url(#waveSilkA_${uid})`}
        opacity="0.34"
        filter={`url(#waveBlur_${uid})`}
      />
      <path
        d="M -60 535 C 190 480, 325 650, 585 605 C 835 562, 1060 415, 1490 465"
        stroke={`url(#waveFilament_${uid})`}
        strokeWidth="1.6"
        opacity="0.7"
      />
      <path
        d="M -60 555 C 175 510, 330 685, 610 632 C 865 585, 1090 455, 1490 495"
        stroke={`url(#waveSilkB_${uid})`}
        strokeWidth="0.9"
        opacity="0.48"
      />

      {/* Lower sweeping metallic floor wave (desktop & corner flourish) */}
      <path
        d="M -40 760 C 260 660, 520 825, 860 760 C 1110 712, 1265 620, 1480 650 L 1480 905 L -40 905 Z"
        fill={`url(#waveSilkB_${uid})`}
        opacity="0.22"
        filter={`url(#waveBlur_${uid})`}
      />
      <path
        d="M 760 885 C 1020 795, 1210 700, 1485 735"
        stroke={`url(#waveFilament_${uid})`}
        strokeWidth="1.8"
        opacity="0.55"
      />
      <path
        d="M -40 695 C 210 645, 360 760, 620 742 C 920 720, 1185 570, 1480 618"
        stroke={`url(#waveSilkA_${uid})`}
        strokeWidth="1.15"
        opacity="0.36"
      />
    </svg>
  );
}

/**
 * 3D Multi-Beveled Metallic Security Shield on Glowing Circular Obsidian Pedestal.
 * Matches the Signature Platinum Monochrome reference composition cleanly at all DPIs.
 */
export function PlatinumShieldPedestal({
  className = "w-full max-w-[360px]",
}: {
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");

  return (
    <svg
      viewBox="0 0 420 430"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="AVEN360 Metallic Security Shield"
      className={`select-none pointer-events-none ${className}`}
    >
      <defs>
        {/* Ambient radial floor & rim glow behind shield */}
        <radialGradient id={`shieldBackGlow_${uid}`} cx="50%" cy="46%" r="48%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="42%" stopColor="#A8A8A8" stopOpacity="0.09" />
          <stop offset="100%" stopColor="#050505" stopOpacity="0" />
        </radialGradient>

        {/* Top apex rim bloom */}
        <radialGradient id={`apexBloom_${uid}`} cx="50%" cy="13%" r="22%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.88" />
          <stop offset="45%" stopColor="#E5E5E5" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>

        {/* Shield outer metallic chrome bevel */}
        <linearGradient id={`outerBevel_${uid}`} x1="18%" y1="4%" x2="86%" y2="92%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="22%" stopColor="#E5E5E5" />
          <stop offset="48%" stopColor="#525252" />
          <stop offset="70%" stopColor="#E5E5E5" />
          <stop offset="88%" stopColor="#8C8C8C" />
          <stop offset="100%" stopColor="#FFFFFF" />
        </linearGradient>

        {/* Secondary mid chrome ring */}
        <linearGradient id={`midBevel_${uid}`} x1="85%" y1="10%" x2="15%" y2="90%">
          <stop offset="0%" stopColor="#242424" />
          <stop offset="30%" stopColor="#A8A8A8" />
          <stop offset="52%" stopColor="#FFFFFF" />
          <stop offset="76%" stopColor="#3A3A3A" />
          <stop offset="100%" stopColor="#E5E5E5" />
        </linearGradient>

        {/* Shield black-metallic obsidian face */}
        <linearGradient id={`shieldInterior_${uid}`} x1="25%" y1="8%" x2="78%" y2="95%">
          <stop offset="0%" stopColor="#262626" />
          <stop offset="28%" stopColor="#141414" />
          <stop offset="65%" stopColor="#080808" />
          <stop offset="100%" stopColor="#1A1A1A" />
        </linearGradient>

        {/* Diagonal studio glass reflection across shield */}
        <linearGradient id={`shieldSheen_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.16" />
          <stop offset="40%" stopColor="#E5E5E5" stopOpacity="0.04" />
          <stop offset="55%" stopColor="#080808" stopOpacity="0" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.05" />
        </linearGradient>

        {/* 3D brushed platinum A inside shield */}
        <linearGradient id={`heroAGrad_${uid}`} x1="15%" y1="10%" x2="88%" y2="90%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="32%" stopColor="#E5E5E5" />
          <stop offset="64%" stopColor="#9A9A9A" />
          <stop offset="100%" stopColor="#EAEAEA" />
        </linearGradient>

        {/* Pedestal surfaces & light rings */}
        <linearGradient id={`pedestalTop_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#2B2B2B" />
          <stop offset="50%" stopColor="#0B0B0B" />
          <stop offset="100%" stopColor="#1E1E1E" />
        </linearGradient>
        <linearGradient id={`pedestalSide_${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#0D0D0D" />
          <stop offset="18%" stopColor="#525252" />
          <stop offset="38%" stopColor="#141414" />
          <stop offset="65%" stopColor="#242424" />
          <stop offset="84%" stopColor="#8A8A8A" />
          <stop offset="100%" stopColor="#0B0B0B" />
        </linearGradient>
        <radialGradient id={`pedestalFloorGlow_${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
          <stop offset="55%" stopColor="#A8A8A8" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#050505" stopOpacity="0" />
        </radialGradient>

        <filter id={`softBloom_${uid}`} x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id={`wideGlow_${uid}`} x="-35%" y="-35%" width="170%" height="170%">
          <feGaussianBlur stdDeviation="12" />
        </filter>
        <filter id={`innerDrop_${uid}`} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="8" stdDeviation="6" floodColor="#000000" floodOpacity="0.85" />
        </filter>
      </defs>

      {/* Subtle ambient light cloud behind the assembly */}
      <ellipse cx="210" cy="195" rx="170" ry="165" fill={`url(#shieldBackGlow_${uid})`} />

      {/* PEDESTAL ASSEMBLY (underneath shield tip) */}
      <g>
        {/* Floor reflection pool */}
        <ellipse cx="210" cy="382" rx="158" ry="30" fill={`url(#pedestalFloorGlow_${uid})`} />

        {/* Lower base tier */}
        <path
          d="M 88 360 L 88 377 C 88 394, 332 394, 332 377 L 332 360 Z"
          fill={`url(#pedestalSide_${uid})`}
          stroke="#4A4A4A"
          strokeWidth="1"
        />
        <ellipse
          cx="210"
          cy="360"
          rx="122"
          ry="21"
          fill={`url(#pedestalTop_${uid})`}
          stroke="#A8A8A8"
          strokeWidth="1.2"
        />

        {/* Upper inner disk */}
        <path
          d="M 108 345 L 108 358 C 108 373, 312 373, 312 358 L 312 345 Z"
          fill={`url(#pedestalSide_${uid})`}
          stroke="#7A7A7A"
          strokeWidth="0.9"
        />
        <ellipse
          cx="210"
          cy="345"
          rx="102"
          ry="17.5"
          fill={`url(#pedestalTop_${uid})`}
          stroke="#E5E5E5"
          strokeWidth="1.5"
        />

        {/* Glowing platinum light rings on pedestal top */}
        <ellipse
          cx="210"
          cy="345"
          rx="90"
          ry="14.5"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          opacity="0.88"
          filter={`url(#softBloom_${uid})`}
        />
        <ellipse
          cx="210"
          cy="345"
          rx="62"
          ry="9.5"
          stroke="#E5E5E5"
          strokeWidth="1.4"
          opacity="0.72"
        />
        {/* Upward silver reflection pool on pedestal center */}
        <ellipse cx="210" cy="345" rx="46" ry="7" fill="#FFFFFF" opacity="0.22" />
      </g>

      {/* SHIELD METALLIC SHELL */}
      <g>
        {/* Outer specular edge halo behind shield */}
        <path
          d="M 210 34 C 248 64, 292 78, 332 82 C 334 196, 294 276, 210 336 C 126 276, 86 196, 88 82 C 128 78, 172 64, 210 34 Z"
          stroke="#FFFFFF"
          strokeWidth="4"
          opacity="0.32"
          filter={`url(#wideGlow_${uid})`}
        />

        {/* Outermost thick platinum bevel */}
        <path
          d="M 210 34 C 248 64, 292 78, 332 82 C 334 196, 294 276, 210 336 C 126 276, 86 196, 88 82 C 128 78, 172 64, 210 34 Z"
          fill={`url(#outerBevel_${uid})`}
          stroke="#FFFFFF"
          strokeWidth="1.4"
        />

        {/* Inner dark metallic chamfer border */}
        <path
          d="M 210 46 C 244 73, 286 86, 321 90 C 322 195, 285 268, 210 323 C 135 268, 98 195, 99 90 C 134 86, 176 73, 210 46 Z"
          fill={`url(#midBevel_${uid})`}
        />

        {/* Obsidian inner shield basin */}
        <path
          d="M 210 54 C 242 80, 281 92, 313 96 C 314 194, 279 262, 210 314 C 141 262, 106 194, 107 96 C 139 92, 178 80, 210 54 Z"
          fill={`url(#shieldInterior_${uid})`}
          stroke="#525252"
          strokeWidth="1.2"
        />

        {/* Subtle inner ridge line */}
        <path
          d="M 210 62 C 239 86, 276 97, 305 101 C 306 192, 273 255, 210 304 C 147 255, 114 192, 115 101 C 144 97, 181 86, 210 62 Z"
          stroke="#FFFFFF"
          strokeOpacity="0.16"
          strokeWidth="1"
          fill="none"
        />

        {/* Subtle half-face studio glass sheen */}
        <path
          d="M 210 54 C 242 80, 281 92, 313 96 C 282 145, 215 185, 112 210 C 107 170, 107 132, 107 96 C 139 92, 178 80, 210 54 Z"
          fill={`url(#shieldSheen_${uid})`}
        />

        {/* CENTERED 3D METALLIC "A" EMBLEM */}
        <g filter={`url(#innerDrop_${uid})`}>
          {/* Left metallic leg */}
          <path
            d="M 203 118 L 217 118 L 185 224 L 156 224 Z"
            fill={`url(#heroAGrad_${uid})`}
            stroke="#FFFFFF"
            strokeWidth="0.9"
            strokeOpacity="0.85"
          />
          {/* Right metallic leg */}
          <path
            d="M 211 118 L 230 118 L 263 224 L 236 224 L 218 160 L 204 118 Z"
            fill={`url(#heroAGrad_${uid})`}
            stroke="#FFFFFF"
            strokeWidth="0.9"
            strokeOpacity="0.7"
          />
          {/* Precision curved crossbar with brushed bevel edge */}
          <path
            d="M 168 206 C 191 180, 224 172, 257 185 L 248 202 C 221 192, 196 198, 173 220 Z"
            fill={`url(#heroAGrad_${uid})`}
            stroke="#FFFFFF"
            strokeWidth="1"
            strokeOpacity="0.92"
          />
        </g>

        {/* Top apex bright white rim sparkle */}
        <ellipse cx="210" cy="40" rx="34" ry="12" fill={`url(#apexBloom_${uid})`} />
        <ellipse
          cx="210"
          cy="332"
          rx="14"
          ry="5"
          fill="#FFFFFF"
          opacity="0.72"
          filter={`url(#softBloom_${uid})`}
        />
      </g>
    </svg>
  );
}
