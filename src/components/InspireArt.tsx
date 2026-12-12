import { memo, useId, useMemo } from 'react';
import { StyleSheet, View, type TextStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { Text, useNativeAppearance } from './NativeAppearance';
import { getInspireQuote, type InspireQuoteSlot } from './inspire-quotes';
import { cornerArtworkSvg, horizonSvg, phoneBackdropSvg, type InspireArtKind } from './inspire-scenes';
export type { InspireArtKind } from './inspire-scenes';

const Artwork = memo(function Artwork({ xml, borderRadius = 0 }: { xml: string; borderRadius?: number }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const scopedXml = useMemo(() => xml.replace(/id="([^"]+)"/g, `id="${id}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${id}-$1)`), [xml, id]);
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { borderRadius, overflow: 'hidden' }]}>
      <SvgXml xml={scopedXml} width="100%" height="100%" />
    </View>
  );
});

const artworkCache = new WeakMap<object, Map<string, string>>();
function cachedArtwork(palette: object, key: string, build: () => string): string {
  let cache = artworkCache.get(palette);
  if (!cache) { cache = new Map(); artworkCache.set(palette, cache); }
  let xml = cache.get(key);
  if (xml === undefined) { xml = build(); cache.set(key, xml); }
  return xml;
}

export function InspireHorizonBackground({ borderRadius = 18 }: { borderRadius?: number }) {
  const { palette, isLight, isInspire } = useNativeAppearance();
  return isInspire ? <Artwork xml={cachedArtwork(palette, `horizon:${isLight}`, () => horizonSvg(palette, !isLight))} borderRadius={borderRadius} /> : null;
}

export const InspireBackdrop = memo(function InspireBackdrop() {
  const { palette, isLight, isInspire } = useNativeAppearance();
  return isInspire ? <Artwork xml={cachedArtwork(palette, `backdrop:${isLight}`, () => phoneBackdropSvg(palette, !isLight))} /> : null;
});

export const InspireCornerArt = memo(function InspireCornerArt({ kind, borderRadius = 16 }: { kind: InspireArtKind; borderRadius?: number }) {
  const { palette, isLight, isInspire } = useNativeAppearance();
  return isInspire ? <Artwork xml={cachedArtwork(palette, `corner:${kind}:${isLight}`, () => cornerArtworkSvg(kind, palette, !isLight))} borderRadius={borderRadius} /> : null;
});

export const InspireQuote = memo(function InspireQuote({
  slot,
  cycleOffset = 0,
  tiltDeg = 0,
  color,
  style,
}: {
  slot: InspireQuoteSlot;
  cycleOffset?: number;
  tiltDeg?: number;
  color?: string;
  style?: TextStyle | TextStyle[];
}) {
  const { isInspire, palette } = useNativeAppearance();
  if (!isInspire) return null;
  return (
    <Text style={[{
      color: color ?? palette.quoteInk,
      fontSize: 12.5,
      fontStyle: 'italic',
      fontWeight: '600',
      lineHeight: 17,
      ...(tiltDeg ? { transform: [{ rotate: `${tiltDeg}deg` }] } : {}),
    }, style]}>
      {getInspireQuote(slot, cycleOffset)}
    </Text>
  );
});
