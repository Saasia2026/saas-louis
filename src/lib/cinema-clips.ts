// Petites vidéos qui illustrent les réglages du Cinema Studio : clips libres
// de Mixkit (licence gratuite, usage commercial, sans mention), découpés à
// 4 s, sans son, dans public/cinema/<groupe>/<valeur>.mp4 avec leur image
// .jpg. Liste générée ; une valeur sans vidéo garde son dessin.
const CLIPS: Record<string, Set<string>> = {
  era: new Set(["1960s","1980s","1990s","2000s","2020s"]),
  genre: new Set(["action","comedy","drama","epic","horror","noir"]),
  light: new Set(["contre-jour","overhead-fall","practicals","silhouette","soft-cross","window"]),
  move: new Set(["aerial-pullback","arc-left","arc-right","bullet-time","crane-down","crane-up","crush-zoom","dolly-in","dolly-out","dolly-zoom","drone-orbit","handheld","helicopter-shot","pan-left","pan-right","pedestal-down","pedestal-up","pov","rack-focus","robot-arm","side-tracking","slider-left","slider-right","slow-zoom-in","slow-zoom-out","snorricam","static-shot","tilt-down","tilt-up","tracking","truck-left","truck-right","whip-pan"]),
  pacing: new Set(["calm","chaotic","dynamic","single-shot"]),
  palette: new Set(["a-dream-in-color","a-hotel-for-one","after-dark","amber-wasteland","back-row-kissing-seats","bioluminescent-night","breakfast-on-schedule","bubblegum-boulevard","crimson-vigi","dont-turn-it-off-im-watching","everyone-speaks-in-whispers","favela-gold","field-post","gasoline-sunset","ghost-in-the-code","glossy-flesh","highway-standoff","home-is-the-next-gas-station","industrial-fog","mirage-at-noon","neon-rain-at-midnight","oil-ochre","on-the-other-side-of-the-porthole","overtime","pink-velvet","playtime","runaway-summer","stairs-go-up","static-noon","the-butterfly","the-circus","the-crimson-ballet","the-earth-keeps-things-reluctantly","the-emerald-ambush","the-faded-fresco","the-grey-channel","the-ground","the-investigation","the-iron-borough","the-morning-after-rain","the-mountain-convent","the-neighbors-saw-everything","the-silk-curtain-falls","the-way-home-is-longer","tropic-fever-dream","turquoise-mirage","twilight-fable","two-days-to-the-horizon","wallpaper-romance","yellow-room"]),
};

export function clipFor(group: string, value?: string) {
  return value && CLIPS[group]?.has(value) ? `/cinema/${group}/${value}` : undefined;
}
