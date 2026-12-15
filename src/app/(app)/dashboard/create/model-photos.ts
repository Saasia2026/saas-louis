// Photo de fond des modèles principaux, dans le menu et sur la case du
// modèle choisi (les autres restent unis).
const PHOTOS: Record<string, string> = {
  "alibaba/happy-wan": "happy-wan",
  "alibaba/happy-wan-prime": "happy-wan-prime",
  "bytedance/seedance-2.5": "seedance-2-5",
  "bytedance/seedance-2.0": "seedance-2-0",
  "kling-video/v4.5-preview": "kling-video-4-5-preview",
  "kling-video/v4.0": "kling-video-4-0",
  "kling-video/v4.0-flash": "kling-video-4-0-flash",
  "alibaba/wan-3.0-prime": "wan-3-0-prime",
  "alibaba/wan-3.0": "wan-3-0",
  "kling-video/o3": "kling-video-o3",
  "kling-video/v3/motion-control/pro": "kling-motion-control",
  "higgsfield/cinema-studio": "cinema-studio",
  "alibaba/happy-horse": "happy-horse",
  "minimax/h3-lite": "minimax-h3-lite",
  "pixverse/v6": "pixverse-6",
  "bytedance/seedream/v5.0/pro": "seedream-5-0-pro",
  "kling-image/v4.0": "kling-image-4-0",
  "higgsfield-ai/soul/v2": "soul-2",
  "xai/grok-imagine-image-2.0": "grok-image-2-0",
  "alibaba/qwen-image-3": "qwen-image-3",
};

export function modelPhoto(family: string) {
  const name = PHOTOS[family];
  return name ? `url(/models/${name}.jpg)` : undefined;
}
