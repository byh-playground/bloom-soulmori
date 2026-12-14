const ART_BASE = {
    id: 'sharp-daylight-diorama-v72',
    seed: 1209,
    characterHeight: 2,
    texelsPerUnit: 32,
    grid: 0.5,
    sky: 0xb9cbd0,
    fog: 0xc8d4cb,
    sun: 0xffedc9,
    sunIntensity: 2.8,
    sunElevation: 35,
    sunAzimuth: 203,
    hemisphere: { sky: 0xd0e4ff, ground: 0xa5bc86, intensity: 2.1 },
    ambient: { color: 0xfff4e4, intensity: 0.7 },
    fill: { color: 0xe0edff, intensity: 0.85 },
    shadow: { desktop: 2048, mobile: 1024, coverage: 52, bias: -0.0002, normalBias: 0.03 },
    texture: { grayBase: 222, clusterRange: 26, detailRange: 7 },
    contactOpacity: 0.09,
    vegetation: { density: 16, windAmplitude: 0.05, windHz: 0.8, flowerRatio: 0.08 },
    water: {
        shallow: 0x519ba3,
        deep: 0x205481,
        absorption: 0.82,
        f0: 0.02,
        roughness: 0.095,
        normalStrength: 0.17,
        speeds: [0.12, 0.23],
    },
    post: {
        pixelHeight: 216,
        exposure: 1.13,
        threshold: 1.65,
        bloom: 0.09,
        bloomRadius: 0.85,
        focusHalf: 8,
        nearRamp: 12,
        farRamp: 30,
        nearBlur: 2.5,
        farBlur: 4,
        contrast: 1.08,
        saturation: 1.025,
        sharpen: 0.035,
        tint: 0.08,
        vignette: 0.035,
    },
    quality: { desktop: { dpr: 1.5, scale: 1 }, mobile: { dpr: 1.25, scale: 1 } },
    views: {
        R1: {
            target: [3.9, 1.5, 1.0],
            distance: 24,
            elevation: 30,
            azimuth: 45,
            fov: 32,
            fogNear: 39,
            fogFar: 125,
        },
        R2: {
            target: [0, 1, -4],
            distance: 49,
            elevation: 32,
            azimuth: 45,
            fov: 32,
            fogNear: 62,
            fogFar: 146,
        },
        R3: {
            target: [-8, 2, -5],
            distance: 30,
            elevation: 30,
            azimuth: 82,
            fov: 32,
            fogNear: 47,
            fogFar: 132,
        },
    },
};
const ART_STYLE =
    typeof location !== 'undefined' && new URLSearchParams(location.search).get('style') === 'soft'
        ? 'soft'
        : 'sharp';
const ART = Object.freeze(
    ART_STYLE === 'soft'
        ? {
              ...ART_BASE,
              id: 'balanced-daylight-diorama-v72',
              sunIntensity: 2.55,
              hemisphere: { ...ART_BASE.hemisphere, intensity: 2.25 },
              fill: { ...ART_BASE.fill, intensity: 0.9 },
              post: {
                  ...ART_BASE.post,
                  exposure: 1.15,
                  threshold: 1.4,
                  bloom: 0.14,
                  bloomRadius: 1.1,
                  focusHalf: 7,
                  nearRamp: 10,
                  farRamp: 26,
                  nearBlur: 4,
                  farBlur: 6,
                  contrast: 1.045,
                  saturation: 1.015,
                  sharpen: 0.02,
                  vignette: 0.045,
              },
              views: Object.fromEntries(
                  Object.entries(ART_BASE.views).map(([k, v]) => [
                      k,
                      { ...v, fogNear: v.fogNear - 6, fogFar: v.fogFar - 13 },
                  ]),
              ),
          }
        : ART_BASE,
);
const ART_RAID_FOG = ART_STYLE === 'soft' ? [82, 145] : [91, 160];

export { ART, ART_STYLE, ART_RAID_FOG };
